/**
 * Tanımlı müşteri türleri: eski serbest metin korunur, aynı adlı metin türe
 * bağlanır; türe bağlı indirim yalnız o türdeki müşterinin adisyonunda uygulanır.
 */
import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { as } from './helpers';
import { type DeliveryKit, deliveryKit } from './pos-delivery-kit';
import { kitchenApp } from './pos6-kit';

jest.setTimeout(180_000);

describe('Müşteri türleri', () => {
  let app: INestApplication, db: Client, a: DeliveryKit, b: DeliveryKit;
  let vip: string, kurumsal: string;
  const TYPES = '/pos/customer-types';
  const find = async (k: DeliveryKit, query: string) => (await k.post('/customers', { query })).body;
  const add = async (phone: string, kind: string, extra: object = {}) => {
    await a.post('/customer', { name: 'Tür Müşterisi ' + phone.slice(-2), kind, phone, ...extra });
    return (await find(a, phone))[0];
  };
  const type = async (k: DeliveryKit, name: string, status = 201) => (await k.api.post(TYPES).send({ businessId: k.businessId, name }).expect(status)).body;
  const ticket = async (id: string) => (await a.t.get('/pos/tickets/' + id).expect(200)).body;
  const order = async (customerId?: string) => ticket((await a.post('/orders', a.order(customerId ? { customerId } : {}))).body.ticketId);

  beforeAll(async () => {
    ({ app, db } = await kitchenApp());
    a = await deliveryKit(app, 'Tür işletmesi');
    b = await deliveryKit(app, 'Tür rakibi');
    // Türler tanımlanmadan yazılmış eski metinler.
    await add('05320000001', 'vıp');
    await add('05320000002', 'VIP');
    await add('05320000003', 'Site sakini');
  });
  afterAll(async () => { await db?.end(); await app?.close(); });

  it('tür eklenince aynı adlı eski metinler bağlanır, ötekiler korunur', async () => {
    const made = await type(a, 'Vip');
    vip = made.id;
    expect(made).toMatchObject({ name: 'Vip', customers: 2 });
    kurumsal = (await type(a, 'Kurumsal')).id;
    // `results` yalnız işletmenin listesindedir: türlerin sonucu oradan sorulur.
    const { results, ...list } = (await a.api.get(TYPES).query({ businessId: a.businessId }).expect(200)).body;
    expect(results).toBe(true);
    expect(list.types).toMatchObject([{ id: vip, name: 'Vip', customers: 2 }, { id: kurumsal, customers: 0 }]);
    expect(list.freeTexts).toEqual([{ name: 'Site sakini', customers: 1 }]);
    expect((await a.t.get(a.root + '/customer-types').expect(200)).body).toEqual(list);
    expect((await a.api.get(a.panel + '/customer-types').expect(200)).body).toEqual(list);
    expect((await find(a, '05320000003'))[0]).toMatchObject({ kind: 'Site sakini', typeId: null });
    expect(await type(a, 'VİP', 409)).toMatchObject({ code: 'CUSTOMER_TYPE_NAME' });
    // Eski ekran yalnız metin gönderir.
    expect(await add('05320000004', 'KURUMSAL')).toMatchObject({ kind: 'Kurumsal', typeId: kurumsal });
    expect(await add('05320000005', 'yok', { typeId: vip, kind: undefined })).toMatchObject({ kind: 'Vip', typeId: vip });
    // Ad değişince müşterilerdeki ad da değişir.
    await a.api.put(`${TYPES}/${kurumsal}`).send({ name: 'Şirket' }).expect(200);
    expect((await find(a, '05320000004'))[0]).toMatchObject({ kind: 'Şirket', typeId: kurumsal });
  });

  it('türe bağlı indirim yalnız o türde uygulanır', async () => {
    const body = { businessId: a.businessId, name: 'Vip indirimi', effectType: 'PERCENT', effectValue: 1000, scope: 'TICKET', customerTypeIds: [vip] };
    const promo = (await a.api.post('/pos/ops/promotions').send(body).expect(201)).body.id;
    const [vipli] = await find(a, '05320000001'), [site] = await find(a, '05320000003'), [sirket] = await find(a, '05320000004');
    expect(await order(vipli.id)).toMatchObject({ total: 9000 });
    for (const id of [site.id, sirket.id, undefined]) expect(await order(id)).toMatchObject({ total: 10000 });
    // Kasadaki adisyonda müşteri telefonuyla tanınır.
    const open = (await a.t.post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    let t = (await a.kit.cmd(a.t, open, { type: 'ADD_ITEM', menuItemId: a.item, quantity: 1 })).ticket;
    expect(t.total).toBe(10000);
    t = (await a.kit.cmd(a.t, t, { type: 'SET_CUSTOMER', customer: '05320000001' })).ticket;
    expect(t.total).toBe(9000);
    t = (await a.kit.cmd(a.t, t, { type: 'SET_CUSTOMER', customer: '05320000003' })).ticket;
    expect(t).toMatchObject({ total: 10000 });
    expect(JSON.stringify(t.promotions)).toContain('Bu müşteri türünde geçerli değil.');
    // Başka telefonlu üyeye bağlı müşterinin türü yine kendi kartından okunur; teslimde indirim korunur.
    await a.api.put('/modules/LOYALTY').send({ enabled: true }).expect(200);
    const uye = (await a.api.post('/loyalty/members').send({ businessId: a.businessId, name: 'Eşinin Üyeliği', phone: '05320000099', consent: true }).expect(201)).body.id;
    const [ikinci] = await find(a, '05320000002');
    await a.t.put(`${a.root}/customers/${ikinci.id}`).send({ memberId: uye }).expect(200);
    const made = (await a.post('/orders', a.order({ customerId: ikinci.id }))).body;
    expect(made.total).toBe(9000);
    for (const step of ['approve', 'prepared', 'deliver']) await a.act(made.id, step, step === 'approve' ? { minutes: 15 } : {});
    expect(await ticket(made.ticketId)).toMatchObject({ status: 'PAID', total: 9000 });
    // Alanı bilmeyen eski ekran kaydedince koşul kalkmaz; boş dizi kaldırır.
    const { customerTypeIds: _t, businessId: _b, ...old } = body;
    await a.api.put('/pos/ops/promotions/' + promo).send(old).expect(200);
    expect(await order(site.id)).toMatchObject({ total: 10000 });
    // Kasa kesintide türü doğrulayamaz: kampanya sınırlı ve müşterili gider.
    const rules = (await a.t.get('/pos/terminal/ops').expect(200)).body.autoPromotions;
    expect(rules.items.find((p: { id: string }) => p.id === promo)).toMatchObject({ requireCustomer: true, usageLimit: 1_000_000_000, used: 0 });
    // Kullanılan tür kaldırılamaz.
    expect((await a.api.delete(`${TYPES}/${vip}`).expect(409)).body).toMatchObject({ code: 'CUSTOMER_TYPE_IN_USE', promotionName: 'Vip indirimi' });
    await a.api.put('/pos/ops/promotions/' + promo).send({ ...old, customerTypeIds: [] }).expect(200);
    expect(await order(site.id)).toMatchObject({ total: 9000 });
    expect((await a.api.delete(`${TYPES}/${vip}`).expect(200)).body.customers).toBe(3);
    expect((await find(a, '05320000001'))[0]).toMatchObject({ kind: 'Vip', typeId: null });
    await a.api.post('/pos/ops/promotions').send(body).expect(400);
  });

  it('kiracı ve yetki sınırı', async () => {
    const rakip = (await type(b, 'Rakip tür')).id;
    await a.api.get(TYPES).query({ businessId: b.businessId }).expect(404);
    await a.api.post(TYPES).send({ businessId: b.businessId, name: 'Sızma' }).expect(404);
    await a.api.put(`${TYPES}/${rakip}`).send({ name: 'Sızma' }).expect(404);
    await a.api.delete(`${TYPES}/${rakip}`).expect(404);
    await a.post('/customer', { name: 'Yabancı Tür', typeId: rakip, phone: '05320000009' }, 400);
    await a.api.post('/pos/ops/promotions').send({ businessId: a.businessId, name: 'Yabancı', effectType: 'PERCENT', effectValue: 1000, customerTypeIds: [rakip] }).expect(400);
    // Şube müdürü listeyi görür, işletmenin türünü değiştiremez.
    const m = await a.kit.invite('Şube Müdürü', [{ branchId: a.branchId }], 'Tür Müdürü');
    await as(app, m.token, a.accountId).get(a.panel + '/customer-types').expect(200);
    await as(app, m.token, a.accountId).post(TYPES).send({ businessId: a.businessId, name: 'Müdürün türü' }).expect(403);
    await as(app, m.token, a.accountId).delete(`${TYPES}/${kurumsal}`).expect(403);
    const p = await a.kit.invite('Personel', [{ branchId: a.branchId }], 'Tür Personeli');
    await as(app, p.token, a.accountId).get(TYPES).query({ businessId: a.businessId }).expect(403);
  });
});
