/** Merkezin modülü şubede zorunlu tutması: şube kapatamaz, zorunluluk ödeme hakkı üretmez. */
import type { INestApplication } from '@nestjs/common';
import { Client } from 'pg';

import { FakePaymentProvider } from '../src/billing/payment-provider';
import { as, createTestApp, setBusinessModel, signup, SignedUp, testEnv } from './helpers';

const root = '/modules/franchise';
const rule = { payer: 'MASTER', allowed: true, approvalRequired: false };
const must = { ...rule, mandatory: true };
const itemOf = (res: { body: any }, key = 'STOCK') => res.body.items.find((m: any) => m.key === key);

describe('Şubede zorunlu modül', () => {
  let app: INestApplication;
  let db: Client;
  let o: SignedUp;
  let second: string;
  const api = () => as(app, o.token, o.accountId);
  const block = (branchId: string, revision: number, blocked: string[]) => api().put(`/modules/branches/${branchId}/policy`).send({ revision, blocked });
  const put = (body: object, key = 'STOCK') => api().put(`${root}/${key}`).send(body);

  beforeAll(async () => {
    app = await createTestApp({ payments: new FakePaymentProvider('succeed', 'test-bildirim-sirri') });
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
  });
  beforeEach(async () => {
    o = await signup(app);
    await setBusinessModel(o.accountId, 'FRANCHISE');
    second = (await api().post('/branches').send({ businessId: o.businessId, name: 'İkinci' }).expect(201)).body.id;
    for (const key of ['POS', 'STOCK']) await api().put('/modules/' + key).send({ enabled: true }).expect(200);
  });
  afterAll(async () => { await db?.end(); await app?.close(); });

  it('zorunlu modül şubede tek tek, toplu ya da bağlı modül üzerinden kapatılamaz', async () => {
    expect(itemOf(await put({ revision: 0, rule: must }).expect(200))).toMatchObject({ default: must, mandatory: true, enabled: true });
    const res = await block(o.branchId, 0, ['STOCK']).expect(409);
    expect(res.body.code).toBe('MODULE_MANDATORY');
    const target = { key: 'STOCK', blocked: true };
    const preview = (await api().post('/modules/branch-batches/preview').send({ ...target, branchIds: [o.branchId, second] }).expect(200)).body;
    expect(preview.items.map((i: any) => i.issue)).toEqual(Array(2).fill('Merkez bu modülü şubede zorunlu tutuyor.'));
    await api().post('/modules/branch-batches/apply').send({ ...target, targets: [{ branchId: second, revision: 0 }] }).expect(409);
    await api().put('/modules/STOCK').send({ enabled: false }).expect(409);
    // Başka modül kapatılabilir.
    await block(o.branchId, 0, ['LOYALTY']).expect(200);

    // Kasa zorunluysa onu durduracak satış modülü de kapatılamaz.
    await put({ revision: 0, rule: must }, 'POS').expect(200);
    expect((await block(second, 0, ['SALES']).expect(409)).body.code).toBe('MODULE_MANDATORY');
    await api().put('/modules/SALES').send({ enabled: false }).expect(409);

    // Zorunluluk kalkınca kapanır.
    await put({ revision: 1, rule: { ...must, mandatory: false } }).expect(200);
    await block(o.branchId, 1, ['LOYALTY', 'STOCK']).expect(200);
  });

  it('şube istisnası yalnız o şubede geçerlidir; önceden kapalı modül öteki ayarları kilitlemez', async () => {
    await block(second, 0, ['STOCK']).expect(200);
    await put({ revision: 0, rule: must }).expect(200);
    await put({ branchId: o.branchId, revision: 0, rule: { ...must, mandatory: false } }).expect(200);
    await block(o.branchId, 0, ['STOCK']).expect(200);
    // Kuraldan önce kapatılmıştı: kendiliğinden açılmaz, başka ayar değişebilir, açılınca bir daha kapanmaz.
    expect(itemOf(await api().get(`${root}?branchId=${second}`).expect(200))).toMatchObject({ mandatory: true, enabled: false });
    await block(second, 1, ['STOCK', 'LOYALTY']).expect(200);
    await block(second, 2, []).expect(200);
    await block(second, 3, ['STOCK']).expect(409);
  });

  it('zorunluluk ödeme hakkı üretmez', async () => {
    const before = [(await api().get('/billing').expect(200)).body.subscription, (await api().get('/modules').expect(200)).body];
    const saved = itemOf(await put({ branchId: second, revision: 0, rule: must }).expect(200));
    expect(saved.preview).toMatchObject({ decision: 'AWAIT_PAYMENT', entitled: false });
    expect([(await api().get('/billing').expect(200)).body.subscription, (await api().get('/modules').expect(200)).body]).toEqual(before);
    // Hakkı olmayan modül zorunlu kılınsa da çalışmaz ve açılamaz.
    await db.query(`INSERT INTO subscriptions (id, account_id, status, period, branch_limit, modules, current_period_start, current_period_end, provider, updated_at)
      VALUES (gen_random_uuid(), $1, 'ACTIVE', 'MONTHLY', 5, '{SALES,POS}', now(), now() + interval '20 days', 'fake', now())`, [o.accountId]);
    await db.query("UPDATE accounts SET status = 'ACTIVE' WHERE id = $1", [o.accountId]);
    expect(itemOf(await api().get(`${root}?branchId=${second}`).expect(200))).toMatchObject({ mandatory: true, enabled: false, preview: { decision: 'AWAIT_PAYMENT', entitled: false } });
    expect((await api().get(`/modules/branches/${second}/runtime`).expect(200)).body.modules.STOCK).toBe(false);
    await api().put('/modules/STOCK').send({ enabled: false }).expect(409);
    expect((await api().put('/modules/STOCK').send({ enabled: true })).status).toBeGreaterThanOrEqual(400);
  });

  it('alanı bilmeyen eski ekran zorunluluğu silmez; yasak modül zorunlu olamaz', async () => {
    await put({ revision: 0, rule: { ...must, allowed: false } }).expect(400);
    await put({ revision: 0, rule: { ...rule, mandatory: null } }).expect(400);
    await put({ revision: 0, rule: must }).expect(200);
    expect(itemOf(await put({ revision: 1, rule: { ...rule, approvalRequired: true } }).expect(200)).default).toEqual({ ...must, approvalRequired: true });
    // Şubeye ilk kez kural yazan eski ekran da merkezin zorunluluğunu kaldırmaz.
    expect(itemOf(await put({ branchId: second, revision: 0, rule }).expect(200))).toMatchObject({ override: must, mandatory: true });
    // Merkez yasaklarsa zorunluluk da biter.
    expect(itemOf(await put({ revision: 2, rule: { ...rule, allowed: false } }).expect(200))).toMatchObject({ default: { ...rule, allowed: false }, mandatory: false });
    const [log] = (await db.query("SELECT meta FROM audit_logs WHERE account_id = $1 AND action = 'module.franchise_policy' ORDER BY created_at DESC LIMIT 1", [o.accountId])).rows;
    expect(log.meta).toMatchObject({ previous: { mandatory: true }, rule: { allowed: false } });
  });

  it('zaten kapalı olan zorunlu modül, bağlı olduğu modülün hesap anahtarını kilitlemez', async () => {
    await api().put('/modules/POS').send({ enabled: false }).expect(200);
    await put({ revision: 0, rule: must }, 'POS').expect(200);
    await api().put('/modules/SALES').send({ enabled: false }).expect(200);
  });

  it('franchise olmaktan çıkan hesapta eski kural modülü kilitlemez', async () => {
    await put({ revision: 0, rule: must }).expect(200);
    await setBusinessModel(o.accountId, 'MULTI_BRANCH');
    await block(second, 0, ['STOCK']).expect(200);
  });

  it('kural ile kapatma aynı anda gelirse zorunlu modül kapalı kalmaz', async () => {
    for (let i = 0; i < 5; i++) {
      const [r, b] = await Promise.all([put({ revision: 0, rule: must }), block(second, 0, ['STOCK'])]);
      expect(r.status).toBe(200);
      expect([200, 409]).toContain(b.status);
      // Kapatma kabul edildiyse kuraldan önce yazılmıştır.
      const [row] = (await db.query(`SELECT p.updated_at < f.updated_at AS ok FROM branch_module_policies p
        JOIN franchise_module_rules f ON f.account_id = p.account_id WHERE p.branch_id = $1`, [second])).rows;
      expect(row?.ok).toBe(b.status === 200 ? true : undefined);
      await db.query('DELETE FROM branch_module_policies WHERE account_id = $1', [o.accountId]);
      await db.query('DELETE FROM franchise_module_rules WHERE account_id = $1', [o.accountId]);
    }
  });
});
