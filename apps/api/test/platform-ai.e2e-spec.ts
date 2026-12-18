import { Client } from 'pg';
import { PrismaService } from '../src/db/prisma.service';
import { platformAiKey } from '../src/platform/ai-settings.controller';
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

  it('sağlayıcı anahtarları ayrı tutulur, model ve kredi değişiklikleri yalnız ilgili sağlayıcıya uygulanır', async()=>{
    const admin=await enroll('yonetici');
    const state=(await admin.api.get().expect(200)).body;
    const claude='sk-ant-'+'sample'.repeat(6);
    const gemini='AIza'+'example'.repeat(5);
    const providers=[
      {id:'openai',enabled:false,remove:true},
      {id:'claude',enabled:true,apiKey:claude},
      {id:'gemini',enabled:true,apiKey:gemini},
    ];
    const custom=[
      {feature:'guide',provider:'claude',id:'claude-sonnet-4-6',label:'Claude',credits:4,enabled:true},
      {feature:'extract',provider:'gemini',id:'gemini-2.5-flash',label:'Gemini',credits:9,enabled:true},
    ];
    const config={revision:state.revision,enabled:true,providers,models:[...state.models,...custom]};
    await admin.api.put().send({...config,providers:[providers[0],providers[1],providers[1]]}).expect(400);
    await admin.api.put().send({...config,providers:[providers[0],{...providers[1],apiKey:gemini},providers[2]]}).expect(400);
    await admin.api.put().send({...config,models:[...state.models,{...custom[1],label:claude}]}).expect(400);
    await admin.api.put().send({...config,models:[...state.models,{...custom[1],provider:'claude'}]}).expect(400);
    await admin.api.put().send({...config,models:[...state.models,{...custom[1],feature:'style'}]}).expect(400);
    const saved=await admin.api.put().send(config).expect(200);
    expect(saved.body.providers).toEqual([
      expect.objectContaining({id:'openai',configured:false}),
      expect.objectContaining({id:'claude',configured:true,hint:'••••'+claude.slice(-4)}),
      expect.objectContaining({id:'gemini',configured:true,hint:'••••'+gemini.slice(-4)}),
    ]);
    const owner=new Client({connectionString:testEnv().ownerUrl});
    await owner.connect();
    try {
      const result=await owner.query("SELECT sealed,offers FROM platform_ai_settings");
      const audit=await owner.query("SELECT meta FROM platform_audit_logs WHERE action='ai.saved'");
      for(const key of [claude,gemini]){
        expect(JSON.stringify([result.rows,audit.rows])).not.toContain(key);
        expect(saved.text).not.toContain(key);
      }
    }finally{await owner.end()}
    await a.api.put('/modules/AI').send({enabled:true}).expect(200);
    const read=async()=> (await a.api.get('/pos/onboarding/'+a.branchId+'/ai').expect(200)).body;
    expect((await read()).models).toEqual(custom);
    const db=app.get(PrismaService);
    await db.run({accountId:a.accountId}, async tx=>{
      expect(await platformAiKey(tx,a.branchId,'openai')).toBeUndefined();
      expect(await platformAiKey(tx,a.branchId,'claude')).toBe(claude);
      expect(await platformAiKey(tx,a.branchId,'gemini')).toBe(gemini);
      expect(await platformAiKey(tx,b.branchId,'gemini')).toBeUndefined();
    });
    const probe=jest.spyOn(globalThis,'fetch').mockImplementation(async input=>Response.json(String(input).includes('gemini') ?
      {name:'models/gemini-2.5-flash'} : {id:'claude-sonnet-4-6'}));
    try {
      await admin.api.post(url+'/test').send({provider:'gemini',model:custom[0].id}).expect(400);
      expect(probe).not.toHaveBeenCalled();
      await admin.api.post(url+'/test').send({provider:'gemini',model:custom[1].id}).expect(200,{ok:true,code:'OK'});
      expect(probe).toHaveBeenCalledWith('https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash',
        expect.objectContaining({headers:{'x-goog-api-key':gemini},redirect:'error'}));
      await admin.api.post(url+'/test').send({provider:'claude',model:custom[0].id}).expect(200,{ok:true,code:'OK'});
      expect(probe).toHaveBeenCalledWith('https://api.anthropic.com/v1/models/claude-sonnet-4-6',
        expect.objectContaining({headers:{'x-api-key':claude,'anthropic-version':'2023-06-01'},redirect:'error'}));
      probe.mockResolvedValueOnce(Response.json({id:'wrong-model'}));
      await admin.api.post(url+'/test').send({provider:'claude',model:custom[0].id})
        .expect(200,{ok:false,code:'INVALID_RESPONSE'});
      const observed=(await admin.api.get().expect(200)).body;
      expect(observed.recentChecks[0]).toMatchObject({code:'INVALID_RESPONSE',provider:'claude',revision:saved.body.revision});
      expect(JSON.stringify(observed)).not.toContain('wrong-model');
    }finally{probe.mockRestore()}
    const update={
      revision:saved.body.revision,enabled:true,models:saved.body.models,
      providers:[{id:'openai',enabled:false},{id:'claude',enabled:false,remove:true},{id:'gemini',enabled:true}],
    };
    const changed=await admin.api.put().send(update).expect(200);
    expect(changed.body.providers[1].configured).toBe(false);
    expect((await read()).models).toEqual([custom[1]]);
    await db.run({accountId:a.accountId}, async tx=>{
      expect(await platformAiKey(tx,a.branchId,'claude')).toBeUndefined();
      expect(await platformAiKey(tx,a.branchId,'gemini')).toBe(gemini);
    });
    await admin.api.put().send({revision:changed.body.revision,enabled:false,models:state.models,
      providers:providers.map(p=>({id:p.id,enabled:false,remove:true}))}).expect(200);
  });
});
