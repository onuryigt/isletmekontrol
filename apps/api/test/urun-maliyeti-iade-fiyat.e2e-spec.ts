/**
 * Ürün maliyetinin zor yerleri: set menü ve seçenek iadesi kasadan yapılınca
 * satışta yazılanın tamamı geri alınır; iptal edilen ve geriye tarihli alış
 * fiyatı eski günlerin maliyetini bozmaz; maliyeti bilinmeyen ikram 0 yazmaz.
 */
import request from 'supertest';

import { SignedUp } from './helpers';
import { istDay, pos5Setup, Pos5 } from './pos5-kit';

jest.setTimeout(180_000);

type Q = Record<string, string>;

describe('ürün maliyeti: iade ve fiyat geçmişi', () => {
  let k: Pos5;
  let A: SignedUp;
  let unit: Record<string, string>;
  let depo: string;
  const push: Record<string, string> = {};
  const api = () => k.kit.api(A);
  const cmd = (...a: Parameters<Pos5['kit']['cmd']>) => k.kit.cmd(...a);
  const get = async (slug: string, q: Q) => (await api().get(`/sales-reports/${slug}`).query(q).expect(200)).body;
  const report = (q: Q) => get('sell-counts', { cost: 'yes', ...q });
  const row = (r: any, label: string) => r.rows.find((x: any) => x.label === label);
  const make = async (path: string, body: object, businessId = A.businessId) => (await api().post(path).send({ businessId, ...body }).expect(201)).body.id as string;
  const line = (productId: string, quantity = 1) => ({ productId, quantity, unitId: unit.adet });
  const recipe = (productKey: string, name: string, lines: object[], groups: object[] = [], businessId = A.businessId) => make('/stock/recipes', { kind: 'MENU', productKey, name, lines, groups }, businessId);
  const price = (productId: string, effectiveDate: string, unitCost: number) => api().post(`/stock/products/${productId}/costs`).send({ unitId: unit.adet, unitCost, effectiveDate }).expect(201);
  const categories = new Map<string, string>();
  async function card(name: string, extra: object = {}, businessId = A.businessId) {
    if (!categories.has(businessId)) categories.set(businessId, await make('/stock/categories', { name: 'Hammadde' }, businessId));
    return make('/stock/products', { categoryId: categories.get(businessId), name, unitId: unit.adet, type: 'RAW', ...extra }, businessId);
  }
  /** Başka bir kasadan gelen fişler. */
  async function sell(sales: object[], branchId = A.branchId, businessId = A.businessId) {
    if (!push[branchId]) {
      const src = await make('/sales-sources', { name: `Dış kasa ${branchId.slice(0, 4)}`, kind: 'API' }, businessId);
      push[branchId] = (await api().post(`/sales-sources/${src}/keys`).send({ branchId, name: 'Kasa' }).expect(201)).body.key;
    }
    const r = await request(k.app.getHttpServer()).post('/integrations/sales').set('Authorization', `Bearer ${push[branchId]}`).send({ sales }).expect(200);
    expect(r.body.rejected ?? r.body.errors ?? []).toHaveLength(0);
  }
  let n = 0;
  const sale = (day: string, name: string, extra: object = {}, itemExtra: object = {}) =>
    ({ externalId: `f${++n}`, soldAt: `${day}T12:00:00+03:00`, total: 110, items: [{ name, quantity: 1, unitPrice: 110, taxRate: 10, category: 'Deneme', ...itemExtra }], ...extra });
  const keyOf = async (name: string, businessId = A.businessId) =>
    (await k.db.query(`SELECT DISTINCT i.product_key FROM sale_items i JOIN sales s ON s.id = i.sale_id WHERE s.business_id = $1 AND i.name = $2`, [businessId, name])).rows[0].product_key as string;
  const costOf = async (label: string, day: string) => row(await report({ from: day, to: day, businessId: A.businessId }), label)?.cost;

  beforeAll(async () => {
    k = await pos5Setup('İadeli Maliyet', ['SALES', 'STOCK']);
    A = k.A;
    unit = Object.fromEntries((await api().get('/stock/units').expect(200)).body.items.map((u: any) => [u.abbreviation, u.id]));
    depo = (await api().get('/stock/warehouses').expect(200)).body.items.find((w: any) => w.branchId === A.branchId && w.isSales).id;
  });
  afterAll(async () => k?.close());

  describe('kasadan iade', () => {
    let set: string;
    let slots: string[];
    let oat: string;
    const cards: Record<string, string> = {};
    const today = () => ({ from: istDay(1), to: istDay(0), businessId: A.businessId });
    const level = async (name: string) => Number((await k.db.query(`SELECT quantity FROM stock_levels WHERE warehouse_id = $1 AND product_id = $2`, [depo, cards[name]])).rows[0]?.quantity ?? 0);
    const levels = async () => Object.fromEntries(await Promise.all(Object.keys(cards).map(async (c) => [c, await level(c)])));
    const pay = async (t: any) => (await cmd(k.M(), t, { type: 'PAY', paymentMethodId: k.methods.cash.id })).ticket;
    const refund = async (t: any, extra: object = {}) => (await cmd(k.M(), t, { type: 'REFUND', reason: 'Ürün hatalı', ...extra })).ticket;
    const addSet = async (t: any, quantity: number) =>
      (await cmd(k.M(), t, { type: 'ADD_ITEM', menuItemId: set, quantity, components: [{ slotId: slots[0], menuItemId: k.items.kebap }, { slotId: slots[1], menuItemId: k.items.cay, options: [{ optionId: oat }] }] })).ticket;
    const returned = async (t: any, seq: number) =>
      (await k.db.query(`SELECT i.name, i.quantity::float8 AS q, i.total, i.in_bundle AS bundle, i.note FROM sale_items i JOIN sales s ON s.id = i.sale_id WHERE s.external_id = $1 ORDER BY i.total DESC, i.name`, [`${t.id}:refund:${seq}`])).rows;
    const listed = async (name: string) => {
      const { products } = (await k.M().get('/pos/reports/x?scope=branch').expect(200)).body;
      expect(products.reconcile.difference).toBe(0);
      return products.categories.flatMap((c: any) => c.products).find((p: any) => p.name === name);
    };

    beforeAll(async () => {
      for (const [name, cost] of [['Et', 7_000], ['Çay yaprağı', 500], ['İnek sütü', 500], ['Yulaf sütü', 700]] as const) {
        cards[name] = await card(name);
        await price(cards[name], istDay(5), cost);
      }
      await api().put('/stock/sale-deduction/settings').send({ businessId: A.businessId, saleDeduction: true, allowNegative: true, restockReturns: true }).expect(200);
      const group = await make('/pos/option-groups', { name: 'Süt', minSelect: 0, maxSelect: 1, options: [{ name: 'Yulaf', priceDelta: 2_400 }] });
      oat = (await api().get('/pos/option-groups').query({ businessId: A.businessId }).expect(200)).body.groups.find((g: any) => g.id === group).options[0].id;
      await api().put(`/pos/menu/items/${k.items.cay}/option-groups`).send({ groupIds: [group] }).expect(200);
      slots = [await make('/pos/set-slots', { name: 'Yemek', items: [{ menuItemId: k.items.kebap, isDefault: true }] }), await make('/pos/set-slots', { name: 'İçecek', items: [{ menuItemId: k.items.cay, isDefault: true }] })];
      set = await make('/pos/menu/items', { name: 'Öğle menüsü', price: 23_800, taxRateBp: 1000, kind: 'SET' });
      await api().put(`/pos/menu/items/${set}/set-slots`).send({ slots: slots.map((slotId) => ({ slotId })) }).expect(200);
      // Seçeneğin satış anahtarı açık bir adisyondan okunur; adisyon iptal edilir.
      const t = await addSet(await k.ticketWith(k.M(), [], false), 1);
      const keys = Object.fromEntries((await k.db.query(`SELECT name, product_key FROM pos_ticket_lines WHERE ticket_id = $1`, [t.id])).rows.map((r) => [r.name, r.product_key]));
      await cmd(k.M(), t, { type: 'CANCEL_TICKET', reason: 'Müşteri ayrıldı' });
      await recipe(keys.Kebap, 'Kebap', [line(cards.Et)]);
      await recipe(keys['Çay'], 'Çay', [line(cards['Çay yaprağı'])], [{ name: 'Süt', required: true, options: [{ name: 'İnek', isDefault: true, lines: [line(cards['İnek sütü'])] }, { name: 'Yulaf', saleKey: keys.Yulaf, lines: [line(cards['Yulaf sütü'])] }] }]);
    });

    it('set menünün iadesi bileşen ve seçenek satırlarıyla yazılır; maliyet, kâr ve stok sıfıra döner', async () => {
      const before = await levels();
      let t = await pay(await addSet(await k.ticketWith(k.M(), [], false), 2));
      const sold = await report(today());
      // 2 × (7000 + 500 + 700)
      expect(sold.totals).toMatchObject({ revenue: 52_400, cost: 16_400, coverage: '3/3' });
      const id = t.lines.find((l: any) => l.menuItemId === set).id;

      t = await refund(t, { lines: [{ lineId: id, quantity: 1 }] });
      const rows = await returned(t, 1);
      expect(rows.map((r) => [r.name, r.q, r.bundle]).sort()).toEqual([['Kebap', 1, true], ['Yulaf', 1, true], ['Çay', 1, true]].sort());
      expect(rows.reduce((a, r) => a + r.total, 0)).toBe(26_200);
      const half = await report(today());
      expect(half.totals).toMatchObject({ revenue: 26_200, cost: 8_200, coverage: '6/6' });
      expect(half.totals.grossProfit).toBe(half.totals.costBase - 8_200);
      expect(half.costInfo).toMatchObject({ uncoveredRevenue: 0, missingCount: 0 });
      expect(row(half, 'Öğle menüsü')).toBeUndefined();
      expect(await levels()).toEqual(Object.fromEntries(Object.entries(before).map(([c, q]) => [c, c === 'İnek sütü' ? q : (q as number) - 1])));

      t = await refund(t);
      const none = await report(today());
      expect(none.totals).toMatchObject({ revenue: 0, cost: 0, margin: null });
      // İki parçada KDV ayrı ayrı yuvarlanır: satır başına en çok bir kuruş kalır.
      expect(Math.abs(none.totals.grossProfit)).toBeLessThanOrEqual(3);
      for (const name of ['Kebap', 'Çay', 'Yulaf']) expect(row(none, name)).toMatchObject({ quantity: 0, bundleQty: 0, revenue: 0, cost: 0 });
      expect(await levels()).toEqual(before);

      // Bir kerede yapılan tam iadede hiç fark kalmaz.
      await refund(await pay(await addSet(await k.ticketWith(k.M(), [], false), 2)));
      expect((await report(today())).totals).toMatchObject({ revenue: 0, cost: 0, base: none.totals.base, costBase: none.totals.costBase, grossProfit: none.totals.grossProfit });
      expect(await levels()).toEqual(before);
    });

    it('kasanın ürün listesinde bileşen kendi satırında, seçenek üst ürününde iade edilir; stoğa alınmayan iadede gerçek adet yazar', async () => {
      const t0 = { kebap: await listed('Kebap'), cay: await listed('Çay') };
      expect(t0.kebap).toMatchObject({ quantity: 4, returnedQuantity: 4, net: 0 });
      expect(t0.cay).toMatchObject({ quantity: 4, returnedQuantity: 4, net: 0 });
      expect(await listed('Yulaf')).toBeUndefined();
      expect(await listed('Öğle menüsü')).toBeUndefined();

      const before = await levels();
      const start = (await report(today())).totals;
      let t = await pay(await addSet(await k.ticketWith(k.M(), [], false), 1));
      const spent = await levels();
      t = await refund(t, { restock: false });
      expect((await returned(t, 1)).map((r) => r.q)).toEqual([0, 0, 0]);
      expect((await returned(t, 1)).every((r) => r.note.includes('1 adet, stoğa alınmadı'))).toBe(true);
      expect(await listed('Kebap')).toMatchObject({ quantity: 5, returnedQuantity: 5, net: 0 });
      expect(await listed('Çay')).toMatchObject({ quantity: 5, returnedQuantity: 5, net: 0 });
      // Malzeme harcanmıştır: stok ve maliyet geri gelmez, gelir sıfırdır.
      expect(await levels()).toEqual(spent);
      expect(spent.Et).toBe(before.Et - 1);
      expect((await report(today())).totals).toMatchObject({ revenue: 0, cost: start.cost + 8_200, grossProfit: start.grossProfit - 8_200 });
    });

    it('ücretli seçenekli ürünün iadesi varsayılan seçeneği değil satılan seçeneği geri alır', async () => {
      const before = await levels();
      const start = await report(today());
      let t = await k.ticketWith(k.M(), [], false);
      t = await pay((await cmd(k.M(), t, { type: 'ADD_ITEM', menuItemId: k.items.cay, quantity: 3, options: [{ optionId: oat }] })).ticket);
      expect((await report(today())).totals.cost - start.totals.cost).toBe(3 * 1_200);
      t = await refund(t, { lines: [{ lineId: t.lines.find((l: any) => l.menuItemId === k.items.cay).id, quantity: 1 }] });
      expect((await returned(t, 1)).map((r) => [r.name, r.q, r.total, r.bundle])).toEqual([['Yulaf', 1, 2_400, false], ['Çay', 1, 2_000, false]]);
      expect((await report(today())).totals.cost - start.totals.cost).toBe(2 * 1_200);
      const left = await levels();
      expect([left['Yulaf sütü'], left['İnek sütü']]).toEqual([before['Yulaf sütü'] - 2, before['İnek sütü']]);
      t = await refund(t);
      const end = await report(today());
      expect([end.totals.cost, end.totals.costBase, end.totals.grossProfit]).toEqual([start.totals.cost, start.totals.costBase, start.totals.grossProfit]);
      expect(await levels()).toEqual(before);
      expect(await listed('Çay')).toMatchObject({ quantity: 8, returnedQuantity: 8, net: 0 });
    });

    // Paylar her parçada baştan bölünürse birkaç kuruş bir bileşende eksi, ötekinde artı kalır.
    it.each([[4, 17, false], [3, 5, false], [5, 23, false], [4, 17, true]])('%i indirimli menü (%i kuruş) tek tek iade edilince her bileşenin cirosu ayrı ayrı sıfırlanır (araya başka kalem: %s)', async (quantity, discount, mixed) => {
      let t = await addSet(await k.ticketWith(k.M(), [], false), quantity);
      if (mixed) t = (await cmd(k.M(), t, { type: 'ADD_ITEM', menuItemId: k.items.cay, quantity: 3, options: [{ optionId: oat }] })).ticket;
      t = await pay((await cmd(k.M(), t, { type: 'DISCOUNT', discountType: 'AMOUNT', discountValue: discount, reason: 'Sadık müşteri' })).ticket);
      const paid = t.total;
      const menu = t.lines.find((l: any) => l.menuItemId === set).id;
      const tea = t.lines.find((l: any) => l.menuItemId === k.items.cay && !l.parentLineId)?.id;
      for (let i = 1; i < quantity; i++) {
        t = await refund(t, { lines: [{ lineId: menu, quantity: 1 }, ...(mixed && i === 2 ? [{ lineId: tea, quantity: 1 }] : [])] });
        expect((await returned(t, i)).every((r) => r.total >= 0)).toBe(true);
      }
      t = await refund(t);
      const rows = (await k.db.query(
        `SELECT i.product_key, i.in_bundle, sum(CASE WHEN s.type = 'RETURN' THEN -i.total ELSE i.total END)::int AS net, sum(CASE WHEN s.type = 'RETURN' THEN i.total ELSE 0 END)::int AS back
           FROM sale_items i JOIN sales s ON s.id = i.sale_id WHERE s.external_id = $1 OR s.external_id LIKE $1 || ':refund:%' GROUP BY 1, 2`, [t.id])).rows;
      expect(rows.length).toBe(mixed ? 5 : 3);
      expect(rows.map((r) => r.net)).toEqual(rows.map(() => 0));
      expect(rows.reduce((a, r) => a + r.back, 0)).toBe(paid);
    });

    it('ciro dışı kalemin reçetesi olsa da maliyete girmez', async () => {
      const start = (await report(today())).totals;
      const menuCategoryId = await make('/pos/menu/categories', { name: 'Depozito', kind: 'EXCLUDED' });
      const deposit = await make('/pos/menu/items', { name: 'Şişe depozitosu', price: 1_000, taxRateBp: 1000, menuCategoryId });
      const key = (await k.db.query(`SELECT product_key FROM pos_menu_items WHERE id = $1`, [deposit])).rows[0].product_key;
      await recipe(key, 'Şişe depozitosu', [line(cards.Et)]);
      await pay(await k.ticketWith(k.M(), [[deposit, 1]]));
      const r = await report(today());
      expect([r.totals.cost, r.totals.coverage]).toEqual([start.cost, start.coverage]);
      expect(row(r, 'Şişe depozitosu')).toMatchObject({ cost: null, _costState: 'EMPTY', coverage: '0/0' });
    });
  });

  describe('fiyat geçmişi', () => {
    const entry = async (productId: string, day: string, unitPrice: number) =>
      (await api().post('/stock/entries').send({ warehouseId: depo, entryDate: day, confirmPriceDeviation: true, lines: [{ productId, quantity: 1, unitId: unit.adet, unitPrice }] }).expect(201)).body.id as string;
    const cancel = (id: string) => api().post(`/stock/entries/${id}/cancel`).send({ reason: 'Yanlış fiyat girildi' }).expect((r) => { if (r.status >= 300) throw new Error(JSON.stringify(r.body)); });
    /** Ürünü verilen günlerde satar ve tek malzemeli reçetesini yazar. */
    const product = async (name: string, days: number[], productId: string) => {
      await sell(days.map((d) => sale(istDay(d), name)));
      await recipe(await keyOf(name), name, [line(productId)]);
    };

    it('iptal edilen alış ne kendinden önceki ne sonraki günlerin fiyatını belirler', async () => {
      const un = await card('Un');
      await product('Ekmek', [40, 35, 25, 15], un);
      const wrong = await entry(un, istDay(38), 10_000);
      await entry(un, istDay(30), 500);
      const late = await entry(un, istDay(20), 9_000);
      expect(await costOf('Ekmek', istDay(35))).toBe(10_000);
      expect(await costOf('Ekmek', istDay(15))).toBe(9_000);
      await cancel(wrong);
      await cancel(late);
      for (const d of [40, 35, 25, 15]) expect([d, await costOf('Ekmek', istDay(d))]).toEqual([d, 500]);
    });

    it('geriye tarihli fiyat yalnız kendi gününden sonrasını değiştirir; daha eski günler kayıtlardan önceki fiyattadır', async () => {
      const su = await card('Şeker');
      // Kayıt tutulmadan önceki fiyat (ör. aktarımdan gelen kart).
      await k.db.query(`UPDATE stock_products SET last_cost = 200 WHERE id = $1`, [su]);
      await product('Reçel', [34, 25, 1], su);
      await price(su, istDay(2), 900);
      expect(await costOf('Reçel', istDay(34))).toBe(200);
      await price(su, istDay(30), 400);
      expect(await costOf('Reçel', istDay(34))).toBe(200);
      expect(await costOf('Reçel', istDay(25))).toBe(400);
      expect(await costOf('Reçel', istDay(1))).toBe(900);

      // Kayıtlardan önce fiyat yoksa eski günler bugünkü son alış fiyatıyladır; geriye tarihli kayıt bunu da değiştirmez.
      const tuz = await card('Tuz');
      await product('Turşu', [34, 25], tuz);
      await price(tuz, istDay(2), 900);
      expect(await costOf('Turşu', istDay(34))).toBe(900);
      await price(tuz, istDay(30), 400);
      expect(await costOf('Turşu', istDay(34))).toBe(900);
      expect(await costOf('Turşu', istDay(25))).toBe(400);
    });

    it('aynı gün iki fiyat girilirse son girilen geçer', async () => {
      const yag = await card('Yağ');
      await product('Börek', [10], yag);
      await price(yag, istDay(12), 300);
      await price(yag, istDay(12), 800);
      expect(await costOf('Börek', istDay(10))).toBe(800);
    });

    it('yarı mamulün içindeki malzeme de satış gününün fiyatıyladır', async () => {
      const sut = await card('Krema sütü');
      await price(sut, istDay(30), 100);
      await price(sut, istDay(5), 700);
      const krema = await card('Krema', { type: 'SEMI' });
      await make('/stock/recipes', { kind: 'SEMI', stockProductId: krema, yieldQuantity: 1, explodeOnSale: true, lines: [line(sut, 2)] });
      await product('Pasta', [20, 3], krema);
      expect(await costOf('Pasta', istDay(20))).toBe(200);
      expect(await costOf('Pasta', istDay(3))).toBe(1_400);
    });

    it('fiyat geçmişi olan kartın stok birimi değişmez; fiyatsız kartınki değişir', async () => {
      const biber = await card('Biber', { unitId: unit.g });
      await api().patch(`/stock/products/${biber}`).send({ unitId: unit.kg }).expect(200);
      await api().post(`/stock/products/${biber}/costs`).send({ unitId: unit.kg, unitCost: 5_000 }).expect(201);
      const refused = (await api().patch(`/stock/products/${biber}`).send({ unitId: unit.g }).expect(409)).body;
      expect(refused.message).toBe('Bu ürünün fiyat geçmişi var; stok birimi artık değiştirilemez. Gösterim birimini değiştirebilir ya da yeni ürün açabilirsiniz.');
      const dry = (await api().post('/stock/products/import').send({ businessId: A.businessId, dryRun: true, rows: [{ name: 'Biber', unit: 'g' }] }).expect(200)).body;
      expect(JSON.stringify(dry.rows)).toContain('Bu ürünün fiyat geçmişi var; stok birimi değiştirilemez.');
    });
  });

  it('maliyeti bilinmeyen ikram ve "Bunun ikramı" 0 değil boştur', async () => {
    const day = istDay(50);
    const q = { from: day, to: day, businessId: A.businessId };
    await sell([sale(day, 'Simit', {}, { category: 'Fırın' }), sale(day, 'Poğaça', { total: 0 }, { category: 'Fırın', treat: true })]);
    const susam = await card('Susam');
    await price(susam, istDay(60), 300);
    await recipe(await keyOf('Simit'), 'Simit', [line(susam)]);
    const treats = await get('treats', q);
    expect(treats.rows).toEqual([expect.objectContaining({ label: 'Poğaça', cost: null, coverage: '0/1' })]);
    expect(treats.totals.cost).toBeNull();
    expect(treats.cards.find((x: any) => x.key === 'cost').value).toBeNull();
    expect(treats.chart.series.map((s: any) => s.name)).toEqual(['Liste değeri']);
    const text = (await api().get('/sales-reports/treats/export').query({ ...q, format: 'csv' }).expect(200)).text.replace(/^\uFEFF/, '').split('\r\n').map((l) => l.split(';'));
    const at = text[0].findIndex((h) => h.startsWith('Reçete maliyeti'));
    expect(text.slice(1, 3).map((l) => l[at])).toEqual(['', '']);
    const byCategory = await report({ ...q, groupBy: 'category' });
    expect(row(byCategory, 'Fırın')).toMatchObject({ cost: 300, treatCost: null, coverage: '1/2' });
    expect(byCategory.totals.treatCost).toBeNull();
    expect(row(await report(q), 'Simit')).toMatchObject({ cost: 300, treatCost: 0 });
    // Maliyeti bilinen ikramla birlikte bilinmeyen boş kalır, bilinen yazar.
    await sell([sale(day, 'Simit', { total: 0 }, { category: 'Fırın', treat: true })]);
    const both = await get('treats', q);
    expect(both.totals).toMatchObject({ cost: 300, coverage: '1/2' });
    expect(both.chart.series.find((s: any) => s.name === 'Reçete maliyeti').values).toEqual(both.rows.map((r: any) => (r.label === 'Simit' ? 300 : null)));
    expect(row(await report({ ...q, groupBy: 'category' }), 'Fırın').treatCost).toBe(300);
  });

  it('iki rapor grubundaki reçetesiz ürün eksik listesinde bir satışlık yazar', async () => {
    const day = istDay(52);
    await sell([sale(day, 'Limonata')]);
    for (const name of ['Soğuklar', 'Ev yapımı']) await api().post('/sales-report-groups').send({ name, items: [{ name: 'Limonata' }] }).expect(201);
    const r = await report({ from: day, to: day, businessId: A.businessId, groupBy: 'group' });
    expect(r.rows.map((x: any) => x.label).sort()).toEqual(['Ev yapımı', 'Soğuklar']);
    expect(r.costInfo).toMatchObject({ missingCount: 1, missing: [{ name: 'Limonata', quantity: 1, revenue: 11_000 }] });
  });

  it('stoğa geri yazma ayarı yalnız kendi işletmesinin iadesinde maliyeti düşürür', async () => {
    const day = istDay(54);
    const other = (await api().post('/businesses').send({ name: 'İkinci işletme' }).expect(201)).body.id as string;
    const branch = (await api().post('/branches').send({ businessId: other, name: 'Moda' }).expect(201)).body.id as string;
    const pair = () => [sale(day, 'Ayran'), sale(day, 'Ayran', { type: 'RETURN' })];
    await sell(pair());
    await sell(pair(), branch, other);
    for (const [businessId, cost] of [[A.businessId, 100], [other, 1_000]] as const) {
      const yogurt = await card('Yoğurt', {}, businessId);
      await price(yogurt, istDay(60), cost);
      await recipe(await keyOf('Ayran', businessId), 'Ayran', [line(yogurt)], [], businessId);
    }
    // İlk işletmede ayar açık (iade maliyeti sıfırlar), ikincisinde kapalı (malzeme harcanmış sayılır).
    const r = await report({ from: day, to: day });
    expect(row(r, 'Ayran')).toMatchObject({ quantity: 0, cost: 1_000, coverage: '4/4' });
    expect(row(await report({ from: day, to: day, businessId: other }), 'Ayran').cost).toBe(1_000);
    expect(row(await report({ from: day, to: day, businessId: A.businessId }), 'Ayran').cost).toBe(0);
  });

  it('ana ürünü fişte olmayan seçenek, birden çok reçetedeyse ilk yazılan reçeteyle hesaplanır', async () => {
    const day = istDay(56);
    await sell([sale(day, 'Vanilya')]);
    const key = await keyOf('Vanilya');
    const surup = await card('Şurup');
    await price(surup, istDay(60), 100);
    const group = (quantity: number) => [{ name: 'Aroma', required: false, options: [{ name: 'Vanilya', saleKey: key, lines: [line(surup, quantity)] }] }];
    const first = await recipe('z-olmayan', 'Sıcak kahve', [line(surup)], group(1));
    await recipe('a-olmayan', 'Soğuk kahve', [line(surup)], group(3));
    expect(await costOf('Vanilya', day)).toBe(100);
    // Reçete sonradan güncellense de (satırı tabloda sona geçer) sonuç aynıdır.
    await k.db.query(`UPDATE stock_recipes SET name = 'Sıcak kahve (yeni)' WHERE id = $1`, [first]);
    expect(await costOf('Vanilya', day)).toBe(100);
  });
});
