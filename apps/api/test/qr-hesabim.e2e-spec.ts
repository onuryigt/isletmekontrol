import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { defaults } from '../src/pos/delivery/settings';
import { createTestApp } from './helpers';
import { DeliveryKit, deliveryKit } from './pos-delivery-kit';

jest.setTimeout(120000);
describe('QR menüde "Hesabım": misafir hesabını görür ve nasıl ödeyeceğini söyler', () => {
  let app: INestApplication, a: DeliveryKit, tableId: string, token: string;
  const session = randomUUID();
  const menu = { ...defaults.qr, published: true, orders: true, calls: true, showBill: true };
  const guest = (path: string, body: object, status = 201) => request(app.getHttpServer()).post('/pos/qr/' + path).set('x-menu-token', token).send({ session, ...body }).expect(status);
  const page = async () => (await request(app.getHttpServer()).get('/pos/qr').set('x-menu-token', token).expect(200)).body;
  beforeAll(async () => {
    app = await createTestApp(); a = await deliveryKit(app);
    tableId = await a.table();
    await a.save('/menu', menu);
    token = (await a.api.get(a.panel).expect(200)).body.links.find((l: { id: string }) => l.id === tableId).url.split('#')[1];
  });
  afterAll(async () => app?.close());

  it('ayar kapalıyken hesap görünmez; açıkken ürün, ödenen ve kalan görünür, not ve ad görünmez', async () => {
    const tk = (await a.t.post('/pos/tickets').send({ tableId, clientOpId: randomUUID() }).expect(200)).body.ticket;
    let row = (await a.kit.cmd(a.t, tk, { type: 'ADD_ITEM', menuItemId: a.item, quantity: 2, note: 'Gizli not' })).ticket;
    const { ticketToken, style } = await page();
    expect(style.showBill).toBe(true);
    await a.save('/menu', { ...menu, showBill: false });
    expect((await page()).style.showBill).toBe(false);
    await guest('bill', { ticketToken }, 403);
    await a.save('/menu', menu);
    // Alanı bilmeyen eski panel kaydedince ayar kapanmaz.
    const { showBill: _, ...old } = menu;
    await a.save('/menu', old);
    expect((await page()).style.showBill).toBe(true);

    const bill = (await guest('bill', { ticketToken }, 200)).body;
    expect(bill).toMatchObject({ total: 20000, paidTotal: 0, remaining: 20000, lines: [{ name: 'Örnek ürün', quantity: 2, total: 20000 }] });
    expect(JSON.stringify(bill)).not.toMatch(/Gizli|Müdür/);

    const nakit = (await a.api.get('/pos/payment-methods').query({ businessId: a.businessId }).expect(200)).body.methods.find((m: { kind: string }) => m.kind === 'CASH');
    row = (await a.t.post('/pos/tickets/' + tk.id + '/unlock').expect(200)).body.ticket;
    await a.kit.cmd(a.t, row, { type: 'PAY', paymentMethodId: nakit.id, mode: 'AMOUNT', amount: 5000, tendered: 5000, expectedRemaining: 20000 });
    expect((await guest('bill', { ticketToken }, 200)).body).toMatchObject({ total: 20000, paidTotal: 5000, remaining: 15000 });

    // Sayfa uzun süre açık kalsa da aynı adisyonun hesabı görünür; başka adisyonun izniyle görünmez.
    const late = jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 40 * 60000);
    try { await guest('bill', { ticketToken }, 200); } finally { late.mockRestore(); }
    await guest('bill', { ticketToken: '1.sahte' }, 403);
    await guest('bill', {}, 400);
  });

  it('hesap isterken seçilen ödeme biçimi ve kişi sayısı kasadaki çağrıda yazar; yeniden istenince güncellenir', async () => {
    const calls = async () => (await a.get('/inbox')).body.calls.filter((c: { tableId: string }) => c.tableId === tableId);
    await guest('call', { kind: 'BILL', payBy: 'CARD', people: 3 });
    expect(await calls()).toEqual([expect.objectContaining({ kind: 'BILL', payBy: 'CARD', people: 3 })]);
    await guest('call', { kind: 'BILL', payBy: 'CASH' });
    expect(await calls()).toEqual([expect.objectContaining({ kind: 'BILL', payBy: 'CASH', people: null })]);
    // Ayrıntısız eski istek verilen bilgiyi silmez.
    await guest('call', { kind: 'BILL' });
    expect(await calls()).toEqual([expect.objectContaining({ payBy: 'CASH' })]);
    await guest('call', { kind: 'BILL', payBy: 'ÇEK' }, 400);
    await guest('call', { kind: 'BILL', people: 1 }, 400);
    await guest('call', { kind: 'WATER' });
    expect((await calls()).find((c: { kind: string }) => c.kind === 'WATER')).toMatchObject({ payBy: null, people: null });
  });
});
