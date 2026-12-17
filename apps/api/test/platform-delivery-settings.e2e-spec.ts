import type { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import { totpCode } from '../src/platform/totp';
import { as, createTestApp, signup, testEnv } from './helpers';
import { deliveryKit } from './pos-delivery-kit';

const cli = require('../scripts/platform-admin.js');

describe('Şube onaylı uzaktan paket ayarları', () => {
  let app: INestApplication;
  const db = new Client({ connectionString: testEnv().ownerUrl });
  beforeAll(async () => { app = await createTestApp(); await db.connect(); });
  afterAll(async () => { await db.end(); await app.close(); });

  const enroll = async (role: string) => {
    const who = await signup(app, 'Firma ofisi');
    await cli.run(testEnv().ownerUrl, { command: 'ekle', email: who.email, role }, () => undefined);
    const user = as(app, who.token);
    const setup = await user.post('/platform/2fa/setup').send({ password: 'parola-12345' }).expect(200);
    const auth = await user.post('/platform/2fa/confirm').send({ code: totpCode(setup.body.secret, new Date()) }).expect(200);
    const session = auth.body.platformSession;
    return {
      get: (url: string) => user.get(url).set('X-Platform-Session', session),
      put: (url: string) => user.put(url).set('X-Platform-Session', session),
    };
  };

  it('İzin, rol, süre, hesap ayrımı, çakışma, değiştirilemeyen alanlar ve çift taraflı kayıt', async () => {
    const a = await deliveryKit(app);
    const b = await signup(app, 'Başka işletme');
    const ops = await enroll('operasyon');
    const support = await enroll('destek');
    const admin = await enroll('yonetici');
    const grant = '/pos/onboarding/' + a.branchId + '/delivery-grant';
    const list = '/platform/accounts/' + a.accountId + '/delivery-settings';
    const path = list + '/' + a.branchId;
    const current = async () => (await ops.get(list).expect(200)).body.branches[0];
    const reason = 'Şube yetkilisi talebi üzerine hazırlama süresi açıldı';
    await a.platform();
    await a.api.get(list).expect(403);
    await support.get(list).expect(403);
    await support.put(path).send({}).expect(403);
    await a.api.post(grant.replace(a.branchId, b.branchId)).send({ minutes: 15 }).expect(404);
    await a.api.post(grant).send({ minutes: 300 }).expect(400);
    expect((await a.api.get(grant).expect(200)).body.active).toBe(false);
    expect(await current()).toMatchObject({ settings: null, revision: null, expiresAt: null });
    await a.api.post(grant).send({ minutes: 15 }).expect(200);
    const branch = await current();
    expect(Object.keys(branch.settings).sort()).toEqual(['assign', 'phone', 'printOnAccept', 'requireMinutes', 'scheduledOrders']);
    expect(JSON.stringify(branch)).not.toContain('GETIR');
    const settings = { ...branch.settings, requireMinutes: true };
    const update = { settings, reason, revision: branch.revision };
    await ops.put(path.replace(a.accountId, b.accountId)).send(update).expect(404);
    await ops.put(path).send({ ...update, reason: '        ' }).expect(400);
    await ops.put(path).send({ ...update, settings: { ...settings, minimum: 300 } }).expect(400);
    await ops.put(path).send(update).expect(200);
    await admin.put(path).send(update).expect(409);
    const panel = (await a.api.get(a.panel).expect(200)).body;
    expect(panel.branch.requireMinutes).toBe(true);
    expect(panel.platforms.find((p: any) => p.platform === 'GETIR').configured).toBe(true);
    const logs = await a.api.get('/account/audit-logs').expect(200);
    expect(logs.body.items.find((e: any) => e.action === 'platform.delivery_updated')).toMatchObject({ entityId: a.branchId, meta: { reason } });
    const audit = await admin.get('/platform/audit?action=delivery.updated').expect(200);
    expect(audit.body.items[0]).toMatchObject({ targetId: a.branchId, reason });
    const next = { ...update, revision: (await current()).revision, settings: branch.settings };
    await a.api.delete(grant).expect(200);
    await admin.put(path).send(next).expect(403);
    await a.api.post(grant).send({ minutes: 30 }).expect(200);
    await admin.put(path).send(next).expect(409);
    await admin.put(path).send({ ...next, revision: (await current()).revision }).expect(200);
    await db.query("UPDATE pos_delivery_settings SET grant_expires_at = now() - interval '1 second' WHERE branch_id=$1", [a.branchId]);
    await ops.put(path).send(update).expect(403);
    expect(await current()).toMatchObject({ settings: null, expiresAt: null });
    await a.api.post(grant).send({ minutes: 15 }).expect(200);
    await db.query("UPDATE accounts SET status='READ_ONLY' WHERE id=$1", [a.accountId]);
    await ops.put(path).send(update).expect(403);
    await a.api.post(grant).send({ minutes: 60 }).expect(403);
    await a.api.delete(grant).expect(200);
    expect((await a.api.get(grant).expect(200)).body.active).toBe(false);
  }, 30000);
});
