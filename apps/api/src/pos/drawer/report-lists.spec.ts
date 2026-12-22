import type { Prisma } from '@prisma/client';
import { optionNote } from '../mirror';
import { courierList, productList, reportLists, type OptionLine, type RefundDoc } from './report-lists';
import type { report } from './report';

type Rows = Awaited<ReturnType<typeof report>>['rows'];
const at = new Date('2026-12-21T09:00:00Z');
const day = { from: new Date('2026-12-21T03:00:00Z'), to: new Date('2026-12-22T03:00:00Z') };
const period = { ...day, day: '2026-12-21', site: { id: 'sube', businessId: 'isletme', tz: 'Europe/Istanbul' } };

const item = (name: string, quantity: number, total: number, extra: object = {}) =>
  ({ name, productKey: name.toLowerCase(), category: 'Kahve', quantity, total, note: null, treat: false, ...extra });
const receipt = (id: string, items: { total: number }[], extra: object = {}) => ({
  id: 'satis-' + id, externalId: id, type: 'SALE', soldAt: at, serviceCharge: 0, nonRevenueTotal: 0,
  total: items.reduce((a, i) => a + i.total, 0), items, ...extra,
});
const back = (id: string, items: { total: number }[], extra: object = {}) => receipt(id, items, { type: 'RETURN', externalId: id + ':refund:1', id: 'iade-' + id, ...extra });
const option = (ticketId: string, name: string, quantity: number, extra: Partial<OptionLine> = {}): OptionLine => ({
  ticketId, name, quantity, kind: 'OPTION', groupName: 'Süt', productKey: 'sec:' + name.toLowerCase(), asSaleLine: true,
  parentId: 'ust-' + ticketId, parentName: 'Latte', parentKey: 'latte', parentCategory: 'Kahve', ...extra,
});
const optionItem = (name: string, quantity: number, total: number, parent = 'Latte') =>
  item(name, quantity, total, { productKey: 'sec:' + name.toLowerCase(), note: optionNote(parent) });
const list = (rows: unknown[], options: OptionLine[] = [], docs: RefundDoc[] = [], units: [string, string][] = []) =>
  productList(rows as Rows, options, docs, new Map(units));
const doc = (id: string, lines: RefundDoc['lines']): RefundDoc => ({ saleId: 'iade-' + id, lines });

describe('ürün satış listesi', () => {
  it('ücretli seçeneği üründe toplar, altında sayar, ayrı ürün yapmaz ve ikramı ayrı yazar', () => {
    const result = list([
      receipt('a', [item('Latte', 3, 27000), optionItem('Yulaf', 3, 3000), item('Çay', 2, 3500, { category: null })]),
      receipt('b', [item('Latte', 1, 0, { treat: true })]),
    ], [option('a', 'Yulaf', 3)]);
    expect(result).toMatchObject({ pieces: 6, kg: 0, reconcile: { items: 33500, returned: 0, service: 0, nonRevenue: 0, revenue: 33500, difference: 0 } });
    expect(result.categories.map(c => [c.name, c.pieces, c.total, c.net])).toEqual([['Kahve', 4, 30000, 30000], ['Kategorisiz', 2, 3500, 3500]]);
    expect(result.categories[0].products).toEqual([{ name: 'Latte', unit: 'PIECE', quantity: 4, treatQuantity: 1, total: 30000,
      returnedQuantity: 0, returnedTotal: 0, net: 30000, options: [{ group: 'Süt', name: 'Yulaf', quantity: 3, total: 3000 }] }]);
  });

  it('elle yazılmış seçenek notu ürünü seçeneğe çevirmez, bir seçenek satırı tek kalemi karşılar', () => {
    const note = optionNote('Latte');
    const alone = list([receipt('a', [item('Latte', 1, 9000), item('Çay', 1, 2000, { note })])]);
    expect(alone.categories[0].products.map(p => p.name)).toEqual(['Latte', 'Çay']);
    const twice = list([receipt('a', [item('Latte', 1, 9000), item('Shot', 1, 900, { note, productKey: 'shot' }), item('Shot', 5, 4500, { note, productKey: 'shot' })])],
      [option('a', 'Shot', 1, { productKey: 'shot' })]);
    expect(twice.categories[0].products.map(p => [p.name, p.quantity, p.total])).toEqual([['Latte', 1, 9900], ['Shot', 5, 4500]]);
    expect(twice.reconcile.difference).toBe(0);
  });

  it('300 karakterde kesilen seçenek notunu tanır', () => {
    const name = 'Uzun '.repeat(70).trim();
    const result = list([receipt('a', [item(name, 1, 9000), item('Shot', 1, 900, { productKey: 'shot', note: optionNote(name).slice(0, 300) })])],
      [option('a', 'Shot', 1, { productKey: 'shot', parentName: name, parentKey: name.toLowerCase() })]);
    expect(result.categories[0].products).toHaveLength(1);
    expect(result.categories[0].products[0].total).toBe(9900);
  });

  it('ücretsiz seçenek ve porsiyon adetle görünür, boylar tek üründe toplanır', () => {
    const big = { parentName: 'Latte (Büyük)' };
    const result = list([
      receipt('a', [item('Latte (Büyük)', 2, 21000, { productKey: 'latte' })]),
      receipt('b', [item('Latte (Küçük)', 1, 8000, { productKey: 'latte' })]),
    ], [
      option('a', 'Büyük', 2, { ...big, kind: 'PORTION', groupName: 'Boy', asSaleLine: false }),
      option('a', 'Tarçın', 2, { ...big, groupName: null, asSaleLine: false }),
      option('b', 'Küçük', 1, { parentName: 'Latte (Küçük)', kind: 'PORTION', groupName: 'Boy', asSaleLine: false }),
      option('yok', 'Tarçın', 9, { asSaleLine: false }),
    ]);
    expect(result.categories[0].products).toEqual([expect.objectContaining({ name: 'Latte', quantity: 3, total: 29000, options: [
      { group: 'Boy', name: 'Büyük', quantity: 2, total: 0 }, { group: null, name: 'Tarçın', quantity: 2, total: 0 }, { group: 'Boy', name: 'Küçük', quantity: 1, total: 0 },
    ] })]);
  });

  it('stoğa alınmayan iadenin gerçek adedi belgeden, belge yoksa kalemden okunur', () => {
    const sale = receipt('a', [item('Çay', 5, 10000)]);
    const rows = [sale, back('a', [item('Çay', 0, 6000)])];
    const line = { productKey: 'çay', name: 'Çay', quantity: 3, amount: 6000 };
    expect(list(rows, [], [doc('a', [line])]).categories[0].products[0]).toMatchObject({ quantity: 5, returnedQuantity: 3, returnedTotal: 6000, net: 4000 });
    expect(list([sale, back('a', [item('Çay', 2, 4000)])]).categories[0].products[0]).toMatchObject({ returnedQuantity: 2, net: 6000 });
  });

  it('dünkü fişin iadesi, menü iadesi, servis payı ve ciro dışı kalem ciroya bağlanır', () => {
    const result = list([
      receipt('a', [item('Depozito', 1, 500, { category: 'Depozito' }), item('Çay', 1, 2000)], { total: 2750, serviceCharge: 250, nonRevenueTotal: 500 }),
      back('dun', [item('Öğle menüsü', 1, 11000, { category: 'Menü' })]),
      back('a', [item('Çay', 1, 2250)]),
    ]);
    expect(result.categories.at(-1)).toMatchObject({ name: 'Menü', net: -11000, products: [{ name: 'Öğle menüsü', quantity: 0, returnedQuantity: 1, net: -11000, options: [] }] });
    expect(result.reconcile).toEqual({ items: 2500, returned: 13250, service: 250, nonRevenue: 500, revenue: -11000, difference: 0 });
  });

  it('bozuk fişin farkını gizlemez, para sınırını aşan toplamı reddeder', () => {
    expect(list([receipt('a', [item('Çay', 1, 2000)], { total: 2300 })]).reconcile).toMatchObject({ items: 2000, revenue: 2300, difference: 300 });
    expect(() => list([receipt('a', [item('Çay', 1, 2_000_000_000), item('Kahve', 1, 2_000_000_000)])])).toThrow('Tutar sınırı');
  });

  it('kg, gece ve adet ayrı toplanır, eşit tutar ada göre sıralanır, taşınan kategori ayrı kalır', () => {
    const result = list([
      receipt('a', [item('Kayısı', 0.125, 1000), item('Kayısı', 1.125, 9000), item('Oda', 2, 10000), item('Çay', 1, 500), item('Bal', 1, 500)]),
      receipt('b', [item('Çay', 1, 500, { category: 'Sıcak' })]),
    ], [], [], [['kayısı', 'KG'], ['oda', 'LODGING']]);
    expect(result).toMatchObject({ pieces: 5, kg: 1.25 });
    expect(result.categories.map(c => [c.name, c.pieces, c.kg])).toEqual([['Kahve', 4, 1.25], ['Sıcak', 1, 0]]);
    expect(result.categories[0].products.map(p => [p.name, p.unit])).toEqual([['Kayısı', 'KG'], ['Oda', 'LODGING'], ['Bal', 'PIECE'], ['Çay', 'PIECE']]);
  });

  it('aynı ürünün iki kategorideki iadesi belgeyle tutarına göre eşleşir', () => {
    const refund = (quantity: number, amount: number) => ({ name: 'Çay', productKey: 'çay', quantity, amount });
    const { categories } = list([back('a', [item('Çay', 0, 100), item('Çay', 0, 300, { category: 'Sıcak' })])], [], [doc('a', [refund(3, 300), refund(1, 100)])]);
    expect(categories.map(c => [c.name, c.products[0].returnedQuantity, c.returnedTotal])).toEqual([['Kahve', 1, 100], ['Sıcak', 3, 300]]);
  });

  it('satış yoksa liste boştur; ad değişmişse son satışın adı görünür', () => {
    expect(list([])).toEqual({ pieces: 0, kg: 0, categories: [], reconcile: { items: 0, returned: 0, service: 0, nonRevenue: 0, revenue: 0, difference: 0 } });
    const renamed = list([receipt('b', [item('Yeni çay', 1, 1, { productKey: 'çay' })], { soldAt: new Date(+at + 1000) }), receipt('a', [item('Çay', 1, 1)])]);
    expect(renamed.categories[0].products.map(p => p.name)).toEqual(['Yeni çay']);
  });
});

describe('kurye özeti', () => {
  const minutes = (n: number) => ({ createdAt: at, completedAt: new Date(+at + n * 60000) });
  const row = (total: number, paymentChannel: string, extra: object = {}) =>
    ({ status: 'DELIVERED', courier: 'OWN', paymentChannel, total, membershipId: null, name: null, shiftAt: null, ...minutes(30), ...extra });
  const shift = (membershipId: string, name: string, cash = 0, closedAt: Date | null = null) => ({ membershipId, name, cash, closedAt, createdAt: at });
  const load = (deliveries: unknown[], shifts: unknown[], returned: unknown[] = []) => {
    const calls = { deliveries: jest.fn(async (_: Prisma.Sql) => deliveries), shifts: jest.fn(async (_: any) => shifts), returned: jest.fn(async (_: Prisma.Sql) => returned) };
    const $queryRaw = (sql: Prisma.Sql) => sql.text.includes('FROM pos_deliveries') ? calls.deliveries(sql) : calls.returned(sql);
    return { calls, tx: { posCourierShift: { findMany: calls.shifts }, $queryRaw } as never };
  };
  const by = (s: ReturnType<typeof shift>) => ({ membershipId: s.membershipId, name: s.name, shiftAt: s.createdAt });
  const ece = shift('uye-1', 'Ece', 700);
  const other = shift('uye-2', 'Ece', 400, at);

  it('nakit, kart ve çevrimiçi toplamı tutar, aynı adlı kuryeler ayrı kalır, üyelik kimliği çıkmaz', async () => {
    const { tx, calls } = load([
      row(500, 'CASH', by(ece)), row(300, 'CARD', { ...by(ece), ...minutes(41) }), row(200, 'ONLINE', by(other)),
      row(900, 'ONLINE', { courier: 'MAXIJETT' }), row(100, 'ONLINE', { courier: 'PLATFORM' }), row(50, 'CASH'),
      row(70, 'CASH', { ...by(ece), status: 'FAILED' }), row(80, 'CASH', { ...by(ece), status: 'HANDOVER' }),
    ], [ece, other], [{ total: 150, shiftId: 's', membershipId: 'uye-1', name: 'Ece', shiftAt: at, courier: 'OWN' }]);
    const result = await courierList(tx, period as never, {});
    expect(result.rows.map(r => [r.kind, r.index])).toEqual([['MEMBER', 1], ['MEMBER', 2], ['CARRIER', 3], ['PLATFORM', 4], ['UNASSIGNED', 5]]);
    expect(result.rows[0]).toEqual({ kind: 'MEMBER', index: 1, name: 'Ece · 1', delivered: 2, total: 800, cash: 500, card: 300, online: 0, returnedTotal: 150,
      failed: 1, active: 1, averageMinutes: 36, cashOnHand: 700, cashHandedOver: 0 });
    expect(result.rows[1]).toMatchObject({ name: 'Ece · 2', cashOnHand: 0, cashHandedOver: 400 });
    expect(result.rows[2]).toMatchObject({ name: 'MaxiJett', total: 900, cashOnHand: null, cashHandedOver: null });
    expect(result.rows.slice(3).map(r => r.name)).toEqual(['Platform kuryesi', 'Kurye seçilmemiş']);
    for (const r of [...result.rows, result.totals]) expect(r.cash + r.card + r.online).toBe(r.total);
    expect(result.totals).toEqual({ delivered: 6, total: 2050, cash: 550, card: 300, online: 1200, returnedTotal: 150, failed: 1, active: 1, cashOnHand: 700, cashHandedOver: 400 });
    expect(JSON.stringify(result)).not.toContain('uye-');
    const sql = calls.deliveries.mock.calls[0][0];
    expect(sql.text).toMatch(/WHERE d.branch_id = \$1::uuid AND d.courier <> 'PICKUP'/);
    expect(sql.values).toEqual(['sube', day.from, day.to, day.from, day.to, 'CALLED', 'HANDOVER', 'ARRIVED']);
  });

  it('terminal süzgecinde nakit devri boş kalır, kişi süzgeci yalnız o kuryeyi sorar', async () => {
    const one = load([row(500, 'CASH', by(ece))], [ece]);
    const result = await courierList(one.tx, period as never, { terminalId: 'kasa' });
    expect(result.rows[0]).toMatchObject({ cash: 500, cashOnHand: null, cashHandedOver: null });
    expect(result.totals).toMatchObject({ cashOnHand: null, cashHandedOver: null });
    const mine = load([], []);
    expect((await courierList(mine.tx, period as never, { memberId: 'uye-1' })).rows).toEqual([]);
    expect(one.calls.deliveries.mock.calls[0][0].text).toMatch(/AND t.terminal_id = \$9::uuid/);
    expect(one.calls.deliveries.mock.calls[0][0].values.at(-1)).toBe('kasa');
    expect(mine.calls.deliveries.mock.calls[0][0].text).toMatch(/AND c.membership_id = \$9::uuid/);
    expect(mine.calls.deliveries.mock.calls[0][0].values.at(-1)).toBe('uye-1');
    expect(mine.calls.shifts.mock.calls[0][0].where).toMatchObject({ membershipId: 'uye-1' });
  });

  it('açık kurye vardiyası teslimat olmadan görünür, boş kapanmış vardiya görünmez', async () => {
    const { tx } = load([], [shift('uye-1', 'Ece'), shift('uye-2', 'Can', 0, at)]);
    const { rows } = await courierList(tx, period as never, {});
    expect(rows).toEqual([expect.objectContaining({ name: 'Ece', delivered: 0, averageMinutes: null, cashOnHand: 0 })]);
  });
});

it('oturum verilince iki liste de o kasa oturumunun aralığına iner', async () => {
  const session = { openedAt: new Date(+at + 1000), closedAt: new Date(+at + 5000) };
  const query = jest.fn(async (_: Prisma.Sql) => []);
  const findFirst = jest.fn(async (_: any): Promise<typeof session | null> => session);
  const tx = { posDrawerSession: { findFirst }, posCourierShift: { findMany: async () => [] },
    posMenuItem: { findMany: async () => [] }, $queryRaw: query } as never;
  const rows = [receipt('a', [item('Çay', 1, 2000)]), receipt('b', [item('Çay', 1, 2000)], { soldAt: new Date(+at + 2000) })] as unknown as Rows;
  const all = await reportLists(tx, period as never, rows, {});
  expect(all.products.pieces).toBe(2);
  expect(findFirst).not.toHaveBeenCalled();
  query.mockClear();
  const one = await reportLists(tx, period as never, rows, { sessionId: 'oturum' });
  expect(one.products).toMatchObject({ pieces: 1, reconcile: { revenue: 2000, difference: 0 } });
  expect(findFirst.mock.calls[0][0].where).toEqual({ id: 'oturum', branchId: 'sube' });
  // Seçenek, iade belgesi, teslimat ve kurye iadesi sorgularının hepsi oturum aralığını kullanır.
  expect(query.mock.calls).toHaveLength(4);
  for (const [sql] of query.mock.calls) {
    const dates = (sql.values as unknown[]).filter(v => v instanceof Date);
    expect(new Set(dates.map(Number))).toEqual(new Set([+session.openedAt, +session.closedAt]));
  }
  findFirst.mockResolvedValueOnce(null);
  await expect(reportLists(tx, period as never, rows, { sessionId: 'yabancı' })).rejects.toThrow('Kasa kaydı bulunamadı.');
});
