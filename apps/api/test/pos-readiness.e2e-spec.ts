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
});
