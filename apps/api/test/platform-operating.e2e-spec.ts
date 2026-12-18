import type { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';
import { ApiUsageRecorder } from '../src/api-access/api-key.guard';
import { appName } from '../src/mail/mail';
import { passwordResetMail } from '../src/mail/templates';
import { codeMessage } from '../src/phone/phone-code';
import { totpCode } from '../src/platform/totp';
import { as, createTestApp, signup, testEnv } from './helpers';

const cli = require('../scripts/platform-admin.js');
const path = '/platform/settings';
const mb = 1024 * 1024;

describe('Firma çalışma ayarları', () => {
  let app: INestApplication;
  let owner: Client;
  beforeAll(async () => {
    owner = new Client({ connectionString: testEnv().ownerUrl });
    await owner.connect();
    app = await createTestApp();
  });
  afterAll(async () => {
    await app?.close();
    await owner.query(`UPDATE platform_operating_settings SET revision=0, app_name=NULL, issuer=NULL,
      session_minutes=NULL, api_per_minute=NULL, support_file_mb=NULL, slide_video_mb=NULL, updated_at=NULL`);
    await owner.end();
  });

  async function enroll(role: string) {
    const user = await signup(app);
    await cli.run(testEnv().ownerUrl, { command: 'ekle', email: user.email, role }, () => undefined);
    const api = as(app, user.token);
    const setup = await api.post('/platform/2fa/setup').send({ password: 'parola-12345' }).expect(200);
    const confirm = await api.post('/platform/2fa/confirm').send({ code: totpCode(setup.body.secret, new Date()) }).expect(200);
    return {
      headers: { Authorization: 'Bearer ' + user.token, 'X-Platform-Session': confirm.body.platformSession },
      issuer: new URL(setup.body.otpauthUri).searchParams.get('issuer'),
      expiresAt: new Date(confirm.body.expiresAt),
    };
  }

  it('yetki, eşzamanlı yayın, yeniden açılış, imzalı oturum süresi ve gerçek istek sınırları', async () => {
    const admin = await enroll('yonetici');
    const ops = await enroll('operasyon');
    const server = app.getHttpServer();
    const before = (await request(server).get(path).set(admin.headers).expect(200)).body;
    expect(before).toMatchObject({ revision: 0, supportFileMb: 10, slideVideoMb: 25 });
    const body = {
      revision: 0, appName: 'Mint Test', issuer: 'Mint Auth', sessionMinutes: 7,
      apiPerMinute: 1, supportFileMb: 1, slideVideoMb: 1, reason: 'Test ortamı ayar değişikliği',
    };
    const put = () => request(server).put(path).set(admin.headers);
    await request(server).get(path).set(ops.headers).expect(403);
    await request(server).put(path).set(ops.headers).send(body).expect(403);
    for (const bad of [{ issuer: 'A:B' }, { sessionMinutes: 721 }, { sessionMinutes: 4 }, { supportFileMb: 11 },
      { slideVideoMb: 26 }, { apiPerMinute: 0 }, { appName: '<test>' }, { reason: '   ' }]) {
      await put().send({ ...body, ...bad }).expect(400);
    }
    const results = await Promise.all([put().send(body), put().send(body)]);
    expect(results.map(r => r.status).sort()).toEqual([200, 409]);
    expect(appName()).toBe(body.appName);
    expect(appName({ APP_NAME: 'Sunucu' })).toBe('Sunucu');
    expect(passwordResetMail({ name: 'Test', link: 'https://ornek.test' }).html).toContain(body.appName);
    expect(codeMessage('123451', appName())).toContain(body.appName);
    const audit = await owner.query("SELECT meta,reason FROM platform_audit_logs WHERE action='settings.updated' AND reason=$1", [body.reason]);
    expect(audit.rows).toMatchObject([{ reason: body.reason, meta: { before: { revision: 0 }, after: { revision: 1 } } }]);

    await app.close();
    app = await createTestApp();
    expect(appName()).toBe(body.appName);
    const next = await enroll('destek');
    expect(next.issuer).toBe(body.issuer);
    const token = next.headers['X-Platform-Session'];
    const payload = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());
    expect(payload.exp - payload.iat).toBe(7 * 60);
    expect(Math.floor(next.expiresAt.getTime() / 1000)).toBeCloseTo(payload.exp, -1);
    const limits = await request(app.getHttpServer()).get('/platform/support/limits').set(next.headers).expect(200);
    expect(limits.body.supportFileMb).toBe(1);
    const person = await signup(app);
    const tenant = as(app, person.token, person.accountId);
    await tenant.get('/support/limits').expect(200, { supportFileMb: 1 });
    await tenant.post('/support/tickets').field('category', 'TECHNICAL').field('subject', 'Kasa sorunu')
      .field('body', 'Kasa bağlantısı kesildi.').attach('file', Buffer.concat([Buffer.from('%PDF-'), Buffer.alloc(mb)]), 'test.pdf')
      .expect(400).expect(r => expect(r.body.message).toContain('1 MB'));
    await tenant.put('/modules/POS').send({ enabled: true }).expect(200);
    const slides = await tenant.get('/pos/slides').query({ businessId: person.businessId }).expect(200);
    expect(slides.body.limits).toMatchObject({ imageBytes: mb * 2, videoBytes: mb });
    const file = Buffer.concat([Buffer.alloc(4), Buffer.from('ftypisom'), Buffer.alloc(mb)]);
    await tenant.post('/pos/slides/upload').query({ businessId: person.businessId }).attach('file', file, 'movie.mp4').expect(413);

    await tenant.put('/modules/API_ACCESS').send({ enabled: true }).expect(200);
    const key = await tenant.post('/api-access/keys').send({ name: 'Muhasebe', scope: 'READ' }).expect(201);
    const v1 = () => request(app.getHttpServer()).get('/v1/me').set('Authorization', 'Bearer ' + key.body.key);
    await v1().expect(200);
    await v1().expect(429);
    expect((await tenant.get('/api-access/keys').expect(200)).body.limits.perMinute).toBe(1);
    await app.get(ApiUsageRecorder).flush();
  });
});
