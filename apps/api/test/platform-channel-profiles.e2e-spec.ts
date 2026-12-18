import type { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import { PrismaService } from '../src/db/prisma.service';
import { ChannelRuntime } from '../src/platform/channels.controller';
import { totpCode } from '../src/platform/totp';
import { as, createTestApp, signup, testEnv } from './helpers';

const cli = require('../scripts/platform-admin.js');
const base = '/platform/channel-profiles/';
const reason = 'Şube iletişim ayarlarını doğrulama';
const mail = {
  driver: 'resend', from: 'test@example.org', replyTo: '', user: '',
  notifications: true, secret: 'mock-mail-credential', reason, revision: 0,
};
const sms = {
  driver: 'netgsm', from: 'KASA', replyTo: '', user: 'TESTUSER',
  notifications: false, secret: 'mock-sms-credential', dailyLimit: 48, reason, revision: 0,
};

describe('İletişim profilleri', () => {
  let app: INestApplication;
  const db = new Client({ connectionString: testEnv().ownerUrl });
  async function enroll(role: string) {
    const u = await signup(app, 'Firma');
    await cli.run(testEnv().ownerUrl, { command: 'ekle', email: u.email, role }, () => undefined);
    const api = as(app, u.token);
    const setup = await api.post('/platform/2fa/setup').send({ password: 'parola-12345' }).expect(200);
    const auth = await api.post('/platform/2fa/confirm').send({ code: totpCode(setup.body.secret, new Date()) }).expect(200);
    const headers = { 'X-Platform-Session': auth.body.platformSession };
    return {
      u, api, get: (k: string) => api.get(base + k).set(headers),
      post: (k: string, body: object) => api.post(base + k).set(headers).send(body),
      put: (k: string, body: object) => api.put('/platform/channels/' + k).set(headers).send(body),
    };
  }
  let admin: Awaited<ReturnType<typeof enroll>>;
  beforeAll(async () => {
    app = await createTestApp();
    await db.connect();
    admin = await enroll('yonetici');
  });
  afterEach(() => { jest.restoreAllMocks(); });
  afterAll(async () => {
    await app.close();
    await db.query('DELETE FROM platform_channel_profiles');
    await db.query('UPDATE platform_channels SET revision=0,sealed=NULL');
    await db.end();
  });

  it('yalnız iki aşamalı firma yöneticisi profillere erişir', async () => {
    await admin.api.get(base + 'sms').expect(401);
    for (const role of ['operasyon', 'destek']) {
      const staff = await enroll(role);
      await staff.get('mail').expect(403);
      await staff.post('mail', {}).expect(403);
      for (const op of ['activate', 'remove']) await staff.post('mail/' + admin.u.userId + '/' + op, {}).expect(403);
    }
    await admin.get('other').expect(400);
    await admin.post('mail', { revision: 0, name: 'Birinci', reason }).expect(400);
  });

  it('kopyalar ayrı bağlamda şifrelenir, aynı sürümü tek işlem etkinleştirir ve silme çalışan ayarı korur', async () => {
    const network = jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Dış istek beklenmiyor'));
    const runtime = app.get(ChannelRuntime);
    const dbService = app.get(PrismaService);
    const visible: string[] = [];
    for (const [kind, config] of [['mail', mail], ['sms', sms]] as const) {
      await admin.put(kind, config).expect(200);
      const command = { revision: 1, reason };
      await admin.post(kind, { ...command, name: '   ' }).expect(400);
      await admin.post(kind, { ...command, name: 'Yedek', reason: config.secret }).expect(400);
      await admin.post(kind, { ...command, name: config.secret }).expect(400);
      const saved = await admin.post(kind, { ...command, name: 'Yedek' }).expect(200);
      expect(saved.headers['cache-control']).toBe('no-store');
      const [item] = saved.body.items;
      expect(item).toEqual({ id: expect.any(String), name: 'Yedek', driver: config.driver, from: config.from, createdAt: expect.any(String) });
      await admin.post(kind, { ...command, name: 'yedek' }).expect(409);
      visible.push(saved.text, (await admin.get(kind).expect(200)).text);
      for (const ctx of [{}, { userId: admin.u.userId, accountId: admin.u.accountId }]) {
        await dbService.run(ctx, async tx => {
          expect(await tx.$queryRaw`SELECT * FROM platform_channel_profiles`).toEqual([]);
          expect(await tx.$executeRaw`DELETE FROM platform_channel_profiles`).toBe(0);
        });
      }
      const data = (await db.query('SELECT p.sealed AS copy,c.sealed AS live FROM platform_channel_profiles p JOIN platform_channels c USING(kind) WHERE p.id=$1', [item.id])).rows[0];
      expect(data.copy).toMatch(/^p1\./);
      expect(data.copy).not.toBe(data.live);
      expect(data.copy).not.toContain(config.secret);
      const path = kind + '/' + item.id;
      await admin.post((kind === 'mail' ? 'sms' : 'mail') + '/' + item.id + '/activate', { reason, revision: kind === 'mail' ? 0 : 3 }).expect(404);
      await admin.put(kind, { ...config, driver: 'none', secret: undefined, revision: 1 }).expect(200);
      await admin.post(path + '/activate', command).expect(409);
      await admin.post(path + '/remove', command).expect(409);
      const enable = () => admin.post(path + '/activate', { revision: 2, reason });
      const results = await Promise.all([enable(), enable()]);
      expect(results.map(r => r.status).sort()).toEqual([200, 409]);
      expect(results.find(r => r.status === 200)!.body).toMatchObject({ driver: config.driver, revision: 3 });
      visible.push(...results.map(r => r.text));
      expect(runtime[kind].driver).toBe(config.driver);
      if (kind === 'sms') expect(runtime.sms.dailyLimit).toBe(48);
      expect((await admin.post(path + '/remove', { revision: 3, reason }).expect(200)).body).toEqual({ items: [] });
      expect(runtime[kind].driver).toBe(config.driver);
      await admin.post(path + '/activate', { revision: 3, reason }).expect(404);
    }
    const logs = await db.query("SELECT action,reason,meta FROM platform_audit_logs WHERE actor_user_id=$1 AND action LIKE 'channels.%'", [admin.u.userId]);
    const actions = logs.rows.map(row => row.action);
    for (const op of ['profiles', 'snapshot', 'activate', 'remove']) expect(actions.filter(x => x === 'channels.' + op)).toHaveLength(2);
    visible.push(JSON.stringify(logs.rows));
    for (const secret of [mail.secret, sms.secret]) expect(visible.join(' ')).not.toContain(secret);
    expect(network).not.toHaveBeenCalled();
  });
});
