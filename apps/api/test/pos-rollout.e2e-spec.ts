import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { Client } from 'pg';
import { totpCode } from '../src/platform/totp';
import { createTestApp, signup, type SignedUp, testEnv } from './helpers';
import { deliveryKit, type DeliveryKit } from './pos-delivery-kit';

const cli = require('../scripts/platform-admin.js');
const url = '/platform/pos-rollout';
const flags = {setupHints:true,queueStatus:true,releaseBanner:true};
const report = {version:'pilot-1',health:'ok'};

describe('Kasa yayın kontrolü', () => {
  let app: INestApplication, a:DeliveryKit, b:DeliveryKit;
  const pf = (who: SignedUp, session = '') => {
    const server = app.getHttpServer();
    const wrap = (r:request.Test) => r.set('Authorization','Bearer '+who.token).set('X-Platform-Session', session);
    return {get:(path=url) => wrap(request(server).get(path)), post:(path:string) => wrap(request(server).post(path)),
      put:() => wrap(request(server).put(url))};
  };
  const enroll = async (role:string) => {
    const who = await signup(app,'Platform');
    await cli.run(testEnv().ownerUrl, { command:'ekle',email:who.email,role },()=>undefined);
    const setup = await pf(who).post('/platform/2fa/setup').send({password:'parola-12345'}).expect(200);
    const auth = await pf(who).post('/platform/2fa/confirm').send({code:totpCode(setup.body.secret,new Date())}).expect(200);
    return {who,api:pf(who,auth.body.platformSession)};
  };
  const post = (token:string) => request(app.getHttpServer()).post('/pos/terminal/rollout').set('Authorization','Bearer '+token);
  beforeAll(async () => {
    app = await createTestApp();
    a = await deliveryKit(app);
    b = await deliveryKit(app,'Diğer hesap');
  });
  afterAll(async () => app?.close());

  it('yönetici rolü, 2FA, sürüm yarışı, pilot, durdurma ve cihaz sınırları', async () => {
    const admin = await enroll('yonetici');
    const support = await enroll('destek');
    await pf(a.owner).get().expect(403);
    await pf(admin.who).get().expect(401);
    await post(a.owner.token).send(report).expect(401);
    const initial = (await support.api.get().expect(200)).body;
    const next = {revision:initial.revision,stage:'pilot',pilotAccountIds:[a.accountId],targetVersion:'pilot-2',flags};
    await support.api.put().send(next).expect(403);
    await admin.api.put().send({...next,targetVersion:'https://example.invalid'}).expect(400);
    await admin.api.put().send({...next,flags:{...flags,execute:true}}).expect(400);
    await admin.api.put().send({...next,pilotAccountIds:[]}).expect(400);
    await admin.api.put().send({...next,stage:'100'}).expect(400);
    const race = await Promise.all([1,2].map(()=>admin.api.put().send(next)));
    expect(race.map(r=>r.status).sort()).toEqual([200,409]);
    await post(a.terminal.deviceToken).send({...report,accountId:b.accountId}).expect(400);
    // Diğer testlerin raporları da platform genelindeki sayaçlara dahildir.
    const baseline = (await admin.api.get().expect(200)).body.summary;
    const active = (await post(a.terminal.deviceToken).send(report).expect(200)).body;
    expect(active).toEqual({revision:next.revision+1,enabled:true,targetVersion:'pilot-2',flags});
    const other = (await post(b.terminal.deviceToken).send({...report,health:'error'}).expect(200)).body;
    expect(other).toEqual({revision:next.revision+1,enabled:false,targetVersion:null,
      flags:{setupHints:false,queueStatus:false,releaseBanner:false}});
    const page = await support.api.get(url+'/terminals?page=1').expect(200);
    expect(page.body.items).toContainEqual(expect.objectContaining({terminalId:a.terminal.id,enabled:true}));
    expect(page.body.items).toContainEqual(expect.objectContaining({terminalId:b.terminal.id,enabled:false}));
    expect(page.text).not.toContain(a.owner.email);
    expect(page.text).not.toContain(a.terminal.deviceToken);
    const overview = (await admin.api.get().expect(200)).body;
    expect(overview.summary).toEqual({
      total: baseline.total + 2,
      recent: baseline.recent + 2,
      errors: baseline.errors + 1,
    });
    const ten = {...next,revision:active.revision,stage:'10'};
    expect(overview.readiness).toMatchObject({ready:false,pilotsReady:0,pilotsTotal:1,errors:0});
    await admin.api.put().send(ten).expect(400);
    await post(a.terminal.deviceToken).send({...report,appliedRevision:-1}).expect(400);
    await post(a.terminal.deviceToken).send({...report,appliedRevision:active.revision}).expect(200);
    // The other account is outside the pilot. Its error must not block promotion.
    expect((await support.api.get().expect(200)).body.readiness)
      .toMatchObject({ready:true,pilotsReady:1,pilotsTotal:1,errors:0});
    await admin.api.put().send({...ten,pilotAccountIds:[b.accountId]}).expect(400);
    await admin.api.put().send({...ten,flags:{...flags,setupHints:false}}).expect(400);
    await admin.api.put().send({...ten,targetVersion:'pilot-3'}).expect(400);
    // b may belong to the deterministic 10% bucket. Clear its error before entering that stage.
    await post(b.terminal.deviceToken).send(report).expect(200);
    // Hazırlık platform geneli: önceki test dosyalarının kasaları da sayılır ve hesap kimlikleri
    // rastgeledir. %10 dilimine düşen yabancı bir hesabın hata bildirimi %100'e geçişi durdurmasın diye
    // bu testin dışındaki bildirimler 15 dakikalık pencerenin dışına itilir; sonuç kimliğe bağlı olmaz.
    const owner = new Client({connectionString:testEnv().ownerUrl});
    await owner.connect();
    await owner.query(`UPDATE pos_terminals SET release_seen_at = release_seen_at - interval '1 hour'
      WHERE release_seen_at IS NOT NULL AND account_id <> ALL($1::uuid[])`, [[a.accountId,b.accountId]]);
    await owner.end();
    const expanded = (await admin.api.put().send(ten).expect(200)).body;
    const all = {...next,revision:expanded.revision,stage:'100'};
    expect(expanded.readiness.ready).toBe(false);
    await post(a.terminal.deviceToken).send({...report,appliedRevision:active.revision}).expect(200);
    await admin.api.put().send(all).expect(400);
    await post(a.terminal.deviceToken).send({...report,appliedRevision:expanded.revision}).expect(200);
    await admin.api.put().send({...all,pilotAccountIds:[]}).expect(400);
    await admin.api.put().send({...all,flags:{...flags,queueStatus:false}}).expect(400);
    const full = (await admin.api.put().send(all).expect(200)).body;
    await admin.api.put().send({...all,revision:full.revision,flags:{...flags,releaseBanner:false}}).expect(400);
    await admin.api.put().send({...all,revision:full.revision,stage:'paused'}).expect(200);
    expect((await post(a.terminal.deviceToken).send(report).expect(200)).body.enabled).toBe(false);
  });

  it('her pilottan güncel onay ister, hatalı cihazın seçeneklerini kapatır ve durdurmaya izin verir', async () => {
    const {api} = await enroll('yonetici');
    const initial = (await api.get().expect(200)).body;
    const next = {revision:initial.revision,stage:'pilot',pilotAccountIds:[a.accountId,b.accountId],targetVersion:'pilot-3',flags};
    const {revision} = (await api.put().send(next).expect(200)).body;
    const ten = {...next,revision,stage:'10'};
    const ack = {...report,appliedRevision:revision};
    const readiness = async () => (await api.get().expect(200)).body.readiness;
    await post(a.terminal.deviceToken).send(ack).expect(200);
    expect(await readiness()).toMatchObject({ready:false,pilotsReady:1,pilotsTotal:2});
    await api.put().send(ten).expect(400);
    await post(b.terminal.deviceToken).send(ack).expect(200);
    expect((await readiness()).ready).toBe(true);
    const db = new Client({connectionString:testEnv().ownerUrl});
    await db.connect();
    try {
      await db.query("UPDATE pos_terminals SET paired_at=now()-interval '20 minutes',release_seen_at=now()-interval '16 minutes' WHERE id=$1",[b.terminal.id]);
    } finally {
      await db.end();
    }
    expect(await readiness()).toMatchObject({ready:false,pilotsReady:1,pilotsTotal:2});
    await api.put().send(ten).expect(400);
    await post(b.terminal.deviceToken).send(ack).expect(200);
    // Even with two healthy pilots, an additional unhealthy device in scope must block promotion.
    const extra = await a.kit.pairedTerminal(a.owner,a.branchId,'Kasa 2');
    await post(extra.deviceToken).send(report).expect(200);
    const error = {...ack,health:'error'};
    const fallback = (await post(extra.deviceToken).send(error).expect(200)).body;
    expect(fallback).toMatchObject({enabled:false,flags:{setupHints:false,queueStatus:false,releaseBanner:false}});
    expect(await readiness()).toMatchObject({ready:false,errors:1});
    await api.put().send(ten).expect(400);
    expect((await post(extra.deviceToken).send(ack).expect(200)).body).toMatchObject({enabled:true,flags});
    expect(await readiness()).toMatchObject({ready:true,errors:0,pilotsReady:2});
    await post(extra.deviceToken).send(error).expect(200);
    await api.put().send({...ten,stage:'paused'}).expect(200);
    await post(extra.deviceToken).send(report).expect(200);
  });

  it('tenant cannot list pilot IDs or read other accounts’ reports with application DB role', async () => {
    const db = new Client({connectionString:testEnv().appUrl});
    await db.connect();
    try {
      await db.query('BEGIN');
      await db.query("SELECT set_config('app.user_id',$1,true),set_config('app.account_id',$2,true)",[b.owner.userId,b.accountId]);
      expect((await db.query('SELECT * FROM platform_pos_rollout')).rowCount).toBe(0);
      expect((await db.query('SELECT id FROM pos_terminals WHERE id=$1',[a.terminal.id])).rowCount).toBe(0);
      await db.query('SAVEPOINT readiness_check');
      await expect(db.query('SELECT * FROM platform_pos_readiness(1)')).rejects.toThrow('platform_admin_required');
      await db.query('ROLLBACK TO SAVEPOINT readiness_check');
      await db.query('SAVEPOINT restricted');
      await expect(db.query('SELECT * FROM platform_pos_readiness(1)')).rejects.toThrow('platform_admin_required');
      await db.query('ROLLBACK TO SAVEPOINT restricted');
      await expect(db.query('SELECT * FROM platform_pos_reports()')).rejects.toThrow('platform_admin_required');
    } finally {
      await db.query('ROLLBACK');
      await db.end();
    }
  });
});
