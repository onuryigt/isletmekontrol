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
    for (const [i,stage] of ['10','100','paused'].entries()) {
      await admin.api.put().send({...next,revision:next.revision+i+1,stage}).expect(200);
      expect((await post(a.terminal.deviceToken).send(report).expect(200)).body.enabled).toBe(stage !== 'paused');
    }
  });

  it('tenant cannot list pilot IDs or read other accounts’ reports with application DB role', async () => {
    const db = new Client({connectionString:testEnv().appUrl});
    await db.connect();
    try {
      await db.query('BEGIN');
      await db.query("SELECT set_config('app.user_id',$1,true),set_config('app.account_id',$2,true)",[b.owner.userId,b.accountId]);
      expect((await db.query('SELECT * FROM platform_pos_rollout')).rowCount).toBe(0);
      expect((await db.query('SELECT id FROM pos_terminals WHERE id=$1',[a.terminal.id])).rowCount).toBe(0);
      await expect(db.query('SELECT * FROM platform_pos_reports()')).rejects.toThrow('platform_admin_required');
    } finally {
      await db.query('ROLLBACK');
      await db.end();
    }
  });
});
