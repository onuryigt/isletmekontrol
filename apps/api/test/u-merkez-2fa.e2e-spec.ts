/**
 * u-merkez G10: panel kullanıcılarının iki adımlı doğrulaması (TOTP, RFC 6238).
 * Kurulum, giriş ikinci adımı, yedek kod, "bu cihazı hatırla", tekrar oynatma
 * ve kaba kuvvet koruması, kapatma, hesap sahibinin rol bazında zorunlu kılması.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { TwoFactorService } from '../src/account/two-factor.service';
import { openSecret, totpCode } from '../src/platform/totp';
import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

const PASSWORD = 'parola-12345';

describe('iki adımlı doğrulama (G10)', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let secret: string;
  let backupCodes: string[];
  let deviceToken: string;
  const http = () => request(app.getHttpServer());
  const login = (email: string, extra: Record<string, unknown> = {}) => http().post('/auth/login').send({ email, password: PASSWORD, ...extra }).expect(200);
  /** Kullanılmış adımı geri alır: aynı 30 sn içinde ikinci bir kod denemek için. */
  const resetStep = (userId: string) => db.query('UPDATE users SET totp_last_step = NULL WHERE id = $1', [userId]);

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, '2FA Kafe');
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  it('kapalıyken giriş değişmez; kurulum parola ister, anahtar şifreli saklanır', async () => {
    const plain = await login(A.email);
    expect(plain.body.accessToken).toBeTruthy();
    expect(plain.body.twoFactorRequired).toBeUndefined();
    expect((await as(app, A.token).get('/me/two-factor').expect(200)).body).toMatchObject({ enabled: false, backupCodesLeft: 0, trustedDevices: [] });

    await as(app, A.token).post('/me/two-factor/setup').send({ password: 'yanlis-parola' }).expect(400);
    const setup = await as(app, A.token).post('/me/two-factor/setup').send({ password: PASSWORD }).expect(200);
    secret = setup.body.secret;
    expect(secret).toMatch(/^[A-Z2-7]{32}$/);
    expect(setup.body.otpauthUri).toContain('otpauth://totp/');
    expect(setup.body.qrSvg).toContain('<svg');
    const row = (await db.query('SELECT totp_pending_secret, totp_secret, totp_enabled_at FROM users WHERE id = $1', [A.userId])).rows[0];
    expect(row.totp_pending_secret).not.toContain(secret);
    expect(openSecret(row.totp_pending_secret)).toBe(secret);
    expect(row.totp_secret).toBeNull();
    expect(row.totp_enabled_at).toBeNull();
    // Henüz açık değil: giriş tek adım.
    expect((await login(A.email)).body.accessToken).toBeTruthy();
  });

  it('kodla onaylanınca açılır, 10 yedek kod bir kez döner, diğer oturumlar kapanır', async () => {
    const other = (await login(A.email)).body.accessToken;
    await as(app, A.token).post('/me/two-factor/confirm').send({ code: '000000' }).expect(400);
    const ok = await as(app, A.token).post('/me/two-factor/confirm').send({ code: totpCode(secret) }).expect(200);
    backupCodes = ok.body.backupCodes;
    expect(backupCodes).toHaveLength(10);
    expect(new Set(backupCodes).size).toBe(10);
    const stored = (await db.query('SELECT totp_backup_codes FROM users WHERE id = $1', [A.userId])).rows[0].totp_backup_codes;
    expect(JSON.stringify(stored)).not.toContain(backupCodes[0].replace('-', ''));
    // Onaylayan oturum açık kalır; açılmadan önceki başka oturum kapanır.
    await as(app, A.token).get('/me/two-factor').expect(200);
    await as(app, other).get('/me').expect(401);
    const events = (await db.query("SELECT kind FROM user_security_events WHERE user_id = $1 AND kind LIKE 'TWO_FACTOR%'", [A.userId])).rows.map((r) => r.kind);
    expect(events).toContain('TWO_FACTOR_ENABLED');
  });

  it('giriş ikinci adım ister; aynı kod iki kez geçmez; hatalı kod kaydedilir', async () => {
    const first = await login(A.email);
    expect(first.body).toEqual({ twoFactorRequired: true, challenge: expect.any(String), expiresInSeconds: 300 });
    expect(first.body.accessToken).toBeUndefined();
    await http().post('/auth/login/2fa').send({ challenge: first.body.challenge, code: '123456' }).expect(400);
    await resetStep(A.userId);
    const code = totpCode(secret);
    const done = await http().post('/auth/login/2fa').send({ challenge: first.body.challenge, code }).expect(200);
    expect(done.body).toMatchObject({ accessToken: expect.any(String), deviceToken: null, backupCodeUsed: false, user: { email: A.email } });
    expect(done.body.accounts).toHaveLength(1);
    await as(app, done.body.accessToken, A.accountId).get('/me/access').expect(200);
    // Aynı kod ikinci kez (tekrar oynatma) reddedilir.
    const again = await login(A.email);
    await http().post('/auth/login/2fa').send({ challenge: again.body.challenge, code }).expect(400);
    // Sahte ya da başka türden jeton geçmez.
    await http().post('/auth/login/2fa').send({ challenge: A.token, code: totpCode(secret) }).expect(401);
    await http().post('/auth/login/2fa').send({ challenge: 'bozuk', code: '123456' }).expect(401);
  });

  it('yedek kod bir kez kullanılır; "bu cihazı hatırla" sonraki girişte ikinci adımı atlar', async () => {
    const step = await login(A.email);
    const done = await http().post('/auth/login/2fa').send({ challenge: step.body.challenge, code: backupCodes[0].toUpperCase(), rememberDevice: true }).expect(200);
    expect(done.body.backupCodeUsed).toBe(true);
    deviceToken = done.body.deviceToken;
    expect(deviceToken).toMatch(/^tdv_/);
    const used = await login(A.email);
    await http().post('/auth/login/2fa').send({ challenge: used.body.challenge, code: backupCodes[0] }).expect(400);
    const status = (await as(app, A.token).get('/me/two-factor').expect(200)).body;
    expect(status).toMatchObject({ enabled: true, backupCodesLeft: 9 });
    expect(status.trustedDevices).toHaveLength(1);
    // Hatırlanan cihaz: tek adım. Jetonun yalnız özeti saklanır.
    expect((await login(A.email, { deviceToken })).body.accessToken).toBeTruthy();
    expect((await db.query('SELECT count(*)::int AS n FROM user_trusted_devices WHERE token_hash = $1', [deviceToken])).rows[0].n).toBe(0);
    // Yanlış jeton işe yaramaz.
    expect((await login(A.email, { deviceToken: 'tdv_yanlis' })).body.twoFactorRequired).toBe(true);
    // Cihaz kaldırılınca yeniden ikinci adım.
    await as(app, A.token).delete(`/me/two-factor/devices/${status.trustedDevices[0].id}`).expect(200);
    expect((await login(A.email, { deviceToken })).body.twoFactorRequired).toBe(true);
  });

  it('cihaz listesi kişiye özel: başka kişi göremez, kaldıramaz', async () => {
    const step = await login(A.email);
    await resetStep(A.userId);
    const done = await http().post('/auth/login/2fa').send({ challenge: step.body.challenge, code: totpCode(secret), rememberDevice: true }).expect(200);
    const mine = (await as(app, A.token).get('/me/two-factor').expect(200)).body.trustedDevices;
    expect(mine).toHaveLength(1);
    const B = await signup(app, 'Başka 2FA');
    expect((await as(app, B.token).get('/me/two-factor').expect(200)).body.trustedDevices).toEqual([]);
    await as(app, B.token).delete(`/me/two-factor/devices/${mine[0].id}`).expect(404);
    expect((await login(A.email, { deviceToken: done.body.deviceToken })).body.accessToken).toBeTruthy();
  });

  it('hatırlanan cihaz 30 gün geçerli: 29. günde tek adım, 31. günde yine kod istenir', async () => {
    const step = await login(A.email);
    await resetStep(A.userId);
    const token = (await http().post('/auth/login/2fa').send({ challenge: step.body.challenge, code: totpCode(secret), rememberDevice: true }).expect(200)).body.deviceToken;
    const twoFactor = app.get(TwoFactorService);
    const real = twoFactor.now;
    const inDays = async (days: number) => {
      twoFactor.now = () => new Date(Date.now() + days * 86_400_000);
      return (await login(A.email, { deviceToken: token })).body;
    };
    try {
      expect((await inDays(29)).accessToken).toBeTruthy();
      expect((await inDays(31)).twoFactorRequired).toBe(true);
    } finally {
      twoFactor.now = real;
    }
  });

  it('15 dakikada 5 hatalı kod ikinci adımı geçici kapatır', async () => {
    const C = await signup(app, 'Kilit Kafe');
    const s = (await as(app, C.token).post('/me/two-factor/setup').send({ password: PASSWORD }).expect(200)).body.secret;
    await as(app, C.token).post('/me/two-factor/confirm').send({ code: totpCode(s) }).expect(200);
    const step = (await login(C.email)).body.challenge;
    for (let i = 0; i < 5; i++) await http().post('/auth/login/2fa').send({ challenge: step, code: '000000' }).expect(400);
    await resetStep(C.userId);
    const locked = await http().post('/auth/login/2fa').send({ challenge: step, code: totpCode(s) }).expect(429);
    expect(locked.body.code).toBe('TWO_FACTOR_LOCKED');
  });

  it('hesap sahibi rol için zorunlu kılar; açmayan kişi hesaba giremez, açınca girer', async () => {
    const owner = as(app, A.token, A.accountId);
    const roles = (await owner.get('/roles').expect(200)).body;
    const staffRole = roles.find((r: { name: string }) => r.name === 'Personel');
    const staffEmail = uniqueEmail('iki');
    const inv = await owner.post('/invitations').send({ email: staffEmail, roleId: staffRole.id, units: [{ branchId: A.branchId }] }).expect(201);
    const acc = await http().post('/invitations/accept').send({ token: inv.body.token, fullName: 'Personel Kişi', password: PASSWORD, acceptTerms: true, acceptPrivacyNotice: true }).expect(200);
    const staff = as(app, acc.body.accessToken, A.accountId);
    await staff.get('/branches').expect(200);

    // Personel rolü değiştiremez; yalnız sahip.
    await staff.put(`/roles/${staffRole.id}/two-factor`).send({ required: true }).expect(403);
    const set = await owner.put(`/roles/${staffRole.id}/two-factor`).send({ required: true }).expect(200);
    expect(set.body).toMatchObject({ roleId: staffRole.id, required: true, members: 1, enabled: 0 });
    const audit = await db.query("SELECT count(*)::int AS n FROM audit_logs WHERE account_id = $1 AND action = 'role.two_factor_updated'", [A.accountId]);
    expect(audit.rows[0].n).toBe(1);

    const blocked = await staff.get('/branches').expect(403);
    expect(blocked.body.code).toBe('TWO_FACTOR_REQUIRED');
    // Panelin açılışı ve kurulum uçları çalışır.
    expect((await staff.get('/me/access').expect(200)).body.twoFactor).toEqual({ required: true, enabled: false });
    expect((await as(app, acc.body.accessToken).get('/me/two-factor').expect(200)).body.requiredBy).toEqual([expect.objectContaining({ accountId: A.accountId, roleName: 'Personel' })]);
    const s = (await as(app, acc.body.accessToken).post('/me/two-factor/setup').send({ password: PASSWORD }).expect(200)).body.secret;
    await as(app, acc.body.accessToken).post('/me/two-factor/confirm').send({ code: totpCode(s) }).expect(200);
    await staff.get('/branches').expect(200);
    expect((await owner.get('/roles/two-factor').expect(200)).body.find((r: { roleId: string }) => r.roleId === staffRole.id)).toMatchObject({ required: true, members: 1, enabled: 1 });

    // Kapatınca yine engellenir.
    await db.query('UPDATE users SET totp_last_step = NULL WHERE email = $1', [staffEmail]);
    const off = await as(app, acc.body.accessToken).post('/me/two-factor/disable').send({ password: PASSWORD, code: totpCode(s) }).expect(200);
    expect(off.body).toEqual({ enabled: false, blockedAccounts: 1 });
    expect((await staff.get('/branches').expect(403)).body.code).toBe('TWO_FACTOR_REQUIRED');
    // Sahip zorunluluğu kaldırınca girer.
    await owner.put(`/roles/${staffRole.id}/two-factor`).send({ required: false }).expect(200);
    await staff.get('/branches').expect(200);
  });

  it('sahip kendi 2FA\'sı kapalıyken kendi rolünü zorunlu kılamaz (kendini kilitlemez)', async () => {
    const D = await signup(app, 'Sahip Kilit');
    const owner = as(app, D.token, D.accountId);
    const ownerRole = (await owner.get('/roles').expect(200)).body.find((r: { isOwner: boolean }) => r.isOwner);
    await owner.put(`/roles/${ownerRole.id}/two-factor`).send({ required: true }).expect(403);
    await owner.put(`/roles/${A.accountId}/two-factor`).send({ required: true }).expect(404);
  });

  it('yedek kodları yenileme ve kapatma parola + kod ister', async () => {
    await as(app, A.token).post('/me/two-factor/backup-codes').send({ password: PASSWORD, code: '000000' }).expect(400);
    await resetStep(A.userId);
    const renewed = await as(app, A.token).post('/me/two-factor/backup-codes').send({ password: PASSWORD, code: totpCode(secret) }).expect(200);
    expect(renewed.body.backupCodes).toHaveLength(10);
    await as(app, A.token).post('/me/two-factor/disable').send({ password: 'yanlis', code: renewed.body.backupCodes[0] }).expect(400);
    await as(app, A.token).post('/me/two-factor/disable').send({ password: PASSWORD, code: renewed.body.backupCodes[0] }).expect(200);
    const row = (await db.query('SELECT totp_secret, totp_enabled_at, totp_backup_codes FROM users WHERE id = $1', [A.userId])).rows[0];
    expect(row).toEqual({ totp_secret: null, totp_enabled_at: null, totp_backup_codes: null });
    expect((await db.query('SELECT count(*)::int AS n FROM user_trusted_devices WHERE user_id = $1 AND revoked_at IS NULL', [A.userId])).rows[0].n).toBe(0);
    expect((await login(A.email)).body.accessToken).toBeTruthy();
  });
});
