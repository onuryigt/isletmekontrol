import * as compatible from '../src/platform/ai-compatible';
import { Client } from 'pg';
import { PrismaService } from '../src/db/prisma.service';
import { CATALOG_CONTEXT, platformAiKey, platformAssistantOffers } from '../src/platform/ai-settings.controller';
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { totpCode } from '../src/platform/totp';
import { createTestApp, setBusinessModel, signup, type SignedUp, testEnv } from './helpers';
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
    // Şube ayarları tek işletmeli hesapta kapalı; bu test çok şubeli hesapla çalışır.
    await setBusinessModel(a.accountId, 'MULTI_BRANCH');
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

  it('HQ\'da açılan asistan modelleri okunur; hizmet kapanınca ve anahtar silinince kalkar', async()=>{
    const admin=await enroll('yonetici');
    const db=app.get(PrismaService);
    const offers=()=>db.run(CATALOG_CONTEXT,platformAssistantOffers);
    const state=(await admin.api.get().expect(200)).body;
    const base=state.models.filter((m:any)=>m.provider==='openai'&&['gpt-4.1-mini','gpt-4.1'].includes(m.id)||m.feature==='style')
      .map(({id,feature,credits,enabled,provider,label}:any)=>({id,feature,credits,enabled,provider,label}));
    expect(state.suggestions['gpt-4.1'].guide).toBe(5);
    const providers=[{id:'openai',enabled:true,apiKey:'sk-'+'asistan'.repeat(5)},{id:'claude',enabled:false,remove:true},{id:'gemini',enabled:false,remove:true}];
    const astra={feature:'assistant',provider:'openai',id:'gpt-6.3-astra',label:'En güçlü',credits:4,enabled:true};
    const luna={...astra,id:'gpt-6-luna',label:'Hızlı',credits:0.5};
    const put=(revision:number,enabled:boolean,models:unknown[])=>admin.api.put().send({revision,enabled,providers,models:[...base,...models]});
    await put(state.revision,true,[{...astra,credits:0.25}]).expect(400);
    await put(state.revision,true,[{...astra,credits:101}]).expect(400);
    await put(state.revision,true,[{...astra,credits:0.7}]).expect(400);
    await put(state.revision,true,[{...luna,feature:'guide'}]).expect(400);
    let saved=(await put(state.revision,true,[astra,luna,{...astra,id:'gpt-5',enabled:false}]).expect(200)).body;
    expect(await offers()).toEqual([
      {provider:'openai',id:'gpt-6.3-astra',label:'En güçlü',multiplier:4},{provider:'openai',id:'gpt-6-luna',label:'Hızlı',multiplier:0.5}]);
    // Kurulum asistanının listesine karışmaz.
    await a.api.put('/modules/AI').send({enabled:true});
    const setup=(await a.api.get('/pos/onboarding/'+a.branchId+'/ai').expect(200)).body;
    expect(setup.models.some((m:any)=>m.feature==='assistant')).toBe(false);
    saved=(await put(saved.revision,false,[astra]).expect(200)).body;
    expect(await offers()).toEqual([]);
    await put(saved.revision,true,[astra]).expect(200);
    expect(await offers()).toHaveLength(1);
    await admin.api.del().expect(200);
    expect(await offers()).toEqual([]);
    expect((await admin.api.post(url+'/models').send({provider:'openai'}).expect(200)).body).toEqual({ok:false,code:'MISSING_KEY',models:[]});
    await admin.api.post(url+'/models').send({provider:'custom1'}).expect(400);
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

  it('özel bağlantıda anahtar, şube onayı, kredi rezervasyonu ve model kaldırmayı birbirinden ayırır', async()=>{
    const {api}=await enroll('yonetici');
    const state=(await api.get().expect(200)).body;
    const builtins=['openai','claude','gemini'].map(id=>({id,enabled:false,remove:true}));
    const first={id:'custom1',name:'Birinci servis',baseUrl:'https://one.example.com/v1',enabled:true};
    const second={id:'custom5',name:'İkinci servis',baseUrl:'https://two.example.com/api/v1',enabled:true};
    const key='test-one-'+randomUUID(), other='test-two-'+randomUUID();
    const model={feature:'guide',provider:second.id,id:'vendor/model:v1',label:'Kurulum',credits:3,enabled:true};
    const models=[...state.models,model];
    const config={revision:state.revision,enabled:true,models,
      providers:[...builtins,{...first,apiKey:key},{...second,apiKey:other}]};
    const replace=(p:object)=>[...builtins,{...first,apiKey:key},p];
    await api.put().send({...config,providers:replace(second)}).expect(400);
    await api.put().send({...config,providers:replace({...second,apiKey:other,baseUrl:'http://two.example.com'})}).expect(400);
    await api.put().send({...config,models:[...state.models,{...model,label:other}]}).expect(400);
    const saved=await api.put().send(config).expect(200);
    const revision=saved.body.revision;
    await api.put().send(config).expect(409);
    const current=await api.get().expect(200);
    expect(current.body.providers).toHaveLength(5);
    expect(current.body.providers).toContainEqual(expect.objectContaining({...second,configured:true}));
    for(const secret of [key,other]){
      expect(saved.text).not.toContain(secret);
      expect(current.text).not.toContain(secret);
    }
    const changed={...config,revision,providers:[...builtins,first,{...second,baseUrl:'https://new.example.com/v1'}]};
    await api.put().send(changed).expect(400);
    const remove={...config,enabled:false,revision,providers:[...builtins,...[first,second].map(({id})=>({id,remove:true,enabled:false}))]};
    await api.put().send(remove).expect(400);
    const path='/pos/onboarding/'+a.branchId+'/ai';
    await a.api.put('/modules/AI').send({enabled:true}).expect(200);
    await b.api.get(path).expect(404);
    const wallet=async()=> (await a.api.get(path).expect(200)).body;
    const before=await wallet();
    expect(before.models).toHaveLength(1);
    expect(before.models[0]).toMatchObject({...model,providerName:second.name,providerRevision:revision});
    for(const hidden of [first.baseUrl,second.baseUrl,key,other]) expect(JSON.stringify(before)).not.toContain(hidden);
    const usage=async(accountId:string)=>{
      const result=await api.get('/platform/accounts/'+accountId+'/ai-credits').expect(200);
      for(const hidden of [first.baseUrl,second.baseUrl,key,other]) expect(result.text).not.toContain(hidden);
      return result.body.usage;
    };
    const charged={branchId:a.branchId,branchName:'Merkez',feature:model.feature,model:model.id,
      credits:model.credits,operations:1};
    const original={...charged,provider:second.id,providerName:second.name,providerRevision:revision};
    const switched={...charged,provider:first.id,providerName:first.name,providerRevision:revision+1};
    const call=jest.spyOn(compatible,'compatibleRequest').mockResolvedValue({status:200,data:null});
    try{
      const test={revision,provider:second.id,model:model.id};
      await api.post(url+'/test').send({...test,provider:first.id}).expect(400);
      await api.post(url+'/test').send({...test,revision:state.revision}).expect(409);
      expect(call).not.toHaveBeenCalled();
      call.mockResolvedValueOnce({status:200,data:{id:model.id}});
      await api.post(url+'/test').send(test).expect(200,{ok:true,code:'OK'});
      const [destination,auth,route]=call.mock.calls[0];
      expect([destination,auth,decodeURIComponent(route)]).toEqual([second.baseUrl,other,'/models/'+model.id]);
      const body={model:model.id,consent:true,expectedCredits:model.credits,requestId:randomUUID(),
        providerRevision:revision,question:'Menü nasıl eklenir?'};
      const guide=(dto:object)=>a.api.post(path+'/guide').send(dto);
      await guide({...body,providerRevision:state.revision}).expect(409);
      expect(call).toHaveBeenCalledTimes(1);
      let held=0, during:unknown;
      const success={status:200,data:{choices:[{finish_reason:'stop',message:{role:'assistant',content:'{"steps":["catalog"]}'}}]}};
      call.mockImplementationOnce(async()=>{
        held=(await wallet()).reserved;
        during=await usage(a.accountId);
        return success;
      });
      const answer=await guide(body).expect(200);
      expect(answer.body.steps).toEqual(['catalog']);
      expect(held).toBe(model.credits);
      expect(during).toEqual([]);
      expect(call).toHaveBeenLastCalledWith(second.baseUrl,other,'/chat/completions',expect.objectContaining({model:model.id}));
      await guide(body).expect(409);
      expect(call).toHaveBeenCalledTimes(2);
      await guide({...body,requestId:randomUUID()}).expect(502);
      expect(call).toHaveBeenCalledTimes(3);
      expect(await wallet()).toMatchObject({reserved:0,balance:before.balance-model.credits});
      expect(await usage(a.accountId)).toMatchObject([original]);
      // Same model and price under another connection must not rewrite past charges.
      const rerouted=await api.put().send({...config,revision,providers:[...builtins,first,second],
        models:[...state.models,{...model,provider:first.id}]}).expect(200);
      expect(rerouted.body.revision).toBe(switched.providerRevision);
      call.mockResolvedValueOnce(success);
      await guide({...body,requestId:randomUUID(),providerRevision:switched.providerRevision}).expect(200);
      expect(call).toHaveBeenLastCalledWith(first.baseUrl,key,'/chat/completions',expect.objectContaining({model:model.id}));
      const profile = { description:'Kıyı Kahve bir kafe. Masaya servis yapıyoruz.', model:model.id,
        consent:true, expectedCredits:model.credits, requestId:randomUUID(), providerRevision:switched.providerRevision };
      const business=(dto:object)=>a.api.post(path+'/business').send(dto);
      const balance=(await wallet()).balance;
      const prior=call.mock.calls.length;
      await b.api.post(path+'/business').send(profile).expect(404);
      await business({...profile, consent:false}).expect(400);
      await business({...profile, description:'Kafe sahibi a@example.org'}).expect(400);
      expect(call).toHaveBeenCalledTimes(prior);
      const result = { name:'Kıyı Kahve', sector:'kafe', services:['tables'] };
      const response=(fields:object)=>({status:200,data:{choices:[{finish_reason:'stop',message:{role:'assistant',content:JSON.stringify(fields)}}]}});
      call.mockResolvedValueOnce(response({...result, name:'Hayalî Cafe'}));
      await business({...profile,requestId:randomUUID()}).expect(502);
      expect(await wallet()).toMatchObject({reserved:0,balance});
      call.mockResolvedValueOnce(response(result));
      await business(profile).expect(200, result);
      await business(profile).expect(409);
      expect(call).toHaveBeenCalledTimes(prior+2);
      expect(await wallet()).toMatchObject({reserved:0,balance:balance-model.credits});
      expect(await usage(b.accountId)).toEqual([]);
      await pf(b.owner).get('/platform/accounts/'+a.accountId+'/ai-credits').expect(403);
    }finally{call.mockRestore()}
    const cleared=await api.put().send({...remove,revision:switched.providerRevision,models:state.models}).expect(200);
    expect(cleared.body.providers).toHaveLength(3);
    await api.put().send({...config,revision:cleared.body.revision}).expect(200);
    const deleted=await api.del().expect(200);
    expect(deleted.body.providers).toHaveLength(3);
    expect(deleted.body.models).not.toContainEqual(expect.objectContaining({provider:second.id}));
    expect((await wallet()).models).toEqual([]);
    const history=await usage(a.accountId);
    expect(history).toHaveLength(2);
    expect(history).toEqual(expect.arrayContaining([expect.objectContaining(original),expect.objectContaining({...switched,operations:2,credits:2*model.credits})]));
  });
});
