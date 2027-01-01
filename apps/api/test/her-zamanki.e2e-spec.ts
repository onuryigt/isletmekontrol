import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';

import { localClock } from '../src/common/clock';
import { deliveryKit, DeliveryKit } from './pos-delivery-kit';
import { kitchenApp } from './pos6-kit';

jest.setTimeout(120_000);

/** Kasada müşterinin her zamankileri: aynı seçimlerle en az iki gelişinde aldığı ürünler. */
describe('müşterinin her zamankileri', () => {
  let app: INestApplication, db: Client, a: DeliveryKit, b: DeliveryKit, tea: string, coffee: string, cake: string, milk: string, cash: string, code: string;
  const PHONE = '05321112233';
  const open = async (customer?: string, k = a) => {
    const t = (await k.t.post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    return customer ? (await k.kit.cmd(k.t, t, { type: 'SET_CUSTOMER', customer })).ticket : t;
  };
  const visit = async (customer: string, adds: object[]) => {
    let t = await open(customer);
    for (const add of adds) t = (await a.kit.cmd(a.t, t, { type: 'ADD_ITEM', quantity: 1, ...add })).ticket;
    await a.t.post(`/pos/tickets/${t.id}/unlock`).expect(200);
    t = (await a.t.get(`/pos/tickets/${t.id}`).expect(200)).body;
    return (await a.kit.cmd(a.t, t, { type: 'PAY', paymentMethodId: cash })).ticket;
  };
  const usual = async (id: string, k = a, status = 200) => (await k.t.get(`/pos/tickets/${id}/usual`).expect(status)).body;

  beforeAll(async () => {
    ({ app, db } = await kitchenApp());
    a = await deliveryKit(app, 'Her zamanki A');
    b = await deliveryKit(app, 'Her zamanki B');
    await a.api.put('/modules/LOYALTY').send({ enabled: true }).expect(200);
    await a.api.put('/loyalty/program').send({ businessId: a.businessId, type: 'POINTS', active: true, name: 'Puan', earnRateBp: 500 }).expect(200);
    const item = async (name: string) => (await a.api.post('/pos/menu/items').send({ businessId: a.businessId, name, price: 5_000, taxRateBp: 1000 }).expect(201)).body.id as string;
    [tea, coffee, cake] = [await item('Çay'), await item('Kahve'), await item('Pasta')];
    const group = (await a.api.post('/pos/option-groups').send({ businessId: a.businessId, name: 'Süt', kind: 'OPTION', minSelect: 0, maxSelect: 1, options: [{ name: 'Yulaf sütü', priceDelta: 500 }] }).expect(201)).body;
    milk = (await db.query('SELECT id FROM pos_options WHERE group_id = $1', [group.id])).rows[0].id;
    await a.api.put(`/pos/menu/items/${coffee}/option-groups`).send({ groupIds: [group.id] }).expect(200);
    cash = (await db.query("SELECT id FROM pos_payment_methods WHERE account_id = $1 AND kind = 'CASH' LIMIT 1", [a.accountId])).rows[0].id;
    code = (await a.api.post('/loyalty/members').send({ businessId: a.businessId, name: 'Ayşe Üye', phone: PHONE, consent: true }).expect(201)).body.code;
  });
  afterAll(async () => { await db?.end(); await app?.close(); });

  it('aynı seçimle tekrar tekrar alınan ürün en sık adediyle gelir; bir kez alınan ve ödenmemiş adisyon sayılmaz', async () => {
    const oat = { menuItemId: coffee, options: [{ optionId: milk }] };
    await visit(code, [oat, { menuItemId: tea, quantity: 2 }]);
    // Telefonuyla açılan adisyon da aynı müşterinindir.
    await visit(PHONE, [oat, { menuItemId: tea, quantity: 2 }]);
    expect((await usual((await open(code)).id)).visits).toBe(2);
    await visit(code, [oat, { menuItemId: cake }]);
    await visit(code, [{ menuItemId: coffee }]);
    // Ödenmemiş adisyon geliş sayılmaz.
    await a.kit.cmd(a.t, await open(code), { type: 'ADD_ITEM', menuItemId: cake, quantity: 1 });

    const t = await open(PHONE);
    const body = await usual(t.id);
    expect(body.visits).toBe(4);
    expect(body.items.map((i: any) => [i.name, i.quantity, i.times])).toEqual([['Kahve', 1, 3], ['Çay', 2, 2]]);
    expect(body.items[0]).toMatchObject({ menuItemId: coffee, children: [{ kind: 'OPTION', optionId: milk }] });
    // Müşterisi olmayan ve başka müşterinin adisyonu boştur.
    expect(await usual((await open()).id)).toEqual({ visits: 0, items: [] });
    expect(await usual((await open('05329998877')).id)).toEqual({ visits: 0, items: [] });
    await usual(t.id, b, 404);
  });

  it('üyenin doğum günü bugünse kasaya söylenir; tarih, üye olmayan ve öteki işletme verilmez', async () => {
    const birthday = async (id: string, k = a, status = 200) => (await k.t.get(`/pos/tickets/${id}/occasion`).expect(status)).body;
    const t = await open(code), today = localClock(new Date(), 'Europe/Istanbul').day, [, month, day] = today.split('-').map(Number);
    expect(await birthday(t.id)).toEqual({ birthday: false });
    const { id } = (await db.query('SELECT id FROM loyalty_members WHERE code = $1 AND business_id = $2', [code, a.businessId])).rows[0];
    await a.api.put(`/loyalty/members/${id}/birthday`).send({ birthMonth: month, birthDay: day }).expect(200);
    expect(await birthday(t.id)).toEqual({ birthday: true });
    expect(await birthday((await open(PHONE)).id)).toEqual({ birthday: true });
    expect(await birthday((await open()).id)).toEqual({ birthday: false });
    expect(await birthday((await open('05329998877')).id)).toEqual({ birthday: false });
    await birthday(t.id, b, 404);
    await a.api.put(`/loyalty/members/${id}/birthday`).send({ birthMonth: month === 1 ? 7 : 1, birthDay: 15 }).expect(200);
    expect(await birthday(t.id)).toEqual({ birthday: false });
  });

  it('telefonu sonradan alan üyeye önceki sahibinin alışverişi gösterilmez', async () => {
    const phone = '05447776655';
    await visit(phone, [{ menuItemId: tea }]);
    await visit(phone, [{ menuItemId: tea }]);
    expect((await usual((await open(phone)).id)).items).toHaveLength(1);
    await a.api.post('/loyalty/members').send({ businessId: a.businessId, name: 'Yeni Sahibi', phone, consent: true }).expect(201);
    expect(await usual((await open(phone)).id)).toEqual({ visits: 0, items: [] });
  });

  it('üye numarasını değiştirince kendi eski alışverişi kalır, numaranın önceki sahibininki gelmez', async () => {
    const [own, taken] = ['05551110001', '05551110002'];
    const m = (await a.api.post('/loyalty/members').send({ businessId: a.businessId, name: 'Numarası Değişen', phone: own, consent: true }).expect(201)).body;
    const old = (await a.api.post('/loyalty/members').send({ businessId: a.businessId, name: 'Eski Sahip', phone: taken, consent: true }).expect(201)).body;
    for (let i = 0; i < 2; i++) { await visit(own, [{ menuItemId: tea }]); await visit(taken, [{ menuItemId: cake }]); }
    await a.api.patch(`/loyalty/members/${old.id}`).send({ phone: '05551110003' }).expect(200);
    // Numara boştayken gelen, eski sahibin alışkanlığını görmez.
    expect(await usual((await open(taken)).id)).toEqual({ visits: 0, items: [] });
    await a.api.patch(`/loyalty/members/${m.id}`).send({ phone: taken }).expect(200);
    expect((await usual((await open(taken)).id)).items.map((i: any) => i.name)).toEqual(['Çay']);
    expect((await usual((await open(old.code)).id)).items.map((i: any) => i.name)).toEqual(['Pasta']);
  });

  it('tamamı iade edilen adisyon ve kalem geliş sayılmaz', async () => {
    const phone = '05553334444';
    await visit(phone, [{ menuItemId: cake }]);
    await a.kit.cmd(a.t, await visit(phone, [{ menuItemId: cake }]), { type: 'REFUND', reason: 'Müşteri iade etti' });
    expect(await usual((await open(phone)).id)).toEqual({ visits: 1, items: [] });
    const both = await visit(phone, [{ menuItemId: cake }, { menuItemId: tea }]);
    await a.kit.cmd(a.t, both, { type: 'REFUND', reason: 'Müşteri iade etti', lines: [{ lineId: both.lines.find((l: any) => l.menuItemId === cake).id, quantity: 1 }] });
    expect(await usual((await open(phone)).id)).toEqual({ visits: 2, items: [] });
  });
});
