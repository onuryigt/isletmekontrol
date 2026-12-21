/**
 * P3 (menü): katalogda toplu ürün işlemleri (taşı, arşivle, arşivden çıkar)
 * ve ürün ayrıntısından günlük satış sınırı.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';

import { createTestApp, signup, SignedUp, testEnv } from './helpers';
import { Person, posKit } from './pos-helpers';

jest.setTimeout(120_000);

describe('P3 katalog toplu işlemleri', () => {
  let app: INestApplication;
  let A: SignedUp;
  let B: SignedUp;
  let db: Client;
  let cashier: Person;
  let deviceToken: string;
  let session: string;
  const kit = posKit(() => app, () => A);
  const { api, invite, pairedTerminal, terminal, login } = kit;
  const menu = async () => (await api(A).get('/pos/menu').query({ businessId: A.businessId }).expect(200)).body;
  const item = async (body: Record<string, unknown>) => (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, price: 1_000, taxRateBp: 1000, ...body }).expect(201)).body;
  const category = async (name: string) => (await api(A).post('/pos/menu/categories').send({ businessId: A.businessId, name }).expect(201)).body;

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Toplu Kafe');
    B = await signup(app, 'Başka Kafe');
    await api(A).put('/modules/POS').send({ enabled: true }).expect(200);
    await api(B, B).put('/modules/POS').send({ enabled: true }).expect(200);
    cashier = await invite('Personel', [{ branchId: A.branchId }], 'Merkez Kasa');
    await api(A).put(`/pos/staff/${cashier.membershipId}/pin`).send({ pin: '2580' }).expect(200);
    deviceToken = (await pairedTerminal(A, A.branchId, 'Kasa 1')).deviceToken;
    session = await login(deviceToken, cashier.membershipId, '2580');
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  it('seçili ürünler hedef kategorinin sonuna, kendi sıralarıyla taşınır; her ürüne kayıt düşer', async () => {
    const hot = await category('Sıcaklar');
    const cold = await category('Soğuklar');
    const existing = await item({ name: 'Ayran', menuCategoryId: cold.id });
    const a = await item({ name: 'Çay', menuCategoryId: hot.id });
    const b = await item({ name: 'Salep', menuCategoryId: hot.id });
    const res = (await api(A).post('/pos/menu/items/bulk-move').send({ businessId: A.businessId, ids: [b.id, a.id], menuCategoryId: cold.id }).expect(200)).body;
    expect(res).toEqual({ moved: 2, category: 'Soğuklar' });
    const m = await menu();
    const inCold = m.items.filter((i: any) => i.menuCategoryId === cold.id).sort((x: any, y: any) => x.sortOrder - y.sortOrder).map((i: any) => i.name);
    expect(inCold).toEqual(['Ayran', 'Çay', 'Salep']);
    expect(m.items.find((i: any) => i.id === existing.id).sortOrder).toBeLessThan(m.items.find((i: any) => i.id === a.id).sortOrder);
    const logs = await db.query(`SELECT entity_id FROM audit_logs WHERE account_id = $1 AND action = 'pos.item_updated' AND meta->>'bulk' = 'move'`, [A.accountId]);
    expect(logs.rows.map((r) => r.entity_id).sort()).toEqual([a.id, b.id].sort());
    // Zaten hedefteyse dokunulmaz.
    expect((await api(A).post('/pos/menu/items/bulk-move').send({ businessId: A.businessId, ids: [a.id], menuCategoryId: cold.id }).expect(200)).body.moved).toBe(0);
  });

  it('arşivdeki ya da başka işletmenin kategorisine, başka hesabın ürününe taşınmaz', async () => {
    const live = await category('Canlı');
    const gone = await category('Eski');
    await api(A).patch(`/pos/menu/categories/${gone.id}`).send({ archived: true }).expect(200);
    const x = await item({ name: 'Boza', menuCategoryId: live.id });
    const bad = await api(A).post('/pos/menu/items/bulk-move').send({ businessId: A.businessId, ids: [x.id], menuCategoryId: gone.id }).expect(400);
    expect(bad.body.code).toBe('POS_CATEGORY_INVALID');
    const foreignCat = (await api(B, B).post('/pos/menu/categories').send({ businessId: B.businessId, name: 'Onların' }).expect(201)).body;
    await api(A).post('/pos/menu/items/bulk-move').send({ businessId: A.businessId, ids: [x.id], menuCategoryId: foreignCat.id }).expect(400);
    const foreignItem = (await api(B, B).post('/pos/menu/items').send({ businessId: B.businessId, name: 'Onların ürünü', price: 100, taxRateBp: 1000 }).expect(201)).body;
    await api(A).post('/pos/menu/items/bulk-archive').send({ businessId: A.businessId, ids: [x.id, foreignItem.id] }).expect(404);
    // Başka hesap bu işletmeyi göremez (satır güvenliği): hiçbir şey olmadan 404.
    await api(B, B).post('/pos/menu/items/bulk-archive').send({ businessId: A.businessId, ids: [x.id] }).expect(404);
    expect((await menu()).items.find((i: any) => i.id === x.id).archived).toBe(false);
    await api(A).post('/pos/menu/items/bulk-archive').send({ businessId: A.businessId, ids: [] }).expect(400);
  });

  it('kasa personeli toplu işlem yapamaz', async () => {
    const x = await item({ name: 'Kahve' });
    await api(cashier).post('/pos/menu/items/bulk-archive').send({ businessId: A.businessId, ids: [x.id] }).expect(403);
  });

  it('toplu arşiv ve geri alma; kodu başka ürüne geçmiş ürün atlanır, nedeni söylenir', async () => {
    const p = await item({ name: 'Poğaça', code: 'PG' });
    const s = await item({ name: 'Simit', barcode: '8690000001111' });
    const k = await item({ name: 'Kek' });
    const archived = (await api(A).post('/pos/menu/items/bulk-archive').send({ businessId: A.businessId, ids: [p.id, s.id, k.id] }).expect(200)).body;
    expect(archived.archived).toBe(3);
    expect(new Set(archived.ids)).toEqual(new Set([p.id, s.id, k.id]));
    // Yeniden arşivlemek sayılmaz.
    expect((await api(A).post('/pos/menu/items/bulk-archive').send({ businessId: A.businessId, ids: [p.id] }).expect(200)).body.archived).toBe(0);
    // Kod ve barkod o arada yeni ürünlere verildi.
    // Ürün anahtarı ayrı verilir; yoksa kod aynı anahtarı üretir ve arşivdekini geri almanız istenir.
    await item({ name: 'Yeni poğaça', code: 'pg', productKey: 'n:yeni poğaça' });
    await item({ name: 'Yeni simit', barcode: '8690000001111' });
    const restored = (await api(A).post('/pos/menu/items/bulk-unarchive').send({ businessId: A.businessId, ids: [p.id, s.id, k.id] }).expect(200)).body;
    expect(restored.restored).toBe(1);
    expect(restored.ids).toEqual([k.id]);
    expect(restored.skipped).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: p.id, name: 'Poğaça', reason: expect.stringContaining('Yeni poğaça') }),
      expect.objectContaining({ id: s.id, name: 'Simit', reason: expect.stringContaining('8690000001111') }),
    ]));
    const m = await menu();
    expect(m.items.find((i: any) => i.id === k.id).archived).toBe(false);
    expect(m.items.find((i: any) => i.id === p.id).archived).toBe(true);
    const logs = await db.query(`SELECT action, entity_id FROM audit_logs WHERE account_id = $1 AND entity_id = ANY($2::text[]) AND meta->>'bulk' = 'true' ORDER BY created_at`, [A.accountId, [p.id, s.id, k.id]]);
    expect(logs.rows.filter((r) => r.action === 'pos.item_archived')).toHaveLength(3);
    expect(logs.rows.filter((r) => r.action === 'pos.item_restored').map((r) => r.entity_id)).toEqual([k.id]);
  });

  it('günlük sınır panelden yazılır, kasada görünür; sıfırlamak kaldırır; yetkisiz ve başka hesap yazamaz', async () => {
    const x = await item({ name: 'Günün tatlısı' });
    const path = `/pos/menu/items/${x.id}/daily-limits`;
    const before = (await api(A).get(path).expect(200)).body;
    expect(before.branches).toEqual([expect.objectContaining({ branchId: A.branchId, limits: [0, 0, 0, 0, 0, 0, 0], remaining: null, canEdit: true })]);
    await api(A).put(path).send({ branchId: A.branchId, limits: [1, 2] }).expect(400);
    await api(A).put(path).send({ branchId: A.branchId, limits: [5, 5, 5, 5, 5, 5, -1] }).expect(400);
    const limits = [5, 5, 5, 5, 5, 5, 5];
    const saved = (await api(A).put(path).send({ branchId: A.branchId, limits }).expect(200)).body;
    expect(saved.branches[0]).toMatchObject({ limits, remaining: 5 });
    const T = terminal(deviceToken, session);
    const onTerminal = (await T.get('/pos/menu/terminal').expect(200)).body.items.find((i: any) => i.id === x.id);
    expect(onTerminal).toMatchObject({ dailyLimits: limits, dailyRemaining: 5 });
    const log = await db.query(`SELECT meta FROM audit_logs WHERE account_id = $1 AND action = 'pos.daily_limit' AND entity_id = $2`, [A.accountId, x.id]);
    expect(log.rows[0].meta).toMatchObject({ branchId: A.branchId, from: 'panel' });

    await api(cashier).put(path).send({ branchId: A.branchId, limits }).expect(403);
    await api(B, B).get(path).expect(404);
    await api(B, B).put(path).send({ branchId: B.branchId, limits }).expect(404);
    await api(A).put(path).send({ branchId: B.branchId, limits }).expect(404);

    await api(A).put(path).send({ branchId: A.branchId, limits: [0, 0, 0, 0, 0, 0, 0] }).expect(200);
    expect((await db.query('SELECT 1 FROM pos_daily_limits WHERE item_id = $1', [x.id])).rowCount).toBe(0);
    expect((await T.get('/pos/menu/terminal').expect(200)).body.items.find((i: any) => i.id === x.id)).not.toHaveProperty('dailyLimits');
  });
});
