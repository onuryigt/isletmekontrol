import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { MobileClock } from '../src/mobile-app/mobile-clock';
import { MobilePosService } from '../src/mobile-app/mobile-pos.service';
import { MobileKit, mobileKit } from './mobil-tekrar-kit';

jest.setTimeout(240_000);

/** Uygulamadan ödenmiş hesap kasada iade edilince ödeme kaydı da iade görünür ve para üyeye bir kez döner. */
describe('Uygulama ödemesi · kasada iade', () => {
  let k: MobileKit;
  let m: Awaited<ReturnType<MobileKit['member']>>;
  const paidTable = async (quantity = 1) => {
    const o = await k.tableOrder(quantity);
    const paymentId = (await o.link(m).expect(201)).body.payment.id as string;
    return { ticketId: o.ticketId, paymentId };
  };
  const settled = async (paymentId: string, status = 'REFUNDED') => {
    for (let i = 0; i < 50 && (await k.payment(paymentId)).status !== status; i++) await new Promise((r) => setTimeout(r, 50));
    return k.payment(paymentId);
  };
  const why = (type: string) => ({ REFUND: { reason: 'Müşteri iade etti' }, REOPEN: { reason: 'Ürün eklenecek' }, PAYMENT_VOID: { reason: 'Yanlış tutar' } })[type];

  beforeAll(async () => {
    k = await mobileKit();
    m = await k.member('Kasada İadeli');
  });
  beforeEach(() => k.bank.reset());
  afterAll(async () => { await k?.db.end(); await k?.app.close(); });

  it('kapanmış adisyonun iadesi: kısmi ve tam iade ödemeye yansır, panelden ikinci kez iade edilemez', async () => {
    const { ticketId, paymentId } = await paidTable(2);
    const line = (await k.ticket(ticketId)).lines[0].id as string;
    const clientOpId = randomUUID();
    const version = (await k.ticket(ticketId)).version;
    const body = { clientOpId, version, type: 'REFUND', ...why('REFUND'), lines: [{ lineId: line, quantity: 1 }] };
    const send = () => k.a.t.post(`/pos/tickets/${ticketId}/commands`).send(body);
    await send().expect(200);
    // Kasanın yanıtı kayboldu ve komut yinelendi.
    await send().expect(200);
    await new Promise((r) => setTimeout(r, 300));
    expect(await k.payment(paymentId)).toMatchObject({ status: 'PAID', refunded_amount: 10_000 });
    expect(k.bank.out).toBe(10_000);
    const info = (await k.a.api.get(`/mobile-admin/payments/${paymentId}/refunds`).query(k.q).expect(200)).body;
    expect(info).toMatchObject({ remaining: 10_000, refunds: [{ amount: 10_000, ticketAction: 'TICKET_REFUND', status: 'DONE', byName: 'Deneme Müdürü' }] });

    expect((await k.cmd(ticketId, { type: 'REFUND', ...why('REFUND') })).status).toBe(200);
    expect(await settled(paymentId)).toMatchObject({ status: 'REFUNDED', refunded_amount: 20_000 });
    expect(k.bank.out).toBe(20_000);
    expect((await m.me()).payments.find((p: { id: string }) => p.id === paymentId)).toMatchObject({ status: 'REFUNDED', refundedAmount: 20_000 });
    await k.a.api.post(`/mobile-admin/payments/${paymentId}/close`).send({ ...k.q, action: 'REFUND', reason: 'Bir daha' }).expect(409);
    expect(k.bank.out).toBe(20_000);
  });

  it('açık adisyonda ödeme silinince para üyeye döner; uygulama ödemesi karta çevrilemez', async () => {
    const { ticketId, paymentId } = await paidTable();
    expect((await k.cmd(ticketId, { type: 'REOPEN', ...why('REOPEN') })).status).toBe(200);
    const id = (await k.payment(paymentId)).ticket_payment_id;
    const card = (await k.a.api.post('/pos/payment-methods').send({ ...k.q, kind: 'CARD', name: 'Kart' }).expect(201)).body.id;
    const edit = await k.cmd(ticketId, { type: 'PAYMENT_EDIT', paymentId: id, paymentMethodId: card });
    expect([edit.status, edit.body.code]).toEqual([409, 'MOBILE_PAYMENT_EDIT']);
    expect((await k.cmd(ticketId, { type: 'PAYMENT_VOID', paymentId: id, ...why('PAYMENT_VOID') })).status).toBe(200);
    expect(await settled(paymentId)).toMatchObject({ status: 'REFUNDED', refunded_amount: 10_000 });
    // Saat silinen ödemeyi adisyona yeniden işlemez.
    await k.app.get(MobileClock).tick();
    expect(await k.ticket(ticketId)).toMatchObject({ status: 'OPEN', paidTotal: 0 });
    expect(k.bank.out).toBe(10_000);
  });

  it('teslim edilmiş gel-al siparişinin uygulama ödemesi paket geçmişinden nakde çevrilemez', async () => {
    const p = await k.pickup(m);
    await p.send().expect(201);
    const o = (await k.rows('SELECT ticket_id, delivery_id, payment_id FROM mobile_orders WHERE client_op_id = $1', p.requestId))[0];
    for (const step of ['approve', 'prepared', 'deliver']) await k.a.act(o.delivery_id, step);
    expect((await k.ticket(o.ticket_id)).status).toBe('PAID');
    const fix = await k.a.api.post(`/pos/delivery/${k.a.branchId}/history/${o.delivery_id}/payment`).send({ paymentChannel: 'CASH' });
    expect([fix.status, fix.body.code]).toEqual([409, 'MOBILE_PAYMENT_EDIT']);
    // Paket adisyonu paket panosundan yönetilir; reddedilen komut para hareketi yaratmaz.
    expect((await k.cmd(o.ticket_id, { type: 'REFUND', ...why('REFUND') })).status).toBe(409);
    expect(await k.payment(o.payment_id)).toMatchObject({ status: 'PAID', refunded_amount: 0 });
    expect(k.bank.out).toBe(0);
  });

  it('banka iadeyi reddederse borç kaybolmaz: panelde görünür, yetkili yeniden dener; yanıt kaybolursa saat aynı kimlikle sorar', async () => {
    const { ticketId, paymentId } = await paidTable();
    k.bank.declineRefund = 1;
    expect((await k.cmd(ticketId, { type: 'REFUND', ...why('REFUND') })).status).toBe(200);
    for (let i = 0; i < 50 && (await k.refunds(paymentId))[0]?.status !== 'FAILED'; i++) await new Promise((r) => setTimeout(r, 50));
    const [row] = await k.refunds(paymentId);
    expect(row).toMatchObject({ status: 'FAILED', amount: 10_000, error: 'Banka iadeyi reddetti.' });
    expect(await k.payment(paymentId)).toMatchObject({ status: 'PAID', refunded_amount: 10_000 });
    const listed = (await k.a.api.get('/mobile-admin/payments').query(k.q).expect(200)).body.items.find((p: { id: string }) => p.id === paymentId);
    expect(listed).toMatchObject({ refundFailed: true, refundPending: false });
    const retry = (kit: typeof k.a, businessId: string) => kit.api.post(`/mobile-admin/payments/${paymentId}/refunds/${row.id}/retry`).send({ businessId });
    await retry(k.b, k.b.businessId).expect(404);
    const staff = await k.a.kit.invite('Personel', [{ branchId: k.a.branchId }], 'Yetkisiz Personel');
    await k.a.kit.api(staff).post(`/mobile-admin/payments/${paymentId}/refunds/${row.id}/retry`).send(k.q).expect(403);
    k.bank.loseRefund = 1;
    expect((await retry(k.a, k.a.businessId).expect(200)).body).toMatchObject({ refund: { status: 'PENDING' }, payment: { status: 'PAID' } });
    await k.rows(`UPDATE mobile_payment_refunds SET attempted_at = attempted_at - interval '5 minutes' WHERE id = $1`, row.id);
    await k.app.get(MobileClock).tick();
    expect(await k.payment(paymentId)).toMatchObject({ status: 'REFUNDED' });
    expect(k.bank.out).toBe(10_000);
    await retry(k.a, k.a.businessId).expect(200);
    expect(k.bank.out).toBe(10_000);
  });

  it('sunucu ödemeyi adisyona işleyip bağını yazamadan kapandıysa: saat bağı kurar, kasada iade yine üyeye döner', async () => {
    const cut = (id: string) => k.rows(`UPDATE mobile_payments SET ticket_payment_id = NULL, posted_at = NULL, refund_lock_at = now() AT TIME ZONE 'UTC' - interval '5 minutes' WHERE id = $1`, id);
    const one = await paidTable();
    const link = (await k.payment(one.paymentId)).ticket_payment_id;
    await cut(one.paymentId);
    await k.app.get(MobileClock).tick();
    expect((await k.cmd(one.ticketId, { type: 'REFUND', ...why('REFUND') })).status).toBe(200);
    expect(await settled(one.paymentId)).toMatchObject({ status: 'REFUNDED', ticket_payment_id: link, refund_lock_at: null });
    expect((await k.rows('SELECT post_error FROM mobile_payments WHERE id = $1', one.paymentId))[0].post_error).toBeNull();
    // Saat uğramadan kasada iade edildi.
    const two = await paidTable();
    await cut(two.paymentId);
    expect((await k.cmd(two.ticketId, { type: 'REFUND', ...why('REFUND') })).status).toBe(200);
    expect(await settled(two.paymentId)).toMatchObject({ status: 'REFUNDED', refunded_amount: 10_000, ticket_payment_id: expect.any(String) });
    expect(k.bank.out).toBe(20_000);
  });

  it('banka panelden kapatmayı reddederse ödeme adisyona geri işlenir ve yeniden denenebilir', async () => {
    const { ticketId, paymentId } = await paidTable();
    expect((await k.cmd(ticketId, { type: 'REOPEN', ...why('REOPEN') })).status).toBe(200);
    const close = () => k.a.api.post(`/mobile-admin/payments/${paymentId}/close`).send({ ...k.q, action: 'CANCEL', reason: 'Vazgeçti' });
    k.bank.declineRefund = 1;
    expect((await close().expect(409)).body.code).toBe('REFUND_FAILED');
    await k.app.get(MobileClock).tick();
    expect(await k.payment(paymentId)).toMatchObject({ status: 'PAID', refunded_amount: 0, posted_at: expect.any(Date) });
    expect(await k.ticket(ticketId)).toMatchObject({ status: 'PAID', paidTotal: 10_000 });
    expect((await k.cmd(ticketId, { type: 'REOPEN', ...why('REOPEN') })).status).toBe(200);
    await close().expect(200);
    await k.app.get(MobileClock).tick();
    expect(await k.payment(paymentId)).toMatchObject({ status: 'CANCELLED', refunded_amount: 10_000 });
    expect(await k.ticket(ticketId)).toMatchObject({ status: 'OPEN', paidTotal: 0 });
    expect(k.bank.out).toBe(10_000);
  });

  it('açık adisyonda kasa, panel ve saat aynı anda çalışsa da adisyonda kalan, ödeme kaydı ve banka hep aynı tutarı söyler', async () => {
    const seen: number[] = [];
    for (let round = 0; round < 6; round++) {
      k.bank.reset();
      const { ticketId, paymentId } = await paidTable();
      expect((await k.cmd(ticketId, { type: 'REOPEN', ...why('REOPEN') })).status).toBe(200);
      const id = (await k.payment(paymentId)).ticket_payment_id;
      const key = randomUUID();
      const panel = (path: string, body: object) => k.a.api.post(`/mobile-admin/payments/${paymentId}/${path}`).send({ ...k.q, reason: 'Panelden', ...body });
      k.bank.slow = 80;
      k.bank.loseRefund = round % 2;
      const all = await Promise.all([
        panel('close', { action: 'REFUND', clientRequestId: key }), panel('close', { action: 'REFUND', clientRequestId: key }),
        panel('refunds', { amount: 4000 }),
        k.cmd(ticketId, { type: 'PAYMENT_VOID', paymentId: id, ...why('PAYMENT_VOID') }),
        k.app.get(MobileClock).tick().then(() => ({ status: 200 })),
      ]);
      seen.push(...all.map((r) => r.status));
      await new Promise((r) => setTimeout(r, 400));
      k.bank.slow = 0;
      await k.rows(`UPDATE mobile_payment_refunds SET attempted_at = attempted_at - interval '5 minutes', created_at = created_at - interval '5 minutes' WHERE payment_id = $1`, paymentId);
      for (let i = 0; i < 2; i++) await k.app.get(MobileClock).tick();
      const p = await k.payment(paymentId);
      expect(p.refund_lock_at).toBeNull();
      expect(p.refunded_amount).toBe(k.bank.out);
      expect([4000, 10_000]).toContain(k.bank.out);
      expect((await k.ticket(ticketId)).paidTotal).toBe(10_000 - k.bank.out);
      expect(p.status).toBe(k.bank.out === 10_000 ? 'REFUNDED' : 'PAID');
    }
    expect(seen.filter((s) => ![200, 409].includes(s))).toEqual([]);
  });

  it('kasiyerin "Mobil ödeme" ile elle işlediği uygulama ödemesi de bağlanır: kasada iade edilince para üyeye bir kez döner', async () => {
    await paidTable();
    const o = await k.tableOrder();
    const pos = k.app.get(MobilePosService);
    const post = jest.spyOn(pos, 'postPayment').mockResolvedValue('RETRY');
    const paymentId = (await o.link(m).expect(201)).body.payment.id as string;
    post.mockRestore();
    // Ödeme işlenmeden adisyon kapandı; kasiyer yeniden açıp elle işler.
    const app = (await k.rows(`SELECT id FROM pos_payment_methods WHERE business_id = $1 AND kind = 'MOBILE' AND provider = 'UYGULAMA'`, k.a.businessId))[0].id;
    const cash = (await k.a.api.get('/pos/payment-methods').query(k.q).expect(200)).body.methods.find((x: any) => x.kind === 'CASH').id;
    expect((await k.cmd(o.ticketId, { type: 'PAY', paymentMethodId: cash, mode: 'FULL' })).status).toBe(200);
    expect(await pos.postPayment(k.a.accountId, paymentId)).toBe('FAILED');
    expect((await k.cmd(o.ticketId, { type: 'REOPEN', ...why('REOPEN') })).status).toBe(200);
    const paid = (await k.rows(`SELECT id FROM pos_ticket_payments WHERE ticket_id = $1 AND status = 'SUCCESS'`, o.ticketId))[0].id;
    expect((await k.cmd(o.ticketId, { type: 'PAYMENT_VOID', paymentId: paid, ...why('PAYMENT_VOID') })).status).toBe(200);
    expect((await k.cmd(o.ticketId, { type: 'PAY', paymentMethodId: app, mode: 'AMOUNT', amount: 10_000, externalCardConfirmed: true })).body).toMatchObject({ ticket: { status: 'PAID' } });
    expect((await k.ticket(o.ticketId)).status).toBe('PAID');
    expect(await k.payment(paymentId)).toMatchObject({ ticket_payment_id: expect.any(String), posted_at: expect.any(Date) });
    expect((await k.cmd(o.ticketId, { type: 'REFUND', ...why('REFUND') })).status).toBe(200);
    expect(await settled(paymentId)).toMatchObject({ status: 'REFUNDED', refunded_amount: 10_000 });
    expect(k.bank.out).toBe(10_000);
  });

  it('kasa ile panel aynı anda iade ederse para bir kez döner', async () => {
    const { ticketId, paymentId } = await paidTable();
    const line = (await k.ticket(ticketId)).lines[0].id as string;
    k.bank.slow = 150;
    const both = await Promise.all([
      k.cmd(ticketId, { type: 'REFUND', ...why('REFUND') }),
      k.a.api.post(`/mobile-admin/payments/${paymentId}/refunds`).send({ ...k.q, lines: [{ lineId: line, quantity: 1 }], reason: 'Panelden' }),
    ]);
    expect(both.filter((r) => r.status === 200)).toHaveLength(1);
    expect(await settled(paymentId)).toMatchObject({ status: 'REFUNDED', refunded_amount: 10_000 });
    expect(k.bank.out).toBe(10_000);
    expect((await k.rows('SELECT count(*)::int AS n FROM pos_refunds WHERE ticket_id = $1', ticketId))[0].n).toBe(1);
  });
});
