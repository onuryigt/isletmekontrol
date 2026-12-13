/**
 * 54. aşama: Hesabım (profil, parola, e-posta değişimi, oturumlar).
 * Güvenlik: değişiklik mevcut parola ister, kapatılan oturumun jetonu
 * hemen geçersiz olur, kişi başkasının oturumuna dokunamaz.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { MemoryMailSender } from '../src/mail/mail';
import { as, createTestApp, signup, testEnv, uniqueEmail } from './helpers';

describe('Hesabım: profil ve güvenlik', () => {
  let app: INestApplication;
  const mail = new MemoryMailSender();

  beforeAll(async () => {
    app = await createTestApp({ mail });
  });
  afterAll(() => app.close());

  const login = async (email: string, password: string, ua = 'Mozilla/5.0 (Windows NT 10.0) Chrome/120.0 Safari/537.36') =>
    request(app.getHttpServer()).post('/auth/login').set('User-Agent', ua).send({ email, password });

  it('girişte oturum açılır; oturum listesi, tekli kapatma ve diğerlerini kapat', async () => {
    const owner = await signup(app);
    const a = await login(owner.email, 'parola-12345');
    expect(a.status).toBe(200);
    const b = await login(owner.email, 'parola-12345', 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Safari/604.1 Mobile');
    const tokA = a.body.accessToken as string;
    const tokB = b.body.accessToken as string;

    const list = await as(app, tokA).get('/me/sessions').expect(200);
    // Kayıt + iki giriş: üç açık oturum.
    expect(list.body.items).toHaveLength(3);
    const current = list.body.items.find((s: any) => s.current);
    expect(current.device.label).toBe('Chrome · Windows');
    const phone = list.body.items.find((s: any) => s.device.os === 'iOS');
    expect(phone).toBeTruthy();

    // Kendi oturumunu "kapat" ile kapatamaz (çıkış yapmalı).
    await as(app, tokA).delete(`/me/sessions/${current.id}`).expect(400);
    // Telefondaki oturumu kapatır: o jeton hemen geçersiz.
    await as(app, tokA).delete(`/me/sessions/${phone.id}`).expect(200);
    await as(app, tokB).get('/me').expect(401);
    await as(app, tokA).get('/me').expect(200);

    // Diğerlerini kapat: kayıt jetonu düşer, bu cihaz sürer.
    const others = await as(app, tokA).post('/me/sessions/revoke-others').expect(200);
    expect(others.body.revoked).toBe(1);
    await as(app, owner.token).get('/me').expect(401);
    await as(app, tokA).get('/me').expect(200);

    // Çıkış: bu cihazın jetonu da geçersiz.
    await as(app, tokA).post('/auth/logout').expect(200);
    await as(app, tokA).get('/me').expect(401);
  });

  it('başka kişinin oturumu kapatılamaz ve görünmez (hesaplar arası ayrım)', async () => {
    const one = await signup(app);
    const two = await signup(app);
    const twoSessions = await as(app, two.token).get('/me/sessions').expect(200);
    const target = twoSessions.body.items[0].id;
    await as(app, one.token).delete(`/me/sessions/${target}`).expect(404);
    await as(app, two.token).get('/me').expect(200);
    const oneSessions = await as(app, one.token).get('/me/sessions').expect(200);
    expect(oneSessions.body.items.map((s: any) => s.id)).not.toContain(target);

    // Veritabanı da vermez: kişi bağlamı olmadan uygulama rolü satır göremez.
    const db = new Client({ connectionString: testEnv().appUrl });
    await db.connect();
    try {
      await db.query('BEGIN');
      await db.query(`SELECT set_config('app.user_id', $1, true)`, [one.userId]);
      const { rows } = await db.query('SELECT id FROM user_sessions WHERE id = $1', [target]);
      expect(rows).toHaveLength(0);
      await db.query('ROLLBACK');
    } finally {
      await db.end();
    }
  });

  it('parola değişikliği mevcut parolayı ister; diğer oturumları kapatır, bu cihaz yeni jetonla sürer', async () => {
    const owner = await signup(app);
    const other = (await login(owner.email, 'parola-12345')).body.accessToken as string;
    const bad = await as(app, owner.token).post('/me/password').send({ currentPassword: 'yanlis-parola', newPassword: 'yeni-parola-123' });
    expect(bad.status).toBe(403);
    expect(bad.body.code).toBe('WRONG_PASSWORD');
    await as(app, owner.token).post('/me/password').send({ currentPassword: 'parola-12345', newPassword: 'kisa' }).expect(400);

    mail.sent.length = 0;
    const ok = await as(app, owner.token).post('/me/password').send({ currentPassword: 'parola-12345', newPassword: 'yeni-parola-123' }).expect(200);
    expect(ok.body.accessToken).toBeTruthy();
    await as(app, other).get('/me').expect(401);
    await as(app, owner.token).get('/me').expect(401);
    await as(app, ok.body.accessToken).get('/me').expect(200);
    expect(mail.sent.some((m) => m.to === owner.email && /Parolanız değişti/.test(m.subject))).toBe(true);

    (await login(owner.email, 'parola-12345').then((r) => expect(r.status).toBe(401)));
    expect((await login(owner.email, 'yeni-parola-123')).status).toBe(200);

    const events = await as(app, ok.body.accessToken).get('/me/security-events').expect(200);
    const kinds = events.body.items.map((e: any) => e.kind);
    expect(kinds).toEqual(expect.arrayContaining(['PASSWORD_CHANGED', 'PASSWORD_CHANGE_FAILED', 'LOGIN']));
  });

  it('e-posta değişikliği: parola, yeni adrese bağlantı, eski adrese uyarı; onaylanana kadar eski adres geçerli', async () => {
    const owner = await signup(app);
    const taken = await signup(app);
    await as(app, owner.token).post('/me/email-change').send({ newEmail: 'yeni@ornek.test', currentPassword: 'yanlis' }).expect(403);
    await as(app, owner.token).post('/me/email-change').send({ newEmail: taken.email, currentPassword: 'parola-12345' }).expect(409);

    const newEmail = uniqueEmail('yeni');
    mail.sent.length = 0;
    const req = await as(app, owner.token).post('/me/email-change').send({ newEmail, currentPassword: 'parola-12345' }).expect(200);
    expect(req.body.pendingEmailChange.newEmail).toBe(newEmail);
    const toNew = mail.sent.find((m) => m.to === newEmail)!;
    expect(toNew).toBeTruthy();
    expect(mail.sent.some((m) => m.to === owner.email && /değiştirme isteği/.test(m.subject))).toBe(true);
    const token = /eposta-degistir#(\S+)/.exec(toNew.text)![1];

    // Onaylanmadan eski adresle giriş sürer.
    expect((await login(owner.email, 'parola-12345')).status).toBe(200);
    const overview = await as(app, owner.token).get('/me/account').expect(200);
    expect(overview.body.pendingEmailChange.newEmail).toBe(newEmail);
    expect(overview.body.memberships).toHaveLength(1);

    // Yanlış gizli parça geçmez.
    const forged = token.replace(/.$/, (c) => (c === 'A' ? 'B' : 'A'));
    await request(app.getHttpServer()).post('/auth/email-change/confirm').send({ token: forged }).expect(400);

    mail.sent.length = 0;
    const done = await request(app.getHttpServer()).post('/auth/email-change/confirm').send({ token }).expect(200);
    expect(done.body.email).toBe(newEmail);
    expect(mail.sent.some((m) => m.to === owner.email && /adresiniz değişti/.test(m.subject))).toBe(true);
    // Bağlantı ikinci kez çalışmaz.
    await request(app.getHttpServer()).post('/auth/email-change/confirm').send({ token }).expect(400);
    expect((await login(owner.email, 'parola-12345')).status).toBe(401);
    expect((await login(newEmail, 'parola-12345')).status).toBe(200);
    const me = await as(app, owner.token).get('/me').expect(200);
    expect(me.body.user.email).toBe(newEmail);
    expect(me.body.user.emailVerified).toBe(true);
  });

  it('e-posta isteği iptal edilir; başka kişinin jetonu iptal edilmiş isteği onaylayamaz', async () => {
    const owner = await signup(app);
    const newEmail = uniqueEmail('iptal');
    mail.sent.length = 0;
    await as(app, owner.token).post('/me/email-change').send({ newEmail, currentPassword: 'parola-12345' }).expect(200);
    const token = /eposta-degistir#(\S+)/.exec(mail.sent.find((m) => m.to === newEmail)!.text)![1];
    await as(app, owner.token).delete('/me/email-change').expect(200);
    await request(app.getHttpServer()).post('/auth/email-change/confirm').send({ token }).expect(400);
  });

  it('yeniden doğrulama sınırı: 15 dakikada 5 hatalı parola denemesinden sonra doğru parola da beklemeye alınır', async () => {
    const owner = await signup(app);
    for (let i = 0; i < 3; i++) {
      await as(app, owner.token).post('/me/password').send({ currentPassword: `yanlis-${i}`, newPassword: 'yeni-parola-123' }).expect(403);
    }
    for (let i = 0; i < 2; i++) {
      await as(app, owner.token).post('/me/email-change').send({ newEmail: uniqueEmail('sinir'), currentPassword: `yanlis-${i}` }).expect(403);
    }
    const blocked = await as(app, owner.token).post('/me/password').send({ currentPassword: 'parola-12345', newPassword: 'yeni-parola-123' });
    expect(blocked.status).toBe(400);
    expect(blocked.body.code).toBe('TOO_MANY_REQUESTS');
    const blockedEmail = await as(app, owner.token).post('/me/email-change').send({ newEmail: uniqueEmail('sinir'), currentPassword: 'parola-12345' });
    expect(blockedEmail.body.code).toBe('TOO_MANY_REQUESTS');
    // Parola değişmedi, oturum açık kaldı.
    await as(app, owner.token).get('/me').expect(200);
    expect((await login(owner.email, 'parola-12345')).status).toBe(200);
    const kinds = (await as(app, owner.token).get('/me/security-events').expect(200)).body.items.map((e: any) => e.kind);
    expect(kinds.filter((k: string) => k === 'EMAIL_CHANGE_FAILED')).toHaveLength(2);
  });

  it('profil adı değişir; boş ad reddedilir', async () => {
    const owner = await signup(app);
    await as(app, owner.token).put('/me/profile').send({ fullName: ' ' }).expect(400);
    await as(app, owner.token).put('/me/profile').send({ fullName: 'Yeni  Ad Soyad' }).expect(200);
    const me = await as(app, owner.token).get('/me').expect(200);
    expect(me.body.user.fullName).toBe('Yeni Ad Soyad');
  });

  it('parola sıfırlama bütün oturumları kapatır', async () => {
    const owner = await signup(app);
    mail.sent.length = 0;
    await request(app.getHttpServer()).post('/auth/password/forgot').send({ email: owner.email }).expect(200);
    await new Promise((r) => setTimeout(r, 50));
    const link = mail.sent.find((m) => m.to === owner.email)!.text;
    const token = /sifre-yenile#(\S+)/.exec(link)![1];
    await new Promise((r) => setTimeout(r, 1100));
    await request(app.getHttpServer()).post('/auth/password/reset').send({ token, password: 'sifirlandi-123' }).expect(200);
    await as(app, owner.token).get('/me').expect(401);
    const fresh = await login(owner.email, 'sifirlandi-123');
    const list = await as(app, fresh.body.accessToken).get('/me/sessions').expect(200);
    expect(list.body.items).toHaveLength(1);
  });

  it('kişisel dökümde oturumlar ve güvenlik olayları var, gizli özetler yok; kendini silen kişinin kayıtları gider', async () => {
    const owner = await signup(app);
    const newEmail = uniqueEmail('dokum');
    await as(app, owner.token).post('/me/email-change').send({ newEmail, currentPassword: 'parola-12345' }).expect(200);
    const exp = await as(app, owner.token).get('/me/export').expect(200);
    expect(exp.body.security.sessions.length).toBeGreaterThan(0);
    expect(exp.body.security.emailChanges[0].newEmail).toBe(newEmail);
    expect(exp.body.security.securityEvents.map((e: any) => e.kind)).toContain('EMAIL_CHANGE_REQUESTED');
    expect(JSON.stringify(exp.body)).not.toMatch(/secretHash|secret_hash/);

    const accountExp = await as(app, owner.token, owner.accountId).get('/account/export').expect(200);
    expect(accountExp.body.settings).toEqual(
      expect.objectContaining({ permissionOverrides: [], supportTickets: [], branchWorkingHours: expect.any(Array), hrScoreSettings: [] }),
    );

    // Davetle gelen personel kendini silince oturum ve güvenlik kayıtları da gider.
    const roles = await as(app, owner.token, owner.accountId).get('/roles').expect(200);
    const role = roles.body.find((r: any) => r.name === 'Personel');
    const inv = await as(app, owner.token, owner.accountId)
      .post('/invitations')
      .send({ email: uniqueEmail('silinen'), roleId: role.id, units: [{ businessId: owner.businessId }] })
      .expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: 'Silinecek Kişi', password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    const staffUserId = (await as(app, acc.body.accessToken).get('/me').expect(200)).body.user.id;
    await as(app, acc.body.accessToken).post('/me/delete').send({ password: 'parola-12345' }).expect(200);
    const db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    try {
      const { rows } = await db.query(
        'SELECT (SELECT count(*) FROM user_sessions WHERE user_id = $1)::int AS s, (SELECT count(*) FROM user_security_events WHERE user_id = $1)::int AS e',
        [staffUserId],
      );
      expect(rows[0]).toEqual({ s: 0, e: 0 });
    } finally {
      await db.end();
    }
  });
});
