/**
 * Ücretsiz deneme sınırı: telefon, vergi numarası ve kullanıcı başına bir
 * deneme. Kullanılmış bir değerle açılan hesap denemesiz başlar (salt okunur)
 * ve abone olunca açılır.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { FakePaymentProvider } from '../src/billing/payment-provider';
import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail, uniquePhone, uniqueVkn } from './helpers';

const PROFILE = {
  partyType: 'CORPORATE',
  name: 'Deneme Gıda Ltd. Şti.',
  taxOffice: 'Kadıköy',
  address: 'Örnek Mah. Deneme Sok. No: 1',
  city: 'İstanbul',
  email: 'fatura@ornek.test',
};

describe('deneme sınırı', () => {
  let app: INestApplication;
  let db: Client;
  const api = (u: SignedUp, accountId = u.accountId) => as(app, u.token, accountId);

  beforeAll(async () => {
    app = await createTestApp({ payments: new FakePaymentProvider('succeed', 'test-bildirim-sirri') });
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  function rawSignup(phone: string | undefined) {
    return request(app.getHttpServer())
      .post('/auth/signup')
      .send({
        fullName: 'Biri',
        email: uniqueEmail('deneme'),
        phone,
        password: 'parola-12345',
        businessName: 'Tekrar Kafe',
        acceptTerms: true,
        acceptPrivacyNotice: true,
      });
  }

  it('telefon artık zorunlu', async () => {
    await rawSignup(undefined).expect(400);
  });

  it('ilk kayıtta deneme verilir', async () => {
    const res = await rawSignup(uniquePhone()).expect(201);
    expect(res.body.account).toMatchObject({ status: 'TRIAL', statusReason: null, trialAvailable: true });
  });

  it('aynı telefon başka yazımla gelse de ikinci kayıt denemesiz başlar', async () => {
    const digits = uniquePhone().slice(1); // 5xxxxxxxxx
    const first = await rawSignup(`0${digits}`).expect(201);
    expect(first.body.account.trialAvailable).toBe(true);

    const pretty = `+90 ${digits.slice(0, 3)} ${digits.slice(3, 6)} ${digits.slice(6, 8)} ${digits.slice(8)}`;
    const second = await rawSignup(pretty).expect(201);
    expect(second.body.account).toMatchObject({ status: 'READ_ONLY', statusReason: 'TRIAL_NOT_AVAILABLE', trialAvailable: false });

    const u = { token: second.body.accessToken, accountId: second.body.account.id } as SignedUp;
    const access = await api(u).get('/me/access').expect(200);
    expect(access.body.account).toMatchObject({ status: 'READ_ONLY', statusReason: 'TRIAL_NOT_AVAILABLE' });
    expect(access.body.account).not.toHaveProperty('trialDeniedReason');
    const blocked = await api(u).post('/branches').send({ businessId: second.body.business.id, name: 'X' }).expect(403);
    expect(blocked.body).toMatchObject({ code: 'ACCOUNT_READ_ONLY', reason: 'TRIAL_NOT_AVAILABLE' });
  });

  it('değer düz yazıyla değil özet olarak saklanır', async () => {
    const phone = uniquePhone();
    await rawSignup(phone).expect(201);
    const rows = await db.query(`SELECT value_hash FROM trial_claims WHERE kind = 'PHONE' AND value_hash LIKE $1`, [`%${phone.slice(1)}%`]);
    expect(rows.rowCount).toBe(0);
  });

  it('aynı kişinin ikinci hesabı denemesiz açılır', async () => {
    const u = await signup(app);
    const res = await as(app, u.token).post('/accounts').send({ accountName: 'İkinci Grup', businessName: 'İkinci Kafe' }).expect(201);
    expect(res.body.account).toMatchObject({ status: 'READ_ONLY', statusReason: 'TRIAL_NOT_AVAILABLE', trialAvailable: false });
    // İlk hesabın denemesi sürer.
    const first = await api(u).get('/me/access').expect(200);
    expect(first.body.account.status).toBe('TRIAL');
  });

  it('telefonu olmayan davetli kullanıcı yeni hesap için telefon verir; kullanılmışsa 409', async () => {
    const owner = await signup(app);
    await db.query(`UPDATE users SET phone = NULL WHERE id = $1`, [owner.userId]);
    const noPhone = await as(app, owner.token).post('/accounts').send({ accountName: 'Grup', businessName: 'Kafe' }).expect(400);
    expect(noPhone.body.code).toBe('PHONE_REQUIRED');

    const other = await signup(app);
    const otherPhone = (await db.query(`SELECT phone FROM users WHERE id = $1`, [other.userId])).rows[0].phone;
    await as(app, owner.token).post('/accounts').send({ accountName: 'Grup', businessName: 'Kafe', phone: otherPhone }).expect(409);

    const fresh = await as(app, owner.token).post('/accounts').send({ accountName: 'Grup', businessName: 'Kafe', phone: uniquePhone() }).expect(201);
    // Kullanıcı daha önce deneme aldı (ilk hesabı): yeni telefon bunu değiştirmez.
    expect(fresh.body.account).toMatchObject({ trialAvailable: false, statusReason: 'TRIAL_NOT_AVAILABLE' });
  });

  it('daha önce deneme almamış davetli kullanıcı kendi hesabında deneme alır', async () => {
    const owner = await signup(app);
    const roles = await api(owner).get('/roles').expect(200);
    const role = roles.body.find((r: any) => r.templateKey === 'STAFF');
    const inv = await api(owner).post('/invitations').send({ email: uniqueEmail('ekip'), roleId: role.id, units: [] }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: 'Ekip Kişi', password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    const staff = acc.body.accessToken as string;
    await as(app, staff).post('/accounts').send({ accountName: 'Kendi Grubum', businessName: 'Kendi Kafem' }).expect(400);
    const res = await as(app, staff).post('/accounts').send({ accountName: 'Kendi Grubum', businessName: 'Kendi Kafem', phone: uniquePhone() }).expect(201);
    expect(res.body.account).toMatchObject({ status: 'TRIAL', trialAvailable: true });
  });

  describe('vergi numarası', () => {
    it('başka hesapta kullanılmış vergi numarası girilince deneme biter', async () => {
      const taxId = uniqueVkn();
      const a = await signup(app);
      await api(a).put('/billing/profile').send({ ...PROFILE, taxId }).expect(200);
      expect((await api(a).get('/me/access').expect(200)).body.account.status).toBe('TRIAL');
      // Aynı hesap bilgisini yeniden kaydedebilir.
      await api(a).put('/billing/profile').send({ ...PROFILE, taxId }).expect(200);
      expect((await api(a).get('/me/access').expect(200)).body.account.status).toBe('TRIAL');

      const b = await signup(app);
      // Başta/sonda boşlukla yazılsa da aynı numara sayılır.
      await api(b).put('/billing/profile').send({ ...PROFILE, taxId: ` ${taxId} ` }).expect(200);
      const o = await api(b).get('/billing').expect(200);
      expect(o.body.account).toMatchObject({ status: 'READ_ONLY', reason: 'TRIAL_NOT_AVAILABLE' });
    });

    it('denemesiz hesap abone olunca açılır', async () => {
      const taxId = uniqueVkn();
      const a = await signup(app);
      await api(a).put('/billing/profile').send({ ...PROFILE, taxId }).expect(200);
      const b = await signup(app);
      await api(b).put('/billing/profile').send({ ...PROFILE, taxId }).expect(200);
      await api(b).post('/billing/checkout').send({ branches: 2, period: 'MONTHLY' }).expect(200);
      const access = await api(b).get('/me/access').expect(200);
      expect(access.body.account.status).toBe('ACTIVE');
      await api(b).post('/branches').send({ businessId: b.businessId, name: 'Yeni Şube' }).expect(201);
    });

    it('ödeme yapmış hesabın denemesi vergi numarası yüzünden kesilmez', async () => {
      const taxId = uniqueVkn();
      const a = await signup(app);
      await api(a).put('/billing/profile').send({ ...PROFILE, taxId }).expect(200);
      const b = await signup(app);
      await api(b).put('/billing/profile').send({ ...PROFILE, taxId: uniqueVkn() }).expect(200);
      await api(b).post('/billing/checkout').send({ branches: 1, period: 'MONTHLY' }).expect(200);
      await api(b).put('/billing/profile').send({ ...PROFILE, taxId }).expect(200);
      const o = await api(b).get('/billing').expect(200);
      expect(o.body.account.status).toBe('ACTIVE');
      expect(o.body.subscription.status).toBe('ACTIVE');
    });
  });
});
