import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { BillingService } from '../src/billing/billing.service';
import { FakePaymentProvider } from '../src/billing/payment-provider';
import { totpCode } from '../src/platform/totp';
import { as, createTestApp, signup, testEnv, uniqueVkn } from './helpers';

const cli = require('../scripts/platform-admin.js');
const DAY = 86_400_000;

describe('Platformdan ücretsiz süre tanımlama', () => {
  let app: INestApplication;
  let db: Client;
  let admin: Record<string, string>;
  const payments = new FakePaymentProvider('succeed', 'test-bildirim-sirri');

  beforeAll(async () => {
    app = await createTestApp({ payments });
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    admin = await enroll('yonetici');
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  async function enroll(role: string) {
    const u = await signup(app);
    await cli.run(testEnv().ownerUrl, { command: 'ekle', email: u.email, role }, () => undefined);
    const login = as(app, u.token);
    const setup = await login.post('/platform/2fa/setup').send({ password: 'parola-12345' }).expect(200);
    const confirm = await login.post('/platform/2fa/confirm').send({ code: totpCode(setup.body.secret, new Date()) }).expect(200);
    return { Authorization: 'Bearer ' + u.token, 'X-Platform-Session': confirm.body.platformSession };
  }
  const url = (accountId: string, id = '') => `/platform/accounts/${accountId}/free-grants${id && '/' + id}`;
  const give = (accountId: string, body: object, who = admin) =>
    request(app.getHttpServer()).post(url(accountId)).set(who).send({ id: randomUUID(), reason: 'Tanıtım dönemi hediyesi', ...body });
  const endTrial = (accountId: string) => db.query(`UPDATE accounts SET trial_ends_at = now() - interval '1 day' WHERE id = $1`, [accountId]);

  async function subscribe(u: Awaited<ReturnType<typeof signup>>, modules: string[], branches = 1) {
    const t = as(app, u.token, u.accountId);
    await endTrial(u.accountId);
    await t.put('/billing/profile').send({ partyType: 'CORPORATE', name: 'Deneme Ltd', taxId: uniqueVkn(), taxOffice: 'Kadıköy', address: 'Örnek Mah. 1', city: 'İstanbul', email: 'fatura@example.com' }).expect(200);
    await t.post('/billing/checkout').send({ branches, period: 'MONTHLY', modules }).expect(200);
    return t;
  }
  /** Dönemi bitirir ve yenilemeyi çalıştırır. */
  async function renew(accountId: string) {
    await db.query(`UPDATE subscriptions SET current_period_start = now() - interval '32 days', current_period_end = now() - interval '1 minute', last_renewal_attempt_at = NULL WHERE account_id = $1`, [accountId]);
    await db.query(`UPDATE accounts SET access_ends_at = now() + interval '5 days' WHERE id = $1`, [accountId]);
    return app.get(BillingService).renewAccount(accountId);
  }

  it('yalnız platform yöneticisi tanımlar; hesap ve operasyon tanımlayamaz, uygulama rolü tabloya yazamaz', async () => {
    const u = await signup(app);
    const ops = await enroll('operasyon');
    await give(u.accountId, { membership: 'STANDARD', amount: 1, unit: 'MONTH' }, ops).expect(403);
    await as(app, u.token, u.accountId).post(url(u.accountId)).send({ membership: 'STANDARD', amount: 1, unit: 'MONTH', reason: 'kendime hediye' }).expect(403);
    for (const body of [
      { membership: 'POS', amount: 1, unit: 'MONTH' }, { membership: 'STANDARD', amount: 0, unit: 'DAY' }, { membership: 'STANDARD', amount: 11, unit: 'YEAR' },
      { membership: 'STANDARD', amount: 1, unit: 'WEEK' }, { membership: 'STANDARD', amount: 1, unit: 'DAY', reason: '' },
      { membership: 'STANDARD', amount: 1, unit: 'DAY', branchId: admin && '11111111-1111-4111-8111-111111111111' },
    ]) await give(u.accountId, body).expect(400);
    const client = new Client({ connectionString: testEnv().appUrl });
    await client.connect();
    try {
      await client.query(`SELECT set_config('app.account_id', $1, false)`, [u.accountId]);
      await expect(client.query(
        `INSERT INTO account_free_grants(id,account_id,amount,unit,starts_at,ends_at,reason) VALUES (gen_random_uuid(),$1,1,'YEAR',now(),now()+interval '1 year','x')`, [u.accountId],
      )).rejects.toThrow(/row-level security/);
    } finally {
      await client.end();
    }
  });

  it('süren denemeyi yemez; denemesi biten hesabı açar, süre bitince ya da geri alınca yeniden salt okunur', async () => {
    const u = await signup(app);
    const t = as(app, u.token, u.accountId);
    const { rows: [trial] } = await db.query('SELECT trial_ends_at FROM accounts WHERE id = $1', [u.accountId]);
    const first = (await give(u.accountId, { membership: 'STANDARD', amount: 10, unit: 'DAY' }).expect(201)).body;
    expect(new Date(first.endsAt).getTime() - new Date(first.startsAt).getTime()).toBe(10 * DAY);
    // Deneme bitince başlar; ikinci tanım birincinin arkasına eklenir.
    const second = (await give(u.accountId, { membership: 'STANDARD', amount: 1, unit: 'YEAR' }).expect(201)).body;
    expect(second.startsAt).toBe(first.endsAt);
    expect(new Date(first.startsAt).getTime()).toBeGreaterThan(Date.now() + DAY);
    expect(trial.trial_ends_at).toBeTruthy();

    const w = await signup(app);
    const wt = as(app, w.token, w.accountId);
    await endTrial(w.accountId);
    expect((await wt.get('/billing').expect(200)).body.account).toMatchObject({ status: 'READ_ONLY', reason: 'TRIAL_ENDED' });
    const g = (await give(w.accountId, { membership: 'STANDARD', amount: 3, unit: 'MONTH' }).expect(201)).body;
    const open = (await wt.get('/billing').expect(200)).body;
    expect(open.account).toMatchObject({ status: 'ACTIVE' });
    expect(open.freeGrants).toEqual([{ id: g.id, module: null, startsAt: g.startsAt, endsAt: g.endsAt, branchName: null }]);
    const modules = (await wt.get('/modules').expect(200)).body as { key: string; available: boolean }[];
    // Denemede her şey açıktı; ücretsiz standart sürede yalnız standart modüller kalır.
    expect(modules.filter((m) => m.available).map((m) => m.key)).toEqual(['SALES', 'POS']);
    await t.get('/billing').expect(200);

    await request(app.getHttpServer()).delete(url(w.accountId, g.id)).set(admin).send({ reason: 'Yanlış hesap seçilmiş' }).expect(200);
    expect((await wt.get('/billing').expect(200)).body.account.status).toBe('READ_ONLY');
    await request(app.getHttpServer()).delete(url(w.accountId, g.id)).set(admin).send({ reason: 'İkinci kez' }).expect(404);
    const listed = (await request(app.getHttpServer()).get(url(w.accountId)).set(admin).expect(200)).body;
    expect(listed.items).toEqual([expect.objectContaining({ id: g.id, membership: 'STANDARD', amount: 3, unit: 'MONTH', branch: null, revokedAt: expect.any(String) })]);
    expect(listed.memberships.map((m: { key: string }) => m.key)).toEqual(expect.arrayContaining(['STANDARD', 'QR', 'STOCK']));
    expect(listed.memberships.map((m: { key: string }) => m.key)).not.toContain('POS');
  });

  it('art arda iki süreden ilki geri alınınca ikincisi öne gelir; başlamamış süre hesabı açmaz', async () => {
    const u = await signup(app);
    const t = as(app, u.token, u.accountId);
    await endTrial(u.accountId);
    const a = (await give(u.accountId, { membership: 'STANDARD', amount: 10, unit: 'DAY' }).expect(201)).body;
    const b = (await give(u.accountId, { membership: 'STANDARD', amount: 5, unit: 'DAY' }).expect(201)).body;
    expect(b.startsAt).toBe(a.endsAt);
    await request(app.getHttpServer()).delete(url(u.accountId, a.id)).set(admin).send({ reason: 'İlk süre yanlış' }).expect(200);
    const state = (await t.get('/billing').expect(200)).body;
    expect(state.account.status).toBe('ACTIVE');
    expect(state.freeGrants).toHaveLength(1);
    const [left] = state.freeGrants;
    expect(left.id).toBe(b.id);
    expect(new Date(left.startsAt).getTime()).toBeLessThanOrEqual(Date.now());
    expect(new Date(left.endsAt).getTime() - new Date(left.startsAt).getTime()).toBe(5 * DAY);
    // Süren deneme erken biterse, ileride başlayacak tanım o güne dek hesabı açık tutmaz.
    await db.query(`UPDATE account_free_grants SET starts_at = now() + interval '3 days', ends_at = now() + interval '8 days' WHERE id = $1`, [b.id]);
    await db.query(`UPDATE accounts SET free_access_from = now() + interval '3 days', free_access_until = now() + interval '8 days' WHERE id = $1`, [u.accountId]);
    expect((await t.get('/billing').expect(200)).body.account.status).toBe('READ_ONLY');
    const page = (await request(app.getHttpServer()).get('/platform/accounts?q=' + u.accountId).set(admin).expect(200)).body;
    expect(page.items[0].effective.status).toBe('READ_ONLY');
  });

  it('aynı onay yinelenirse süre bir kez eklenir; ayrı onay yeni süre ekler', async () => {
    const u = await signup(app);
    const body = { id: randomUUID(), membership: 'STANDARD', amount: 7, unit: 'DAY' };
    const [first, again] = await Promise.all([give(u.accountId, body), give(u.accountId, body)]);
    expect([first.status, again.status]).toEqual([201, 201]);
    expect(again.body).toEqual(first.body);
    const listed = async () => (await request(app.getHttpServer()).get(url(u.accountId)).set(admin).expect(200)).body.items;
    expect(await listed()).toHaveLength(1);
    await give(u.accountId, { ...body, amount: 8 }).expect(409);
    await give(u.accountId, { ...body, id: undefined }).expect(400);
    const next = (await give(u.accountId, { ...body, id: randomUUID() }).expect(201)).body;
    expect(next.startsAt).toBe(first.body.endsAt);
    expect(await listed()).toHaveLength(2);
    // Geçmiş ne kadar uzarsa uzasın süren tanım listede kalır; kapanan şubenin işletmesi de yazılır.
    const onBranch = (await give(u.accountId, { membership: 'STANDARD', amount: 1, unit: 'DAY', branchId: u.branchId }).expect(201)).body;
    await db.query(`INSERT INTO account_free_grants (id, account_id, amount, unit, starts_at, ends_at, reason, created_at)
      SELECT gen_random_uuid(), $1, 1, 'DAY', now() - interval '9 days', now() - interval '8 days', 'Eski', now() + interval '1 hour' FROM generate_series(1, 120)`, [u.accountId]);
    await db.query('UPDATE branches SET archived_at = now() WHERE id = $1', [u.branchId]);
    const items = await listed();
    expect(items).toHaveLength(103);
    expect(items.slice(0, 3).map((g: { id: string }) => g.id)).toEqual(expect.arrayContaining([body.id, next.id, onBranch.id]));
    expect(items.find((g: { id: string }) => g.id === onBranch.id).branch).toEqual({ id: u.branchId, name: expect.any(String), businessName: expect.any(String) });
  });

  it('platform listesinde ücretsiz süreyle çalışan hesap etkin sayılır', async () => {
    const u = await signup(app);
    await endTrial(u.accountId);
    const find = async (filter: string) =>
      (await request(app.getHttpServer()).get('/platform/accounts').query({ q: u.accountId, filter }).set(admin).expect(200)).body.items as { effective: { status: string } }[];
    expect(await find('trial_ended')).toHaveLength(1);
    await give(u.accountId, { membership: 'STANDARD', amount: 1, unit: 'MONTH' }).expect(201);
    expect(await find('trial_ended')).toHaveLength(0);
    expect(await find('read_only')).toHaveLength(0);
    expect((await find('active'))[0].effective.status).toBe('ACTIVE');
    await request(app.getHttpServer()).get('/platform/overview').set(admin).expect(200);
  });

  it('ek modül tek başına hesabı açmaz; standart süreyle birlikte yalnız verildiği şubede çalışır', async () => {
    const u = await signup(app);
    const t = as(app, u.token, u.accountId);
    const second = (await t.post('/branches').send({ businessId: u.businessId, name: 'İkinci şube' }).expect(201)).body;
    await endTrial(u.accountId);
    await give(u.accountId, { membership: 'STOCK', amount: 1, unit: 'MONTH' }).expect(409);
    await give(u.accountId, { membership: 'STANDARD', amount: 1, unit: 'YEAR' }).expect(201);
    await give(u.accountId, { membership: 'STOCK', branchId: second.id, amount: 1, unit: 'MONTH' }).expect(201);
    const on = async (id: string, key: string) =>
      ((await t.get(`/modules/branches/${id}/policy`).expect(200)).body.modules as { key: string; enabled: boolean }[]).find((m) => m.key === key)!.enabled;
    expect([await on(second.id, 'STOCK'), await on(u.branchId!, 'STOCK')]).toEqual([true, false]);
    expect([await on(second.id, 'POS'), await on(u.branchId!, 'POS'), await on(u.branchId!, 'QR')]).toEqual([true, true, false]);
  });

  it('standart süre tek şubeye verilirse öteki şubenin satış ekranı kapalı kalır', async () => {
    const u = await signup(app);
    const t = as(app, u.token, u.accountId);
    const second = (await t.post('/branches').send({ businessId: u.businessId, name: 'İkinci şube' }).expect(201)).body;
    await endTrial(u.accountId);
    await give(u.accountId, { membership: 'STANDARD', branchId: second.id, amount: 1, unit: 'MONTH' }).expect(201);
    const pos = async (id: string) =>
      ((await t.get(`/modules/branches/${id}/policy`).expect(200)).body.modules as { key: string; enabled: boolean }[]).find((m) => m.key === 'POS')!.enabled;
    expect([await pos(second.id), await pos(u.branchId!)]).toEqual([true, false]);
  });

  it('ödeyen hesapta ücretsiz dönem dönem sonunda başlar ve karttan çekim yapılmaz', async () => {
    const u = await signup(app);
    const t = await subscribe(u, []);
    const g = (await give(u.accountId, { membership: 'STANDARD', amount: 2, unit: 'MONTH' }).expect(201)).body;
    const before = (await t.get('/billing').expect(200)).body;
    expect(g.startsAt).toBe(before.subscription.currentPeriodEnd);
    expect(before.renewal).toMatchObject({ totalKurus: 0 });
    await db.query(`UPDATE account_free_grants SET starts_at = now() - interval '2 minutes' WHERE id = $1`, [g.id]);
    const count = async () => (await db.query(`SELECT count(*)::int AS n FROM payments WHERE account_id = $1`, [u.accountId])).rows[0].n;
    const paid = await count();
    expect(await renew(u.accountId)).toBe('RENEWED');
    expect(await count()).toBe(paid);
    const after = (await t.get('/billing').expect(200)).body;
    expect(after.account.status).toBe('ACTIVE');
    expect(new Date(after.subscription.currentPeriodEnd).getTime()).toBeGreaterThan(Date.now() + 25 * DAY);
  });

  it('satın alınan modülün ücretsiz süresi yalnız o kalemi düşürür; satın alınmayan modül hemen açılır', async () => {
    const u = await signup(app);
    const t = await subscribe(u, ['STOCK']);
    const stock = (await give(u.accountId, { membership: 'STOCK', amount: 2, unit: 'MONTH' }).expect(201)).body;
    const ai = (await give(u.accountId, { membership: 'BONUS', amount: 15, unit: 'DAY' }).expect(201)).body;
    expect(new Date(ai.startsAt).getTime()).toBeLessThan(Date.now() + 1000);
    const b = (await t.get('/billing').expect(200)).body;
    expect(b.renewal).toMatchObject({ discountKurus: 36_000, netKurus: 99_000 });
    expect(b.nextInvoice.lines.at(-1)).toMatchObject({ key: 'FREE', netKurus: -36_000 });
    await db.query(`UPDATE account_free_grants SET starts_at = now() - interval '2 minutes' WHERE id = $1`, [stock.id]);
    expect(await renew(u.accountId)).toBe('RENEWED');
    const { rows } = await db.query(`SELECT net_kurus, discount_kurus, total_kurus FROM payments WHERE account_id = $1 AND kind = 'RENEWAL'`, [u.accountId]);
    expect(rows).toEqual([{ net_kurus: 99_000, discount_kurus: 36_000, total_kurus: 118_800 }]);
  });

  it('ücretsiz süreyle çalışan hesap abone olunca ücretli dönem ücretsiz süre bitince başlar', async () => {
    const u = await signup(app);
    await endTrial(u.accountId);
    const g = (await give(u.accountId, { membership: 'STANDARD', amount: 1, unit: 'MONTH' }).expect(201)).body;
    const t = as(app, u.token, u.accountId);
    // Aboneliği yokken paket değiştiremez.
    await t.post('/billing/branches').send({ branches: 3 }).expect((r) => { if (r.status < 400) throw new Error('değişmemeliydi'); });
    const s = await subscribe(u, []);
    expect((await s.get('/billing').expect(200)).body.subscription.currentPeriodStart).toBe(g.endsAt);
  });
});
