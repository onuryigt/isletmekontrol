/**
 * Kayıtta e-posta doğrulama: kod ve bağlantı, süre, yanlış deneme ve
 * yeniden gönderme sınırı, doğrulanmamış hesabın yapamadıkları.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { MemoryMailSender } from '../src/mail/mail';
import { as, createTestApp, markEmailVerified, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

const PASSWORD = 'parola-12345';

async function sql(text: string, params: unknown[] = []) {
  const db = new Client({ connectionString: testEnv().ownerUrl });
  await db.connect();
  try {
    return (await db.query(text, params)).rows;
  } finally {
    await db.end();
  }
}

describe('e-posta doğrulama', () => {
  let app: INestApplication;
  const mail = new MemoryMailSender();
  const server = () => app.getHttpServer();

  /** Kayıttaki e-posta işlemden sonra ayrı gider; kısa bir süre beklenir. */
  async function lastMail(to: string, count = 1) {
    for (let i = 0; i < 50; i++) {
      const list = mail.sent.filter((m) => m.to === to);
      if (list.length >= count) return list.at(-1)!;
      await new Promise((r) => setTimeout(r, 20));
    }
    throw new Error(`${to} adresine e-posta gelmedi`);
  }
  const codeOf = (subject: string) => /(\d{6})$/.exec(subject)![1];
  const tokenOf = (text: string) => /eposta-dogrula#([^\s]+)/.exec(text)![1];

  async function fresh(name = 'Doğrulama Kafe') {
    const u = await signup(app, name, undefined, { verified: false });
    return u;
  }

  beforeAll(async () => {
    app = await createTestApp({ mail });
  });
  afterAll(() => app.close());

  it('kayıtta kod ve bağlantı e-postayla gider; hesap doğrulanmamış görünür', async () => {
    const email = uniqueEmail('dogrula');
    const res = await request(server())
      .post('/auth/signup')
      .send({ fullName: 'Ayşe Yılmaz', email, phone: '05321112233', password: PASSWORD, businessName: 'Ayşe Kafe', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(201);
    expect(res.body.user).toMatchObject({ email, emailVerified: false, emailVerifiedAt: null });
    expect(res.body.emailVerification).toMatchObject({ sent: true });
    const m = await lastMail(email);
    expect(m.subject).toMatch(/^E-posta doğrulama kodunuz: \d{6}$/);
    expect(m.text).toContain('/eposta-dogrula#');

    const me = await as(app, res.body.accessToken).get('/me').expect(200);
    expect(me.body.user).toMatchObject({ emailVerified: false });

    const status = await as(app, res.body.accessToken).get('/auth/email/verification').expect(200);
    expect(status.body).toMatchObject({ email, verified: false, pending: { attemptsLeft: 5 } });
    expect(status.body.retryAfterSec).toBeGreaterThan(0);
  });

  it('doğru kodla doğrulanır; kod bir kez kullanılır', async () => {
    const u = await fresh();
    const code = codeOf((await lastMail(u.email)).subject);
    const res = await as(app, u.token).post('/auth/email/verify').send({ code: `${code.slice(0, 3)} ${code.slice(3)}` }).expect(200);
    expect(res.body).toEqual({ verified: true });
    const status = await as(app, u.token).get('/auth/email/verification').expect(200);
    expect(status.body).toMatchObject({ verified: true, pending: null });
    // Doğrulanmış kişi için tekrar kod yazmak zararsızdır.
    await as(app, u.token).post('/auth/email/verify').send({ code: '000000' }).expect(200);
    await as(app, u.token).post('/auth/email/verification').expect(200).expect((r) => expect(r.body).toMatchObject({ sent: false, alreadyVerified: true }));
  });

  it('yanlış kodda kalan hak söylenir; 5 yanlıştan sonra kod kullanılamaz', async () => {
    const u = await fresh();
    const code = codeOf((await lastMail(u.email)).subject);
    const wrong = code === '123456' ? '654321' : '123456';
    const first = await as(app, u.token).post('/auth/email/verify').send({ code: wrong }).expect(400);
    expect(first.body).toMatchObject({ code: 'VERIFICATION_CODE_INVALID', attemptsLeft: 4, message: 'Kod hatalı. 4 deneme hakkınız kaldı.' });
    for (let i = 0; i < 4; i++) await as(app, u.token).post('/auth/email/verify').send({ code: wrong }).expect(400);
    const after = await as(app, u.token).post('/auth/email/verify').send({ code }).expect(400);
    expect(after.body.message).toBe('Kod geçersiz veya süresi dolmuş. Yeni kod isteyin.');
    expect((await as(app, u.token).get('/auth/email/verification').expect(200)).body.verified).toBe(false);
  });

  it('süresi dolan kod geçmez', async () => {
    const u = await fresh();
    const code = codeOf((await lastMail(u.email)).subject);
    await sql(`UPDATE email_verifications SET expires_at = now() - interval '1 minute' WHERE user_id = $1`, [u.userId]);
    await as(app, u.token).post('/auth/email/verify').send({ code }).expect(400);
    const link = tokenOf((await lastMail(u.email)).text);
    await request(server()).post('/auth/email/verify-link').send({ token: link }).expect(404);
  });

  it('yeni kod 60 saniye dolmadan istenemez; yeni kod eskisini geçersiz kılar', async () => {
    const u = await fresh();
    const oldCode = codeOf((await lastMail(u.email)).subject);
    const tooSoon = await as(app, u.token).post('/auth/email/verification').expect(429);
    expect(tooSoon.body).toMatchObject({ code: 'VERIFICATION_RESEND_LIMIT' });
    expect(tooSoon.body.retryAfterSec).toBeGreaterThan(0);
    expect(tooSoon.body.message).toMatch(/saniye sonra/);

    // Bir dakika geçmiş gibi: önceki gönderimin zamanı geri alınır.
    await sql(`UPDATE email_verifications SET created_at = created_at - interval '2 minutes' WHERE user_id = $1`, [u.userId]);
    const again = await as(app, u.token).post('/auth/email/verification').expect(200);
    expect(again.body).toMatchObject({ sent: true, retryAfterSec: 60, emailed: false });
    const newCode = codeOf((await lastMail(u.email, 2)).subject);
    if (newCode !== oldCode) await as(app, u.token).post('/auth/email/verify').send({ code: oldCode }).expect(400);
    await as(app, u.token).post('/auth/email/verify').send({ code: newCode }).expect(200);
  });

  it('saatte en fazla 5 kod gönderilir', async () => {
    const u = await fresh();
    for (let i = 0; i < 4; i++) {
      await sql(`UPDATE email_verifications SET created_at = created_at - interval '2 minutes' WHERE user_id = $1`, [u.userId]);
      await as(app, u.token).post('/auth/email/verification').expect(200);
    }
    await sql(`UPDATE email_verifications SET created_at = created_at - interval '2 minutes' WHERE user_id = $1`, [u.userId]);
    const res = await as(app, u.token).post('/auth/email/verification').expect(429);
    expect(res.body.message).toMatch(/dakika sonra/);
  });

  it('e-postadaki bağlantı girişsiz doğrular; tekrar açmak zararsızdır', async () => {
    const u = await fresh();
    const token = tokenOf((await lastMail(u.email)).text);
    const res = await request(server()).post('/auth/email/verify-link').send({ token }).expect(200);
    expect(res.body).toEqual({ verified: true, email: u.email });
    await request(server()).post('/auth/email/verify-link').send({ token }).expect(200);
    expect((await as(app, u.token).get('/auth/email/verification').expect(200)).body.verified).toBe(true);
    await request(server()).post('/auth/email/verify-link').send({ token: 'bozuk' }).expect(400);
    const [id, secret] = token.split('.');
    await request(server()).post('/auth/email/verify-link').send({ token: `${id}.${secret.slice(0, -1)}${secret.endsWith('A') ? 'B' : 'A'}` }).expect(404);
  });

  describe('doğrulanmamış hesap', () => {
    let u: SignedUp;
    beforeAll(async () => {
      u = await fresh('Kısıtlı Kafe');
    });

    it('panelde çalışır, işletme ve şube bilgisi girebilir', async () => {
      await as(app, u.token, u.accountId).get('/businesses').expect(200);
      await as(app, u.token, u.accountId).get('/onboarding').expect(200);
      await as(app, u.token, u.accountId).put('/onboarding/business').send({ name: 'Kısıtlı Kafe Ltd' }).expect(200);
    });

    it('davet gönderemez, abonelik başlatamaz, yeni hesap açamaz', async () => {
      const roles = await as(app, u.token, u.accountId).get('/roles').expect(200);
      const role = roles.body.find((r: any) => r.name === 'Personel');
      const inv = await as(app, u.token, u.accountId)
        .post('/invitations')
        .send({ email: uniqueEmail('davet'), roleId: role.id, units: [{ branchId: u.branchId }] })
        .expect(403);
      expect(inv.body).toMatchObject({ code: 'EMAIL_NOT_VERIFIED', message: 'Bu işlem için önce e-posta adresinizi doğrulayın.' });
      await as(app, u.token, u.accountId).post('/billing/checkout').send({ branches: 1, period: 'MONTHLY' }).expect(403);
      await as(app, u.token).post('/accounts').send({ accountName: 'İkinci', businessName: 'İkinci Kafe' }).expect(403);
    });

    it('doğrulayınca kısıtlar kalkar', async () => {
      await markEmailVerified(u.userId);
      const roles = await as(app, u.token, u.accountId).get('/roles').expect(200);
      const role = roles.body.find((r: any) => r.name === 'Personel');
      await as(app, u.token, u.accountId)
        .post('/invitations')
        .send({ email: uniqueEmail('davet'), roleId: role.id, units: [{ branchId: u.branchId }] })
        .expect(201);
    });
  });

  it('davetle katılan yeni kişi ve parolasını e-postayla sıfırlayan kişi doğrulanmış sayılır', async () => {
    const owner = await signup(app, 'Davet Kafe');
    const roles = await as(app, owner.token, owner.accountId).get('/roles').expect(200);
    const role = roles.body.find((r: any) => r.name === 'Personel');
    const email = uniqueEmail('katilan');
    const inv = await as(app, owner.token, owner.accountId).post('/invitations').send({ email, roleId: role.id, units: [{ branchId: owner.branchId }] }).expect(201);
    const acc = await request(server())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: 'Katılan Kişi', password: PASSWORD, acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    const st = await as(app, acc.body.accessToken).get('/auth/email/verification').expect(200);
    expect(st.body.verified).toBe(true);

    const u = await fresh('Sıfırlama Kafe');
    await request(server()).post('/auth/password/forgot').send({ email: u.email }).expect(200);
    let reset: string | undefined;
    for (let i = 0; i < 50 && !reset; i++) {
      reset = mail.sent.filter((m) => m.to === u.email && m.text.includes('/sifre-yenile#')).at(-1)?.text;
      if (!reset) await new Promise((r) => setTimeout(r, 20));
    }
    const token = /sifre-yenile#([^\s]+)/.exec(reset!)![1];
    await request(server()).post('/auth/password/reset').send({ token, password: 'yeni-parola-123' }).expect(200);
    const rows = await sql(`SELECT email_verified_at FROM users WHERE id = $1`, [u.userId]);
    expect(rows[0].email_verified_at).not.toBeNull();
  });
});
