/**
 * SMS ile telefon doğrulaması (19. aşama): kayıt, yeni hesap ve telefon
 * değişikliği tek kullanımlık kodla; süre, deneme ve gönderim sınırları;
 * doğrulanmamış telefonla deneme başlatılamaması.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { MemorySmsSender } from '../src/phone/sms';
import { ChannelRuntime } from '../src/platform/channels.controller';
import { normalizePhone } from '../src/trial/trial';
import { as, createTestApp, markEmailVerified, testEnv, uniqueEmail, uniquePhone } from './helpers';

const PASSWORD = 'parola-12345';

describe('telefon doğrulaması (SMS açık)', () => {
  let app: INestApplication;
  let db: Client;
  const sms = new MemorySmsSender();
  const http = () => request(app.getHttpServer());
  const codeFor = (phone: string) => sms.lastCode(normalizePhone(phone)!);

  beforeAll(async () => {
    app = await createTestApp({ sms });
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    // Firma panelindeki "Kayıtta telefon numarasını SMS ile doğrula" açık (varsayılan kapalı).
    await db.query(`UPDATE platform_channels SET phone_verification = true WHERE kind = 'sms'`);
    await app.get(ChannelRuntime).refresh();
  });
  afterAll(async () => {
    await db.query(`UPDATE platform_channels SET phone_verification = false`);
    await db.end();
    await app.close();
  });
  // Testlerin hepsi aynı adresten gelir: IP sınırı yalnızca kendi testinde sayılsın.
  beforeEach(async () => {
    await db.query(`UPDATE phone_verifications SET ip_hash = NULL`);
  });

  const sendCode = (phone: string) => http().post('/auth/phone/code').send({ phone });
  const signupBody = (phone: string, phoneCode?: string, email = uniqueEmail('sms')) => ({
    fullName: 'SMS Kişi',
    email,
    phone,
    phoneCode,
    password: PASSWORD,
    businessName: 'SMS Kafe',
    acceptTerms: true,
    acceptPrivacyNotice: true,
  });
  const doSignup = (body: ReturnType<typeof signupBody>) => http().post('/auth/signup').send(body);

  async function verifiedSignup() {
    const phone = uniquePhone();
    await sendCode(phone).expect(200);
    const res = await doSignup(signupBody(phone, codeFor(phone))).expect(201);
    await markEmailVerified(res.body.user.id);
    return { token: res.body.accessToken as string, userId: res.body.user.id as string, accountId: res.body.account.id as string, phone };
  }

  it('kayıt formu doğrulamanın açık olduğunu öğrenir', async () => {
    const res = await http().get('/auth/phone/config').expect(200);
    expect(res.body).toMatchObject({ required: true, codeLength: 6, ttlMinutes: 5, resendSeconds: 60 });
  });

  it('kodsuz ya da kod istenmeden kayıt olunmaz', async () => {
    const phone = uniquePhone();
    const noCode = await doSignup(signupBody(phone)).expect(400);
    expect(noCode.body.code).toBe('PHONE_CODE_REQUIRED');
    const guessed = await doSignup(signupBody(phone, '123456')).expect(400);
    expect(guessed.body).toMatchObject({ code: 'PHONE_CODE_INVALID', attemptsLeft: 0 });
    const users = await db.query(`SELECT 1 FROM users WHERE phone = $1`, [phone]);
    expect(users.rowCount).toBe(0);
  });

  it('kod SMS ile gider; doğru kodla kayıt olunur, telefon doğrulanmış ve deneme verilmiş olur', async () => {
    const phone = uniquePhone();
    const sent = await sendCode(phone).expect(200);
    expect(sent.body).toMatchObject({ sent: true, retryAfterSec: 60 });
    const msg = sms.sent[sms.sent.length - 1];
    expect(msg.to).toBe(normalizePhone(phone));
    expect(msg.text).toMatch(/^[\x20-\x7E]+$/);
    expect(msg.text.length).toBeLessThanOrEqual(160);
    const code = codeFor(phone)!;

    const wrong = await doSignup(signupBody(phone, code === '000000' ? '111111' : '000000')).expect(400);
    expect(wrong.body).toMatchObject({ code: 'PHONE_CODE_INVALID', attemptsLeft: 4 });

    const ok = await doSignup(signupBody(phone, code)).expect(201);
    expect(ok.body.user).toMatchObject({ phone, phoneVerified: true });
    expect(ok.body.account).toMatchObject({ status: 'TRIAL', trialAvailable: true });

    // Kod tek kullanımlık: başka bir kayıtta işe yaramaz.
    const again = await doSignup(signupBody(phone, code)).expect(400);
    expect(again.body.code).toBe('PHONE_CODE_INVALID');

    const me = await as(app, ok.body.accessToken).get('/me').expect(200);
    expect(me.body.user.phoneVerified).toBe(true);
  });

  it('numara ve IP düz yazıyla saklanmaz', async () => {
    const phone = uniquePhone();
    await sendCode(phone).expect(200);
    const rows = await db.query(`SELECT * FROM phone_verifications WHERE phone_hash LIKE $1 OR code_hash LIKE $1`, [`%${phone.slice(1)}%`]);
    expect(rows.rowCount).toBe(0);
  });

  it('kayıt başka nedenle başarısız olursa doğru kod süresi içinde yeniden kullanılır', async () => {
    const existing = await verifiedSignup();
    const takenEmail = (await db.query(`SELECT email FROM users WHERE id = $1`, [existing.userId])).rows[0].email;
    const phone = uniquePhone();
    await sendCode(phone).expect(200);
    const code = codeFor(phone)!;
    await doSignup(signupBody(phone, code, takenEmail)).expect(409);
    await doSignup(signupBody(phone, code)).expect(201);
  });

  it('aynı numaraya 60 saniye içinde ikinci kod istenmez', async () => {
    const phone = uniquePhone();
    await sendCode(phone).expect(200);
    const res = await sendCode(phone).expect(429);
    expect(res.body.code).toBe('PHONE_CODE_RESEND_LIMIT');
    expect(res.body.retryAfterSec).toBeGreaterThan(0);
    expect(res.body.retryAfterSec).toBeLessThanOrEqual(60);
  });

  it('yeni kod istenince eskisi geçersiz olur', async () => {
    const phone = uniquePhone();
    await sendCode(phone).expect(200);
    const first = codeFor(phone)!;
    // Bekleme süresini geçmiş gibi yap.
    await db.query(`UPDATE phone_verifications SET created_at = created_at - interval '2 minutes'`);
    await sendCode(phone).expect(200);
    const second = codeFor(phone)!;
    if (first !== second) {
      const old = await doSignup(signupBody(phone, first)).expect(400);
      expect(old.body.code).toBe('PHONE_CODE_INVALID');
    }
    await doSignup(signupBody(phone, second)).expect(201);
  });

  it('5 yanlış denemeden sonra doğru kod da geçmez', async () => {
    const phone = uniquePhone();
    await sendCode(phone).expect(200);
    const code = codeFor(phone)!;
    const wrong = code === '999999' ? '888888' : '999999';
    for (let left = 4; left >= 0; left--) {
      const r = await doSignup(signupBody(phone, wrong)).expect(400);
      expect(r.body.attemptsLeft).toBe(left);
    }
    const late = await doSignup(signupBody(phone, code)).expect(400);
    expect(late.body).toMatchObject({ code: 'PHONE_CODE_INVALID', attemptsLeft: 0 });
  });

  it('süresi geçen kod kullanılamaz', async () => {
    const phone = uniquePhone();
    await sendCode(phone).expect(200);
    await db.query(`UPDATE phone_verifications SET expires_at = now() - interval '1 second' WHERE used_at IS NULL`);
    const r = await doSignup(signupBody(phone, codeFor(phone))).expect(400);
    expect(r.body.code).toBe('PHONE_CODE_INVALID');
  });

  it('yalnızca Türkiye cep telefonlarına kod gönderilir', async () => {
    const before = sms.sent.length;
    for (const phone of ['+44 7700 900123', '0212 123 45 67', '+1 900 555 0100']) {
      const r = await sendCode(phone).expect(400);
      expect(r.body.code).toBe('PHONE_INVALID');
    }
    expect(sms.sent.length).toBe(before);
  });

  it('SMS gönderilemezse hata döner ve o kod kullanılamaz', async () => {
    const phone = uniquePhone();
    sms.failNext = true;
    const r = await sendCode(phone).expect(502);
    expect(r.body.code).toBe('SMS_SEND_FAILED');
    const row = await db.query(`SELECT used_at FROM phone_verifications ORDER BY created_at DESC LIMIT 1`);
    expect(row.rows[0].used_at).not.toBeNull();
  });

  it('aynı IP adresinden saatte en fazla 10 kod istenir', async () => {
    for (let i = 0; i < 10; i++) await sendCode(uniquePhone()).expect(200);
    const r = await sendCode(uniquePhone()).expect(429);
    expect(r.body.code).toBe('PHONE_CODE_RESEND_LIMIT');
  });

  it('yeni hesap: doğrulanmamış telefonla deneme başlatılamaz, önce kod istenir', async () => {
    const u = await verifiedSignup();
    // Bu aşamadan önce kayıt olmuş gibi: telefon doğrulanmamış, deneme hiç kullanılmamış.
    await db.query(`UPDATE users SET phone_verified_at = NULL WHERE id = $1`, [u.userId]);
    await db.query(`DELETE FROM trial_claims WHERE kind = 'USER' AND account_id = $1`, [u.accountId]);
    await db.query(`DELETE FROM trial_claims WHERE kind = 'PHONE' AND account_id = $1`, [u.accountId]);
    const body = { accountName: 'İkinci Grup', businessName: 'İkinci Kafe' };
    const blocked = await as(app, u.token).post('/accounts').send(body).expect(400);
    expect(blocked.body.code).toBe('PHONE_NOT_VERIFIED');

    await db.query(`UPDATE phone_verifications SET created_at = created_at - interval '2 minutes'`);
    await as(app, u.token).post('/me/phone/code').send({ phone: u.phone, purpose: 'NEW_ACCOUNT' }).expect(200);
    const code = codeFor(u.phone)!;
    const ok = await as(app, u.token).post('/accounts').send({ ...body, phoneCode: code }).expect(201);
    expect(ok.body.account).toMatchObject({ status: 'TRIAL', trialAvailable: true });
    const me = await as(app, u.token).get('/me').expect(200);
    expect(me.body.user.phoneVerified).toBe(true);

    // Telefon artık doğrulanmış: üçüncü hesap kod istemez (deneme yine kişi başına bir kez).
    const third = await as(app, u.token).post('/accounts').send({ accountName: 'Üçüncü', businessName: 'Üçüncü Kafe' }).expect(201);
    expect(third.body.account.trialAvailable).toBe(false);
  });

  it('kayıt kodu başka amaçta, bir kişinin kodu başka kişide geçmez', async () => {
    const a = await verifiedSignup();
    const b = await verifiedSignup();
    const phone = uniquePhone();
    await sendCode(phone).expect(200);
    const r1 = await as(app, a.token).put('/me/phone').send({ phone, phoneCode: codeFor(phone) }).expect(400);
    expect(r1.body.code).toBe('PHONE_CODE_INVALID');

    const phone2 = uniquePhone();
    await as(app, a.token).post('/me/phone/code').send({ phone: phone2, purpose: 'CHANGE' }).expect(200);
    const r2 = await as(app, b.token).put('/me/phone').send({ phone: phone2, phoneCode: codeFor(phone2) }).expect(400);
    expect(r2.body.code).toBe('PHONE_CODE_INVALID');
  });

  it('telefon değişikliği yeni numaraya giden kodla yapılır', async () => {
    const u = await verifiedSignup();
    const same = await as(app, u.token).post('/me/phone/code').send({ phone: u.phone, purpose: 'CHANGE' }).expect(400);
    expect(same.body.code).toBe('PHONE_SAME');

    const next = uniquePhone();
    const noCode = await as(app, u.token).put('/me/phone').send({ phone: next }).expect(400);
    expect(noCode.body.code).toBe('PHONE_CODE_REQUIRED');

    await as(app, u.token).post('/me/phone/code').send({ phone: next, purpose: 'CHANGE' }).expect(200);
    const res = await as(app, u.token).put('/me/phone').send({ phone: next, phoneCode: codeFor(next) }).expect(200);
    expect(res.body.user).toMatchObject({ phone: next, phoneVerified: true });
    // Eski numaranın deneme kaydı durur: o numarayla yeni kayıt denemesiz başlar.
    await db.query(`UPDATE phone_verifications SET created_at = created_at - interval '2 minutes'`);
    await sendCode(u.phone).expect(200);
    const reuse = await doSignup(signupBody(u.phone, codeFor(u.phone))).expect(201);
    expect(reuse.body.account).toMatchObject({ trialAvailable: false, statusReason: 'TRIAL_NOT_AVAILABLE' });
  });

  it('başka kişinin telefonuna geçilemez', async () => {
    const a = await verifiedSignup();
    const b = await verifiedSignup();
    await db.query(`UPDATE phone_verifications SET created_at = created_at - interval '2 minutes'`);
    await as(app, a.token).post('/me/phone/code').send({ phone: b.phone, purpose: 'CHANGE' }).expect(200);
    await as(app, a.token).put('/me/phone').send({ phone: b.phone, phoneCode: codeFor(b.phone) }).expect(409);
  });

  it('günlük toplam SMS sınırı aşılınca kod gönderilmez', async () => {
    await db.query(
      `INSERT INTO phone_verifications (id, purpose, phone_hash, code_hash, expires_at, used_at, created_at)
       SELECT gen_random_uuid(), 'SIGNUP', 'sinir-' || g, 'x', now(), now(), now() FROM generate_series(1, 500) g`,
    );
    try {
      const r = await sendCode(uniquePhone()).expect(503);
      expect(r.body.code).toBe('SMS_DAILY_LIMIT');
    } finally {
      await db.query(`DELETE FROM phone_verifications WHERE phone_hash LIKE 'sinir-%'`);
    }
  });
});

describe('telefon doğrulaması (SMS kapalı)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    app = await createTestApp();
  });
  afterAll(async () => {
    await app.close();
  });

  it('kod istenemez; kayıt ve telefon değişikliği kodsuz olur, telefon doğrulanmamış kalır', async () => {
    const http = request(app.getHttpServer());
    const cfg = await http.get('/auth/phone/config').expect(200);
    expect(cfg.body.required).toBe(false);
    const off = await request(app.getHttpServer()).post('/auth/phone/code').send({ phone: uniquePhone() }).expect(400);
    expect(off.body.code).toBe('PHONE_VERIFICATION_OFF');

    const res = await request(app.getHttpServer())
      .post('/auth/signup')
      .send({ fullName: 'Kodsuz', email: uniqueEmail('kodsuz'), phone: uniquePhone(), password: PASSWORD, businessName: 'Kafe', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(201);
    expect(res.body.user.phoneVerified).toBe(false);
    expect(res.body.account.trialAvailable).toBe(true);
    const next = uniquePhone();
    const changed = await as(app, res.body.accessToken).put('/me/phone').send({ phone: next }).expect(200);
    expect(changed.body.user).toMatchObject({ phone: next, phoneVerified: false });
  });
});
