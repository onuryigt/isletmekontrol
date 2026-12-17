import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { totpCode } from '../src/platform/totp';
import { createTestApp, signup, type SignedUp, testEnv } from './helpers';
import { deliveryKit, type DeliveryKit } from './pos-delivery-kit';

const cli = require('../scripts/platform-admin.js');
const url = '/platform/ai-settings';

describe('Kurulum asistanı erişimi', () => {
  let app: INestApplication, a:DeliveryKit, b:DeliveryKit;
  const pf = (who: SignedUp, session = '') => {
    const server = app.getHttpServer();
    const wrap = (r:request.Test) => r.set('Authorization','Bearer '+who.token).set('X-Platform-Session', session);
    return {get:(path=url) => wrap(request(server).get(path)), post:(path:string) => wrap(request(server).post(path)),
      del:()=>wrap(request(server).delete(url)), put:() => wrap(request(server).put(url))};
  };
  const enroll = async (role:string) => {
    const who = await signup(app,'Platform');
    await cli.run(testEnv().ownerUrl, { command:'ekle',email:who.email,role },()=>undefined);
    const setup = await pf(who).post('/platform/2fa/setup').send({password:'parola-12345'}).expect(200);
    const auth = await pf(who).post('/platform/2fa/confirm').send({code:totpCode(setup.body.secret,new Date())}).expect(200);
    return {who,api:pf(who,auth.body.platformSession)};
  };
  beforeAll(async () => {
    app = await createTestApp();
    a = await deliveryKit(app);
    b = await deliveryKit(app,'Diğer hesap');
  });
  afterAll(async () => app?.close());

  it('2FA, şube sınırı, gizlilik, kapatma ve silme', async()=>{
    const admin=await enroll('yonetici');
    const support=await enroll('destek');
    await pf(a.owner).get().expect(403);
    await pf(admin.who).get().expect(401);
    await support.api.get().expect(403);
    const apiKey='sk-'+'sample'.repeat(6);
    const branchIds=[a.branchId];
    const config={enabled:true,branchIds,apiKey};
    await support.api.put().send(config).expect(403);
    await admin.api.put().send({...config,branchIds:[]}).expect(400);
    const saved=(await admin.api.put().send(config).expect(200)).body;
    expect(saved).toMatchObject({enabled:true,configured:true,branchIds,source:'panel'});
    expect(JSON.stringify(saved)).not.toContain(apiKey);
    const check=async (k:DeliveryKit,enabled:boolean)=>{
      const path='/pos/onboarding/'+k.branchId;
      expect((await k.api.get(path+'/ai').expect(200)).body).toEqual({enabled});
      const response=(await k.api.get(path+'/readiness').expect(200)).body;
      expect(response.checks.find((c:any)=>c.key==='ai').status).toBe(enabled?'configured':'optional');
    };
    await check(a,true);
    await check(b,false);
    await admin.api.put().send({enabled:false,branchIds}).expect(200);
    await check(a,false);
    expect((await admin.api.del().expect(200)).body.configured).toBe(false);
    await check(a,false);
  });
});
