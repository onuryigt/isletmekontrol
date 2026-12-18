import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { PrismaService } from '../src/db/prisma.service';
import { totpCode } from '../src/platform/totp';
import { as, createTestApp, signup, testEnv } from './helpers';
import { deliveryKit } from './pos-delivery-kit';

const cli = require('../scripts/platform-admin.js');
const path = '/platform/diagnostics';

describe('Platform sistem tanılama',()=>{
  let app: INestApplication;
  const db = new Client({connectionString:testEnv().ownerUrl});
  beforeAll(async()=>{app=await createTestApp();await db.connect();});
  afterAll(async()=>{await db.end();await app.close();});
  async function staff(role:string) {
    const user = await signup(app,'Firma');
    await cli.run(testEnv().ownerUrl,{command:'ekle',email:user.email,role},()=>undefined);
    const api = as(app,user.token);
    const setup = await api.post('/platform/2fa/setup').send({password:'parola-12345'}).expect(200);
    const login = await api.post('/platform/2fa/confirm').send({code:totpCode(setup.body.secret,new Date())}).expect(200);
    const headers={'X-Platform-Session':login.body.platformSession};
    return { api, get:()=>api.get(path).set(headers), toggle:(dto:object)=>api.put(path+'/debug').set(headers).send(dto) };
  }
  it('yetkiyi, süreyi, hassas alanları, hesap ayrımını ve kalıcı denetim kaydını doğrular',async()=>{
    const owner=await staff('yonetici');
    const support=await staff('destek');
    const ops=await staff('operasyon');
    const kit=await deliveryKit(app);
    const {accountId}=kit;
    const other=await signup(app);
    const dto={accountId,minutes:5,reason:'pos'};
    await kit.api.get(path).expect(403);
    await owner.api.get(path).expect(401);
    await ops.get().expect(403);
    await support.toggle(dto).expect(403);
    await owner.toggle({...dto,minutes:60}).expect(400);
    await owner.toggle({...dto,accountId:randomUUID()}).expect(404);
    await owner.toggle(dto).expect(200);
    await owner.toggle(dto).expect(409);
    const access=await kit.api.get('/modules?token=private-key').set('X-Request-Id','private-id').expect(200);
    await as(app,other.token,other.accountId).get('/modules').expect(200);
    await as(app,other.token,accountId).get('/modules').expect(403);
    await kit.t.post('/pos/terminal/queue-status').send({pending:0,payments:0,paymentTotal:0,oldestAt:null}).expect(200);
    const ping=jest.spyOn(app.get(PrismaService),'ping').mockRejectedValueOnce(new Error('private-fault'));
    const health=await kit.api.get('/health/ready').expect(503);
    ping.mockRestore();
    await kit.api.get('/modules/branches/private-id/runtime').expect(400);
    const logs=await support.get().expect(200);
    expect(logs.body.events).toContainEqual(expect.objectContaining({
      status:503,code:'HTTP_503',route:'/health/ready',debug:false,id:health.headers['x-diagnostic-id'],
    }));
    expect(logs.headers['cache-control']).toBe('no-store');
    expect(logs.body.events.filter((e:any)=>e.debug)).toEqual([
      expect.objectContaining({accountId,route:'/modules/branches/:branchId/runtime',status:400}),
      expect.objectContaining({accountId,route:'/pos/terminal/queue-status'}),
      expect.objectContaining({accountId,route:'/modules',id:access.headers['x-diagnostic-id']}),
    ]);
    for (const value of ['private-',kit.terminal.deviceToken,other.email,kit.owner.email,kit.branchId]) {
      expect(logs.text).not.toContain(value);
    }
    await owner.toggle({accountId,windowId:logs.body.windows[0].id,minutes:0,reason:'stop'}).expect(200);
    expect((await owner.get()).body.windows).toEqual([]);
    const history=await db.query("SELECT action FROM platform_audit_logs WHERE account_id=$1 AND action LIKE 'diagnostics.%' ORDER BY created_at",[accountId]);
    expect(history.rows).toEqual([{action:'diagnostics.started'},{action:'diagnostics.stopped'}]);
  });
});
