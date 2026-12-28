import type { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';
import { FakeInvoiceProvider, InvoiceProviderError } from '../src/billing/invoice-provider';
import { InvoiceService } from '../src/billing/invoice.service';
import { FakePaymentProvider } from '../src/billing/payment-provider';
import { MARKET_VERSION } from '../src/modules/market';
import { totpCode } from '../src/platform/totp';
import { as, createTestApp, signup, testEnv, uniqueVkn } from './helpers';

const cli = require('../scripts/platform-admin.js');
type Item = { key: string; open: boolean; monthlyKurus: number | null };

describe('Firma marketi ve abonelik tarifesi', () => {
  let app: INestApplication;
  let db: Client;
  const invoices = new FakeInvoiceProvider();
  beforeAll(async () => {
    app = await createTestApp({ invoices, payments: new FakePaymentProvider('succeed', 'test-bildirim-sirri') });
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
  });
  afterEach(async () => {
    await db.query("UPDATE platform_billing_config SET seller_sealed=NULL, checkout_open=true, revision=0, updated_at=NULL");
    await db.query("UPDATE platform_market_tariff SET pricing='{}', closed='{}', revision=0, updated_at=NULL");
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

  it('uygulama rolü yönetici bağlamı olmadan tarifeye yazamaz veya satıcı kaydını okuyamaz', async () => {
    const client = new Client({ connectionString: testEnv().appUrl });
    await client.connect();
    try {
      expect((await client.query('SELECT * FROM platform_billing_config')).rowCount).toBe(0);
      expect((await client.query('SELECT * FROM market_billing_defaults()')).rowCount).toBe(0);
      await expect(client.query('SELECT * FROM market_renewal_shapes()')).rejects.toMatchObject({ code:'42501' });
      expect((await client.query('UPDATE platform_market_tariff SET revision=1')).rowCount).toBe(0);
      await expect(client.query('DELETE FROM platform_market_tariff')).rejects.toMatchObject({ code: '42501' });
    } finally {
      await client.end();
    }
  });

  it('yalnız yönetici yayımlar, eski tarife ile fark çekilmez, market ve abonelik aynı fiyatı kullanır', async () => {
    const admin = await enroll('yonetici');
    const ops = await enroll('operasyon');
    const u = await signup(app);
    const tenant = as(app, u.token, u.accountId);
    const server = app.getHttpServer();
    const url = '/platform/market';
    await tenant.get(url).expect(403);
    await request(server).get(url).set('Authorization', admin.Authorization).expect(401);
    const before = (await request(server).get(url).set(ops).expect(200)).body;
    const items: Item[] = before.items.map(({ key, monthlyKurus }: Item) => ({
      key, monthlyKurus: key === 'STOCK' ? 22_300 : monthlyKurus, open: !['AI', 'QR_MENU'].includes(key),
    }));
    const body = {
      items, revision: before.revision, reason: 'Yeni sezon tarifesi ve satış izinleri',
      singleBranchMonthlyKurus: 100_000, multiBranchMonthlyKurus: 80_000,
      extraBranchMonthlyKurus: 60_000, yearlyFreeMonths: 1,
    };
    const publish = () => request(server).put(url).set(admin);
    await request(server).put(url).set(ops).send(body).expect(403);
    await publish().send({ ...body, items: [...items.slice(1), items[1]] }).expect(400);
    await publish().send({ ...body, items: items.map(i => i.key === 'QR_MENU' ? { ...i, monthlyKurus: 1 } : i) }).expect(400);
    await publish().send({ ...body, items: items.map(i => i.key === 'AI' ? { ...i, monthlyKurus: null } : i) }).expect(400);
    await publish().send({ ...body, items: items.map(i => i.key === 'STOCK' ? { ...i, monthlyKurus: 0 } : i) }).expect(400);
    // Standart modül ayrı fiyatlanamaz, satışa kapatılamaz.
    await publish().send({ ...body, items: items.map(i => i.key === 'POS' ? { ...i, monthlyKurus: 100 } : i) }).expect(400);
    await publish().send({ ...body, items: items.map(i => i.key === 'SALES' ? { ...i, open: false } : i) }).expect(400);
    await publish().send({ ...body, reason: '             ' }).expect(400);
    const race = await Promise.all([publish().send(body), publish().send(body)]);
    expect(race.map(r => r.status).sort()).toEqual([200, 409]);
    const published = race.find(r => r.status === 200)!.body;
    expect(published.revision).toBe(1);
    const audit = await db.query("SELECT reason, meta FROM platform_audit_logs WHERE action='market.published' AND reason=$1", [body.reason]);
    expect(audit.rows).toMatchObject([{ reason: body.reason, meta: { before: { revision: 0 }, after: { revision: 1 } } }]);
    const plans = (await request(server).get('/billing/plans').expect(200)).body;
    expect(plans).toMatchObject({ marketRevision: 1, yearlyFreeMonths: 1 });
    const catalog = (await tenant.get('/modules/market').expect(200)).body;
    expect(catalog.modules).toContainEqual(expect.objectContaining({ key: 'STOCK', monthlyKurus: 22_300 }));
    expect(catalog.integrations).toContainEqual(expect.objectContaining({ key: 'QR_MENU', open: false }));
    await tenant.put('/modules/POS').send({ enabled: true }).expect(200);
    await tenant.put('/modules/branches/' + u.branchId + '/market/installations/QR_MENU')
      .send({ revision: 0, action: 'install', version: MARKET_VERSION }).expect(403);
    await tenant.put('/billing/profile').send({
      partyType: 'CORPORATE', taxId: uniqueVkn(), name: 'Kafe Ltd.', taxOffice: 'Konak',
      address: 'Örnek Mah. Deneme Sok. No: 1', city: 'İzmir', email: 'fatura@ornek.test',
    }).expect(200);
    const q = (await request(server).get('/billing/quote?branches=1&period=YEARLY&modules=STOCK').expect(200)).body;
    expect(q).toMatchObject({ marketRevision: 1, yearlyFreeMonths: 1, netKurus: 122_300 * 11 });
    const order = { branches: 1, period: 'YEARLY', modules: ['STOCK'], expectedTotalKurus: q.totalKurus };
    await tenant.post('/billing/checkout').send({ ...order, modules: ['AI'] }).expect(409);
    await tenant.post('/billing/checkout').send({ ...order, expectedTotalKurus: 1 }).expect(409);
    await tenant.post('/billing/checkout').send(order).expect(200);
    await tenant.post('/billing/modules').send({ marketRevision: 0, modules: ['BONUS', 'STOCK'] }).expect(409);
    await tenant.post('/billing/modules').send({ marketRevision: 1, modules: ['STOCK', 'AI'] }).expect(409);
    await tenant.post('/billing/branches').send({ marketRevision: 0, branches: 2 }).expect(409);
    const summary = (await tenant.get('/billing').expect(200)).body;
    expect(summary.payments).toHaveLength(1);
    expect(summary.payments[0].totalKurus).toBe(q.totalKurus);
    expect(summary.renewal.totalKurus).toBe(q.totalKurus);
    // 30 branches still fit in monthly payments but not at this new annual tariff.
    const branchPlan = { marketRevision: 1, branches: 30 };
    const branchCap = (await tenant.post('/billing/branches/preview').send(branchPlan).expect(200)).body;
    expect(branchCap.maximumChargeKurus).toBeGreaterThan(0);
    await tenant.post('/billing/branches').send({ ...branchPlan, ...branchCap, maximumChargeKurus: 0 }).expect(409);
    await tenant.post('/billing/branches').send({ ...branchPlan, ...branchCap, subscriptionRevision: 0 }).expect(409);
    const charged = await tenant.post('/billing/branches').send({ ...branchPlan, ...branchCap }).expect(200);
    expect(charged.body.chargedKurus).toBeLessThanOrEqual(branchCap.maximumChargeKurus);
    const expensive = { ...body, revision: 1, items: items.map(i => i.key === 'STOCK' ? { ...i, monthlyKurus: 10_000_000 } : i) };
    const rejected = await publish().send(expensive).expect(409);
    expect(rejected.body.message).toContain('21.474.836,47 TL');
    expect(rejected.text).not.toContain(u.accountId);
    expect((await request(server).get('/billing/plans').expect(200)).body.marketRevision).toBe(1);
    await tenant.post('/billing/branches').send({ marketRevision: 1, branches: 1 }).expect(200);
    const close = items.map(i => ({ ...i, open: i.key !== 'STOCK' }));
    await publish().send({ ...body, revision: 1, items: close, singleBranchMonthlyKurus: 101_000 }).expect(200);
    const future = (await tenant.get('/billing').expect(200)).body;
    expect(future.renewal.netKurus).toBe(123_300 * 11);
    expect(future.payments.find((p:{kind:string})=>p.kind==='NEW').totalKurus).toBe(q.totalKurus);
    const modulePlan = { marketRevision: 2, modules: ['BONUS', 'STOCK'] };
    const cap = (await tenant.post('/billing/modules/preview').send(modulePlan).expect(200)).body;
    expect(cap.maximumChargeKurus).toBeGreaterThan(0);
    const swap = await tenant.post('/billing/modules/preview').send({ ...modulePlan, modules: ['BONUS'] }).expect(200);
    expect(swap.body.maximumChargeKurus).toBe(cap.maximumChargeKurus);
    await tenant.post('/billing/modules').send({ ...modulePlan, ...cap, maximumChargeKurus: 0 }).expect(409);
    const upgrade = await tenant.post('/billing/modules').send({ ...modulePlan, ...cap }).expect(200);
    expect(upgrade.body.chargedKurus).toBeLessThanOrEqual(cap.maximumChargeKurus);
    await publish().send({ ...body, revision: 2, items: items.map(i => ({ ...i, open: true })) }).expect(200);
  });

  it('satıcıyı şifreli saklar, yeni satışları durdurur ve fatura tekrarında ilk kimliği kullanır', async () => {
    const admin = await enroll('yonetici');
    const ops = await enroll('operasyon');
    const u = await signup(app);
    const tenant = as(app, u.token, u.accountId);
    const server = app.getHttpServer();
    const url = '/platform/market/billing';
    await request(server).get(url).set(ops).expect(403);
    const status = (await request(server).get(url).set(admin).expect(200)).body;
    expect(status.readiness).toMatchObject({ legalDraft: true, terminal: expect.stringMatching(/^(fake|none)$/), fiscal: expect.stringMatching(/^(fake|none)$/) });
    expect(status).toMatchObject({ checkoutOpen: true, payments: { testMode: true }, invoices: { testMode: true } });
    const seller = {
      name: 'Satıcı Ltd.', taxId: uniqueVkn(), taxOffice: 'Konak', district: 'Konak',
      address: 'Merkez No: 1', city: 'İzmir', email: 'satici@ornek.test', website: 'https://ornek.test',
    };
    const body = { revision: status.revision, checkoutOpen: false, seller, reason: 'Satıcı kaydı değişikliği' };
    const save = () => request(server).put(url).set(admin);
    await save().send({ ...body, seller: { ...seller, taxId: '1' } }).expect(400);
    await save().send({ ...body, seller: { ...seller, website: 'https://ornek.test/?key=abc' } }).expect(400);
    await save().send({ ...body, payments: { enabled: true } }).expect(400);
    const updated = (await save().send(body).expect(200)).body;
    expect(updated).toMatchObject({ checkoutOpen: false, source: 'panel', seller });
    expect(updated.sellerSealed).toBeUndefined();
    await save().send(body).expect(409);
    const persisted = (await db.query('SELECT seller_sealed FROM platform_billing_config')).rows[0];
    expect(persisted.seller_sealed).toMatch(/^p1\./);
    expect(persisted.seller_sealed).not.toContain(seller.taxId);
    const logs = (await db.query("SELECT meta FROM platform_audit_logs WHERE action='market.billing_updated'")).rows;
    expect(JSON.stringify(logs)).not.toContain(seller.taxId);
    const overview = (await tenant.get('/billing').expect(200)).body;
    expect(overview.checkoutOpen).toBe(false);
    expect(JSON.stringify(overview)).not.toContain(seller.taxId);
    await tenant.put('/billing/profile').send({
      partyType: 'INDIVIDUAL', taxId: '10000000146', name: 'Deneme Alıcı',
      address: 'Örnek Mah. Deneme Sok. No: 1', city: 'İzmir', email: 'alici@ornek.test',
    }).expect(200);
    const order = { branches: 1, period: 'MONTHLY' };
    await tenant.post('/billing/checkout').send(order).expect(409);
    await save().send({ ...body, revision: updated.revision, checkoutOpen: true }).expect(200);
    invoices.nextErrors.push(new InvoiceProviderError('Geçici arıza', true));
    await tenant.post('/billing/checkout').send(order).expect(200);
    const invoice = (await db.query('SELECT id,status FROM invoices WHERE account_id=$1', [u.accountId])).rows[0];
    expect(invoice.status).toBe('FAILED');
    await save().send({ ...body, revision: updated.revision + 1, checkoutOpen: true, seller: null }).expect(200);
    expect(await app.get(InvoiceService).retryNow(u.accountId, invoice.id)).toBe('issued');
    expect(invoices.issued.find(i => i.buyer.email === 'alici@ornek.test')?.seller).toMatchObject(seller);
  });
});
