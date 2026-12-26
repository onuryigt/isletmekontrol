/**
 * Fire, ek kalem ve ortalama maliyetin sınır durumları: aynı anda kayıt, tekrar
 * gönderilen ve iptal edilen satış, işlem geçmişindeki maliyet, önceki sürümün hareketi.
 */
import request from 'supertest';

import { secretScan, signup, SignedUp } from './helpers';
import { istDay, pos5Setup, Pos5 } from './pos5-kit';

jest.setTimeout(600_000);

describe('fire ve maliyet: sınır durumları', () => {
  let k: Pos5;
  let A: SignedUp;
  let kg: string;
  let category: string;
  let depot: string;
  let pushKey: string;
  let auditor: { token: string };
  const api = (p: { token: string } = A) => k.kit.api(p as SignedUp);
  const make = async (path: string, body: object) => (await api().post(path).send({ businessId: A.businessId, ...body }).expect(201)).body.id as string;
  const card = async (name: string, price = 10_000) => {
    const id = await make('/stock/products', { categoryId: category, name, unitId: kg, type: 'RAW' });
    await api().post('/stock/entries').send({ warehouseId: depot, entryDate: istDay(2), lines: [{ productId: id, quantity: 100, unitId: kg, unitPrice: price }] }).expect(201);
    return id;
  };
  const level = async (id: string) => (await k.db.query('SELECT quantity::float8 AS q FROM stock_levels WHERE warehouse_id = $1 AND product_id = $2', [depot, id])).rows[0].q;
  const push = (sale: object) => request(k.app.getHttpServer()).post('/integrations/sales').set('Authorization', `Bearer ${pushKey}`).send({ sales: [sale] }).expect(200);
  const recipe = async (name: string, lines: object[], extra: object = {}) => (await api().post('/stock/recipes').send({ businessId: A.businessId, kind: 'MENU', name, salePrice: 110_000, lines, ...extra }).expect(201)).body;

  beforeAll(async () => {
    k = await pos5Setup('Denetim Izgara', ['SALES', 'STOCK']);
    A = k.A;
    kg = (await api().get('/stock/units').expect(200)).body.items.find((u: any) => u.abbreviation === 'kg').id;
    category = await make('/stock/categories', { name: 'Hammadde' });
    depot = (await api().get('/stock/warehouses').expect(200)).body.items.find((w: any) => w.isSales).id;
    await api().put('/stock/sale-deduction/settings').send({ businessId: A.businessId, saleDeduction: true, allowNegative: true, restockReturns: true }).expect(200);
    const src = await make('/sales-sources', { name: 'Kasa', kind: 'API' });
    pushKey = (await api().post(`/sales-sources/${src}/keys`).send({ branchId: A.branchId, name: 'Kasa' }).expect(201)).body.key;
    await api().post('/roles').send({ name: 'Geçmiş gören', permissions: [{ permission: 'AUDIT_VIEW', scope: 'ACCOUNT' }] }).expect(201);
    auditor = await k.kit.invite('Geçmiş gören', [{ businessId: A.businessId }], 'Gül Geçmiş');
  });
  afterAll(async () => k?.close());

  it('işlem geçmişi ek kalemlerin tutarını maliyeti göremeyen kişiye göstermez, fire değişimini gösterir', async () => {
    const et = await card('Geçmiş eti');
    const r = await recipe('Geçmiş', [{ productId: et, quantity: 1, unitId: kg }]);
    await api().put(`/stock/recipes/${r.id}`).send({ lines: [{ productId: et, quantity: 1, unitId: kg, wastePercent: 20 }], laborCost: 4_321 }).expect(200);
    const read = async (p?: { token: string }) => JSON.stringify((await api(p).get('/audit-trail').query({ action: 'stock.recipe_saved', entityId: r.id }).expect(200)).body);
    expect(await read()).toContain('43,21');
    const hidden = await read(auditor);
    expect(hidden).toContain('Geçmiş eti firesi %0 → %20');
    expect(secretScan(hidden)).not.toMatch(/43,21|4321|İşçilik/);
  });

  it('aynı reçete aynı anda kaydedilince satırlar çoğalmaz', async () => {
    const et = await card('Yarış eti');
    const r = await recipe('Yarış', [{ productId: et, quantity: 1, unitId: kg }]);
    const codes = await Promise.all(Array.from({ length: 6 }, (_, i) => api().put(`/stock/recipes/${r.id}`).send({ lines: [{ productId: et, quantity: 1, unitId: kg, wastePercent: 10 * i }] }).then((x: any) => x.status)));
    expect(codes).toEqual(Array(6).fill(200));
    expect((await api().get(`/stock/recipes/${r.id}`).expect(200)).body.lines).toHaveLength(1);
  });

  it('aynı seçeneğin malzemesi aynı anda yazılınca satır iki kez oluşmaz', async () => {
    const et = await card('Seçenek eti');
    const group = await make('/pos/option-groups', { name: 'Yarış sosu', options: [{ name: 'Yarış sos' }] });
    await api().put(`/pos/menu/items/${k.items.kebap}/option-groups`).send({ groupIds: [group] }).expect(200);
    const write = (quantity: number) => api().post(`/pos/option-groups/${group}/recipes/apply-all`).send({ productId: et, quantity, unitId: kg }).then((x: any) => x.status);
    expect(await write(1)).toBe(200);
    expect(await Promise.all([2, 3, 4, 5].map(write))).toEqual([200, 200, 200, 200]);
    expect((await api().get(`/pos/option-groups/${group}/recipes`).expect(200)).body.options[0].lines).toHaveLength(1);
  });

  it('tekrar gönderilen satış ikinci kez düşmez; fire değiştikten sonra iptal edilen satış düşen miktarı geri verir', async () => {
    const et = await card('İptal eti');
    const r = await recipe('İptallik', [{ productId: et, quantity: 0.8, unitId: kg, wastePercent: 20 }]);
    const sale = { externalId: 'iptal-1', soldAt: new Date(Date.now() - 60_000).toISOString(), total: 1100, items: [{ name: 'İptallik', quantity: 1, unitPrice: 1100, taxRate: 10, category: 'Izgara' }] };
    await push(sale);
    expect(await level(et)).toBe(99);
    await api().put(`/stock/recipes/${r.id}`).send({ lines: [{ productId: et, quantity: 0.8, unitId: kg, wastePercent: 60 }] }).expect(200);
    await push(sale);
    expect(await level(et)).toBe(99);
    await push({ ...sale, status: 'CANCELLED' });
    expect(await level(et)).toBe(100);
    await push({ ...sale, status: 'CANCELLED' });
    expect(await level(et)).toBe(100);
  });

  it('aynı malzeme iki satırdayken fire değişmediyse geçmişe fire değişimi yazılmaz', async () => {
    const et = await card('Çift eti');
    const l = (quantity: number, extra: object = {}) => ({ productId: et, quantity, unitId: kg, ...extra });
    const r = await recipe('Çift', [l(1), l(2)]);
    await api().put(`/stock/recipes/${r.id}`).send({ lines: [l(3)] }).expect(200);
    const history = (await api().get(`/stock/costs/${r.id}`).expect(200)).body.history.map((h: any) => h.reason);
    expect(history.join('|')).not.toContain('firesi');
  });

  it('başka hesap denemede ve şube süzgecinde bu hesabın kaydını kullanamaz', async () => {
    const et = await card('Komşu eti');
    const r = await recipe('Komşuluk', [{ productId: et, quantity: 1, unitId: kg }]);
    const B = await signup(k.app, 'Komşu Lokanta');
    const other = () => k.kit.api(B, B);
    await other().put('/modules/STOCK').send({ enabled: true }).expect(200);
    const lines = [{ productId: et, quantity: 1, unitId: kg }];
    await other().post('/stock/recipes/preview').send({ businessId: B.businessId, kind: 'MENU', recipeId: r.id, lines }).expect(404);
    await other().post('/stock/recipes/preview').send({ businessId: B.businessId, kind: 'MENU', lines }).expect(400);
    expect([403, 404]).toContain((await other().post('/stock/recipes/preview').send({ businessId: A.businessId, kind: 'MENU', lines })).status);
    await other().get('/stock/costs').query({ businessId: B.businessId, branchId: A.branchId }).expect(404);
  });
});
