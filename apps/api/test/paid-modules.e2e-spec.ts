/**
 * Ücretli modüller: denemede bütün modüller denenebilir; ücretli abonelikte
 * yalnızca satın alınan modül çalışır. Satın alınmayan modül açılamaz,
 * eklenen modülün farkı hemen çekilir, çıkarılan modül yenilemede düşer.
 * Sahte ödeme sağlayıcısı: gerçek para çekilmez.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { BillingService } from '../src/billing/billing.service';
import { FakePaymentProvider } from '../src/billing/payment-provider';
import { as, createTestApp, signup, SignedUp, testEnv, uniqueVkn } from './helpers';

const PROFILE = {
  partyType: 'CORPORATE',
  name: 'Modül Gıda Ltd. Şti.',
  taxOffice: 'Konak',
  address: 'Örnek Mah. Deneme Sok. No: 1',
  city: 'İzmir',
  email: 'fatura@ornek.test',
};

describe('ücretli modüller', () => {
  let app: INestApplication;
  let billing: BillingService;
  let db: Client;
  const api = (u: SignedUp) => as(app, u.token, u.accountId);
  const modules = async (u: SignedUp) => {
    const res = await api(u).get('/modules').expect(200);
    return Object.fromEntries(res.body.map((m: any) => [m.key, m]));
  };

  beforeAll(async () => {
    app = await createTestApp({ payments: new FakePaymentProvider('succeed', 'test-bildirim-sirri') });
    billing = app.get(BillingService);
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  it('fiyat listesi modülleri ve şube başı ücretlerini verir; fiyat hesabı modülleri ekler', async () => {
    const plans = await request(app.getHttpServer()).get('/billing/plans').expect(200);
    expect(plans.body.modules.map((m: any) => [m.key, m.monthlyPerBranchKurus, m.requires])).toEqual([
      ['SALES', 0, []],
      ['BONUS', 19_000, []],
      ['POS_HUB', 39_000, ['SALES']],
      ['FINANCE', 34_000, []],
      ['STOCK', 36_000, []],
      ['API_ACCESS', 19_000, []],
      ['LOYALTY', 29_000, []],
      ['AI', 24_000, []],
      ['POS', 0, ['SALES']],
      ['QR', 19_000, ['POS']],
      ['CHANNELS', 19_000, ['POS']],
      ['RESERVATION', 19_000, ['POS']],
    ]);
    expect(plans.body.modules.filter((m: any) => m.standard).map((m: any) => m.key)).toEqual(['SALES', 'POS']);
    const q = await request(app.getHttpServer()).get('/billing/quote?branches=3&period=MONTHLY&modules=STOCK,BONUS,SALES,POS').expect(200);
    // Standart 3 × 790 (satış ve kasa içinde) + prim 3 × 190 + stok 3 × 360.
    expect(q.body).toMatchObject({ baseMonthlyNetKurus: 237_000, monthlyNetKurus: 237_000 + 57_000 + 108_000, modules: ['BONUS', 'STOCK'] });
    expect(q.body.moduleLines).toEqual([
      { key: 'BONUS', perBranchMonthlyKurus: 19_000, monthlyNetKurus: 57_000 },
      { key: 'STOCK', perBranchMonthlyKurus: 36_000, monthlyNetKurus: 108_000 },
    ]);
    // Kasa bağlantısının istediği satış modülü standartta: ayrıca seçilmesi gerekmez.
    await request(app.getHttpServer()).get('/billing/quote?branches=1&period=MONTHLY&modules=POS_HUB').expect(200);
    await request(app.getHttpServer()).get('/billing/quote?branches=1&period=MONTHLY&modules=YOK').expect(400);
  });

  it('denemede bütün modüller açılabilir ve deneme olarak işaretli', async () => {
    const u = await signup(app, 'Deneme Kafe', undefined, { salesModule: false });
    let m = await modules(u);
    expect(m.SALES).toMatchObject({ enabled: false, available: true, basis: 'TRIAL', purchased: false, standard: true, monthlyPerBranchKurus: 0 });
    await api(u).put('/modules/BONUS').send({ enabled: true }).expect(200);
    m = await modules(u);
    expect(m.BONUS).toMatchObject({ enabled: true, switchedOn: true, basis: 'TRIAL' });
  });

  it.each(['checkout', 'upgrade'])('AI ilk satın alımda açılır (%s)', async (mode) => {
    const u = await signup(app, 'Asistan Kafe', undefined, { salesModule: false });
    expect((await modules(u)).AI).toMatchObject({ enabled: false, basis: 'TRIAL' });
    await api(u).put('/billing/profile').send({ ...PROFILE, taxId: uniqueVkn() }).expect(200);
    await api(u).post('/billing/checkout').send({ branches: 1, period: 'MONTHLY', modules: mode === 'checkout' ? ['AI'] : [] }).expect(200);
    if (mode === 'upgrade') {
      expect((await modules(u)).AI).toMatchObject({ enabled: false, available: false });
      await api(u).post('/billing/modules').send({ modules: ['AI'] }).expect(200);
    }
    expect((await modules(u)).AI).toMatchObject({ enabled: true, purchased: true, basis: 'SUBSCRIPTION' });
    await api(u).get('/ai').expect(200);
  });

  it('denemede açıkça kapatılan AI satın alındığında kullanıcı tercihine dokunulmaz', async () => {
    const u = await signup(app, 'Tercih Kafe', undefined, { salesModule: false });
    await api(u).put('/modules/AI').send({ enabled: true }).expect(200);
    await api(u).put('/modules/AI').send({ enabled: false }).expect(200);
    await api(u).put('/billing/profile').send({ ...PROFILE, taxId: uniqueVkn() }).expect(200);
    await api(u).post('/billing/checkout').send({ branches: 1, period: 'MONTHLY', modules: ['AI'] }).expect(200);
    expect((await modules(u)).AI).toMatchObject({ enabled: false, switchedOn: false, purchased: true, available: true });
    await api(u).get('/ai').expect(403);
    await api(u).put('/modules/AI').send({ enabled: true }).expect(200);
    await api(u).get('/ai').expect(200);
  });

  describe('abonelik', () => {
    let u: SignedUp;

    beforeAll(async () => {
      u = await signup(app, 'Abone Kafe', undefined, { salesModule: false });
      await api(u).put('/billing/profile').send({ ...PROFILE, taxId: uniqueVkn() }).expect(200);
      // Denemede stok ve prim açık; satış ve kasa standartta gelir.
      for (const key of ['SALES', 'POS', 'STOCK']) await api(u).put('/modules/' + key).send({ enabled: true }).expect(200);
      await api(u).put('/modules/BONUS').send({ enabled: true }).expect(200);
    });

    it('yalnızca stokla abone olunca prim modülü durur (ayar saklı), stok ve standart satış çalışır', async () => {
      const res = await api(u).post('/billing/checkout').send({ branches: 1, period: 'MONTHLY', modules: ['STOCK'] }).expect(200);
      expect(res.body.status).toBe('ACTIVE');
      const o = await api(u).get('/billing').expect(200);
      expect(o.body.subscription.modules).toEqual(['STOCK']);
      // 990 + 360 = 1.350 TL + KDV.
      expect(o.body.payments[0]).toMatchObject({ kind: 'NEW', modules: ['STOCK'], totalKurus: 135_000 * 1.2 });
      expect(o.body.renewal).toMatchObject({ modules: ['STOCK'], monthlyNetKurus: 135_000 });

      const m = await modules(u);
      expect(m.STOCK).toMatchObject({ enabled: true, purchased: true, basis: 'SUBSCRIPTION' });
      for (const key of ['SALES', 'POS']) expect(m[key]).toMatchObject({ enabled: true, available: true, standard: true });
      expect(m.BONUS).toMatchObject({ enabled: false, switchedOn: true, available: false, purchased: false, basis: null });
      await api(u).get('/sales/summary').query({ from: '2026-01-01', to: '2026-01-02' }).expect(200);
      const bonus = await api(u).get('/bonus/plans');
      expect(bonus.status).toBe(403);
      expect(bonus.body.code).toBe('MODULE_DISABLED');
      const me = await api(u).get('/me/access').expect(200);
      expect(me.body.modules).toEqual({ SALES: true, BONUS: false, POS_HUB: false, FINANCE: false, STOCK: true, API_ACCESS: false, LOYALTY: false, AI: false, POS: true, QR: false, CHANNELS: false, RESERVATION: false });
    });

    it('satın alınmamış modül açılamaz', async () => {
      const res = await api(u).put('/modules/POS_HUB').send({ enabled: true }).expect(402);
      expect(res.body).toMatchObject({ code: 'MODULE_NOT_PURCHASED', module: 'POS_HUB' });
      // Kapatmak her zaman serbest.
      await api(u).put('/modules/BONUS').send({ enabled: false }).expect(200);
    });

    it('modül eklemek kalan süre farkını hemen çeker ve modülü açar', async () => {
      // Dönem deneme bitince başlıyor; ekleme günü dönem başı sayılır.
      const add = await api(u).post('/billing/modules').send({ modules: ['BONUS', 'STOCK'] }).expect(200);
      expect(add.body).toMatchObject({ status: 'UPDATED', added: ['BONUS'], removedAtRenewal: [] });
      expect(add.body.chargedKurus).toBe(19_000 * 1.2);
      const m = await modules(u);
      expect(m.BONUS).toMatchObject({ enabled: true, switchedOn: true, purchased: true });
      await api(u).get('/bonus/plans').expect(200);
      const o = await api(u).get('/billing').expect(200);
      expect(o.body.subscription).toMatchObject({ modules: ['BONUS', 'STOCK'], nextModules: null });
      expect(o.body.payments[0]).toMatchObject({ kind: 'UPGRADE', modules: ['BONUS', 'STOCK'] });
      const inv = await db.query(
        `SELECT i.description FROM invoices i JOIN payments p ON p.id = i.payment_id WHERE i.account_id = $1 AND p.kind = 'UPGRADE'`,
        [u.accountId],
      );
      expect(inv.rows[0]?.description ?? '').toContain('Prim ve hedef');
    });

    it('modül çıkarmak yenilemeye kalır; yenilemede düşer ve ücret azalır', async () => {
      const rm = await api(u).post('/billing/modules').send({ modules: ['BONUS'] }).expect(200);
      expect(rm.body).toMatchObject({ status: 'SCHEDULED', added: [], removedAtRenewal: ['STOCK'] });
      let o = await api(u).get('/billing').expect(200);
      expect(o.body.subscription).toMatchObject({ modules: ['BONUS', 'STOCK'], nextModules: ['BONUS'] });
      expect(o.body.renewal).toMatchObject({ modules: ['BONUS'], monthlyNetKurus: 99_000 + 19_000 });
      // Dönem sonuna kadar çalışır.
      expect((await modules(u)).STOCK.enabled).toBe(true);

      await db.query(
        `UPDATE subscriptions SET current_period_start = now() - interval '31 days', current_period_end = now() - interval '1 hour' WHERE account_id = $1`,
        [u.accountId],
      );
      await db.query(`UPDATE accounts SET trial_ends_at = now() - interval '40 days' WHERE id = $1`, [u.accountId]);
      expect(await billing.renewAccount(u.accountId)).toBe('RENEWED');
      o = await api(u).get('/billing').expect(200);
      expect(o.body.subscription).toMatchObject({ modules: ['BONUS'], nextModules: null });
      expect(o.body.payments[0]).toMatchObject({ kind: 'RENEWAL', modules: ['BONUS'], totalKurus: 118_000 * 1.2 });
      const m = await modules(u);
      expect(m.STOCK).toMatchObject({ enabled: false, purchased: false });
      // Standart modül yenilemeden etkilenmez.
      expect(m.SALES).toMatchObject({ enabled: true, available: true });
      await api(u).get('/sales/summary').query({ from: '2026-01-01', to: '2026-01-02' }).expect(200);
    });

    it('vazgeçilen çıkarma geri alınabilir: aynı listeyi göndermek planı siler', async () => {
      await api(u).post('/billing/modules').send({ modules: [] }).expect(200);
      expect((await api(u).get('/billing').expect(200)).body.subscription.nextModules).toEqual([]);
      const keep = await api(u).post('/billing/modules').send({ modules: ['BONUS'] }).expect(200);
      expect(keep.body.status).toBe('UPDATED');
      expect((await api(u).get('/billing').expect(200)).body.subscription.nextModules).toBeNull();
    });
  });

  it('abonelik yokken modül değiştirilemez; yalnızca hesap sahibi', async () => {
    const u = await signup(app, 'Aboneliksiz Kafe');
    await api(u).post('/billing/modules').send({ modules: ['STOCK'] }).expect(409);
  });
});
