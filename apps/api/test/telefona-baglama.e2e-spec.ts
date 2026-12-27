/**
 * Çalışanın telefonunu bağlama: yöneticinin ürettiği süreli, tek kullanımlık
 * bağlantı. Parolası olan kişinin parolası yalnız kendisindedir; iki adımlı
 * doğrulama atlanmaz; kasa personeli giriş bilgisini kendisi belirler.
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import request from 'supertest';

import { PhoneLinkService } from '../src/members/phone-link.service';
import { openSecret, totpCode } from '../src/platform/totp';
import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';
import { posKit } from './pos-helpers';

jest.setTimeout(180_000);
const PASSWORD = 'parola-12345';
const PHONE = 'RoofPOS/12 CFNetwork/1490 Darwin/23.0 (iPhone)';

describe('telefona bağlama', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let kit: ReturnType<typeof posKit>;
  let mgr: { token: string; membershipId: string };
  const api = (p: { token: string }) => as(app, p.token, A.accountId);
  const anon = (path: string, body: object) => request(app.getHttpServer()).post('/auth/phone-link/' + path).set('User-Agent', PHONE).set('X-App-Version', '3.4.0').send(body);
  const create = async (id: string, by: { token: string } = A) => (await api(by).post(`/members/${id}/phone-link`).expect(201)).body;
  const invalid = async (path: string, body: object) => expect((await anon(path, body).expect(404)).body.code).toBe('PHONE_LINK_INVALID');
  const person = async (role = 'Personel') => {
    const p = await kit.invite(role, [{ branchId: A.branchId }], 'Ayşe Bağlı');
    const u = (await db.query('SELECT u.id, u.email, u.password_hash FROM users u JOIN memberships m ON m.user_id = u.id WHERE m.id = $1', [p.membershipId])).rows[0];
    return { ...p, userId: u.id as string, email: u.email as string, passwordHash: u.password_hash as string };
  };
  const till = async (over: object = {}) => (await api(A).post('/members/till').send({ id: randomUUID(), fullName: 'Kasa Kişi', roleId: staffRole, branchIds: [A.branchId], shiftEnabled: true, ...over }).expect(201)).body as { member: { id: string; user: { id: string } }; pin: string };
  const setupBody = (token: string, email = uniqueEmail('bagla')) => ({ token, email, password: 'yeni-parola-1', acceptTerms: true, acceptPrivacyNotice: true });
  const audits = async (id: string) => (await db.query("SELECT action FROM audit_logs WHERE entity_id = $1 AND action LIKE 'member.phone_link%' ORDER BY created_at", [id])).rows.map((r) => r.action);
  let staffRole: string;

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Bağlama');
    await api(A).put('/modules/POS').send({ enabled: true }).expect(200);
    kit = posKit(() => app, () => A);
    staffRole = (await api(A).get('/roles').expect(200)).body.find((r: any) => r.name === 'Personel').id;
    mgr = await kit.invite('Şube Müdürü', [{ branchId: A.branchId }], 'Mine Müdür');
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('kişi bağlantıyla ve kendi parolasıyla girer; jeton saklanmaz, cihaz ve sürüm listede görünür', async () => {
    const p = await person();
    const link = await create(p.membershipId, mgr);
    expect(link).toMatchObject({ mode: 'LOGIN', status: 'WAITING', createdByName: 'Mine Müdür', qrSvg: expect.stringContaining('<svg') });
    expect(link.url).toMatch(new RegExp(`/m/baglan#${link.token}$`));
    const secret = link.token.split('.')[2];
    const [row] = (await db.query('SELECT row_to_json(l)::text AS t FROM member_phone_links l WHERE membership_id = $1', [p.membershipId])).rows;
    expect(row.t).not.toContain(secret);
    expect((await db.query("SELECT 1 FROM audit_logs WHERE entity_id = $1 AND meta::text LIKE '%' || $2 || '%'", [p.membershipId, secret])).rowCount).toBe(0);

    const seen = (await anon('preview', { token: link.token }).expect(200)).body;
    expect(seen).toEqual({ mode: 'LOGIN', accountName: expect.any(String), fullName: 'Ayşe Bağlı', emailHint: expect.stringMatching(/^.\*\*\*@/), expiresAt: link.expiresAt });
    const res = (await anon('login', { token: link.token, password: PASSWORD }).expect(200)).body;
    expect(res).toMatchObject({ accountId: A.accountId, user: { id: p.userId } });
    await api({ token: res.accessToken }).get('/me/access').expect(200);
    expect((await api(mgr).get(`/members/${p.membershipId}/phone-link`).expect(200)).body).toMatchObject({ mode: 'LOGIN', link: { status: 'USED' } });
    expect((await api(mgr).get(`/members/${p.membershipId}/sessions`).expect(200)).body.items).toContainEqual(expect.objectContaining({ app: true, appVersion: '3.4.0' }));
    // İkinci kullanım yok.
    await invalid('login', { token: link.token, password: PASSWORD });
    await invalid('preview', { token: link.token });
    expect(await audits(p.membershipId)).toEqual(['member.phone_link_created', 'member.phone_link_used']);
  });

  it('parolası olan kişinin parolası bu yoldan belirlenemez ve değişmez', async () => {
    const p = await person();
    const { token } = await create(p.membershipId);
    await invalid('setup', setupBody(token));
    await invalid('setup', setupBody(token, p.email));
    expect((await db.query('SELECT email, password_hash FROM users WHERE id = $1', [p.userId])).rows[0]).toEqual({ email: p.email, password_hash: p.passwordHash });
    const bad = (await anon('login', { token, password: 'yanlis-parola' }).expect(401)).body;
    expect(bad).toMatchObject({ code: 'PHONE_LINK_WRONG_PASSWORD', attemptsLeft: 4 });
    expect(bad.accessToken).toBeUndefined();
    await anon('login', { token }).expect(400);
    // Doğru parola hâlâ geçer.
    await anon('login', { token, password: PASSWORD }).expect(200);
  });

  it('eşzamanlı kullanımda yalnız biri geçer; hatalı parola sınırı eşzamanlı isteklerle de aşılmaz', async () => {
    const p = await person();
    const one = await create(p.membershipId);
    const all = await Promise.all([1, 2, 3, 4].map(() => anon('login', { token: one.token, password: PASSWORD })));
    expect(all.filter((r) => r.status === 200)).toHaveLength(1);
    expect(all.filter((r) => r.status === 404)).toHaveLength(3);

    const two = await create(p.membershipId);
    const wrong = await Promise.all(Array.from({ length: 8 }, () => anon('login', { token: two.token, password: 'yanlis-parola' })));
    expect(wrong.filter((r) => r.status === 401)).toHaveLength(5);
    expect(wrong.filter((r) => r.status === 404)).toHaveLength(3);
    await invalid('login', { token: two.token, password: PASSWORD });
    // Yeni bağlantı üretmek deneme hakkını sınırsız yenilemez.
    for (let i = 0; i < 2; i += 1) {
      const next = await create(p.membershipId);
      for (let k = 0; k < 5; k += 1) await anon('login', { token: next.token, password: 'yanlis-parola' }).expect(401);
    }
    const last = await create(p.membershipId);
    expect((await anon('login', { token: last.token, password: PASSWORD }).expect(429)).body.code).toBe('PHONE_LINK_TRY_LIMIT');
  });

  it('iki adımlı doğrulaması açık kişide bağlantı oturum açmaz, ikinci adım ister', async () => {
    const p = await person();
    const setup = await as(app, p.token).post('/me/two-factor/setup').send({ password: PASSWORD }).expect(200);
    await as(app, p.token).post('/me/two-factor/confirm').send({ code: totpCode(setup.body.secret, new Date()) }).expect(200);
    const link = await create(p.membershipId);
    const res = (await anon('login', { token: link.token, password: PASSWORD }).expect(200)).body;
    expect(res).toEqual({ twoFactorRequired: true, challenge: expect.any(String), expiresInSeconds: expect.any(Number) });
    await request(app.getHttpServer()).post('/auth/login/2fa').send({ challenge: res.challenge, code: '000000' }).expect(400);
    await db.query('UPDATE users SET totp_last_step = NULL WHERE id = $1', [p.userId]);
    const secret = openSecret((await db.query('SELECT totp_secret FROM users WHERE id = $1', [p.userId])).rows[0].totp_secret);
    const done = await request(app.getHttpServer()).post('/auth/login/2fa').send({ challenge: res.challenge, code: totpCode(secret, new Date()) }).expect(200);
    expect(done.body.accessToken).toBeTruthy();
  });

  it('kasa personeli e-postasını ve parolasını kendisi belirler; PIN’i ve üyeliği durur', async () => {
    const t = await till();
    const id = t.member.id;
    const link = await create(id, mgr);
    expect(link.mode).toBe('SETUP');
    await invalid('login', { token: link.token, password: '!' });
    expect((await anon('setup', setupBody(link.token, A.email)).expect(409)).body.code).toBe('PHONE_LINK_EMAIL_USED');
    await anon('setup', { ...setupBody(link.token), acceptTerms: false }).expect(400);
    await anon('setup', { ...setupBody(link.token), password: 'kisa' }).expect(400);
    const bodies = [1, 2, 3].map(() => setupBody(link.token));
    const all = await Promise.all(bodies.map((b) => anon('setup', b)));
    expect(all.map((r) => r.status).sort()).toEqual([200, 404, 404]);
    const i = all.findIndex((r) => r.status === 200);
    expect(all[i].body).toMatchObject({ accountId: A.accountId, user: { email: bodies[i].email, emailVerified: false } });
    await api({ token: all[i].body.accessToken }).get('/me/access').expect(200);
    await request(app.getHttpServer()).post('/auth/login').send({ email: bodies[i].email, password: 'yeni-parola-1' }).expect(200);
    const row = (await api(A).get('/members').expect(200)).body.find((m: any) => m.id === id);
    expect(row).toMatchObject({ loginType: 'PANEL', user: { email: bodies[i].email } });
    expect((await db.query('SELECT 1 FROM pos_staff_pins WHERE membership_id = $1', [id])).rowCount).toBe(1);
    expect((await db.query('SELECT count(*)::int AS n FROM legal_acceptances WHERE user_id = $1', [t.member.user.id])).rows[0].n).toBeGreaterThan(0);
    // Parolası olduktan sonra yeni bağlantı parola belirletmez.
    const again = await create(id);
    expect(again.mode).toBe('LOGIN');
    await invalid('setup', setupBody(again.token));
  });

  it('süre dolunca, yenisi üretilince, iptal edilince, pasife alınınca ve üretenin yetkisi kalkınca ölür', async () => {
    const p = await person();
    const first = await create(p.membershipId);
    const second = await create(p.membershipId);
    await invalid('login', { token: first.token, password: PASSWORD });
    await api(A).delete(`/members/${p.membershipId}/phone-link`).expect(200);
    await invalid('login', { token: second.token, password: PASSWORD });

    const third = await create(p.membershipId);
    const service = app.get(PhoneLinkService);
    service.now = () => new Date(Date.now() + 16 * 60_000);
    await invalid('login', { token: third.token, password: PASSWORD });
    service.now = () => new Date();

    // Pasife alınıp yeniden etkinleştirilen kişide eski bağlantı dirilmez.
    const fourth = await create(p.membershipId);
    await api(A).patch('/members/' + p.membershipId).send({ status: 'DISABLED' }).expect(200);
    expect((await api(A).post(`/members/${p.membershipId}/phone-link`).expect(409)).body.code).toBe('PHONE_LINK_PERSON_PASSIVE');
    await api(A).patch('/members/' + p.membershipId).send({ status: 'ACTIVE' }).expect(200);
    await invalid('login', { token: fourth.token, password: PASSWORD });

    const other = await kit.invite('Şube Müdürü', [{ branchId: A.branchId }], 'Giden Müdür');
    const fifth = await create(p.membershipId, other);
    await api(A).patch('/members/' + other.membershipId).send({ roleId: staffRole }).expect(200);
    await invalid('login', { token: fifth.token, password: PASSWORD });

    const [account, link] = fifth.token.split('.');
    for (const token of ['x', `${account}.${link}.${'A'.repeat(43)}`, `${randomUUID()}.${link}.${fifth.token.split('.')[2]}`]) await invalid('preview', { token });
  });

  it('yetki: kendisi, hesap sahibi, kapsam dışı ve geniş yetkili kişi için üretilemez', async () => {
    const owner = (await api(A).get('/members').expect(200)).body.find((m: any) => m.role.isOwner).id;
    const wide = await person('İşletme Yöneticisi');
    const branch = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Uzak' }).expect(201)).body.id;
    const far = await kit.invite('Personel', [{ branchId: branch }], 'Uzak Kişi');
    const staff = await person();
    for (const [id, code] of [[mgr.membershipId, 'MEMBER_SELF'], [owner, 'MEMBER_OWNER'], [far.membershipId, 'MEMBER_NOT_COVERED'], [wide.membershipId, 'MEMBER_WIDER_RIGHTS']]) {
      for (const res of [await api(mgr).post(`/members/${id}/phone-link`), await api(mgr).get(`/members/${id}/phone-link`), await api(mgr).delete(`/members/${id}/phone-link`)]) {
        expect({ code: res.body.code, status: res.status }).toEqual({ code, status: 403 });
      }
    }
    await api(staff).post(`/members/${far.membershipId}/phone-link`).expect(403);
    const B = await signup(app, 'Komşu');
    await as(app, B.token, B.accountId).post(`/members/${staff.membershipId}/phone-link`).expect(404);
  });
});
