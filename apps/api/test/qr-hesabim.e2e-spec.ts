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
  const ids: string[] = [];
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
    ids.push(tk.id);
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

    // Satırın ödenecek tutarı: indirim ve ikram düşülmüş; satırların toplamı hesabın toplamıdır.
    row = (await a.kit.cmd(a.t, row, { type: 'ADD_ITEM', menuItemId: a.item, quantity: 1 })).ticket;
    const gift = row.lines.at(-1).id;
    row = (await a.kit.cmd(a.t, row, { type: 'TREAT', lineId: gift, reason: 'İşletme ikramı' })).ticket;
    row = (await a.kit.cmd(a.t, row, { type: 'DISCOUNT', discountType: 'PERCENT', discountValue: 1000, reason: 'Sadık müşteri' })).ticket;
    const cut = (await guest('bill', { ticketToken }, 200)).body;
    expect(cut.lines.map((l: { total: number; due: number }) => [l.total, l.due])).toEqual([[20000, 18000], [10000, 0]]);
    expect(cut.total).toBe(18000);

    const nakit = (await a.api.get('/pos/payment-methods').query({ businessId: a.businessId }).expect(200)).body.methods.find((m: { kind: string }) => m.kind === 'CASH');
    row = (await a.t.post('/pos/tickets/' + tk.id + '/unlock').expect(200)).body.ticket;
    await a.kit.cmd(a.t, row, { type: 'PAY', paymentMethodId: nakit.id, mode: 'AMOUNT', amount: 5000, tendered: 5000, expectedRemaining: 18000 });
    expect((await guest('bill', { ticketToken }, 200)).body).toMatchObject({ total: 18000, paidTotal: 5000, remaining: 13000 });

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

  it('payını seçen misafirlerin tutarı kasadaki çağrıda kişi kişi yazar; fikrini değiştirenin son hâli kalır', async () => {
    expect((await page()).style.billShares).toBe(true);
    const bill = async () => (await a.get('/inbox')).body.calls.find((c: { tableId: string; kind: string }) => c.tableId === tableId && c.kind === 'BILL');
    const other = randomUUID();
    await guest('call', { kind: 'BILL', payBy: 'CARD', share: 9000 });
    await guest('call', { kind: 'BILL', payBy: 'CASH', share: 4000, session: other });
    expect(await bill()).toMatchObject({ currency: 'TRY', shares: [{ payBy: 'CARD', amount: 9000 }, { payBy: 'CASH', amount: 4000 }] });
    expect(JSON.stringify(await bill())).not.toContain('"by"');
    await guest('call', { kind: 'BILL', payBy: 'CASH', share: 8000 });
    expect((await bill()).shares).toEqual([{ payBy: 'CASH', amount: 4000 }, { payBy: 'CASH', amount: 8000 }]);
    // Payını bırakıp bütün hesabı isteyen misafirin tutarı düşer, kendisi kasada görünmeyi sürdürür.
    await guest('call', { kind: 'BILL', payBy: 'CARD' });
    expect((await bill()).shares).toEqual([{ payBy: 'CASH', amount: 4000 }, { payBy: 'CARD' }]);
    // Payını söylemeyen misafir de paylar varken kasada görünür; misafir kimliği aynı kalan sayfa yenilense de bir kez yazar.
    const same = randomUUID();
    await guest('call', { kind: 'BILL', payBy: 'CARD', share: 700, session: randomUUID(), guest: same });
    await guest('call', { kind: 'BILL', payBy: 'CARD', people: 2, session: randomUUID(), guest: same });
    expect((await bill()).shares).toEqual([{ payBy: 'CASH', amount: 4000 }, { payBy: 'CARD' }, { payBy: 'CARD', people: 2 }]);
    await guest('call', { kind: 'BILL', share: 100 }, 400);
    await guest('call', { kind: 'BILL', payBy: 'CARD', share: 0 }, 400);
    // Aynı anda gelen paylar birbirini ezmez.
    await Promise.all([1, 2, 3].map((n) => guest('call', { kind: 'BILL', payBy: 'CARD', share: n * 100, session: randomUUID() })));
    expect((await bill()).shares).toHaveLength(6);
  });

  it('misafir çağrısının görüldüğünü öğrenir; başka masanın çağrısı sorulamaz', async () => {
    const call = (await guest('call', { kind: 'WAITER' })).body;
    expect(call).toMatchObject({ id: expect.any(String), watch: true });
    expect((await guest('call-state', { id: call.id }, 200)).body).toEqual({ seen: false });
    await a.t.post(`/pos/terminal/delivery/answer/${call.id}`).send({}).expect((r) => { if (r.status >= 300) throw new Error(JSON.stringify(r.body)); });
    expect((await guest('call-state', { id: call.id }, 200)).body).toEqual({ seen: true });
    await guest('call-state', { id: randomUUID() }, 404);
    const area = (await a.api.post('/pos/areas').send({ branchId: a.branchId, name: 'Bahçe' }).expect(201)).body;
    const layout = await a.api.put(`/pos/areas/${area.id}/layout`).send({ layoutVersion: 1, tables: [{ name: 'B1', shape: 'RECT', x: 0, y: 0, w: 1, h: 1, rotation: 0, seats: 4 }], fixtures: [] }).expect(200);
    const far = layout.body.tables[0].id;
    const link = (await a.api.get(a.panel).expect(200)).body.links.find((l: { id: string }) => l.id === far).url.split('#')[1];
    await request(app.getHttpServer()).post('/pos/qr/call-state').set('x-menu-token', link).send({ session, id: call.id }).expect(404);
  });

  it('masada iki adisyon varken herkes kendi hesabını görür; hangisi olduğu bilinmeyen sayfada hesap gösterilmez', async () => {
    await a.api.put('/pos/settings').send({ businessId: a.businessId, settings: { multiTicket: true } }).expect(200);
    const first = await page();
    const birinci = (await guest('bill', { ticketToken: first.ticketToken }, 200)).body.ticketNumber;
    expect(first.style.billShared).toBeUndefined();
    const tk = (await a.t.post('/pos/tickets').send({ tableId, clientOpId: randomUUID() }).expect(200)).body.ticket;
    await a.kit.cmd(a.t, tk, { type: 'ADD_ITEM', menuItemId: a.item, quantity: 1 });
    ids.push(tk.id);
    expect((await guest('bill', { ticketToken: first.ticketToken }, 200)).body).toMatchObject({ ticketNumber: birinci, remaining: 13000 });
    expect((await page()).style.billShared).toBe(true);
  });

  it('ödenip kapanan hesabın sayfasında ödendiği yazar; sonraki misafire eski çağrının ayrıntısı kalmaz', async () => {
    const calls = async () => (await a.get('/inbox')).body.calls.filter((c: { tableId: string; kind: string }) => c.tableId === tableId && c.kind === 'BILL');
    const { ticketToken } = await page();
    await guest('call', { kind: 'BILL', payBy: 'CARD', people: 3 });
    expect(await calls()).toEqual([expect.objectContaining({ payBy: 'CARD', people: 3 })]);
    const nakit = (await a.api.get('/pos/payment-methods').query({ businessId: a.businessId }).expect(200)).body.methods.find((m: { kind: string }) => m.kind === 'CASH');
    for (const id of ids) {
      const row = (await a.t.post('/pos/tickets/' + id + '/unlock').expect(200)).body.ticket;
      const amount = row.total - row.paidTotal;
      const paid = (await a.kit.cmd(a.t, row, { type: 'PAY', paymentMethodId: nakit.id, mode: 'AMOUNT', amount, tendered: amount, expectedRemaining: amount })).ticket;
      expect(paid.status).toBe('PAID');
    }
    expect((await guest('bill', { ticketToken }, 200)).body).toEqual({ settled: true });
    await guest('bill', { ticketToken: '1.sahte' }, 403);
    // Masa boşaldı: çağrı durur, eski misafirin seçimi yazmaz.
    expect(await calls()).toEqual([expect.objectContaining({ payBy: null, people: null })]);
    const tk = (await a.t.post('/pos/tickets').send({ tableId, clientOpId: randomUUID() }).expect(200)).body.ticket;
    await a.kit.cmd(a.t, tk, { type: 'ADD_ITEM', menuItemId: a.item, quantity: 1 });
    expect(await calls()).toEqual([expect.objectContaining({ payBy: null, people: null })]);
    const old = (await calls())[0].createdAt;
    await guest('call', { kind: 'BILL', payBy: 'CASH' });
    const now = await calls();
    expect(now).toEqual([expect.objectContaining({ payBy: 'CASH', people: null })]);
    expect(now[0].createdAt > old).toBe(true);
    // Eski sayfa yeni misafirin hesabını görmez.
    expect((await guest('bill', { ticketToken }, 200)).body).toEqual({ settled: true });
  });
});
