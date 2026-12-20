/**
 * Firma paneli, İletişim ayarları: "Kayıtta telefon numarasını SMS ile
 * doğrula" anahtarı. Varsayılan kapalı: kayıt yalnız e-posta koduyla tamamlanır
 * ve hiç SMS gönderilmez. Açıkken eski SMS doğrulama davranışı geçerlidir.
 * SMS sağlayıcısı kapalıyken anahtar açılamaz.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { MemoryMailSender } from '../src/mail/mail';
import { MemorySmsSender } from '../src/phone/sms';
import { totpCode } from '../src/platform/totp';
import { normalizePhone } from '../src/trial/trial';
import { as, createTestApp, testEnv, uniqueEmail, uniquePhone, signup } from './helpers';

const cli = require('../scripts/platform-admin.js');
const PATH = '/platform/channels';
const REASON = 'Kayıt doğrulama politikası';

async function staff(app: INestApplication, role: string) {
  const user = await signup(app, 'Firma');
  await cli.run(testEnv().ownerUrl, { command: 'ekle', email: user.email, role }, () => undefined);
  const api = as(app, user.token);
  const setup = await api.post('/platform/2fa/setup').send({ password: 'parola-12345' }).expect(200);
  const login = await api.post('/platform/2fa/confirm').send({ code: totpCode(setup.body.secret, new Date()) }).expect(200);
  const headers = { 'X-Platform-Session': login.body.platformSession };
  return {
    user,
    get: () => api.get(PATH).set(headers),
    toggle: (enabled: boolean, reason = REASON) => api.put(PATH + '/sms/verification').set(headers).send({ enabled, reason }),
  };
}

const body = (phone: string, email: string, phoneCode?: string) => ({
  fullName: 'Kayıt Kişi', email, phone, phoneCode, password: 'parola-12345', businessName: 'Kayıt Kafe',
  acceptTerms: true, acceptPrivacyNotice: true,
});

describe('kayıtta telefon doğrulaması anahtarı (SMS sağlayıcısı açık)', () => {
  let app: INestApplication;
  const sms = new MemorySmsSender();
  const mail = new MemoryMailSender();
  const db = new Client({ connectionString: testEnv().ownerUrl });
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    app = await createTestApp({ sms, mail });
    await db.connect();
    await db.query('UPDATE platform_channels SET phone_verification = false');
  });
  afterAll(async () => {
    await db.query('UPDATE platform_channels SET phone_verification = false');
    await db.end();
    await app.close();
  });

  it('varsayılan kapalı: kayıt yalnız e-posta koduyla tamamlanır, hiç SMS gönderilmez', async () => {
    const before = sms.sent.length;
    const cfg = await http().get('/auth/phone/config').expect(200);
    expect(cfg.body.required).toBe(false);
    await http().post('/auth/phone/code').send({ phone: uniquePhone() }).expect(400);
    const email = uniqueEmail('eposta');
    const res = await http().post('/auth/signup').send(body(uniquePhone(), email)).expect(201);
    expect(res.body.user).toMatchObject({ phoneVerified: false, emailVerified: false });
    const message = mail.sent.find((m) => m.to === email)!;
    const code = /(\d{6})$/.exec(message.subject)![1];
    await as(app, res.body.accessToken).post('/auth/email/verify').send({ code }).expect(200);
    const me = await as(app, res.body.accessToken).get('/me').expect(200);
    expect(me.body.user).toMatchObject({ emailVerified: true, phoneVerified: false });
    // Telefon değişikliği de kod istemez.
    await as(app, res.body.accessToken).put('/me/phone').send({ phone: uniquePhone() }).expect(200);
    expect(sms.sent.length).toBe(before);
  });

  it('yalnız yönetici değiştirir; açıkken eski SMS davranışı, kapatınca e-postaya döner; işlem kaydında değer yok', async () => {
    const support = await staff(app, 'destek');
    const ops = await staff(app, 'operasyon');
    await support.toggle(true).expect(403);
    await ops.toggle(true).expect(403);
    const owner = await staff(app, 'yonetici');
    const initial = await owner.get().expect(200);
    expect(initial.body.phoneVerification).toEqual({ enabled: false, available: true, active: false });
    await owner.toggle(true, 'kısa').expect(400);
    const on = await owner.toggle(true).expect(200);
    expect(on.body).toEqual({ enabled: true, available: true, active: true });
    expect((await http().get('/auth/phone/config').expect(200)).body.required).toBe(true);

    const phone = uniquePhone();
    const missing = await http().post('/auth/signup').send(body(phone, uniqueEmail('sms'))).expect(400);
    expect(missing.body.code).toBe('PHONE_CODE_REQUIRED');
    await http().post('/auth/phone/code').send({ phone }).expect(200);
    const code = sms.lastCode(normalizePhone(phone)!);
    const ok = await http().post('/auth/signup').send(body(phone, uniqueEmail('sms'), code)).expect(201);
    expect(ok.body.user.phoneVerified).toBe(true);

    await owner.toggle(false).expect(200);
    expect((await http().get('/auth/phone/config').expect(200)).body.required).toBe(false);
    const audit = await db.query("SELECT meta, reason FROM platform_audit_logs WHERE actor_user_id=$1 AND action='channels.phone_verification' ORDER BY created_at", [owner.user.userId]);
    expect(audit.rows).toEqual([{ meta: { enabled: true }, reason: REASON }, { meta: { enabled: false }, reason: REASON }]);
  });
});

describe('kayıtta telefon doğrulaması anahtarı (SMS sağlayıcısı kapalı)', () => {
  let app: INestApplication;
  const db = new Client({ connectionString: testEnv().ownerUrl });

  beforeAll(async () => {
    app = await createTestApp();
    await db.connect();
  });
  afterAll(async () => {
    await db.query('UPDATE platform_channels SET phone_verification = false');
    await db.end();
    await app.close();
  });

  it('anahtar açılamaz; durum "kullanılamaz" görünür', async () => {
    const owner = await staff(app, 'yonetici');
    const res = await owner.toggle(true).expect(400);
    expect(res.body.message).toMatch(/SMS sağlayıcısı kapalıyken/);
    const view = await owner.get().expect(200);
    expect(view.body.phoneVerification).toEqual({ enabled: false, available: false, active: false });
    const row = await db.query("SELECT phone_verification FROM platform_channels WHERE kind='sms'");
    expect(row.rows[0].phone_verification).toBe(false);
  });
});
