import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { MARKET_INTEGRATIONS } from '../src/modules/market';
import { defaults } from '../src/pos/delivery/settings';
import { PrismaService } from '../src/db/prisma.service';
import { createTestApp } from './helpers';
import { deliveryKit, type DeliveryKit } from './pos-delivery-kit';

describe('Şube kurulum kontrolü', () => {
  let app: INestApplication, a: DeliveryKit, b: DeliveryKit;
  beforeAll(async () => {
    app = await createTestApp();
    a = await deliveryKit(app);
    b = await deliveryKit(app, 'Diğer hesap');
  });
  afterAll(async () => app?.close());
  const path = (id: string) => '/pos/onboarding/' + id + '/readiness';

  it('başka hesabın veya kapsam dışı şubenin kurulumunu göstermez', async () => {
    await b.api.get(path(a.branchId)).expect(404);
    const newBranch = (await a.api.post('/branches').send({ businessId:a.businessId, name:'Yeni yer' }).expect(201)).body;
    const mgr = await a.kit.invite('Şube Müdürü', [{ branchId:a.branchId }], 'İkinci Müdür');
    await a.kit.api(mgr).get(path(newBranch.id)).expect(403);
    const fresh = (await a.api.get(path(newBranch.id)).expect(200)).body;
    expect(fresh.readyForTrial).toBe(false);
    expect(fresh.checks).toContainEqual(expect.objectContaining({key:'terminals', status:'missing'}));
    // Kurulum sihirbazı saati eksik gösterirken bu liste "tamam" izlenimi vermez.
    const detail = (body: { checks: { key: string; detail: string }[] }) => body.checks.find(c => c.key === 'business')!.detail;
    expect(detail(fresh)).toContain('Çalışma saatleri girilmedi');
    await a.api.put(`/branches/${newBranch.id}/working-hours`).send({ days:[0,1,2,3,4,5,6].map(weekday => ({ weekday, closed:false, openMinute:540, closeMinute:1320 })) }).expect(200);
    expect(detail((await a.api.get(path(newBranch.id)).expect(200)).body)).toContain('Çalışma saatleri kayıtlı');
  });

  it('ayar okumak ödeme yöntemi eklemez, mağaza veya müşteri verisi göstermez', async () => {
    const db = app.get(PrismaService);
    const methods = () => db.run(a.owner, tx => tx.posPaymentMethod.count({ where:{ businessId:a.businessId } }));
    const count = await methods();
    await a.address();
    await a.platform();
    const response = await a.api.get(path(a.branchId)).expect('Cache-Control','no-store').expect(200);
    expect(await methods()).toBe(count);
    for (const restricted of ['deneme-anahtarı',a.customer.name,a.customer.phone,'Deneme Müdürü','pinHash','tokenHash','secret','phoneCipher']) {
      expect(response.text).not.toContain(restricted);
    }
    expect(response.body.checks).toContainEqual(expect.objectContaining({key:'GETIR', status:'blocked'}));
    expect(response.body.checks).toContainEqual(expect.objectContaining({key:'fiscal', status:'blocked'}));
    await a.api.get('/pos/payment-methods?businessId='+a.businessId).expect(200);
    const ready = (await a.api.get(path(a.branchId)).expect(200)).body;
    expect(ready).toMatchObject({readyForTrial:true,readyForLive:false});
  });

  it('ürün şubede tükendiğinde önceki hazır sonucunu tekrarlamaz', async () => {
    await app.get(PrismaService).run(a.owner, tx => tx.posStockOut.create({ data: {
      accountId:a.accountId, branchId:a.branchId, menuItemId:a.item, name:'Deneme', setByName:'Personel',
    } }));
    const response = await a.api.get(path(a.branchId)).expect(200);
    expect(response.body.readyForTrial).toBe(false);
    expect(response.body.checks).toContainEqual(expect.objectContaining({key:'catalog',status:'missing'}));
  });

  it('şubede ortak saha sonuçlarını saklar, yanlış hesap ve eşzamanlı ezmeyi engeller',async()=>{
    const url='/pos/onboarding/'+a.branchId+'/field';
    const first={key:'payment',revision:0,status:'passed'};
    await b.api.get(url).expect(404);
    await b.api.put(url).send(first).expect(404);
    await a.api.put(url).send({...first,key:'invalid'}).expect(400);
    await a.api.put(url).send({...first,status:'unused'}).expect(400);
    const saved=await Promise.all(['passed','failed'].map(status=>a.api.put(url).send({...first,status})));
    expect(saved.map(x=>x.status).sort()).toEqual([200,409]);
    const observed=(await a.api.get(url).expect(200)).body.items.find((r:any)=>r.key==='payment');
    expect(observed.revision).toBe(1);
    expect(observed.checkedAt).toBeTruthy();
    await a.api.put(url).send({...first,status:'pending',revision:1}).expect(200);
    await a.api.put(url).send({...first,revision:1}).expect(409);
    const latest=await a.api.put(url).send({...first,key:'caller',status:'unused'}).expect(200);
    expect(latest.body.items).toContainEqual(expect.objectContaining({key:'payment',status:'pending',revision:2}));
    expect(latest.body.items).toContainEqual(expect.objectContaining({key:'caller',status:'unused',revision:1}));
    const other=await b.api.get('/pos/onboarding/'+b.branchId+'/field').expect(200);
    expect(other.body.items.every((r:any)=>r.revision===0)).toBe(true);
  });

  it('mağaza değişince eski onayı geçersiz kılar ve açık arızayı korur', async () => {
    const url='/pos/onboarding/'+b.branchId+'/field';
    const key='GETIR';
    const row=async()=> (await b.api.get(url).expect(200)).body.items.find((x:any)=>x.key===key);
    await b.platform();
    expect(await row()).toMatchObject({required:true,status:'pending',revision:1,checkedAt:null});
    await b.api.put(url).send({key,status:'passed',revision:0}).expect(409);
    await b.api.put(url).send({key,status:'unused',revision:1}).expect(400);
    await b.api.put(url).send({key,status:'passed',revision:1}).expect(400);
    const lab='/pos/onboarding/'+b.branchId+'/channel-lab';
    await b.api.put(lab).send({platform:key,action:'run',revision:1}).expect(200);
    await b.api.put(lab).send({platform:key,action:'stagePassed',revision:2}).expect(200);
    await b.api.put(url).send({key,status:'passed',revision:3}).expect(200);
    await b.platform({remoteBranch:'yeni'});
    expect(await row()).toMatchObject({status:'pending',revision:5,checkedAt:null});
    await b.api.put(url).send({key,status:'failed',revision:5}).expect(200);
    await b.platform({remoteBranch:'son'});
    expect(await row()).toMatchObject({status:'failed',revision:7});
    await b.platform({remoteBranch:'son',enabled:false});
    expect(await row()).toMatchObject({required:false,status:'failed',revision:8});
    await b.api.put(url).send({key,status:'unused',revision:8}).expect(200);
  });

  it('kapalı POS ve satış politikalarında şube ayarlarını açıklamaz, açılınca yeniden okur', async () => {
    const id = (await b.api.post('/branches').send({businessId:b.businessId, name:'Politika sınaması'}).expect(201)).body.id;
    const policy = '/modules/branches/' + id + '/policy';
    let revision = 0;
    for (const key of ['POS', 'SALES']) {
      await b.api.put(policy).send({revision: revision++, blocked:[key]}).expect(200);
      await b.api.get(path(id)).expect(403);
      await b.api.get(path(b.branchId)).expect(200);
      await b.api.put(policy).send({revision: revision++, blocked:[]}).expect(200);
      await b.api.get(path(id)).expect(200);
    }
  });

  it('Market duraklatmalarını yalnız ilgili şubede gösterir, müşteri aktarımı ve satış geçmişini ayırır', async () => {
    const {api, branchId, businessId, save, address} = await deliveryKit(app, 'Kurulum sınaması');
    const sibling = (await api.post('/branches').send({businessId, name:'İkinci şube'}).expect(201)).body.id;
    await api.put('/modules/POS_HUB').send({enabled:true}).expect(200);
    await api.get('/pos/payment-methods?businessId='+businessId).expect(200);
    await address();
    await save('/menu', {...defaults.qr, published:true});
    const {code} = (await save('/caller/code', {})).body;
    await request(app.getHttpServer()).post('/pos/caller/pair').send({code, deviceName:'Örnek telefon'}).expect(201);
    const statuses = async (id:string) => {
      const {body} = await api.get(path(id)).expect(200);
      if (id === branchId) expect(body).toMatchObject({readyForTrial:true, readyForLive:false});
      return Object.fromEntries(body.checks.map((c:{key:string;status:string}) => [c.key,c.status]));
    };
    const before = await statuses(branchId);
    const siblingBefore = await statuses(sibling);
    expect(before).toMatchObject({qr:'configured', caller:'configured', customers:'configured', migration:'optional'});
    for (const [key,check] of [
      ['QR_MENU','qr'], ['ANDROID_CALLER_ID','caller'], ['GOPOS_CUSTOMERS','customers'], ['GOPOS','migration'],
    ]) {
      const url = '/modules/branches/'+branchId+'/market/installations/'+key;
      const version = MARKET_INTEGRATIONS.find(item=>item.key===key)!.version;
      await api.put(url).send({action:'install', version, revision:0}).expect(200);
      await api.put(url).send({action:'pause', revision:1}).expect(200);
      expect(await statuses(branchId)).toEqual({...before, [check]:'blocked'});
      expect(await statuses(sibling)).toEqual(siblingBefore);
      if (key === 'GOPOS') {
        const policy = '/modules/branches/'+branchId+'/policy';
        await api.put(policy).send({revision:0, blocked:['POS_HUB']}).expect(200);
        expect((await statuses(branchId)).migration).toBe('optional');
        await api.put(policy).send({revision:1, blocked:[]}).expect(200);
      }
      await api.put(url).send({action:'resume', revision:2}).expect(200);
      expect(await statuses(branchId)).toEqual(before);
    }
  });

  it('cihaz eklenince atlanan veya eski test açılır, arıza korunur', async () => {
    const kit=await deliveryKit(app,'Donanım');
    const { accountId,branchId,businessId }=kit;
    const url='/pos/onboarding/'+branchId+'/field';
    const put = (status:string,revision:number) => kit.api.put(url).send({key:'printer',status,revision});
    const printer = async () => (await kit.api.get(url).expect(200)).body.items.find((r:any)=>r.key==='printer');
    const add = (name:string) => app.get(PrismaService).run(kit.owner,tx=>tx.posPrinter.create({
      data:{accountId,branchId,businessId,name},
    }));
    await put('unused',0).expect(200);
    await add('İlk');
    expect(await printer()).toMatchObject({status:'pending',required:true,revision:1});
    await put('unused',1).expect(400);
    await put('passed',1).expect(200);
    expect(await printer()).toMatchObject({status:'passed',revision:2});
    await add('İkinci');
    expect(await printer()).toMatchObject({status:'pending',revision:2,checkedAt:null});
    await put('failed',2).expect(200);
    await add('Üçüncü');
    expect(await printer()).toMatchObject({status:'failed',revision:3});
  });

  it('ÖKC ve yazıcı değişikliği eski onayı açar, ad değişikliği ve hata kaydı korunur', async () => {
    const {api,branchId}=await deliveryKit(app,'Cihaz değişimi');
    const url='/pos/onboarding/'+branchId+'/field';
    const put=(key:string,status:string,revision:number)=>api.put(url).send({key,status,revision});
    const read=async(key:string)=>(await api.get(url).expect(200)).body.items.find((r:any)=>r.key===key);
    const save='/pos/fiscal/'+branchId+'/device';
    const device={name:'Deneme',brand:'Pavo',deviceModel:'Test',serial:'TEST-S',registration:'TEST',mode:'OK',connection:'CLOUD',protocol:'GMP-3'};
    await put('fiscal','passed',0).expect(200);
    const {id}=(await api.put(save).send(device).expect(200)).body;
    expect(await read('fiscal')).toMatchObject({status:'pending',revision:2,required:true,checkedAt:null});
    await put('fiscal','passed',1).expect(409);
    await put('fiscal','passed',2).expect(200);
    await api.put(save).send({...device,id,serial:'TEST-S2'}).expect(200);
    expect(await read('fiscal')).toMatchObject({status:'pending',revision:4});

    const printer=(await api.post('/pos/printers').send({branchId,name:'Fiş',connection:'NETWORK',host:'192.168.1.50'}).expect(201)).body;
    const edit=(fields:object)=>api.patch('/pos/printers/'+printer.id).send(fields).expect(200);
    await put('printer','passed',0).expect(200);
    await edit({name:'Ön kasa'});
    expect(await read('printer')).toMatchObject({status:'passed',revision:1});
    await edit({host:'192.168.1.51'});
    expect(await read('printer')).toMatchObject({status:'pending',revision:2,checkedAt:null});
    await put('printer','failed',2).expect(200);
    await edit({host:'192.168.1.52'});
    expect(await read('printer')).toMatchObject({status:'failed',revision:3});
  });
});
