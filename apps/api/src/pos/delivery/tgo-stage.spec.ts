import { BadGatewayException, ServiceUnavailableException } from '@nestjs/common';
import { exampleTgoPackage } from './tgo-package';
import { hasTgoStage, readTgoStage, type TgoRead } from './tgo-stage';

const scope={accountId:'a',branchId:'b'};
const config={...scope,supplierId:'15',storeId:'153',agent:'PosLab',executor:'test@example.invalid',key:'stage-only',secret:'fake'};
const env={NODE_ENV:'test',TGO_STAGE_READ:'1',TGO_STAGE_BINDINGS:JSON.stringify([config])};
const sample={...exampleTgoPackage('153'),supplierId:15,appName:'Galaxy',address:{name:'private'}};
const dto:TgoRead={platform:'GETIR',revision:3,packageId:sample.id};

describe('TGO test mağazası',()=>{
  it.each([{}, {NODE_ENV:'production'}, {POS_MAC_DEMO:'1'}, {POS_DEMO:'local'}, {TGO_STAGE_READ:'0'},
    {TGO_STAGE_BINDINGS:'bad'}, {TGO_STAGE_BINDINGS:JSON.stringify([config, {...config,accountId:'else'}])},
    {TGO_STAGE_BINDINGS:JSON.stringify([{...config,executor:'a@b.c\nX: bad'}])}])('yalnız açık ve tekil test eşlemesine izin verir %j',async patch=>{
    const request=jest.fn();
    const settings=Object.keys(patch).length ? {...env,...patch} : {};
    expect(hasTgoStage(scope,settings)).toBe(false);
    await expect(readTgoStage(scope,dto,settings,request)).rejects.toThrow(ServiceUnavailableException);
    expect(request).not.toHaveBeenCalled();
  });
  it.each(['Galaxy','TrendyolGo','Trendyol'])('yalnız %s siparişinin özetini döndürür',async appName=>{
    const platform=appName==='Galaxy'?'GETIR':'TRENDYOL';
    const request=jest.fn(async()=>Response.json({...sample,appName}));
    const result=await readTgoStage(scope,{...dto,platform},env,request);
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith('https://stageapi.tgoapis.com/integrator/order/meal/suppliers/15/packages/'+sample.id,
      expect.objectContaining({method:'GET',redirect:'error',headers:expect.objectContaining({
        Authorization:'Basic '+Buffer.from('stage-only:fake').toString('base64'),
        'User-Agent':'15 - PosLab','x-agentname':'PosLab','x-executor-user':'test@example.invalid',
      })}));
    expect(result).toEqual({branchId:'b',platform,revision:3,status:'Created',units:2,total:25050,payment:'ONLINE',courier:'PLATFORM'});
  });
  it.each([{appName:'TrendyolGo'},{appName:'UberEats'},{supplierId:19},{storeId:222},{id:'b'.repeat(64)},{testPackage:false},
    {testPackage:null},{totalPrice:0}])('yanlış kaydı engeller %j',async patch=>{
    await expect(readTgoStage(scope,dto,env,async()=>Response.json({...sample,...patch}))).rejects.toThrow(BadGatewayException);
  });
  it.each([
    [401, 'TGO_AUTH'], [403, 'TGO_AUTH'], [404, 'TGO_NOT_FOUND'], [429, 'TGO_LIMIT'],
    [408, 'TGO_UNAVAILABLE'], [500, 'TGO_UNAVAILABLE'], [503, 'TGO_UNAVAILABLE'],
    [504, 'TGO_UNAVAILABLE'], [400, 'TGO_MISMATCH'], [302, 'TGO_MISMATCH'],
  ] as const)('HTTP %i için güvenli %s hatası döndürür', async (status, code) => {
    const request = jest.fn(async () => Response.json({ error: 'private-error', token: config.secret }, { status }));
    const error = await readTgoStage(scope, dto, env, request).catch(e => e);
    expect(error).toBeInstanceOf(BadGatewayException);
    expect(error.getStatus()).toBe(502);
    expect(error.getResponse()).toEqual({ code, message: expect.stringMatching(/^Test paketi doğrulanamadı/) });
    for (const secret of ['private-error', config.secret, config.key, config.executor, dto.packageId]) {
      expect(JSON.stringify(error)).not.toContain(secret);
    }
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('bağlantı, zaman aşımı ve akış kesintisini içerik hatasından ayırır', async () => {
    const interrupted = () => new Response(new ReadableStream({
      start(controller) { controller.error(new Error('private-stream')); },
    }), { headers: { 'Content-Type': 'application/json' } });
    for (const request of [
      async () => { throw new TypeError('private-network'); },
      async () => { throw new DOMException('private-timeout', 'TimeoutError'); },
      async () => interrupted(),
    ]) {
      const error = await readTgoStage(scope, dto, env, request).catch(e => e);
      expect(error).toMatchObject({ status: 502, response: { code: 'TGO_UNAVAILABLE' } });
      expect(JSON.stringify(error)).not.toContain('private');
    }
  });

  it('HTTP 200 yanlış kapsam, tür, boyut ve bozuk içeriği TGO_MISMATCH olarak bildirir', async () => {
    for (const response of [
      Response.json({ ...sample, storeId: 999 }), Response.json({ ...sample, testPackage: false }),
      Response.json({ ...sample, note: 'x'.repeat(530000) }), new Response('private-text'),
      new Response('{private-json', { headers: { 'Content-Type': 'application/json' } }),
    ]) {
      const error = await readTgoStage(scope, dto, env, async () => response).catch(e => e);
      expect(error).toMatchObject({ status: 502, response: { code: 'TGO_MISMATCH' } });
      expect(JSON.stringify(error)).not.toContain('private');
    }
  });

  it('bozuk veya büyük yanıtı ve yönlendirmeyi sızdırmaz',async()=>{
    for(const request of [async()=>Response.json({secret:'private'},{status:403}),async()=>Response.redirect('https://example.invalid'),
      async()=>Response.json({...sample,note:'a'.repeat(530000)}),async()=>{throw Error('private');}]) {
      await expect(readTgoStage(scope,dto,env,request)).rejects.toThrow(/^Test paketi doğrulanamadı/);
    }
    expect(hasTgoStage({...scope,branchId:'else'},env)).toBe(false);
    expect(hasTgoStage({...scope,accountId:'else'},env)).toBe(false);
  });
});

describe('TGO sipariş numarasıyla test paketi',()=>{
  const lookup:TgoRead={platform:'GETIR',revision:3,orderNumber:'0012345678'};
  const record={...sample,orderNumber:lookup.orderNumber,packageModificationDate:Date.now()};
  const page={page:0,size:50,totalPages:1,totalCount:1,content:[record]};
  it('yalnız tek mağazada son 15 dakikayı bir kez sorar, sipariş numarasını sağlayıcı URL’sine eklemez',async()=>{
    const request=jest.fn(async (_url:string|URL|Request,_init?:RequestInit)=>Response.json(page));
    const result=await readTgoStage(scope,lookup,env,request);
    expect(result).toEqual({branchId:'b',platform:'GETIR',revision:3,status:'Created',units:2,total:25050,payment:'ONLINE',courier:'PLATFORM'});
    expect(request).toHaveBeenCalledTimes(1);
    const [url,init]=request.mock.calls[0];
    const parsed=new URL(String(url));
    expect(parsed.origin+parsed.pathname).toBe('https://stageapi.tgoapis.com/integrator/order/meal/suppliers/15/packages');
    const params=Object.fromEntries(parsed.searchParams);
    expect(params).toEqual({storeId:'153',packageModificationStartDate:expect.any(String),
      packageModificationEndDate:expect.any(String),page:'0',size:'50'});
    expect(Number(params.packageModificationEndDate)-Number(params.packageModificationStartDate)).toBe(900000);
    expect(init).toMatchObject({method:'GET',redirect:'error',cache:'no-store'});
  });
  it.each([{}, {orderNumber:'123 '}, {orderNumber:'-1'}, {orderNumber:'0'.repeat(21)}, {orderNumber:'123',packageId:sample.id}])(
    'eksik veya belirsiz numarayı ağdan önce reddeder %#',async fields=>{
      const request=jest.fn();
      await expect(readTgoStage(scope,{platform:'GETIR',revision:3,...fields},env,request)).rejects.toMatchObject({status:400});
      expect(request).not.toHaveBeenCalled();
    });
  it.each([
    [{...page,totalCount:51,totalPages:2},'TGO_WINDOW'],
    [{...page,content:[{...record,orderNumber:'12345678'}]},'TGO_NOT_FOUND'],
    [{...page,content:[{...record,appName:'TrendyolGo'}]},'TGO_MISMATCH'],
    [{...page,content:[{...record,totalPrice:1}]},'TGO_MISMATCH'],
  ] as const)('kapsamı veya içeriği doğrulanamayan listede özet üretmez %#',async (data,code)=>{
    const failure=await readTgoStage(scope,lookup,env,async()=>Response.json(data)).catch(e=>e);
    expect(failure.getResponse().code).toBe(code);
    expect(JSON.stringify(failure)).not.toContain('private');
  });
});
