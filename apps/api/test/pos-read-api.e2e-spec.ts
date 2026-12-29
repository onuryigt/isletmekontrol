import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import request from 'supertest';

import { ApiUsageRecorder } from '../src/api-access/api-key.guard';
import { createTestApp, signup, SignedUp } from './helpers';
import { posKit } from './pos-helpers';

describe('POS veri aktarımı', () => {
  let app: INestApplication;
  let owner: SignedUp;
  let branchId: string;
  let other: string;
  let key: string;
  let keyId: string;
  const { api, invite, pairedTerminal, terminal, login, cmd } = posKit(() => app, () => owner);
  const get = (path: string, token = key) => request(app.getHttpServer()).get('/v1/' + path).set('Authorization', 'Bearer ' + token);
  const create = (scope: string, branchIds: string[]) =>
    api(owner).post('/api-access/keys').send({ name: 'Şube raporu', scope, branchIds });

  beforeAll(async () => {
    app = await createTestApp();
    owner = await signup(app);
    branchId = owner.branchId;
    other = (await api(owner).post('/branches').send({ businessId: owner.businessId, name: 'İkinci' }).expect(201)).body.id;
    for (const name of ['API_ACCESS', 'POS']) await api(owner).put('/modules/' + name).send({ enabled: true }).expect(200);
    const created = await create('POS_READ', [branchId]).expect(201);
    key = created.body.key;
    keyId = created.body.id;
    expect(key).toMatch(/^ikpos_/);
    expect(created.headers['cache-control']).toBe('no-store');
  });
  afterAll(async () => { await app.get(ApiUsageRecorder).flush(); await app.close(); });

  it('Açık şube seçimi zorunlu, mevcut genel anahtarlar ve yeni POS anahtarı birbirinden ayrı', async () => {
    await create('POS_READ', []).expect(400);
    const another = await signup(app);
    await create('POS_READ', [another.branchId]).expect(400);
    const generic = await create('READ', [branchId]).expect(201);
    await get('pos/catalog', generic.body.key).query({ branchId }).expect(403);
    await get('staff').expect(403);
    await get('sales/receipts').expect(403);
    await request(app.getHttpServer()).post('/v1/sales').set('Authorization', 'Bearer ' + key).query({ branchId }).expect(403);
    await get('pos/catalog').expect(400);
    for (const id of [another.branchId, other]) {
      const denied = await get('pos/catalog').query({ branchId: id }).expect(403);
      expect(denied.body.code).toBe('BRANCH_SCOPE');
    }
    await get('pos/catalog').query({ branchId, limit: 201 }).expect(400);
    await get('pos/catalog').query({ branchId, cursor: 'invalid' }).expect(400);
    await get('pos/products').query({ branchId, from: '2026-02-30', to: '2026-03-05' }).expect(400);
    await get('pos/payments').query({ branchId, from: '2026-01-01', to: '2026-05-01' }).expect(400);
  });

  it('Şube fiyatı ve satış durumu, imleç, gerçek POS satışı, ödeme ve ürün satırı', async () => {
    const admin = api(owner);
    const item = async (name: string) => (await admin.post('/pos/menu/items').send({ businessId: owner.businessId, name, price: 3000, taxRateBp: 1000 }).expect(201)).body.id;
    const tea = await item('Çay');
    const water = await item('Su');
    const hidden = await item('Gizli');
    await admin.put('/pos/menu/items/' + hidden + '/branches/' + branchId).send({ available: false }).expect(200);
    await admin.put('/pos/menu/items/' + tea + '/branches/' + branchId).send({ price: 3250 }).expect(200);
    await admin.patch('/pos/menu/items/' + tea).send({ prepMinutes: 6 }).expect(200);
    const first = await get('pos/catalog').query({ branchId, limit: 1 }).expect(200);
    expect(first.headers['cache-control']).toBe('no-store');
    expect(first.body.items).toHaveLength(1);
    const next = await get('pos/catalog').query({ branchId, limit: 1, cursor: first.body.nextCursor }).expect(200);
    expect(next.body.nextCursor).toBeNull();
    expect([...first.body.items, ...next.body.items]).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: tea, branchId, listPrice: 32.5, prepMinutes: 6 }), expect.objectContaining({ id: water, listPrice: 30, prepMinutes: null }),
    ]));
    const person = await invite('Personel', [{ branchId }], 'Örnek Kasiyer');
    await api(person).post('/api-access/keys').send({ name: 'Yetkisiz', scope: 'POS_READ', branchIds: [branchId] }).expect(403);
    await admin.put('/pos/staff/' + person.membershipId + '/pin').send({ pin: '2580' }).expect(200);
    const { deviceToken } = await pairedTerminal(owner, branchId);
    const t = terminal(deviceToken, await login(deviceToken, person.membershipId, '2580'));
    const cash = (await admin.get('/pos/payment-methods').query({ businessId: owner.businessId }).expect(200)).body.methods.find((m: { kind: string }) => m.kind === 'CASH');
    const opened = (await t.post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    const added = (await cmd(t, opened, { type: 'ADD_ITEM', menuItemId: tea })).ticket;
    const paid = (await cmd(t, added, { type: 'PAY', paymentMethodId: cash.id, tendered: 4000 })).ticket;
    const q = { branchId, from: paid.businessDate, to: paid.businessDate };
    const sales = (await get('pos/sales').query(q).expect(200)).body.items;
    expect(sales).toEqual([expect.objectContaining({ total: 32.5, status: 'COMPLETED', branchId, type: 'SALE' })]);
    const payments = (await get('pos/payments').query(q).expect(200)).body.items;
    expect(payments).toEqual([expect.objectContaining({ saleId: sales[0].id, method: 'CASH', amount: 32.5 })]);
    const products = (await get('pos/products').query(q).expect(200)).body.items;
    expect(products).toEqual([expect.objectContaining({ saleId: sales[0].id, name: 'Çay', quantity: 1, total: 32.5 })]);
    expect(JSON.stringify({ sales, payments, products })).not.toMatch(/Kasiyer|staffName|customerRef|cardLast4|authCode|note/);
    const second = await create('POS_READ', [other]).expect(201);
    for (const path of ['sales', 'payments', 'products']) {
      const result = await get('pos/' + path, second.body.key).query({ ...q, branchId: other }).expect(200);
      expect(result.body.items).toEqual([]);
    }
  });

  it('Genel okuma anahtarında sonraki sayfa ve personel birimleri de şube kapsamında kalır', async () => {
    const generic = (await create('READ', [branchId]).expect(201)).body.key;
    const cursor = Buffer.from('00000000-0000-0000-0000-000000000000').toString('base64url');
    const branches = await get('branches', generic).query({ cursor }).expect(200);
    expect(branches.body.items).toEqual([expect.objectContaining({ id: branchId })]);
    const person = await invite('Personel', [{ branchId }, { branchId: other }], 'Ortak personel');
    const staff = await get('staff', generic).expect(200);
    expect(staff.body.items.find((m: { id: string }) => m.id === person.membershipId).units)
      .toEqual([{ branchId, businessId: null }]);
  });

  it('İptalden sonraki ilk okuma reddedilir', async () => {
    await api(owner).post('/api-access/keys/' + keyId + '/revoke').expect(200);
    expect((await get('pos/catalog').query({ branchId }).expect(401)).body.code).toBe('KEY_REVOKED');
  });
});
