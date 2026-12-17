import type { INestApplication } from '@nestjs/common';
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
    await b.api.put(url).send({key,status:'passed',revision:1}).expect(200);
    await b.platform({remoteBranch:'yeni'});
    expect(await row()).toMatchObject({status:'pending',revision:3,checkedAt:null});
    await b.api.put(url).send({key,status:'failed',revision:3}).expect(200);
    await b.platform({remoteBranch:'son'});
    expect(await row()).toMatchObject({status:'failed',revision:5});
    await b.platform({remoteBranch:'son',enabled:false});
    expect(await row()).toMatchObject({required:false,status:'failed',revision:6});
    await b.api.put(url).send({key,status:'unused',revision:6}).expect(200);
  });
});
