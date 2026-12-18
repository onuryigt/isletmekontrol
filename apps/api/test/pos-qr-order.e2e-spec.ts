import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { defaults } from '../src/pos/delivery/settings';
import { createTestApp } from './helpers';
import { DeliveryKit, deliveryKit } from './pos-delivery-kit';

jest.setTimeout(120000);
describe('POS-7 · sahte QR istemcisi', () => {
  let app: INestApplication, a: DeliveryKit, b: DeliveryKit, tableId: string, token: string;
  const session = randomUUID();
  const menu = { ...defaults.qr, published: true, orders: true, calls: true };
  const guest = (path: string, body: object, status = 201) => request(app.getHttpServer()).post('/pos/qr/' + path).set('x-menu-token', token).send({ session, ...body }).expect(status);
  const code = async () => {
    const r = await a.api.get(a.panel).expect(200);
    return r.body.links.find((l: { id: string }) => l.id === tableId).url.split('#')[1] as string;
  };
  beforeAll(async () => {
    app = await createTestApp(); a = await deliveryKit(app); b = await deliveryKit(app, 'Örnek ikinci menü');
    tableId = await a.table();
    await a.save('/menu', menu);
    token = await code();
  });
  afterAll(async () => app?.close());
  it('kapalı masa, yabancı hesap ve tükendi denetimi, garson onayına kadar mutfak işi yok', async () => {
    const dto = { requestId: randomUUID(), line: a.line, ticketToken: '' };
    await guest('order', dto, 403);
    await request(app.getHttpServer()).get('/pos/qr').set('x-menu-token', token.replace(a.accountId, b.accountId)).expect(403);
    const tk = (await a.t.post('/pos/tickets').send({ tableId, clientOpId: randomUUID() }).expect(200)).body.ticket;
    await guest('order', dto, 403);
    dto.ticketToken = (await request(app.getHttpServer()).get('/pos/qr').set('x-menu-token', token).expect(200)).body.ticketToken;
    await guest('order', { ...dto, line: b.line }, 400);
    await a.t.put('/pos/stock-outs').send({ menuItemId: a.item, out: true }).expect(200);
    await guest('order', dto, 400);
    await a.t.put('/pos/stock-outs').send({ menuItemId: a.item, out: false }).expect(200);
    const r = await guest('order', dto);
    expect(r.body.status).toBe('PENDING');
    expect((await guest('order', dto)).body.id).toBe(r.body.id);
    expect(a.drivers.kitchenJobs.size).toBe(0);
    expect((await a.get('/inbox')).body.requests[0].number).toBe(tk.number);
    expect((await b.get('/inbox')).body.requests).toHaveLength(0);
    const path = '/qr/' + r.body.id;
    await b.post(path, { approve: true }, 404);
    await a.post(path, { approve: true });
    await a.post(path, { approve: true }, 409);
    expect(a.drivers.kitchenJobs.get(r.body.id)?.ticketId).toBe(tk.id);
    expect((await a.t.get('/pos/tickets/' + tk.id).expect(200)).body.total).toBe(10000);
  });
  it('X-23/01 · işletme kodu yalnız yayındaki kendi şubelerine gider, tek başına masa açmaz', async () => {
    await b.save('/menu', menu);
    const link = (await a.api.get(a.panel).expect(200)).body.links.find((l: { id: string }) => l.id === 'business');
    const code = link.url.split('#')[1];
    const get = (key: string) => request(app.getHttpServer()).get('/pos/qr').set('x-menu-token', key);
    const list = (await get(code).expect(200)).body.branches;
    expect(list).toHaveLength(1);
    expect(list[0].token).toContain(a.branchId);
    expect((await get(list[0].token).expect(200)).body.ticketToken).toBeNull();
    await get(code.replace(a.businessId, b.businessId)).expect(403);
    await get(code.replace(a.accountId, b.accountId)).expect(403);
    await a.save('/menu', { ...menu, published: false });
    await get(code).expect(403);
    await a.save('/menu', menu);
  });

  it('X-08/15 · masanın önceki satışı yeni sepetin eşiğine katılmaz, eşit tutar geçer', async () => {
    const readTicket = async () => (await request(app.getHttpServer()).get('/pos/qr').set('x-menu-token', token).expect(200)).body.ticketToken;
    let ticketToken = await readTicket();
    if (!ticketToken) {
      await a.t.post('/pos/tickets').send({ tableId, clientOpId: randomUUID() }).expect(200);
      ticketToken = await readTicket();
      const prior = (await guest('order', { ticketToken, requestId: randomUUID(), line: a.line })).body;
      await a.post('/qr/' + prior.id, { approve: true });
    }
    const dto = { ticketToken, requestId: randomUUID(), line: a.line };
    await a.save('/settings', { ...defaults.branch, minimum: 10001 });
    await guest('quote', dto, 400);
    await guest('order', dto, 400);
    await a.save('/settings', { ...defaults.branch, minimum: 10000 });
    expect((await guest('quote', dto)).body.total).toBe(10000);
    const pending = (await guest('order', dto)).body;
    await a.save('/settings', { ...defaults.branch, minimum: 10001 });
    await a.post('/qr/' + pending.id, { approve: true }, 400);
    await a.post('/qr/' + pending.id, { approve: false });
    await a.save('/settings', defaults.branch);
  });

  it('garson çağrısı yalnız seçili şube ve terminale, yanıt ve Wi-Fi zili rapora', async () => {
    await a.api.put('/pos/settings').send({ businessId: a.businessId, settings: { waiterCalls: true, waiterCallBell: true } }).expect(200);
    await a.post('/push', { token: 'deneme-zil' });
    const { id } = (await guest('call', { kind: 'WATER' })).body;
    expect((await a.get('/inbox')).body).toMatchObject({ bell: true, calls: [{ kind: 'WATER', table: 'M1' }] });
    expect((await b.get('/inbox')).body.calls).toHaveLength(0);
    expect([...a.drivers.push.sent.values()]).toContainEqual({ terminalId: a.terminal.id, id, kind: 'WATER' });
    await a.post('/answer/' + id, {});
    await a.post('/bell/' + tableId, {});
    expect((await a.get('/inbox')).body.calls[0].kind).toBe('BELL');
    if (!(await request(app.getHttpServer()).get('/pos/qr').set('x-menu-token', token).expect(200)).body.ticketToken) {
      await a.t.post('/pos/tickets').send({ tableId, clientOpId: randomUUID() }).expect(200);
    }
    await guest('visit', {}); await guest('visit', { itemId: a.item });
    const report = (await a.api.get(a.panel + '/report').expect(200)).body;
    expect(report.products[0]).toMatchObject({ views: 1, bought: 0, missedBp: 10000 });
    expect(report.hours).toContainEqual(expect.objectContaining({ opens: 1, occupancyBp: 10000 }));
    expect(report.answerSeconds).not.toBeNull();
    expect(report.hours.reduce((n: number, h: { opens: number }) => n + h.opens, 0)).toBe(1);
  });
  it('ürün bağındaki gizli seçenek misafire gönderilmez', async () => {
    const businessId = a.businessId;
    const g = await a.api.post('/pos/option-groups').send({ businessId, name: 'Sos', options: [{ name: 'Acı' }, { name: 'Tatlı' }] }).expect(201);
    const { groups } = (await a.api.get('/pos/option-groups').query({ businessId }).expect(200)).body;
    const group = groups.find((x: { id: string }) => x.id === g.body.id);
    await a.api.put(`/pos/menu/items/${a.item}/option-groups`).send({ groupIds: [group.id], hidden: [{ groupId: group.id, optionIds: [group.options[0].id] }] }).expect(200);
    const r = await request(app.getHttpServer()).get('/pos/qr').set('x-menu-token', token).expect(200);
    expect(r.body.items[0].groups[0].options).toEqual([expect.objectContaining({ name: 'Tatlı' })]);
    expect(r.body.items[0].groups[0]).not.toHaveProperty('hidden');
  });

  it('menü değişse de aynı kod, gizli ürün sipariş edilemez', async () => {
    await a.save('/menu', { ...menu, products: [{ itemId: a.item, hidden: true, rank: 1, description: 'Deneme', allergens: 'Süt' }] });
    expect(await code()).toBe(token);
    expect((await request(app.getHttpServer()).get('/pos/qr').set('x-menu-token', token).expect(200)).body.items).toHaveLength(0);
    await guest('order', { line: a.line, requestId: randomUUID(), ticketToken: '' }, 400);
    await a.api.get(a.panel + '/codes').expect(200).expect('Content-Type', /pdf/);
  });

  it('QR tekrarlı seti ve 500 gramı sunucu fiyatıyla hesaplar, adisyon ve telefon satışı aynı tutarı kaydeder', async () => {
    await a.save('/menu', menu);
    const { businessId } = a;
    const item = async (name: string, price: number, extra = {}) => (await a.api.post('/pos/menu/items')
      .send({ businessId, name, price, taxRateBp: 1000, ...extra }).expect(201)).body.id as string;
    const kg = await item('Tartılı ürün', 10001, { saleUnit: 'KG' });
    const tea = await item('Bardak çay', 1500);
    const set = await item('İki çay', 2700, { kind: 'SET' });
    const slotId = (await a.api.post('/pos/set-slots').send({
      businessId, name: 'İçecek', minSelect: 2, maxSelect: 2, allowRepeat: true, items: [{ menuItemId: tea }],
    }).expect(201)).body.id;
    await a.api.put('/pos/menu/items/' + set + '/set-slots').send({ slots: [{ slotId }] }).expect(200);
    const page = async () => (await request(app.getHttpServer()).get('/pos/qr').set('x-menu-token', token).expect(200)).body;
    if (!(await page()).ticketToken) await a.t.post('/pos/tickets').send({ tableId, clientOpId: randomUUID() }).expect(200);
    const { items, ticketToken } = await page();
    expect(items).toContainEqual(expect.objectContaining({ id: kg, saleUnit: 'KG' }));
    expect(items).toContainEqual(expect.objectContaining({ id: set, slots: [expect.objectContaining({ allowRepeat: true })] }));
    const lines = [{ menuItemId: kg, quantity: 0.5 },
      { menuItemId: set, quantity: 1, components: [{ slotId, menuItemId: tea, quantity: 2 }] }];
    await a.t.put('/pos/stock-outs').send({ menuItemId: kg, out: true, remaining: 1 }).expect(200);
    const twoWeighings = { ticketToken, requestId: randomUUID(), lines: [lines[0], lines[0]] };
    expect((await guest('quote', twoWeighings)).body).toMatchObject({ total: 10002, amounts: [5001, 5001] });
    const tooMuch = { ...twoWeighings, requestId: randomUUID(), lines: [lines[0], { menuItemId: kg, quantity: 0.501 }] };
    await guest('quote', tooMuch, 400);
    await guest('order', tooMuch, 400);
    const invalid = [{ menuItemId: tea, quantity: 0.5 }];
    await guest('quote', { ticketToken, requestId: randomUUID(), lines: invalid }, 400);
    await a.post('/orders', a.order({ items: invalid }), 400);
    const dto = { ticketToken, requestId: randomUUID(), lines };
    expect((await guest('quote', dto)).body).toMatchObject({ total: 7701, amounts: [5001, 2700] });
    const pending = (await guest('order', dto)).body;
    await a.post('/qr/' + pending.id, { approve: true });
    const ticketId = a.drivers.kitchenJobs.get(pending.id)?.ticketId;
    const ticket = (await a.t.get('/pos/tickets/' + ticketId).expect(200)).body;
    expect(ticket.lines).toContainEqual(expect.objectContaining({ menuItemId: kg, quantity: 0.5, total: 5001 }));
    const counter = async () => (await a.t.get('/pos/stock-outs').expect(200)).body.find((s: {menuItemId:string}) => s.menuItemId === kg);
    expect(await counter()).toMatchObject({ remaining: 0.5, soldOut: false });
    expect((await a.post('/orders', a.order({ items: lines }))).body.total).toBe(7701);
    expect(await counter()).toMatchObject({ remaining: 0, soldOut: true });
  });
});
