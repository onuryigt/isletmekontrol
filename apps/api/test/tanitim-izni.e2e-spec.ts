/** Tanıtım e-postası izni ve kaydın geldiği kampanya (docs/sozlesme/tanitim-izni.md). */
import type { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { totpCode } from '../src/platform/totp';
import { as, createTestApp, signup, testEnv, uniqueEmail, uniquePhone } from './helpers';

const cli = require('../scripts/platform-admin.js');

jest.setTimeout(120_000);

describe('tanıtım e-postası izni ve kayıt kaynağı', () => {
  let app: INestApplication;
  let db: Client;
  let hq: (path: string) => request.Test;
  const http = () => request(app.getHttpServer());
  const register = async (extra: object = {}) =>
    (await http().post('/auth/signup').send({ fullName: 'Ece Deneme', email: uniqueEmail('izin'), phone: uniquePhone(), password: 'parola-12345', businessName: 'İzin Kafe', acceptTerms: true, acceptPrivacyNotice: true, ...extra }).expect(201)).body;
  const own = (token: string) => as(app, token);
  const allowed = async (token: string) => (await own(token).get('/me/account').expect(200)).body.user.marketingEmails;

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    const admin = await signup(app, 'Firma');
    await cli.run(testEnv().ownerUrl, { command: 'ekle', email: admin.email, role: 'yonetici' }, () => undefined);
    const api = as(app, admin.token);
    const setup = await api.post('/platform/2fa/setup').send({ password: 'parola-12345' }).expect(200);
    const login = await api.post('/platform/2fa/confirm').send({ code: totpCode(setup.body.secret, new Date()) }).expect(200);
    hq = (path) => api.get(path).set({ 'X-Platform-Session': login.body.platformSession });
  });
  afterAll(async () => { await db?.end(); await app?.close(); });

  it('işaretlenmeden izin verilmiş sayılmaz; form yeni alanları kabul ettiğini söyler', async () => {
    expect((await http().get('/auth/signup/form').expect(200)).body.accepts).toEqual(['marketingEmails', 'source']);
    for (const extra of [{}, { marketingEmails: false }]) expect(await allowed((await register(extra)).accessToken)).toBe(false);
    await http().post('/auth/signup').send({ marketingEmails: 'evet' }).expect(400);
  });

  it('kayıtta verilen izin ve kampanya adı yönetimde görünür; kişi izni geri alır ve yeniden verir', async () => {
    const r = await register({ marketingEmails: true, source: { source: 'google', medium: 'cpc', campaign: ' yeni-yil ' } });
    expect(await allowed(r.accessToken)).toBe(true);
    const seen = async () => (await hq(`/platform/accounts/${r.account.id}`).expect(200)).body;
    const first = await seen();
    expect(first.account.signupSource).toEqual({ source: 'google', medium: 'cpc', campaign: 'yeni-yil' });
    expect(first.members[0]).toMatchObject({ isOwner: true, marketingEmails: true });

    expect((await own(r.accessToken).put('/me/marketing-emails').send({ enabled: false }).expect(200)).body).toEqual({ marketingEmails: false });
    expect(await allowed(r.accessToken)).toBe(false);
    expect((await seen()).members[0].marketingEmails).toBe(false);
    // Geri alınan iznin anı da durur: ne zaman verildi, ne zaman alındı sorusu yanıtsız kalmaz.
    const events = async () => (await db.query("SELECT meta FROM user_security_events WHERE user_id = $1 AND kind = 'PROFILE_UPDATED' ORDER BY created_at", [r.user.id])).rows.map((x) => x.meta);
    expect(await events()).toEqual([{ field: 'marketingEmails', enabled: false }]);
    // Aynı isteğin tekrarı yeni kayıt açmaz.
    await own(r.accessToken).put('/me/marketing-emails').send({ enabled: false }).expect(200);
    expect(await events()).toHaveLength(1);
    await own(r.accessToken).put('/me/marketing-emails').send({ enabled: true }).expect(200);
    expect(await allowed(r.accessToken)).toBe(true);
    await own(r.accessToken).put('/me/marketing-emails').send({}).expect(400);
    await http().put('/me/marketing-emails').send({ enabled: true }).expect(401);
  });

  it('kampanya bilgisi yoksa boş kalır; fazlası ve bozuk olanı kaydı düşürmez', async () => {
    const seen = async (source?: unknown) => (await hq(`/platform/accounts/${(await register(source === undefined ? {} : { source })).account.id}`).expect(200)).body.account.signupSource;
    expect(await seen()).toBeNull();
    expect(await seen({ source: '  ' })).toBeNull();
    expect(await seen('google')).toBeNull();
    expect(await seen({ source: 'x'.repeat(200), medium: 5, email: 'kisi@ornek.test' })).toEqual({ source: 'x'.repeat(80) });
  });
});
