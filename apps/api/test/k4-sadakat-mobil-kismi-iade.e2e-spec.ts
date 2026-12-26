import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import request from 'supertest';
import { MOBILE_PAY_PROVIDER, type MobilePayProvider } from '../src/mobile-app/mobile-pay';
import { defaults } from '../src/pos/delivery/settings';
import { DeliveryKit, deliveryKit } from './pos-delivery-kit';
import { kitchenApp } from './pos6-kit';

jest.setTimeout(180_000);

/**
 * k4-sadakat 6: mobil ödemede kısmi iade. Birikim ödenen tutarı aşmaz (eşzamanlı istekte de),
 * adisyondaki uygulama ödemesi ters kayıtla düzelir, neden ve yapan kişi kayıtta, başka işletme göremez.
 */
describe('k4-sadakat · mobil ödemede kısmi iade', () => {
  let app: INestApplication, db: Client, a: DeliveryKit, b: DeliveryKit;
  let appToken: string;
  const http = () => request(app.getHttpServer());
  const q = () => ({ businessId: a.businessId });
  const refunds = (id: string) => `/mobile-admin/payments/${id}/refunds`;

  /** Masada QR siparişi, garson onayı, uygulamadan ödeme (adisyonun tamamı; adisyon kapanır). */
  async function tablePaid(quantity: number) {
    const area = (await a.api.post('/pos/areas').send({ branchId: a.branchId, name: 'Bölüm ' + randomUUID().slice(0, 6) }).expect(201)).body;
    const layout = await a.api.put('/pos/areas/' + area.id + '/layout').send({ layoutVersion: 1, tables: [{ name: 'M' + randomUUID().slice(0, 18), shape: 'RECT', x: 0, y: 0, w: 1, h: 1, rotation: 0, seats: 4 }], fixtures: [] }).expect(200);
    const table = layout.body.tables[0].id as string;
    const menuToken = (await a.api.get(a.panel).expect(200)).body.links.find((l: { id: string }) => l.id === table).url.split('#')[1] as string;
    const ticket = (await a.t.post('/pos/tickets').send({ tableId: table, clientOpId: randomUUID() }).expect(200)).body.ticket;
    const menu = (await http().get('/pos/qr').set('x-menu-token', menuToken).expect(200)).body;
    const session = randomUUID();
    const requestId = randomUUID();
    const placed = (await http().post('/pos/qr/order').set('x-menu-token', menuToken).send({ session, ticketToken: menu.ticketToken, requestId, lines: [{ ...a.line, quantity }] }).expect(201)).body;
    await a.post('/qr/' + placed.id, { approve: true });
    const m = (await http().post('/mobile-app/join').set({ 'x-app-token': appToken }).send({ name: 'Uygulama Üyesi', consent: true }).expect(201)).body;
    const linked = (await http().post('/mobile-app/orders').set('x-member-session', m.session).send({ menuToken, session, requestId, payMode: 'APP' }).expect(201)).body;
    expect(linked.payment).toEqual(expect.objectContaining({ status: 'PAID', posted: true }));
    return { ticketId: ticket.id as string, paymentId: linked.payment.id as string };
  }
  const ticketPays = async (ticketId: string) =>
    (await db.query(`SELECT id, amount, status, refunded_amount FROM pos_ticket_payments WHERE ticket_id = $1 AND kind = 'MOBILE' ORDER BY created_at`, [ticketId])).rows;
  const payment = async (id: string) =>
    (await db.query(`SELECT status, amount, refunded_amount, ticket_payment_id, refund_lock_at FROM mobile_payments WHERE id = $1`, [id])).rows[0];

  beforeAll(async () => {
    ({ app, db } = await kitchenApp());
    a = await deliveryKit(app, 'İade A');
    b = await deliveryKit(app, 'İade B');
    for (const k of [a, b]) {
      await k.api.put('/modules/LOYALTY').send({ enabled: true }).expect(200);
      await k.api.put('/loyalty/program').send({ businessId: k.businessId, type: 'POINTS', active: true, name: 'Puan', earnRateBp: 500, expiryDays: 90 }).expect(200);
    }
    appToken = (await a.api.get('/mobile-admin').query(q()).expect(200)).body.appToken;
    await a.save('/menu', { ...defaults.qr, published: true, orders: true });
  });
  afterAll(async () => { await db?.end(); await app?.close(); });

  it('açık adisyon: tutarla kısmi iade birikir, aşım ve eşzamanlı aşım reddedilir, adisyondaki ödeme kalan tutarla yeniden işlenir', async () => {
    const { ticketId, paymentId } = await tablePaid(1);
    expect(await ticketPays(ticketId)).toEqual([expect.objectContaining({ amount: 10000, status: 'SUCCESS' })]);
    // Kasada yeniden açılan adisyon (ürün eklenecek): ödeme açık adisyonda.
    const paid = (await a.t.get(`/pos/tickets/${ticketId}`).expect(200)).body;
    const pt = paid.ticket ?? paid;
    expect((await a.t.post(`/pos/tickets/${ticketId}/commands`).send({ clientOpId: randomUUID(), version: pt.version, type: 'REOPEN', reason: 'Ürün eklenecek' }).expect(200)).body.ticket.status).toBe('OPEN');

    // Başka işletme ne görür ne iade eder.
    await b.api.get(refunds(paymentId)).query({ businessId: b.businessId }).expect(404);
    await b.api.post(refunds(paymentId)).send({ businessId: b.businessId, amount: 100, reason: 'Başka hesap' }).expect(404);

    const info = (await a.api.get(refunds(paymentId)).query(q()).expect(200)).body;
    expect(info).toMatchObject({ amount: 10000, refundedAmount: 0, remaining: 10000, modes: { amount: null, lines: null } });
    // Tutar ve kalem birlikte, neden yok: reddedilir.
    await a.api.post(refunds(paymentId)).send({ ...q(), amount: 100, lines: [{ lineId: info.lines[0].id, quantity: 1 }], reason: 'İkisi' }).expect(400);
    await a.api.post(refunds(paymentId)).send({ ...q(), amount: 100 }).expect(400);

    const first = (await a.api.post(refunds(paymentId)).send({ ...q(), amount: 3000, reason: 'Eksik ürün' }).expect(200)).body;
    expect(first).toMatchObject({ refund: { amount: 3000, ticketAction: 'REPOST' }, repost: 'POSTED', payment: { status: 'PAID', refundedAmount: 3000 } });
    // Ters kayıt: eski uygulama ödemesi silindi, kalan 70 TL yeni ödeme olarak adisyonda; ödeme yeni satıra bağlı.
    const pays = await ticketPays(ticketId);
    expect(pays.map((p) => [p.amount, p.status])).toEqual([[10000, 'VOIDED'], [7000, 'SUCCESS']]);
    expect((await payment(paymentId)).ticket_payment_id).toBe(pays[1].id);
    const row = (await db.query(`SELECT amount, reason, by_name, by_membership_id, ticket_action, account_id FROM mobile_payment_refunds WHERE payment_id = $1`, [paymentId])).rows;
    expect(row).toEqual([expect.objectContaining({ amount: 3000, reason: 'Eksik ürün', ticket_action: 'REPOST', account_id: a.accountId })]);
    expect(row[0].by_name).toBeTruthy();
    expect(row[0].by_membership_id).toBeTruthy();
    expect((await db.query(`SELECT 1 FROM audit_logs WHERE account_id = $1 AND action = 'mobile.payment_partially_refunded' AND entity_id = $2`, [a.accountId, paymentId])).rowCount).toBe(1);

    // Kalanı aşan iade reddedilir; hiçbir şey değişmez.
    const over = (await a.api.post(refunds(paymentId)).send({ ...q(), amount: 8000, reason: 'Fazla' }).expect(409)).body;
    expect(over).toMatchObject({ code: 'MOBILE_REFUND_EXCEEDS', remaining: 7000 });
    expect((await payment(paymentId)).refunded_amount).toBe(3000);

    // Aynı anda iki istek: toplam kalanı aşacak ikincisi geçmez.
    const both = await Promise.all([4000, 4000].map((amount) => a.api.post(refunds(paymentId)).send({ ...q(), amount, reason: 'Eşzamanlı' })));
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await payment(paymentId)).toMatchObject({ refunded_amount: 7000, status: 'PAID', refund_lock_at: null });
    expect((await ticketPays(ticketId)).filter((p) => p.status === 'SUCCESS').map((p) => p.amount)).toEqual([3000]);

    // Son kısım: toplam ödenen tutara ulaşınca ödeme "İade edildi" olur, adisyonda uygulama ödemesi kalmaz.
    const last = (await a.api.post(refunds(paymentId)).send({ ...q(), amount: 3000, reason: 'Kalan' }).expect(200)).body;
    expect(last.payment).toMatchObject({ status: 'REFUNDED', refundedAmount: 10000 });
    expect(last.repost).toBe('SKIPPED');
    expect((await ticketPays(ticketId)).filter((p) => p.status === 'SUCCESS')).toEqual([]);
    const t = (await a.t.get(`/pos/tickets/${ticketId}`).expect(200)).body;
    expect((t.ticket ?? t)).toMatchObject({ status: 'OPEN', paidTotal: 0 });
    await a.api.post(refunds(paymentId)).send({ ...q(), amount: 100, reason: 'Bitti' }).expect(409);
    const hist = (await a.api.get(refunds(paymentId)).query(q()).expect(200)).body;
    expect(hist.refunds.map((r: { amount: number }) => r.amount)).toEqual([3000, 4000, 3000]);
    expect(hist.remaining).toBe(0);
  });

  it('kapalı adisyon: kalem seçimiyle adisyon iadesi uygulama ödemesinden yapılır; tutarla ve fazla adetle reddedilir', async () => {
    const { ticketId, paymentId } = await tablePaid(2);
    const t = (await a.t.get(`/pos/tickets/${ticketId}`).expect(200)).body;
    expect((t.ticket ?? t).status).toBe('PAID');
    const info = (await a.api.get(refunds(paymentId)).query(q()).expect(200)).body;
    expect(info.modes.amount).toMatch(/kapandı/);
    expect(info.modes.lines).toBeNull();
    expect(info.lines).toEqual([expect.objectContaining({ quantity: 2, refundable: 2, total: 20000, points: 0 })]);
    const lineId = info.lines[0].id;

    expect((await a.api.post(refunds(paymentId)).send({ ...q(), amount: 1000, reason: 'Tutar' }).expect(409)).body.code).toBe('MOBILE_REFUND_MODE');
    await a.api.post(refunds(paymentId)).send({ ...q(), lines: [{ lineId, quantity: 3 }], reason: 'Fazla adet' }).expect(400);

    const done = (await a.api.post(refunds(paymentId)).send({ ...q(), lines: [{ lineId, quantity: 1 }], reason: 'Soğuk geldi' }).expect(200)).body;
    expect(done).toMatchObject({ refund: { amount: 10000, ticketAction: 'TICKET_REFUND' }, payment: { status: 'PAID', refundedAmount: 10000 } });
    // Adisyonun kendi iade belgesi (kasa ve raporlar bunu okur), tamamı uygulama ödemesinden.
    const doc = (await db.query(`SELECT amount, kind, reason, note, by_name, sale_id FROM pos_refunds WHERE ticket_id = $1`, [ticketId])).rows;
    expect(doc).toEqual([expect.objectContaining({ amount: 10000, kind: 'PARTIAL' })]);
    expect(doc[0].note).toMatch(/Soğuk geldi/);
    expect(doc[0].sale_id).toBeTruthy();
    expect((await ticketPays(ticketId))).toEqual([expect.objectContaining({ amount: 20000, status: 'SUCCESS', refunded_amount: 10000 })]);
    const after = (await a.api.get(refunds(paymentId)).query(q()).expect(200)).body;
    expect(after.lines[0].refundable).toBe(1);
    expect(after.remaining).toBe(10000);
    // Kalan adet iade edilince ödeme tamamen iade edilmiş olur.
    await a.api.post(refunds(paymentId)).send({ ...q(), lines: [{ lineId, quantity: 2 }], reason: 'Fazla' }).expect(400);
    const last = (await a.api.post(refunds(paymentId)).send({ ...q(), lines: [{ lineId, quantity: 1 }], reason: 'İkinci de soğuk' }).expect(200)).body;
    expect(last.payment).toMatchObject({ status: 'REFUNDED', refundedAmount: 20000 });
  });

  it('kalemin bir kısmı puanla ödenmişse uygulamadan iade reddedilir ve hiçbir şey değişmez', async () => {
    const { ticketId, paymentId } = await tablePaid(1);
    const read = async () => { const b = (await a.t.get(`/pos/tickets/${ticketId}`).expect(200)).body; return b.ticket ?? b; };
    const command = async (body: object) => (await a.t.post(`/pos/tickets/${ticketId}/commands`).send({ clientOpId: randomUUID(), version: (await read()).version, ...body }).expect(200)).body.ticket;
    const phone = '05321114433';
    const member = (await a.api.post('/loyalty/members').send({ ...q(), name: 'Puanlı Üye', phone, consent: true }).expect(201)).body.id;
    await a.api.post(`/loyalty/members/${member}/adjust`).send({ points: 50_000, note: 'açılış' }).expect(201);
    const loyalty = (await a.api.post('/pos/payment-methods').send({ ...q(), kind: 'LOYALTY', name: 'Sadakat' }).expect(201)).body.id;
    let t = await command({ type: 'REOPEN', reason: 'Ürün eklenecek' });
    t = await command({ type: 'ADD_ITEM', menuItemId: t.lines[0].menuItemId, quantity: 1 });
    await command({ type: 'SET_CUSTOMER', customer: phone });
    t = await command({ type: 'PAY', paymentMethodId: loyalty });
    expect(t.status).toBe('PAID');
    // Puan uygulama ödemesinden önce alınmış gibi: uygulama ödemesi son ödemedir.
    await db.query(`UPDATE pos_ticket_payments SET created_at = created_at - INTERVAL '1 hour' WHERE ticket_id = $1 AND kind = 'LOYALTY'`, [ticketId]);
    const seen = (await a.api.get(refunds(paymentId)).query(q()).expect(200)).body.lines;
    const lineId = seen[0].id;
    const quote = (await a.t.post(`/pos/tickets/${ticketId}/refund-preview`).send({ lines: [{ lineId, quantity: 1 }] }).expect(200)).body;
    expect(quote.payments.map((p: { kind: string }) => p.kind).sort()).toEqual(['LOYALTY', 'MOBILE']);
    // Panel penceresi puanlı kalemi önceden bilir: pay, iadenin döndüreceği puandır.
    expect(seen[0].points).toBe(quote.payments.find((p: { kind: string }) => p.kind === 'LOYALTY').amount);
    const no = (await a.api.post(refunds(paymentId)).send({ ...q(), lines: [{ lineId, quantity: 1 }], reason: 'Soğuk geldi' }).expect(409)).body;
    expect(no.code).toBe('MOBILE_REFUND_MIXED');
    expect(await payment(paymentId)).toMatchObject({ status: 'PAID', refunded_amount: 0, refund_lock_at: null });
    expect((await db.query(`SELECT 1 FROM pos_refunds WHERE ticket_id = $1`, [ticketId])).rowCount).toBe(0);
  });

  it('kapalı adisyonda servis ücreti varsa kalem iadesi servis payıyla yapılır; ödeme, adisyon ve sağlayıcı aynı tutarı görür', async () => {
    const policy = (type: string, value: number, auto: boolean) => a.api.put('/pos/ops/policy').send({ ...q(), serviceChargeType: type, serviceChargeValue: value, serviceChargeAuto: auto, serviceChargeOrderTypes: ['DINE_IN'], allowedDiscountRates: [], onlyDefinedDiscounts: false }).expect(200);
    await policy('PERCENT', 1000, true);
    const { ticketId, paymentId } = await tablePaid(2);
    await policy('NONE', 0, false);
    expect((await payment(paymentId)).amount).toBe(22000);
    const lineId = (await a.api.get(refunds(paymentId)).query(q()).expect(200)).body.lines[0].id;
    for (const refundedAmount of [11000, 22000]) {
      const done = (await a.api.post(refunds(paymentId)).send({ ...q(), lines: [{ lineId, quantity: 1 }], reason: 'Soğuk geldi' }).expect(200)).body;
      expect(done).toMatchObject({ refund: { amount: 11000, ticketAction: 'TICKET_REFUND' }, payment: { refundedAmount } });
    }
    expect((await db.query(`SELECT amount FROM pos_refunds WHERE ticket_id = $1`, [ticketId])).rows).toEqual([{ amount: 11000 }, { amount: 11000 }]);
    expect((await payment(paymentId)).status).toBe('REFUNDED');
  });

  it('panelden iade de aynı onay kuralına uyar: müdür başka yetkilinin PIN\'i olmadan yapamaz; tam ve kısmi iade, açık ve kapalı adisyon', async () => {
    const { ticketId, paymentId } = await tablePaid(3);
    const boss = await a.kit.invite('İşletme Yöneticisi', [{ businessId: a.businessId }], 'Panel Yöneticisi');
    const panel = a.kit.api(boss);
    const approval = { membershipId: a.membershipId, pin: '8642' };
    await a.api.put('/pos/ops/rules').send({ ...q(), rules: [{ action: 'REFUND', enabled: true, threshold: 15000 }] }).expect(200);
    const lineId = (await panel.get(refunds(paymentId)).query(q()).expect(200)).body.lines[0].id;
    const lines = [{ lineId, quantity: 1 }];
    // Kapalı adisyon: ilki eşik altında, ikincisi günün toplamıyla eşiği aşar.
    await panel.post(refunds(paymentId)).send({ ...q(), lines, reason: 'Soğuk geldi' }).expect(200);
    const need = (await panel.post(refunds(paymentId)).send({ ...q(), lines, reason: 'Soğuk geldi' }).expect(403)).body;
    expect(need).toMatchObject({ code: 'POS_APPROVAL_REQUIRED', action: 'REFUND', amount: 10000, approvers: [{ membershipId: a.membershipId }] });
    expect(await payment(paymentId)).toMatchObject({ refunded_amount: 10000, refund_lock_at: null });
    await panel.post(refunds(paymentId)).send({ ...q(), lines, reason: 'Soğuk geldi', approval }).expect(200);

    // Açık adisyon: tutarla kısmi iade ve tam iade.
    const open = await tablePaid(4);
    const read = async (id: string) => { const b = (await a.t.get(`/pos/tickets/${id}`).expect(200)).body; return b.ticket ?? b; };
    await a.t.post(`/pos/tickets/${open.ticketId}/commands`).send({ clientOpId: randomUUID(), version: (await read(open.ticketId)).version, type: 'REOPEN', reason: 'Ürün eklenecek' }).expect(200);
    await panel.post(refunds(open.paymentId)).send({ ...q(), amount: 10000, reason: 'Eksik ürün' }).expect(200);
    expect((await panel.post(refunds(open.paymentId)).send({ ...q(), amount: 5000, reason: 'Eksik ürün' }).expect(403)).body.code).toBe('POS_APPROVAL_REQUIRED');
    expect(await payment(open.paymentId)).toMatchObject({ refunded_amount: 10000, refund_lock_at: null });
    const close = (body: object, api = panel) => api.post(`/mobile-admin/payments/${open.paymentId}/close`).send({ ...q(), action: 'REFUND', reason: 'Panelden iade', ...body });
    expect((await close({}).expect(403)).body).toMatchObject({ code: 'POS_APPROVAL_REQUIRED', amount: 30000 });
    expect((await close({ approval: { ...approval, pin: '1111' } }).expect(403)).body.code).toBe('POS_APPROVER_PIN_INVALID');
    expect(await payment(open.paymentId)).toMatchObject({ status: 'PAID', refunded_amount: 10000 });
    expect((await close({ approval }).expect(200)).body.status).toBe('REFUNDED');
    const log = (await db.query(`SELECT amount, approver_membership_id AS ok FROM pos_approvals WHERE ticket_id = $1 AND action = 'REFUND' AND status = 'APPROVED'`, [open.ticketId])).rows;
    expect(log).toEqual([{ amount: 30000, ok: a.membershipId }]);
    expect((await read(ticketId)).refundedTotal).toBe(20000);

    // Hesap sahibi beklemez; kural kapalıyken yönetici de beklemez.
    const own = await tablePaid(2);
    await a.api.post(`/mobile-admin/payments/${own.paymentId}/close`).send({ ...q(), action: 'REFUND', reason: 'Panelden iade' }).expect(409);
    await a.api.post(refunds(own.paymentId)).send({ ...q(), lines: [{ lineId: (await read(own.ticketId)).lines[0].id, quantity: 2 }], reason: 'Soğuk geldi' }).expect(200);
    await a.api.put('/pos/ops/rules').send({ ...q(), rules: [{ action: 'REFUND', enabled: false, threshold: 0 }] }).expect(200);
    const free = await tablePaid(2);
    await panel.post(refunds(free.paymentId)).send({ ...q(), lines: [{ lineId: (await read(free.ticketId)).lines[0].id, quantity: 2 }], reason: 'Soğuk geldi' }).expect(200);
  });

  describe('aynı anda gelen iadeler', () => {
    let panel: DeliveryKit['api'];
    let refund: jest.SpyInstance;
    const close = (id: string) => panel.post(`/mobile-admin/payments/${id}/close`).send({ ...q(), action: 'REFUND', reason: 'Panelden iade' });
    /** 100 liralık uygulama ödemesi olan yeniden açılmış adisyon. */
    const reopened = async () => {
      const p = await tablePaid(1);
      const b = (await a.t.get(`/pos/tickets/${p.ticketId}`).expect(200)).body;
      await a.t.post(`/pos/tickets/${p.ticketId}/commands`).send({ clientOpId: randomUUID(), version: (b.ticket ?? b).version, type: 'REOPEN', reason: 'Ürün eklenecek' }).expect(200);
      return p;
    };
    beforeAll(async () => {
      await a.api.put('/pos/ops/rules').send({ ...q(), rules: [{ action: 'REFUND', enabled: true, threshold: 15_000 }], refundSecondApproval: true }).expect(200);
      panel = a.kit.api(await a.kit.invite('İşletme Yöneticisi', [{ businessId: a.businessId }], 'Eşzamanlı Yönetici'));
    });
    beforeEach(() => {
      refund = jest.spyOn(app.get<MobilePayProvider>(MOBILE_PAY_PROVIDER), 'refund').mockImplementation(() => new Promise((ok) => setTimeout(() => ok({ ok: true }), 300)));
    });
    afterEach(() => refund.mockRestore());

    it('tam iade iki kez istenirse sağlayıcıya bir kez gider', async () => {
      const { paymentId } = await reopened();
      const twice = await Promise.all([close(paymentId), close(paymentId)]);
      expect(refund).toHaveBeenCalledTimes(1);
      expect(twice.map((r) => r.status).sort()).toEqual([200, 409]);
      expect(await payment(paymentId)).toMatchObject({ status: 'REFUNDED', refunded_amount: 10_000, refund_lock_at: null });
    });

    it('aynı satışın iki uygulama ödemesi ikinci onay sınırını birlikte aşamaz', async () => {
      const { paymentId } = await reopened();
      // İkinci ödeme adisyona henüz işlenmemiş: her biri sınırın altında, ikisi birlikte üstünde.
      const other = (await db.query(`INSERT INTO mobile_payments (id, account_id, business_id, member_id, amount, provider, status, ticket_id, post_error)
        SELECT gen_random_uuid(), account_id, business_id, member_id, amount, provider, 'PAID', ticket_id, 'Deneme' FROM mobile_payments WHERE id = $1 RETURNING id`, [paymentId])).rows[0].id as string;
      const both = await Promise.all([close(paymentId), close(other)]);
      expect(both.map((r) => r.status).sort()).toEqual([200, 403]);
      expect(both.find((r) => r.status === 403)!.body).toMatchObject({ code: 'POS_APPROVAL_REQUIRED', amount: 10_000 });
      expect(refund).toHaveBeenCalledTimes(1);
    });

    it('sağlayıcı reddederse kilit bırakılır, iade sayılmaz ve yeniden denenir', async () => {
      const { paymentId } = await reopened();
      refund.mockResolvedValueOnce({ ok: false, error: 'Deneme reddi' });
      expect((await close(paymentId).expect(409)).body.code).toBe('REFUND_FAILED');
      expect(await payment(paymentId)).toMatchObject({ status: 'PAID', refunded_amount: 0, refund_lock_at: null });
      await close(paymentId).expect(200);
      expect(await payment(paymentId)).toMatchObject({ status: 'REFUNDED', refunded_amount: 10_000, refund_lock_at: null });
    });

    const approval = () => ({ membershipId: a.membershipId, pin: '8642' });
    const approved = async (ticketId: string) => (await db.query(`SELECT action, amount FROM pos_approvals WHERE ticket_id = $1 AND status = 'APPROVED'`, [ticketId])).rows;
    const openAgain = async (ticketId: string) => {
      const b = (await a.t.get(`/pos/tickets/${ticketId}`).expect(200)).body;
      await a.t.post(`/pos/tickets/${ticketId}/commands`).send({ clientOpId: randomUUID(), version: (b.ticket ?? b).version, type: 'REOPEN', reason: 'Ürün eklenecek' }).expect(200);
    };
    const reopen = async (quantity: number) => {
      const p = await tablePaid(quantity);
      await openAgain(p.ticketId);
      return p;
    };

    it('onay bekleyen istek kimliği tüketmez; onaylı istek yinelenince onay ve banka iadesi bir kez olur', async () => {
      for (const path of ['close', 'refunds']) {
        refund.mockClear();
        const { paymentId, ticketId } = await reopen(2);
        const body = { ...q(), reason: 'Panelden iade', clientRequestId: randomUUID(), ...(path === 'close' ? { action: 'REFUND' } : { amount: 16_000 }) };
        const send = (extra: object = {}) => panel.post(`/mobile-admin/payments/${paymentId}/${path}`).send({ ...body, ...extra });
        expect((await send().expect(403)).body.code).toBe('POS_APPROVAL_REQUIRED');
        expect(await payment(paymentId)).toMatchObject({ status: 'PAID', refunded_amount: 0, refund_lock_at: null });
        const amount = path === 'close' ? 20_000 : 16_000;
        const twice = await Promise.all([send({ approval: approval() }), send({ approval: approval() })]);
        expect(twice.map((r) => r.status)).toContain(200);
        expect(twice.filter((r) => ![200, 409].includes(r.status))).toEqual([]);
        // Yanıtı kaybolan istek onaysız da yinelenebilir: ilk sonuç döner.
        expect((await send().expect(200)).body.duplicate).toBe(true);
        expect(refund).toHaveBeenCalledTimes(1);
        expect(refund).toHaveBeenCalledWith(expect.objectContaining({ amount }));
        expect(await approved(ticketId)).toEqual([{ action: 'REFUND', amount }]);
        expect(await payment(paymentId)).toMatchObject({ refunded_amount: amount, refund_lock_at: null });
      }
    });

    it('geri bırakılan iade sınırda sayılmaz; adisyonda yapılıp bankanın reddettiği iade görünür kalır, bir kez sayılır, yeniden denenmesi onay istemez', async () => {
      const part = (id: string, body: object) => panel.post(refunds(id)).send({ ...q(), reason: 'Eksik ürün', ...body });
      const declined = () => refund.mockResolvedValueOnce({ ok: false, error: 'Deneme reddi' });
      const open = await reopen(2);
      declined();
      expect((await part(open.paymentId, { amount: 9_000 }).expect(409)).body.code).toBe('REFUND_FAILED');
      expect(await payment(open.paymentId)).toMatchObject({ status: 'PAID', refunded_amount: 0, refund_lock_at: null });
      // Ödemenin tamamı yeniden işlendi, adisyon kapandı.
      await openAgain(open.ticketId);
      expect((await part(open.paymentId, { amount: 9_000 })).body).toMatchObject({ refund: { status: 'DONE' } });
      expect((await part(open.paymentId, { amount: 7_000 }).expect(403)).body).toMatchObject({ code: 'POS_APPROVAL_REQUIRED', amount: 7_000 });
      expect((await ticketPays(open.ticketId)).filter((p) => p.status === 'SUCCESS').map((p) => p.amount)).toEqual([11_000]);

      const { paymentId, ticketId } = await tablePaid(2);
      const b = (await a.t.get(`/pos/tickets/${ticketId}`).expect(200)).body;
      const lines = [{ lineId: (b.ticket ?? b).lines[0].id, quantity: 1 }];
      declined();
      expect((await part(paymentId, { lines }).expect(409)).body.code).toBe('REFUND_OWED');
      const [failed] = (await panel.get(refunds(paymentId)).query(q()).expect(200)).body.refunds;
      expect(failed).toMatchObject({ status: 'FAILED', amount: 10_000 });
      const need = (await part(paymentId, { lines }).expect(403)).body;
      expect(need).toMatchObject({ code: 'POS_APPROVAL_REQUIRED', amount: 10_000 });
      expect(need.details.join(' ')).toMatch(/200,00 ₺ oluyor/);
      refund.mockClear();
      await panel.post(`${refunds(paymentId)}/${failed.id}/retry`).send(q()).expect(200);
      expect(refund).toHaveBeenCalledTimes(1);
      expect(await approved(ticketId)).toEqual([]);
      expect(await payment(paymentId)).toMatchObject({ status: 'PAID', refunded_amount: 10_000 });
    });

    it('kasada silinen uygulama ödemesi parayı hemen karta gönderir: yeni alınmış, hiç kapanmamış adisyonda da onay ister', async () => {
      const { paymentId, ticketId } = await reopen(2);
      // Hiç kapanmamış adisyondaki yeni ödeme gibi: yeniden açılma izi kaldırılır.
      await db.query('UPDATE pos_tickets SET reopened_at = NULL WHERE id = $1', [ticketId]);
      await a.api.put('/pos/ops/rules').send({ ...q(), rules: [], paymentVoidApproval: true }).expect(200);
      expect((await a.t.post(`/pos/tickets/${ticketId}/unlock`)).status).toBeLessThan(300);
      const boss = await a.kit.invite('İşletme Yöneticisi', [{ businessId: a.businessId }], 'Kasadaki Yönetici');
      await a.api.put(`/pos/staff/${boss.membershipId}/pin`).send({ pin: '9753' }).expect(200);
      const t = a.kit.terminal(a.terminal.deviceToken, await a.kit.login(a.terminal.deviceToken, boss.membershipId, '9753'));
      const read = async () => { const b = (await t.get(`/pos/tickets/${ticketId}`).expect(200)).body; return b.ticket ?? b; };
      const now = await read();
      const body = { clientOpId: randomUUID(), version: now.version, type: 'PAYMENT_VOID', paymentId: now.payments[0].id, reason: 'Yanlış tutar' };
      const send = (extra: object = {}) => t.post(`/pos/tickets/${ticketId}/commands`).send({ ...body, ...extra });
      expect((await send().expect(403)).body).toMatchObject({ code: 'POS_APPROVAL_REQUIRED', action: 'PAYMENT_DELETE', amount: 20_000 });
      expect(await payment(paymentId)).toMatchObject({ status: 'PAID', refunded_amount: 0 });
      await send({ approval: approval() }).expect(200);
      for (let i = 0; i < 60 && (await payment(paymentId)).status !== 'REFUNDED'; i++) await new Promise((r) => setTimeout(r, 50));
      expect(await payment(paymentId)).toMatchObject({ status: 'REFUNDED', refunded_amount: 20_000 });
      expect(refund).toHaveBeenCalledTimes(1);
      expect(await approved(ticketId)).toEqual([{ action: 'PAYMENT_DELETE', amount: 20_000 }]);
      await a.api.put('/pos/ops/rules').send({ ...q(), rules: [], paymentVoidApproval: false }).expect(200);
    });
  });

  it('kasası sayılmış uygulama ödemesi açık adisyonda iade edilirken onay bir kez istenir, tutar bir kez sayılır', async () => {
    const part = await tablePaid(3);
    const full = await tablePaid(3);
    const till = (await a.t.get('/pos/day-end').expect(200)).body;
    await a.t.post(`/pos/drawers/${till.id}/close`).send({ sessionId: till.session.id, cash: 0, banks: [], mobile: 60_000, carryOver: 0, reason: 'Deneme sayımı', endDay: false }).expect(200);
    // Uygulama ödemesi hiçbir kasaya yazılmaz, günü kapanınca sayılmış olur. Gün beklemeden sayılan kasaya bağlanır.
    await db.query('SET session_replication_role = replica');
    await db.query('UPDATE pos_ticket_payments SET drawer_session_id = $1 WHERE ticket_id = ANY($2::uuid[])', [till.session.id, [part.ticketId, full.ticketId]]);
    await db.query('SET session_replication_role = DEFAULT');
    // Kasa kapanınca cihazın oturumu biter.
    const t = a.kit.terminal(a.terminal.deviceToken, await a.kit.login(a.terminal.deviceToken, a.membershipId, '8642'));
    await t.post(`/pos/drawers/${till.id}/open`).send({ opening: 100_000 }).expect(200);
    const read = async (id: string) => { const b = (await t.get(`/pos/tickets/${id}`).expect(200)).body; return b.ticket ?? b; };
    for (const { ticketId } of [part, full]) {
      await t.post(`/pos/tickets/${ticketId}/commands`).send({ clientOpId: randomUUID(), version: (await read(ticketId)).version, type: 'REOPEN', reason: 'Ürün eklenecek' }).expect(200);
      expect((await read(ticketId)).payments[0]).toMatchObject({ kind: 'MOBILE', returnable: true });
    }
    await a.api.put('/pos/ops/rules').send({ ...q(), rules: [{ action: 'REFUND', enabled: true, threshold: 15_000 }], refundSecondApproval: true }).expect(200);
    const boss = await a.kit.invite('İşletme Yöneticisi', [{ businessId: a.businessId }], 'Kasa Yöneticisi');
    const panel = a.kit.api(boss);
    const approval = { membershipId: a.membershipId, pin: '8642' };
    const log = async (id: string) => (await db.query(`SELECT id, action, amount FROM pos_approvals WHERE ticket_id = $1 AND status = 'APPROVED' ORDER BY created_at`, [id])).rows;
    const docs = async (id: string) => (await db.query(`SELECT kind, amount, approval_id FROM pos_refunds WHERE ticket_id = $1 ORDER BY seq`, [id])).rows;

    // Kısmi: ilk ikisi sınırın altında; adisyondaki 300 liralık iade belgesi ayrıca sayılmaz.
    await panel.post(refunds(part.paymentId)).send({ ...q(), amount: 4_000, reason: 'Eksik ürün' }).expect(200);
    expect(await docs(part.ticketId)).toEqual([{ kind: 'OPEN_RETURN', amount: 30_000, approval_id: null }]);
    expect((await ticketPays(part.ticketId)).map((p) => [p.amount, p.status])).toEqual([[30_000, 'RETURNED'], [26_000, 'SUCCESS']]);
    await panel.post(refunds(part.paymentId)).send({ ...q(), amount: 5_000, reason: 'Eksik ürün' }).expect(200);
    const need = (await panel.post(refunds(part.paymentId)).send({ ...q(), amount: 6_000, reason: 'Eksik ürün' }).expect(403)).body;
    expect(need).toMatchObject({ code: 'POS_APPROVAL_REQUIRED', action: 'REFUND', amount: 6_000, reasons: ['RULE'] });
    expect(need.details.join(' ')).toMatch(/150,00 ₺ oluyor/);
    await panel.post(refunds(part.paymentId)).send({ ...q(), amount: 6_000, reason: 'Eksik ürün', approval }).expect(200);
    expect(await log(part.ticketId)).toEqual([expect.objectContaining({ action: 'REFUND', amount: 6_000 })]);

    // Tam iade: tek onay; iade belgesi o onaya bağlanır, komut ikinci onay yazmaz.
    const close = (body: object = {}) => panel.post(`/mobile-admin/payments/${full.paymentId}/close`).send({ ...q(), action: 'REFUND', reason: 'Panelden iade', ...body });
    expect((await close().expect(403)).body).toMatchObject({ code: 'POS_APPROVAL_REQUIRED', amount: 30_000 });
    expect(await docs(full.ticketId)).toEqual([]);
    expect((await close({ approval }).expect(200)).body.status).toBe('REFUNDED');
    const [only, ...rest] = await log(full.ticketId);
    expect([only.action, only.amount, rest]).toEqual(['REFUND', 30_000, []]);
    expect(await docs(full.ticketId)).toEqual([{ kind: 'OPEN_RETURN', amount: 30_000, approval_id: only.id }]);
    expect(await ticketPays(full.ticketId)).toEqual([expect.objectContaining({ amount: 30_000, status: 'RETURNED' })]);
  });
});
