import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import { createECDH, randomBytes, randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import request from 'supertest';
import { defaults } from '../src/pos/delivery/settings';
import { MobileClock } from '../src/mobile-app/mobile-clock';
import { MobilePosService } from '../src/mobile-app/mobile-pos.service';
import { MOBILE_PUSH_SENDER, MemoryPushSender } from '../src/mobile-app/web-push';
import { DeliveryKit, deliveryKit } from './pos-delivery-kit';
import { kitchenApp } from './pos6-kit';

jest.setTimeout(180_000);

/** Müşteri uygulaması üçüncü geçiş: gel-al (paket altyapısı), uygulama ödemesi adisyonda, satış ekranında hediye kodu. */
describe('Müşteri uygulaması · satış ekranı bağı', () => {
  let app: INestApplication, db: Client, a: DeliveryKit, b: DeliveryKit;
  let appToken: string;
  let push: MemoryPushSender;
  let pos: MobilePosService;
  const http = () => request(app.getHttpServer());
  const q = () => ({ businessId: a.businessId });
  const join = async (name: string) => (await http().post('/mobile-app/join').set({ 'x-app-token': appToken }).send({ name, consent: true }).expect(201)).body as { code: string; session: string };
  const me = async (s: string) => (await http().get('/mobile-app/me').set('x-member-session', s).expect(200)).body;
  const sub = () => {
    const ua = createECDH('prime256v1');
    ua.generateKeys();
    return { endpoint: 'https://fcm.googleapis.com/fcm/send/' + randomBytes(8).toString('hex'), p256dh: ua.getPublicKey().toString('base64url'), auth: randomBytes(16).toString('base64url') };
  };
  const deliveryOf = async (orderId: string) => (await db.query('SELECT delivery_id, ticket_id FROM mobile_orders WHERE id = $1', [orderId])).rows[0] as { delivery_id: string; ticket_id: string };

  beforeAll(async () => {
    ({ app, db } = await kitchenApp());
    push = app.get(MOBILE_PUSH_SENDER);
    pos = app.get(MobilePosService);
    a = await deliveryKit(app, 'Kasa A');
    b = await deliveryKit(app, 'Kasa B');
    for (const k of [a, b]) {
      await k.api.put('/modules/LOYALTY').send({ enabled: true }).expect(200);
      await k.api.put('/loyalty/program').send({ businessId: k.businessId, type: 'POINTS', active: true, name: 'Puan', earnRateBp: 500, expiryDays: 90 }).expect(200);
    }
    appToken = (await a.api.get('/mobile-admin').query(q()).expect(200)).body.appToken;
    await a.save('/menu', { ...defaults.qr, published: true, orders: true });
  });
  afterAll(async () => { await db?.end(); await app?.close(); });

  it('gel-al: masa istemez, paket siparişi olarak açılır; aynı istek ikinci sipariş açmaz; hazır olunca bir kez bildirim', async () => {
    const m = await join('Gelal Üye');
    const h = { 'x-member-session': m.session };
    await http().post('/mobile-app/push').set(h).send(sub()).expect(200);
    // Başka işletmenin şubesi yok sayılır.
    await http().get(`/mobile-app/pickup/${b.branchId}`).set(h).expect(404);
    const menu = (await http().get(`/mobile-app/pickup/${a.branchId}`).set(h).expect(200)).body;
    expect(menu).toEqual(expect.objectContaining({ table: 'Gel-al', ticketToken: expect.any(String) }));
    expect(menu.style.orders).toBe(true);
    const quote = (await http().post(`/mobile-app/pickup/${a.branchId}/quote`).set(h).send({ session: randomUUID(), requestId: randomUUID(), ticketToken: menu.ticketToken, lines: [a.line] }).expect(200)).body;
    expect(quote.total).toBe(10000);
    // Alt sınırın altında hesap tutarı ve eksik kalanı söyler, sipariş aynı bilgiyle reddedilir.
    await a.save('/settings', { ...defaults.branch, minimum: 12500 });
    const small = { session: randomUUID(), requestId: randomUUID(), ticketToken: menu.ticketToken, lines: [a.line] };
    expect((await http().post(`/mobile-app/pickup/${a.branchId}/quote`).set(h).send(small).expect(200)).body).toEqual({ ...quote, minimum: 12500, missing: 2500 });
    expect((await http().post(`/mobile-app/pickup/${a.branchId}/order`).set(h).send(small).expect(400)).body).toMatchObject({ code: 'QR_MINIMUM', total: 10000, minimum: 12500, missing: 2500 });
    await a.save('/settings', defaults.branch);
    // Başka üyenin bileti geçmez.
    const other = await join('Başka Gelal');
    await http().post(`/mobile-app/pickup/${a.branchId}/quote`).set('x-member-session', other.session).send({ session: randomUUID(), requestId: randomUUID(), ticketToken: menu.ticketToken, lines: [a.line] }).expect(403);

    const requestId = randomUUID();
    const body = { session: randomUUID(), requestId, ticketToken: menu.ticketToken, lines: [a.line] };
    const placed = (await http().post(`/mobile-app/pickup/${a.branchId}/order`).set(h).send(body).expect(201)).body;
    expect(placed).toEqual(expect.objectContaining({ status: 'PENDING', number: expect.any(String) }));
    const again = (await http().post(`/mobile-app/pickup/${a.branchId}/order`).set(h).send(body).expect(201)).body;
    expect(again.id).toBe(placed.id);
    expect((await db.query('SELECT count(*)::int AS n FROM mobile_orders WHERE client_op_id = $1', [requestId])).rows[0].n).toBe(1);
    const { delivery_id, ticket_id } = await deliveryOf(placed.id);
    const d = (await db.query('SELECT status, courier FROM pos_deliveries WHERE id = $1', [delivery_id])).rows[0];
    expect(d).toEqual(expect.objectContaining({ status: 'PENDING', courier: 'PICKUP' }));
    const t = (await db.query('SELECT order_type, customer_ref, table_id FROM pos_tickets WHERE id = $1', [ticket_id])).rows[0];
    expect(t).toEqual(expect.objectContaining({ order_type: 'TAKEAWAY', customer_ref: `c:${m.code}`, table_id: null }));
    // Başka üye izleyemez.
    await http().post('/mobile-app/pickup/track').set('x-member-session', other.session).send({ session: randomUUID(), id: placed.id }).expect(404);

    // Paket panosunda onay ve hazır.
    await a.act(delivery_id, 'approve');
    expect((await http().post('/mobile-app/pickup/track').set(h).send({ session: randomUUID(), id: placed.id }).expect(200)).body.status).toBe('PREPARING');
    const before = push.sent.length;
    expect(await pos.notifyReady(a.accountId)).toBe(0);
    await a.act(delivery_id, 'prepared');
    expect((await http().post('/mobile-app/pickup/track').set(h).send({ session: randomUUID(), id: placed.id }).expect(200)).body.status).toBe('READY');
    const clock = await app.get(MobileClock).tick();
    expect(clock.ready).toBe(1);
    expect(push.sent.length).toBe(before + 1);
    expect(JSON.parse(push.sent.at(-1)!.payload).title).toBe('Siparişin hazır');
    expect(await pos.notifyReady(a.accountId)).toBe(0);
    const log = (await a.api.get('/mobile-admin/deliveries').query({ ...q(), kind: 'ORDER' }).expect(200)).body.items;
    expect(log).toHaveLength(1);
    // Üye siparişlerinde gel-al görünür.
    const x = (await http().get('/mobile-app/extras').set(h).expect(200)).body;
    expect(x.orders[0]).toEqual(expect.objectContaining({ id: placed.id, kind: 'PICKUP', pickupStage: 'READY' }));
  });

  it('gel-al uygulamadan ödenir: paket "çevrimiçi ödendi" olarak açılır; paket açıkken iade yok, iptalden sonra iade', async () => {
    const m = await join('Öder Gelal');
    const h = { 'x-member-session': m.session };
    const menu = (await http().get(`/mobile-app/pickup/${a.branchId}`).set(h).expect(200)).body;
    const placed = (await http().post(`/mobile-app/pickup/${a.branchId}/order`).set(h).send({ session: randomUUID(), requestId: randomUUID(), ticketToken: menu.ticketToken, lines: [a.line], payMode: 'APP' }).expect(201)).body;
    expect((await http().get('/mobile-app/extras').set(h).expect(200)).body.orders).toContainEqual(expect.objectContaining({ id: placed.id, provider: 'FAKE' }));
    const o = (await db.query('SELECT payment_id, delivery_id FROM mobile_orders WHERE id = $1', [placed.id])).rows[0];
    const p = (await db.query('SELECT status, amount, ticket_id, posted_at FROM mobile_payments WHERE id = $1', [o.payment_id])).rows[0];
    expect(p).toEqual(expect.objectContaining({ status: 'PAID', amount: 10000, posted_at: expect.any(Date) }));
    const d = (await db.query('SELECT payment_channel, collected FROM pos_deliveries WHERE id = $1', [o.delivery_id])).rows[0];
    expect(d).toEqual(expect.objectContaining({ payment_channel: 'ONLINE', collected: true }));
    await a.api.post(`/mobile-admin/payments/${o.payment_id}/close`).send({ ...q(), action: 'REFUND', reason: 'Vazgeçti' }).expect(409);
    await a.act(o.delivery_id, 'reject', { reason: 'Malzeme bitti' });
    const closed = (await a.api.post(`/mobile-admin/payments/${o.payment_id}/close`).send({ ...q(), action: 'REFUND', reason: 'Vazgeçti' }).expect(200)).body;
    expect(closed.status).toBe('REFUNDED');
  });

  it('iptal edilen paketin (gel-al) ödemesi büyük iade kuralına uyar: yönetici başka yetkilinin PIN\'i olmadan iade edemez', async () => {
    const m = await join('Onay Gelal');
    const h = { 'x-member-session': m.session };
    const menu = (await http().get(`/mobile-app/pickup/${a.branchId}`).set(h).expect(200)).body;
    const placed = (await http().post(`/mobile-app/pickup/${a.branchId}/order`).set(h).send({ session: randomUUID(), requestId: randomUUID(), ticketToken: menu.ticketToken, lines: [a.line], payMode: 'APP' }).expect(201)).body;
    const o = (await db.query('SELECT payment_id, delivery_id FROM mobile_orders WHERE id = $1', [placed.id])).rows[0];
    await a.act(o.delivery_id, 'reject', { reason: 'Malzeme bitti' });
    const boss = await a.kit.invite('İşletme Yöneticisi', [{ businessId: a.businessId }], 'Paket Yöneticisi');
    const rule = (enabled: boolean) => a.api.put('/pos/ops/rules').send({ ...q(), rules: [{ action: 'REFUND', enabled, threshold: 0 }] }).expect(200);
    await rule(true);
    for (const action of ['REFUND', 'CANCEL']) {
      const need = (await a.kit.api(boss).post(`/mobile-admin/payments/${o.payment_id}/close`).send({ ...q(), action, reason: 'Vazgeçti' }).expect(403)).body;
      expect(need).toMatchObject({ code: 'POS_APPROVAL_REQUIRED', amount: 10000, approvers: [{ membershipId: a.membershipId }] });
    }
    const closed = (await a.kit.api(boss).post(`/mobile-admin/payments/${o.payment_id}/close`).send({ ...q(), action: 'REFUND', reason: 'Vazgeçti', approval: { membershipId: a.membershipId, pin: '8642' } }).expect(200)).body;
    expect(closed.status).toBe('REFUNDED');
    await rule(false);
  });

  it('masa siparişi uygulamadan ödenince adisyona "Mobil ödeme" olarak işlenir; tekrar işlenmez; iadede adisyondan silinir', async () => {
    const table = await a.table();
    const menuToken = (await a.api.get(a.panel).expect(200)).body.links.find((l: { id: string }) => l.id === table).url.split('#')[1] as string;
    const ticket = (await a.t.post('/pos/tickets').send({ tableId: table, clientOpId: randomUUID() }).expect(200)).body.ticket;
    const menu = (await http().get('/pos/qr').set('x-menu-token', menuToken).expect(200)).body;
    const session = randomUUID();
    const requestId = randomUUID();
    const placed = (await http().post('/pos/qr/order').set('x-menu-token', menuToken).send({ session, ticketToken: menu.ticketToken, requestId, lines: [a.line] }).expect(201)).body;
    await a.post('/qr/' + placed.id, { approve: true });
    const m = await join('Masada Öder');
    const linked = (await http().post('/mobile-app/orders').set('x-member-session', m.session).send({ menuToken, session, requestId, payMode: 'APP' }).expect(201)).body;
    expect(linked.payment).toEqual(expect.objectContaining({ status: 'PAID', posted: true }));
    const rows = async () => (await db.query(`SELECT id, name, kind, amount, status FROM pos_ticket_payments WHERE ticket_id = $1 ORDER BY created_at`, [ticket.id])).rows;
    expect(await rows()).toEqual([expect.objectContaining({ name: 'Mobil ödeme', kind: 'MOBILE', amount: 10000, status: 'SUCCESS' })]);
    const mp = (await db.query('SELECT ticket_payment_id, posted_at FROM mobile_payments WHERE id = $1', [linked.payment.id])).rows[0];
    expect(mp.ticket_payment_id).toBe((await rows())[0].id);
    // Saat ya da ikinci çağrı yeniden işlemez.
    expect(await pos.postPayment(a.accountId, linked.payment.id)).toBe('SKIPPED');
    await app.get(MobileClock).tick();
    expect(await rows()).toHaveLength(1);
    // Ödeme yöntemi bir kez açılır.
    expect((await db.query(`SELECT count(*)::int AS n FROM pos_payment_methods WHERE business_id = $1 AND kind = 'MOBILE'`, [a.businessId])).rows[0].n).toBe(1);
    // Başka hesap iade edemez.
    await b.api.post(`/mobile-admin/payments/${linked.payment.id}/close`).send({ businessId: b.businessId, action: 'REFUND', reason: 'Başka hesap' }).expect(404);
    // Tam ödeme adisyonu kapatır: kapalı adisyonda iade reddedilir, para da iade edilmez.
    const shut = (await a.api.post(`/mobile-admin/payments/${linked.payment.id}/close`).send({ ...q(), action: 'REFUND', reason: 'Yanlış masa' }).expect(409)).body;
    expect(shut.message).toMatch(/Adisyon kapandı/);
    expect((await db.query('SELECT status FROM mobile_payments WHERE id = $1', [linked.payment.id])).rows[0].status).toBe('PAID');
    // Kasada yeniden açılınca iade adisyondaki ödemeyi de siler.
    const tk = async () => { const r = (await a.t.get(`/pos/tickets/${ticket.id}`).expect(200)).body; return r.ticket ?? r; };
    const paid = await tk();
    expect(paid.status).toBe('PAID');
    const reopened = (await a.t.post(`/pos/tickets/${ticket.id}/commands`).send({ clientOpId: randomUUID(), version: paid.version, type: 'REOPEN', reason: 'Ürün eklenecek' }).expect(200)).body.ticket;
    expect(reopened.status).toBe('OPEN');
    const closed = (await a.api.post(`/mobile-admin/payments/${linked.payment.id}/close`).send({ ...q(), action: 'REFUND', reason: 'Yanlış masa' }).expect(200)).body;
    expect(closed.status).toBe('REFUNDED');
    expect((await rows())[0].status).not.toBe('SUCCESS');
    const after = await tk();
    expect(after).toMatchObject({ status: 'OPEN', paidTotal: 0, remaining: 10000 });
  });

  it('satış ekranında hediye kodu: ürün adisyona ikram (0 TL) eklenir, kod kullanılır; ürünsüz hediye ve tekrar reddedilir', async () => {
    const gift = (await a.api.post('/mobile-admin/catalog').query(q()).send({ name: 'Hediye ürün', points: 200, menuItemId: a.item }).expect(201)).body;
    const loose = (await a.api.post('/mobile-admin/catalog').query(q()).send({ name: 'Ürünsüz hediye', points: 100 }).expect(201)).body;
    await a.api.post('/mobile-admin/catalog').query(q()).send({ name: 'Yanlış ürün', points: 100, menuItemId: b.item }).expect(400);
    expect((await a.api.get('/mobile-admin/menu-items').query(q()).expect(200)).body.items).toEqual(expect.arrayContaining([expect.objectContaining({ id: a.item })]));
    const m = await join('Hediye Kasada');
    const mid = (await me(m.session)).member.id;
    await a.api.post(`/loyalty/members/${mid}/adjust`).send({ points: 1000, note: 'Başlangıç' }).expect(201);
    const h = { 'x-member-session': m.session };
    const r = (await http().post('/mobile-app/redemptions').set(h).send({ productId: gift.id }).expect(201)).body;
    const r2 = (await http().post('/mobile-app/redemptions').set(h).send({ productId: loose.id }).expect(201)).body;
    const ticket = (await a.t.post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    await a.t.post(`/pos/tickets/${ticket.id}/mobile-gift`).send({ code: '000000' }).expect(404);
    await a.t.post(`/pos/tickets/${ticket.id}/mobile-gift`).send({ code: r2.code }).expect(409);
    expect((await db.query('SELECT status FROM mobile_gift_redemptions WHERE id = $1', [r2.id])).rows[0].status).toBe('ISSUED');
    // Başka hesabın satış ekranı kodu bulamaz.
    const tb = (await b.t.post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    await b.t.post(`/pos/tickets/${tb.id}/mobile-gift`).send({ code: r.code }).expect(404);

    const done = (await a.t.post(`/pos/tickets/${ticket.id}/mobile-gift`).send({ code: r.code }).expect(200)).body;
    expect(done).toEqual(expect.objectContaining({ productName: 'Hediye ürün', memberName: expect.stringContaining('Hediye') }));
    const line = (await db.query('SELECT menu_item_id, treat, treat_note FROM pos_ticket_lines WHERE id = $1', [done.lineId])).rows[0];
    expect(line).toEqual(expect.objectContaining({ menu_item_id: a.item, treat: true }));
    const red = (await db.query('SELECT status, ticket_id, ticket_line_id FROM mobile_gift_redemptions WHERE id = $1', [r.id])).rows[0];
    expect(red).toEqual({ status: 'REDEEMED', ticket_id: ticket.id, ticket_line_id: done.lineId });
    expect(done.ticket.ticket?.total ?? done.ticket.total).toBe(0);
    await a.t.post(`/pos/tickets/${ticket.id}/mobile-gift`).send({ code: r.code }).expect(404);
  });
});
