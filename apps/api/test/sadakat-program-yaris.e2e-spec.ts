/**
 * Sadakat programı değişirken gelen satış, düzeltme ve tür değişikliği
 * (isletme-159, isletme-162): bakiye yanlış programa yazılmaz, işlemler
 * birbirini kilitlemez, bir programın kademesi öbürüne sızmaz.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { createTestApp, signup, SignedUp, testEnv } from './helpers';
import { posKit } from './pos-helpers';

jest.setTimeout(180_000);

describe('Sadakat programı değişirken', () => {
  let app: INestApplication;
  let A: SignedUp;
  let db: Client;
  let block: Client;
  let sube: string;
  const keys: Record<string, string> = {};
  const { api, invite } = posKit(() => app, () => A);
  const base = '/loyalty/branch-programs';
  const program = (body: object) => api(A).put('/loyalty/program').send({ businessId: A.businessId, active: true, name: 'Ortak', ...body });
  const newMember = async (name: string) => (await api(A).post('/loyalty/members').send({ businessId: A.businessId, name, consent: true }).expect(201)).body as { id: string; code: string };
  const push = (branchId: string, externalId: string, total: number, code: string, soldAt = new Date()) =>
    request(app.getHttpServer()).post('/integrations/sales').set('Authorization', `Bearer ${keys[branchId]}`)
      .send({ sales: [{ externalId, soldAt: soldAt.toISOString(), total, customer: code, items: [{ name: 'Yemek', quantity: 1, unitPrice: total }] }] });
  const moving = async () => (await api(A).get(`${base}/${sube}/preview`).expect(200)).body.moving;
  const split = async () => api(A).post(`${base}/${sube}/split`).send({ confirm: await moving() }).expect(200);
  const join = async () => api(A).post(`${base}/${sube}/join`).send({ confirm: await moving() }).expect(200);
  const tier = async (externalId: string) => (await db.query(`SELECT x.earn_rule->>'tier' AS tier FROM loyalty_transactions x JOIN sales s ON s.id = x.sale_id WHERE s.account_id = $1 AND s.external_id = $2 AND x.kind = 'EARN' AND x.reversed_at IS NULL`, [A.accountId, externalId])).rows[0].tier;
  const earnId = async (memberId: string) => (await db.query(`SELECT id FROM loyalty_transactions WHERE member_id = $1 AND kind = 'EARN' AND reversed_at IS NULL`, [memberId])).rows[0].id;
  /** Bu kadar işlem satır kilidi bekleyene kadar durur. */
  const waiting = async (n: number) => {
    for (let i = 0; i < 100; i++) {
      if ((await db.query(`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`)).rows[0].n >= n) return;
      await new Promise((r) => setTimeout(r, 30));
    }
    throw new Error('Beklenen kilit oluşmadı');
  };
  const consistent = async () => expect((await db.query(`
    SELECT m.id FROM loyalty_members m WHERE m.account_id = $1 AND (m.balance < 0 OR m.balance <> COALESCE((SELECT SUM(x.points) FROM loyalty_transactions x WHERE x.member_id = m.id AND x.program_branch_id IS NULL AND x.reversed_at IS NULL), 0))
    UNION ALL SELECT w.member_id FROM loyalty_branch_wallets w WHERE w.account_id = $1 AND (w.balance < 0 OR w.balance <> COALESCE((SELECT SUM(x.points) FROM loyalty_transactions x WHERE x.member_id = w.member_id AND x.program_branch_id = w.branch_id AND x.reversed_at IS NULL), 0))`, [A.accountId])).rows).toEqual([]);

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    block = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    await block.connect();
    A = await signup(app, 'Yarış Kafe');
    for (const k of ['POS', 'LOYALTY']) await api(A).put('/modules/' + k).send({ enabled: true }).expect(200);
    const businessId = A.businessId;
    sube = (await api(A).post('/branches').send({ businessId, name: 'Sahil' }).expect(201)).body.id;
    const source = (await api(A).post('/sales-sources').send({ businessId, name: 'Kasa', kind: 'API' }).expect(201)).body.id;
    for (const id of [A.branchId, sube]) keys[id] = (await api(A).post(`/sales-sources/${source}/keys`).send({ branchId: id, name: 'Kasa' }).expect(201)).body.key;
  });
  beforeEach(async () => {
    const [{ own }] = (await api(A).get(base).query({ businessId: A.businessId }).expect(200)).body.items.filter((i: any) => i.branchId === sube);
    if (own) await join();
    await program({ type: 'POINTS', earnRateBp: 1_000 }).expect(200);
  });
  afterEach(async () => {
    await block.query('ROLLBACK');
    await consistent();
  });
  afterAll(async () => {
    await db?.end();
    await block?.end();
    await app?.close();
  });

  it('tür değişirken şube ayrılırsa ayrılmış şubenin türü değişmez', async () => {
    await block.query('BEGIN');
    await block.query('SELECT 1 FROM loyalty_programs WHERE business_id = $1 FOR UPDATE', [A.businessId]);
    const a = api(A).post(`${base}/${sube}/split`).send({ confirm: { cards: 0, balance: 0 } }).then((r) => r);
    await waiting(1);
    const b = program({ type: 'STAMP' }).then((r) => r);
    await waiting(2);
    await block.query('ROLLBACK');
    expect((await a).status).toBe(200);
    expect((await b).status).toBe(409);
  });

  it('şubenin kuralı aynı anda iki kez kaydedilirse işlem kaydındaki eski değer doğrudur', async () => {
    await split();
    const save = (earnRateBp: number) => api(A).put(`${base}/${sube}`).send({ name: 'Sahil kartı', active: true, earnRateBp }).then((r) => r);
    await block.query('BEGIN');
    await block.query('SELECT 1 FROM loyalty_branch_programs WHERE branch_id = $1 FOR UPDATE', [sube]);
    const a = save(2_000);
    await waiting(1);
    const b = save(3_000);
    await waiting(2);
    await block.query('ROLLBACK');
    expect([(await a).status, (await b).status]).toEqual([200, 200]);
    const { rows } = await db.query(`SELECT meta FROM audit_logs WHERE account_id = $1 AND action = 'loyalty.branch_program_saved' ORDER BY created_at DESC, id DESC LIMIT 1`, [A.accountId]);
    expect(rows[0].meta.changes.earnRateBp).toEqual({ before: 2_000, after: 3_000 });
  });

  it('ayrılan şubenin yeniden gelen fişi bakiyeyi eksiye düşürmez, işlemler birbirini kilitlemez', async () => {
    const m = await newMember('Fişli Üye');
    await push(sube, 'Y-1', 1_000, m.code).expect(200);
    await block.query('BEGIN');
    await block.query('SELECT 1 FROM loyalty_transactions WHERE id = $1 FOR UPDATE', [await earnId(m.id)]);
    const confirm = await moving();
    // Fişin tutarı düzeliyor; o sırada şube ayrılıyor.
    const a = push(sube, 'Y-1', 400, m.code).then((r) => r);
    await waiting(1);
    const b = api(A).post(`${base}/${sube}/split`).send({ confirm }).then((r) => r);
    await waiting(2);
    await block.query('ROLLBACK');
    expect((await a).status).toBe(200);
    expect((await b).body.code).toBe('LOYALTY_MOVE_CHANGED');
    await consistent();
    await split();
    expect((await api(A).get(`/loyalty/members/${m.id}`).expect(200)).body).toMatchObject({ balance: 0, branchBalances: [{ balance: 4_000 }] });
  });

  it('şube ayrılırken onaylanan düzeltme, bakiyenin taşındığı programa yazılır', async () => {
    const m = await newMember('Düzeltmeli Üye');
    await push(sube, 'Y-2', 1_000, m.code).expect(200);
    const second = await invite('İşletme Yöneticisi', [{ businessId: A.businessId }], 'İkinci Yönetici');
    const req = (await api(second).post(`/pos-admin/loyalty/control/transactions/${await earnId(m.id)}/correction`).send({ businessId: A.businessId, points: -4_000, note: 'yanlış tutar' }).expect(201)).body;
    const confirm = await moving();
    await block.query('BEGIN');
    await block.query('SELECT 1 FROM loyalty_members WHERE id = $1 FOR UPDATE', [m.id]);
    const b = api(A).post(`${base}/${sube}/split`).send({ confirm }).then((r) => r);
    await waiting(1);
    const a = api(A).post(`/pos-admin/loyalty/control/adjust-requests/${req.id}/approve`).send({ businessId: A.businessId }).then((r) => r);
    await waiting(2);
    await block.query('ROLLBACK');
    expect((await b).status).toBe(200);
    expect((await a).status).toBe(201);
    expect((await api(A).get(`/loyalty/members/${m.id}`).expect(200)).body).toMatchObject({ balance: 0, branchBalances: [{ balance: 6_000 }] });
  });

  it('ortak programın kademesi ayrılmış şubeye, eski ayrılığın kademesi yeni ayrılığa sızmaz', async () => {
    const m = await newMember('Kademeli Üye');
    const save = (name: string, body: object = {}) => api(A).put('/loyalty/tiers').send({ businessId: A.businessId, enabled: true, items: [{ name, threshold: 0, rateBp: 2_000 }], ...body }).expect(200);
    const view = async () => (await api(A).get('/loyalty/tiers').query({ businessId: A.businessId, branchId: sube }).expect(200)).body;
    await split();
    await save('Ortak Kademe');
    expect(await view()).toMatchObject({ enabled: false, items: [] });
    await push(sube, 'Y-3', 100, m.code).expect(200);
    expect(await tier('Y-3')).toBeNull();
    await save('Eski Sahil', { branchId: sube });
    await join();
    await save('Ortak Kademe', { enabled: false });
    const together = new Date();
    await split();
    expect(await view()).toMatchObject({ enabled: false, items: [{ name: 'Ortak Kademe' }] });
    await push(sube, 'Y-4', 100, m.code).expect(200);
    expect(await tier('Y-4')).toBeNull();
    // Şube ortak programdayken yapılmış, sonradan gelen satış o günkü ortak kurala bakar.
    await push(sube, 'Y-5', 100, m.code, together).expect(200);
    expect(await tier('Y-5')).toBeNull();
  });

  it('kurulum sıfırlanınca kademeler silinmez, ortak programda ve ayrılmış şubede kapanır', async () => {
    const save = (body: object) => api(A).put('/loyalty/tiers').send({ businessId: A.businessId, enabled: true, items: [{ name: 'Kademe', threshold: 0, rateBp: 2_000 }], ...body }).expect(200);
    const view = async (branchId?: string) => (await api(A).get('/loyalty/tiers').query({ businessId: A.businessId, ...(branchId ? { branchId } : {}) }).expect(200)).body;
    await split();
    await save({});
    await save({ branchId: sube });
    await api(A).post('/pos-admin/loyalty/control/reset').send({ businessId: A.businessId }).expect(201);
    for (const v of [await view(), await view(sube)]) expect(v).toMatchObject({ enabled: false, items: [{ name: 'Kademe' }] });
  });

  it('aynı bakiye iki ekrandan aynı anda harcanamaz, süresi dolan bakiye iki kez düşmez', async () => {
    const m = await newMember('Çift Üye');
    await push(sube, 'Y-6', 1_000, m.code).expect(200);
    const redeem = () => api(A).post(`/loyalty/members/${m.id}/redeem`).send({ branchId: sube, points: 10_000, verification: { method: 'CARD', code: m.code } }).then((r) => r);
    await block.query('BEGIN');
    await block.query('SELECT 1 FROM loyalty_members WHERE id = $1 FOR UPDATE', [m.id]);
    const both = [redeem(), redeem()];
    await waiting(2);
    await block.query('ROLLBACK');
    expect((await Promise.all(both)).map((r) => r.status).sort()).toEqual([201, 409]);
    await push(sube, 'Y-7', 1_000, m.code).expect(200);
    await program({ type: 'POINTS', earnRateBp: 1_000, expiryDays: 30 }).expect(200);
    await db.query(`UPDATE loyalty_members SET last_activity_at = now() - interval '31 days' WHERE id = $1`, [m.id]);
    await block.query('BEGIN');
    await block.query('SELECT 1 FROM loyalty_members WHERE id = $1 FOR UPDATE', [m.id]);
    const views = [1, 2].map(() => api(A).get(`/loyalty/members/${m.id}`).then((r) => r));
    await waiting(2);
    await block.query('ROLLBACK');
    expect((await Promise.all(views)).map((r) => r.body.balance)).toEqual([0, 0]);
    await program({ type: 'POINTS', earnRateBp: 1_000, expiryDays: null }).expect(200);
  });

  it('boş gönderilen kural aynen kalır; 32 biti aşan toplam bakiye okunur', async () => {
    const x = await newMember('Büyük Üye');
    const y = await newMember('Büyük Üye İki');
    await split();
    const kept = (await api(A).put(`${base}/${sube}`).send({ name: 'Sahil', active: true, earnRateBp: null, minSpend: null, stampThreshold: null, discountRateBp: null, discountFrequency: null, stampReward: null, discountCap: null, expiryDays: null }).expect(200)).body;
    expect(kept).toMatchObject({ earnRateBp: 1_000, minSpend: 0, discountFrequency: 'UNLIMITED' });
    for (const m of [x, y]) {
      await db.query(`INSERT INTO loyalty_branch_wallets (id, account_id, member_id, branch_id, balance) VALUES (gen_random_uuid(), $1, $2, $3, 2000000000)`, [A.accountId, m.id, sube]);
      await db.query(`INSERT INTO loyalty_transactions (id, account_id, business_id, member_id, kind, points, created_by_name, program_branch_id) VALUES (gen_random_uuid(), $1, $2, $3, 'ADJUST', 2000000000, 'Test', $4)`, [A.accountId, A.businessId, m.id, sube]);
    }
    const own = (await api(A).get(base).query({ businessId: A.businessId }).expect(200)).body.items.find((i: any) => i.branchId === sube).own;
    expect(own.balance).toBeGreaterThanOrEqual(4_000_000_000);
    expect((await moving()).balance).toBe(own.balance);
    await api(A).get('/loyalty/report').query({ businessId: A.businessId }).expect(200);
    await join();
    expect((await api(A).get('/loyalty/report').query({ businessId: A.businessId }).expect(200)).body.outstandingBalance).toBeGreaterThanOrEqual(4_000_000_000);
  });
});
