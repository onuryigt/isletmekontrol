import { randomUUID } from 'node:crypto';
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
    const initial=(await admin.api.get().expect(200)).body;
    expect(initial).not.toHaveProperty('branches');
    const models=initial.models.map(({id,feature,credits,enabled}:any)=>({id,feature,credits,enabled}));
    const config={enabled:true,apiKey,models,revision:initial.revision};
    await support.api.put().send(config).expect(403);
    await admin.api.put().send({...config,models:[]}).expect(400);
    await admin.api.put().send({...config,models:[...models.slice(1),models[1]]}).expect(400);
    await admin.api.put().send({...config,branchIds:[a.branchId]}).expect(400);
    const saved=(await admin.api.put().send(config).expect(200)).body;
    expect(saved).toMatchObject({enabled:true,configured:true,source:'panel',revision:initial.revision+1});
    expect(JSON.stringify(saved)).not.toContain(apiKey);
    await admin.api.put().send(config).expect(409);
    const status = async(k:DeliveryKit,enabled:boolean)=>{
      const path='/pos/onboarding/'+k.branchId;
      const result=await k.api.get(path+'/ai').expect(200);
      expect(result.body.enabled).toBe(enabled);
      expect(result.text).not.toContain(apiKey);
      const response=(await k.api.get(path+'/readiness').expect(200)).body;
      expect(response.checks.find((c:any)=>c.key==='ai').status).toBe(enabled?'configured':'optional');
    };
    await status(a,false);
    await a.api.put('/modules/AI').send({enabled:true}).expect(200);
    await status(a,true);
    await status(b,false);
    const url='/platform/accounts/'+a.accountId+'/ai-credits';
    await support.api.get(url).expect(403);
    const credits=(await admin.api.get(url).expect(200)).body;
    expect(credits.active).toBe(true);
    const body={amount:200,reason:'Örnek ek kredi tanımı',requestId:randomUUID()};
    await support.api.post(url).send(body).expect(403);
    for(let i=0;i<2;i++){
      const r=(await admin.api.post(url).send(body).expect(200)).body;
      expect(r.balance).toBe(credits.balance+200);
      expect(r.grants).toHaveLength(1);
    }
    await admin.api.post(url).send({...body,amount:201}).expect(409);
    await a.api.put('/modules/branches/'+a.branchId+'/policy').send({revision:0,blocked:['AI']}).expect(200);
    await status(a,false);
    await a.api.put('/modules/branches/'+a.branchId+'/policy').send({revision:1,blocked:[]}).expect(200);
    await status(a,true);
    await admin.api.put().send({enabled:false,revision:saved.revision,models}).expect(200);
    await status(a,false);
    expect((await admin.api.del().expect(200)).body.configured).toBe(false);
    await status(a,false);
  });
});
