/**
 * Ciro dışı kalemin (depozito, poşet) iadesi ciroyu değiştirmez: işaret asıl
 * satışın kaydından iade fişine taşınır. Kasadan çıkan para yine iadenin
 * tamamıdır.
 */
import { pos5Setup, istDay, Pos5 } from './pos5-kit';

jest.setTimeout(120_000);

describe('ciro dışı kalemin iadesi', () => {
  let k: Pos5;
  let deposit: string;
  let excluded: string;
  const biz = () => ({ businessId: k.A.businessId });
  const api = () => k.kit.api(k.A);
  const cmd = (...a: Parameters<Pos5['kit']['cmd']>) => k.kit.cmd(...a);
  const item = async (body: Record<string, unknown>) => (await api().post('/pos/menu/items').send({ ...biz(), taxRateBp: 1000, ...body }).expect(201)).body.id as string;
  const pay = async (t: any) => (await cmd(k.M(), t, { type: 'PAY', paymentMethodId: k.methods.cash.id })).ticket;
  const refund = async (t: any, lines?: { lineId: string; quantity?: number }[], extra: Record<string, unknown> = {}) =>
    (await cmd(k.M(), t, { type: 'REFUND', reason: 'Ürün hatalı', ...(lines ? { lines } : {}), ...extra })).ticket;
  const lineOf = (t: any, menuItemId: string) => t.lines.find((l: any) => l.menuItemId === menuItemId);
  /** Adisyonun satış ve iade fişlerinden kalan ciro ve kasada kalan para. */
  const left = async (t: any) =>
    (await k.db.query(
      `SELECT SUM(CASE WHEN type = 'SALE' THEN 1 ELSE -1 END * (total - non_revenue_total))::int AS revenue,
              SUM(CASE WHEN type = 'SALE' THEN 1 ELSE -1 END * total)::int AS money
       FROM sales WHERE external_id = $1 OR external_id LIKE $1 || ':refund:%'`, [t.id])).rows[0];
  const items = async (t: any, seq: number) =>
    (await k.db.query(
      `SELECT i.name, i.quantity::float8 AS q, i.total, i.non_revenue AS excluded FROM sale_items i JOIN sales s ON s.id = i.sale_id
       WHERE s.external_id = $1 ORDER BY i.total DESC`, [`${t.id}:refund:${seq}`])).rows;
  const range = () => ({ from: istDay(1), to: istDay(-1), branchId: k.A.branchId });
  const net = async () => (await api().get('/sales/summary').query(range()).expect(200)).body.totals.net as number;

  beforeAll(async () => {
    k = await pos5Setup('Depozitolu Lokanta');
    excluded = (await api().post('/pos/menu/categories').send({ ...biz(), name: 'Depozito', kind: 'EXCLUDED' }).expect(201)).body.id;
    deposit = await item({ name: 'Şişe depozitosu', price: 10_000, menuCategoryId: excluded });
  });
  afterAll(async () => k?.close());

  it('yalnız depozito iade edilince ciro değişmez; tam iadeden sonra ciro sıfırdır', async () => {
    const before = await net();
    let t = await pay(await k.ticketWith(k.M(), [[k.items.kebap, 2], [k.items.tatli, 2], [deposit, 2]]));
    expect(await left(t)).toEqual({ revenue: 80_000, money: 100_000 });
    const line = lineOf(t, deposit);
    t = await refund(t, [{ lineId: line.id, quantity: 1 }]);
    expect(await left(t)).toEqual({ revenue: 80_000, money: 90_000 });
    expect(await items(t, 1)).toEqual([{ name: 'Şişe depozitosu', q: 1, total: 10_000, excluded: true }]);
    t = await refund(t, [{ lineId: line.id, quantity: 1 }]);
    expect(await left(t)).toEqual({ revenue: 80_000, money: 80_000 });
    expect((await net()) - before).toBe(80_000);
    t = await refund(t);
    expect(await left(t)).toEqual({ revenue: 0, money: 0 });
    expect(await net()).toBe(before);
  });

  it('fişin tamamı bir kerede iade edilince ciro sıfırdır; ürün gelirden düşer', async () => {
    const before = await net();
    const t = await refund(await pay(await k.ticketWith(k.M(), [[k.items.kebap, 1], [deposit, 1]])));
    expect(await left(t)).toEqual({ revenue: 0, money: 0 });
    expect(await items(t, 1)).toEqual([
      { name: 'Kebap', q: 1, total: 30_000, excluded: false },
      { name: 'Şişe depozitosu', q: 1, total: 10_000, excluded: true },
    ]);
    expect(await net()).toBe(before);
  });

  it('servis ücreti cirodan, depozito ciro dışından geri alınır', async () => {
    const policy = (type: string, value: number) =>
      api().put('/pos/ops/policy').send({ ...biz(), serviceChargeType: type, serviceChargeValue: value, serviceChargeAuto: false, serviceChargeOrderTypes: ['DINE_IN'], allowedDiscountRates: [], onlyDefinedDiscounts: false }).expect(200);
    await policy('PERCENT', 1000);
    let t = await k.ticketWith(k.M(), [[k.items.kebap, 1], [deposit, 1]]);
    t = (await k.M().post(`/pos/tickets/${t.id}/lock`).send({}).expect(200)).body.ticket;
    t = await pay((await cmd(k.M(), t, { type: 'SERVICE_CHARGE', serviceCharge: 'APPLY' })).ticket);
    expect(await left(t)).toEqual({ revenue: 34_000, money: 44_000 });
    t = await refund(t);
    expect(await left(t)).toEqual({ revenue: 0, money: 0 });
    const rows = await items(t, 1);
    expect(rows.filter((r) => r.excluded)).toEqual([{ name: 'Şişe depozitosu', q: 1, total: 10_000, excluded: true }]);
    // Adet bir kez sayılır.
    expect(rows.reduce((a, r) => a + r.q, 0)).toBe(2);
    await policy('NONE', 0);
  });

  it('ücretli seçeneği olan ciro dışı ürün seçeneğiyle birlikte ciro dışıdır; işaret satıştan okunur', async () => {
    const group = (await api().post('/pos/option-groups').send({ ...biz(), name: 'Kapak', minSelect: 0, maxSelect: 1, options: [{ name: 'Metal kapak', priceDelta: 2_500 }] }).expect(201)).body;
    const jar = await item({ name: 'Kavanoz depozitosu', price: 5_000, menuCategoryId: excluded });
    await api().put(`/pos/menu/items/${jar}/option-groups`).send({ groupIds: [group.id] }).expect(200);
    const optionId = (await api().get('/pos/option-groups').query(biz()).expect(200)).body.groups.find((g: any) => g.id === group.id).options[0].id;
    let t = await k.ticketWith(k.M(), [[k.items.cay, 1]], false);
    t = (await cmd(k.M(), t, { type: 'ADD_ITEM', menuItemId: jar, quantity: 2, options: [{ optionId }] })).ticket;
    t = await pay(t);
    expect(await left(t)).toEqual({ revenue: 2_000, money: 17_000 });
    // Kategori sonradan değişse de iade satışta yazılanı geri alır.
    const normal = (await api().post('/pos/menu/categories').send({ ...biz(), name: 'Mutfak eşyası' }).expect(201)).body.id;
    await api().patch(`/pos/menu/items/${jar}`).send({ menuCategoryId: normal }).expect(200);
    t = await refund(t, [{ lineId: lineOf(t, jar).id, quantity: 1 }]);
    expect(await left(t)).toEqual({ revenue: 2_000, money: 9_500 });
    t = await refund(t);
    expect(await left(t)).toEqual({ revenue: 0, money: 0 });
  });

  it('menünün içindeki ciro dışı bileşen parça parça iadede kuruşu kuruşuna geri alınır', async () => {
    const slot = async (name: string, menuItemId: string) => (await api().post('/pos/set-slots').send({ ...biz(), name, items: [{ menuItemId, isDefault: true }] }).expect(201)).body.id as string;
    const slots = [await slot('Yemek', k.items.kebap), await slot('Şişe', deposit)];
    const set = await item({ name: 'Şişeli menü', price: 10_001, kind: 'SET' });
    await api().put(`/pos/menu/items/${set}/set-slots`).send({ slots: slots.map((slotId) => ({ slotId })) }).expect(200);
    let t = await k.ticketWith(k.M(), [], false);
    t = await pay((await cmd(k.M(), t, { type: 'ADD_ITEM', menuItemId: set, quantity: 3, components: [{ slotId: slots[0], menuItemId: k.items.kebap }, { slotId: slots[1], menuItemId: deposit }] })).ticket);
    const sold = await left(t);
    expect(sold.money).toBe(30_003);
    expect(sold.revenue).toBeGreaterThan(20_000);
    expect(sold.revenue).toBeLessThan(25_000);
    t = await refund(t, [{ lineId: lineOf(t, set).id, quantity: 1 }]);
    const after = await left(t);
    expect(after.money).toBe(20_002);
    expect(Math.abs(after.revenue - (sold.revenue * 2) / 3)).toBeLessThanOrEqual(1);
    const rows = await items(t, 1);
    expect(rows.map((r) => r.excluded)).toEqual([false, true]);
    // Menü bileşenlerine ayrılır: her bileşenin adedi kendi satırındadır.
    expect(rows.map((r) => [r.name, r.q])).toEqual([['Kebap', 1], ['Şişe depozitosu', 1]]);
    t = await refund(t, [{ lineId: lineOf(t, set).id, quantity: 1 }]);
    t = await refund(t);
    expect(await left(t)).toEqual({ revenue: 0, money: 0 });
  });
});
