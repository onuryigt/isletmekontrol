/**
 * POS-5: eşzamanlılık, terminal akışı ve ödeme işlemleri — iki terminalden
 * aynı adisyona eşzamanlı tam ödeme (biri geçer, toplam aşılmaz), aynı
 * clientOpId'nin tek uygulanması, sahte terminalde zaman aşımı (bekleyen;
 * "Kontrol et" ile onay, iptalle başarısız), reddedilen kart, bekleyenler
 * listesi, ödeme silme (onay kuralı PAYMENT_DELETE; kartlıda cihazda iptal),
 * ödeme düzeltme, yeniden açma (yetki/onay), banka QR 60 sn zaman aşımı ve
 * panel bağlamı (terminalsiz; kira denetlenmez).
 */
import { randomUUID } from 'node:crypto';

import { PosAuthService } from '../src/pos/pos-auth.service';
import { PosTicketsService } from '../src/pos/tickets.service';
import { pos5Setup, Pos5 } from './pos5-kit';

jest.setTimeout(120_000);

describe('POS-5 eşzamanlılık, terminal ve ödeme işlemleri', () => {
  let k: Pos5;
  let qr: { id: string };
  let device2: string;
  let sW2: string;
  const cmd = (...a: Parameters<Pos5['kit']['cmd']>) => k.kit.cmd(...a);
  const W2 = () => k.kit.terminal(device2, sW2);

  beforeAll(async () => {
    k = await pos5Setup('Eşzamanlı Lokanta');
    qr = (await k.kit.api(k.A).post('/pos/payment-methods').send({ businessId: k.A.businessId, kind: 'MOBILE', name: 'Banka QR', terminalType: 'BANK_QR' }).expect(201)).body;
    device2 = (await k.kit.pairedTerminal(k.A, k.A.branchId, 'Kasa 2')).deviceToken;
    sW2 = await k.kit.login(device2, k.cashier.membershipId, '1357');
  });
  afterAll(async () => k?.close());
  beforeEach(() => k.fake.reset());

  it('iki terminalden eşzamanlı tam ödeme: biri geçer, diğeri 409; toplam aşılmaz. Aynı clientOpId ikinci kez uygulanmaz', async () => {
    const t = await k.ticketWith(k.W(), [[k.items.kebap, 1]]);
    const send = (term: ReturnType<Pos5['W']>, method: string) => term.post(`/pos/tickets/${t.id}/commands`).send({ clientOpId: randomUUID(), version: t.version, type: 'PAY', paymentMethodId: method, mode: 'FULL' });
    const [a, b] = await Promise.all([send(k.W(), k.methods.cash.id), send(W2(), k.methods.card.id)]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const fresh = (await k.W().get(`/pos/tickets/${t.id}`).expect(200)).body;
    expect(fresh.payments.filter((p: any) => p.status === 'SUCCESS')).toHaveLength(1);
    expect(fresh).toMatchObject({ status: 'PAID', paidTotal: 30_000 });
    // Aynı işlem iki kez: ikincisi güncel adisyonu döner, yeni ödeme yazılmaz.
    const u = await k.ticketWith(k.W(), [[k.items.cay, 1]]);
    const body = { clientOpId: randomUUID(), version: u.version, type: 'PAY', paymentMethodId: k.methods.cash.id, mode: 'AMOUNT', amount: 1_000 };
    const first = (await k.W().post(`/pos/tickets/${u.id}/commands`).send(body).expect(200)).body;
    const again = (await k.W().post(`/pos/tickets/${u.id}/commands`).send(body).expect(200)).body;
    expect(again.duplicate).toBe(true);
    expect(again.ticket.payments).toHaveLength(1);
    expect(first.ticket.paidTotal).toBe(1_000);
  });

  it('sahte terminal: zaman aşımında ödeme bekler (bekleyenler listesi), "Kontrol et" onaylar ve adisyon kapanır; iptal başarısız yapar', async () => {
    let t = await k.ticketWith(k.W(), [[k.items.tatli, 1]]);
    k.fake.queue('TIMEOUT');
    const r = await cmd(k.W(), t, { type: 'PAY', paymentMethodId: k.methods.card.id });
    expect(r.terminal).toEqual([expect.objectContaining({ outcome: 'TIMEOUT' })]);
    t = r.ticket;
    expect(t).toMatchObject({ status: 'OPEN', pendingTotal: 10_000, paidTotal: 0, remaining: 0 });
    const pending = t.payments[0];
    expect(pending).toMatchObject({ status: 'PENDING', source: 'TERMINAL' });
    const list = (await k.W().get('/pos/payments/pending').expect(200)).body.payments;
    expect(list).toEqual([expect.objectContaining({ id: pending.id, ticketNumber: t.number, amount: 10_000, canCheck: false, canClose: false })]);
    const chk = (await k.W().post(`/pos/tickets/${t.id}/payments/${pending.id}/check`).expect(200)).body;
    expect(chk).toMatchObject({ outcome: 'APPROVED', payment: { status: 'SUCCESS' }, ticket: { status: 'PAID', paidTotal: 10_000 } });
    expect((await k.W().get('/pos/payments/pending').expect(200)).body.payments).toEqual([]);
    // İptal: bekleyen ödeme başarısız olur, kalan geri gelir.
    let u = await k.ticketWith(k.W(), [[k.items.tatli, 1]]);
    k.fake.queue('TIMEOUT');
    u = (await cmd(k.W(), u, { type: 'PAY', paymentMethodId: k.methods.card.id })).ticket;
    const c = (await k.W().post(`/pos/tickets/${u.id}/payments/${u.payments[0].id}/cancel`).expect(200)).body;
    expect(c.payment).toMatchObject({ status: 'FAILED', failureCode: 'CANCELLED' });
    expect(c.ticket).toMatchObject({ status: 'OPEN', remaining: 10_000, pendingTotal: 0 });
    // Reddedilen kart adisyonu kapatmaz.
    k.fake.queue('DECLINED');
    const d = await cmd(k.W(), c.ticket, { type: 'PAY', paymentMethodId: k.methods.card.id });
    expect(d.ticket.status).toBe('OPEN');
    expect(d.ticket.payments[1]).toMatchObject({ status: 'FAILED', failureCode: 'DECLINED' });
  });

  it('banka QR: içerik döner, 60 sn içinde sonuç gelmezse yoklamada başarısız (QR_TIMEOUT)', async () => {
    let t = await k.ticketWith(k.W(), [[k.items.cay, 2]]);
    const r = await cmd(k.W(), t, { type: 'PAY', paymentMethodId: qr.id });
    expect(r.terminal[0]).toMatchObject({ outcome: 'PENDING' });
    expect(r.terminal[0].qrPayload).toContain('FAKEQR:');
    t = r.ticket;
    expect(t.payments[0]).toMatchObject({ status: 'PENDING', source: 'QR' });
    expect(t.payments[0].qrPayload).toContain('FAKEQR:');
    expect(t.payments[0].qrSvg).toContain('<svg');
    expect((await k.W().get(`/pos/tickets/${t.id}`).expect(200)).body.payments[0].qrSvg).toContain('<svg');
    await k.db.query(`UPDATE pos_ticket_payments SET requested_at = (now() AT TIME ZONE 'UTC') - interval '61 seconds' WHERE id = $1`, [t.payments[0].id]);
    const chk = (await k.W().post(`/pos/tickets/${t.id}/payments/${t.payments[0].id}/check`).expect(200)).body;
    expect(chk.payment).toMatchObject({ status: 'FAILED', failureCode: 'QR_TIMEOUT' });
    expect(chk.ticket).toMatchObject({ status: 'OPEN', remaining: 4_000 });
    expect(k.fake.calls.filter((c) => c.op === 'status')).toEqual([
      expect.objectContaining({ paymentId: t.payments[0].id, outcome: 'DECLINED' }),
    ]);
  });

  it('ödeme silme: yetkisiz kasiyer onay ister (PAYMENT_DELETE); kartlı ödeme cihazda iptal edilir (PENDING_DEVICE_VOID → VOIDED); cihaz reddederse ödeme kalır', async () => {
    await k.putSettings({ autoCloseOnPaid: false });
    let t = await k.ticketWith(k.W(), [[k.items.kebap, 1]]);
    t = (await cmd(k.W(), t, { type: 'PAY', paymentMethodId: k.methods.card.id, mode: 'AMOUNT', amount: 10_000 })).ticket;
    const card = t.payments[0];
    expect((await cmd(k.W(), t, { type: 'PAYMENT_VOID', paymentId: card.id }, 400)).code).toBe('POS_REASON_REQUIRED');
    const need = await cmd(k.W(), t, { type: 'PAYMENT_VOID', paymentId: card.id, reason: 'Yanlış tutar' }, 403);
    expect(need).toMatchObject({ code: 'POS_APPROVAL_REQUIRED', action: 'PAYMENT_DELETE', amount: 10_000, reasons: ['PERMISSION'] });
    // Cihaz iptali reddedilir: ödeme geçerli kalır.
    k.fake.queue('DECLINED');
    const fail = await cmd(k.W(), t, { type: 'PAYMENT_VOID', paymentId: card.id, reason: 'Yanlış tutar', ...k.approve() }, 409);
    expect(fail.code).toBe('PAYMENT_VOID_FAILED');
    expect(fail.ticket.payments[0]).toMatchObject({ status: 'SUCCESS' });
    t = fail.ticket;
    k.fake.reset();
    const ok = await cmd(k.W(), t, { type: 'PAYMENT_VOID', paymentId: card.id, reason: 'Yanlış tutar', ...k.approve() });
    expect(ok.ticket.payments[0]).toMatchObject({ status: 'VOIDED', voidReason: 'Yanlış tutar', voidedByName: 'Ali Kasa' });
    expect(ok.ticket).toMatchObject({ paidTotal: 0, remaining: 30_000 });
    expect(k.fake.calls).toEqual([expect.objectContaining({ op: 'void', paymentId: card.id })]);
    const ev = (await k.db.query(`SELECT type, amount, approval_id FROM pos_ticket_events WHERE ticket_id = $1 AND type LIKE 'PAYMENT_VOID%' ORDER BY created_at`, [t.id])).rows;
    expect(ev.map((e) => e.type)).toEqual(['PAYMENT_VOID', 'PAYMENT_VOID_RESULT', 'PAYMENT_VOID', 'PAYMENT_VOID_RESULT']);
    // Onay kuralı PAYMENT_DELETE: yetkili ama onaycı olmayan kişiye eşik üstünde onay sorar.
    await k.kit.api(k.A).put('/pos/ops/rules').send({ businessId: k.A.businessId, rules: [{ action: 'PAYMENT_DELETE', enabled: true, threshold: 0 }] }).expect(200);
    await k.kit.api(k.A).post('/roles').send({ name: 'Ödeme Sorumlusu', permissions: ['POS_SELL', 'POS_TAKE_PAYMENT', 'POS_PAYMENT_VOID'].map((permission) => ({ permission, scope: 'BRANCH' })) }).expect(201);
    const p = await k.kit.invite('Ödeme Sorumlusu', [{ branchId: k.A.branchId }], 'Ece Ödeme');
    await k.kit.api(k.A).put(`/pos/staff/${p.membershipId}/pin`).send({ pin: '4826' }).expect(200);
    const sP = await k.kit.login(k.deviceToken, p.membershipId, '4826');
    const P = () => k.kit.terminal(k.deviceToken, sP);
    let u = await k.ticketWith(P(), [[k.items.cay, 1]]);
    u = (await cmd(P(), u, { type: 'PAY', paymentMethodId: k.methods.cash.id })).ticket;
    expect((await cmd(P(), u, { type: 'PAYMENT_VOID', paymentId: u.payments[0].id, reason: 'Yanlış yöntem' }, 403)).reasons).toEqual(['RULE']);
    await k.kit.api(k.A).put('/pos/ops/rules').send({ businessId: k.A.businessId, rules: [{ action: 'PAYMENT_DELETE', enabled: false, threshold: 0 }] }).expect(200);
    await k.putSettings({ autoCloseOnPaid: null });
  });

  it('ödeme düzeltme: yöntem değişir (onay PAYMENT_EDIT), izi kalır; cihazdan geçen ödeme ve tür kurallı yöntem düzeltilmez', async () => {
    let t = await k.ticketWith(k.W(), [[k.items.kebap, 1]]);
    t = (await cmd(k.W(), t, { type: 'PAY', paymentMethodId: k.methods.cash.id, mode: 'AMOUNT', amount: 20_000 })).ticket;
    const cash = t.payments[0];
    expect((await cmd(k.W(), t, { type: 'PAYMENT_EDIT', paymentId: cash.id, paymentMethodId: k.methods.meal.id }, 403)).action).toBe('PAYMENT_EDIT');
    t = (await cmd(k.W(), t, { type: 'PAYMENT_EDIT', paymentId: cash.id, paymentMethodId: k.methods.meal.id, ...k.approve() })).ticket;
    expect(t.payments[0]).toMatchObject({ kind: 'MEAL_CARD', name: 'Multinet', provider: 'MULTINET', edited: true, tendered: null, change: 0, amount: 20_000 });
    expect((await cmd(k.M(), (await k.M().post(`/pos/tickets/${t.id}/lock`).send({ takeover: true }).expect(200)).body.ticket, { type: 'PAYMENT_EDIT', paymentId: cash.id, paymentMethodId: k.methods.card.id }, 409)).code).toBe('PAYMENT_EDIT_TERMINAL');
    t = (await k.M().get(`/pos/tickets/${t.id}`).expect(200)).body;
    expect((await cmd(k.M(), t, { type: 'PAYMENT_EDIT', paymentId: cash.id, paymentMethodId: k.methods.unpaid.id }, 409)).code).toBe('PAYMENT_EDIT_KIND');
    t = (await cmd(k.M(), t, { type: 'PAY', paymentMethodId: k.methods.card.id })).ticket;
    expect(t.status).toBe('PAID');
    expect((await cmd(k.M(), t, { type: 'PAYMENT_EDIT', paymentId: t.payments[1].id, paymentMethodId: k.methods.cash.id }, 409)).code).toBe('PAYMENT_EDIT_TERMINAL');
    const sale = await k.saleOf(t.id);
    const pays = (await k.db.query(`SELECT method, label, amount FROM sale_payments WHERE sale_id = $1 ORDER BY amount DESC`, [sale.id])).rows;
    expect(pays).toEqual([{ method: 'MEAL_CARD', label: 'Multinet', amount: 20_000 }, { method: 'CARD', label: 'Kredi kartı', amount: 10_000 }]);
  });

  it('yeniden açma: sebep ve yetki/onay (REOPEN); satış kaydı açığa döner, ödemeler kalır; yeniden kapanır', async () => {
    let t = await k.ticketWith(k.W(), [[k.items.tatli, 1]]);
    t = (await cmd(k.W(), t, { type: 'PAY', paymentMethodId: k.methods.cash.id })).ticket;
    expect(t.status).toBe('PAID');
    expect((await cmd(k.W(), t, { type: 'REOPEN' }, 400)).code).toBe('POS_REASON_REQUIRED');
    expect((await cmd(k.W(), t, { type: 'REOPEN', reason: 'Ürün eklenecek' }, 403)).action).toBe('REOPEN');
    t = (await cmd(k.W(), t, { type: 'REOPEN', reason: 'Ürün eklenecek', ...k.approve() })).ticket;
    expect(t).toMatchObject({ status: 'OPEN', reopenCount: 1, paidTotal: 10_000, remaining: 0 });
    expect((await k.saleOf(t.id)).status).toBe('OPEN');
    t = (await cmd(k.W(), t, { type: 'ADD_ITEM', menuItemId: k.items.cay })).ticket;
    expect(t.remaining).toBe(2_000);
    t = (await cmd(k.W(), t, { type: 'PAY', paymentMethodId: k.methods.cash.id })).ticket;
    expect(t).toMatchObject({ status: 'PAID', paidTotal: 12_000 });
    const sale = await k.saleOf(t.id);
    expect(sale).toMatchObject({ status: 'COMPLETED', total: 12_000 });
    // Açık adisyon yeniden açılmaz; iptal edilmiş adisyon kapalıdır.
    const open = await k.ticketWith(k.M(), [[k.items.cay, 1]]);
    expect((await cmd(k.M(), open, { type: 'REOPEN', reason: 'Yanlış kapatıldı' }, 400)).code).toBe('POS_TICKET_OPEN');
  });

  it('panel bağlamı (terminalsiz): ayar işletmeden, rol kasa; başka personelin kirasındaki adisyona ödeme eklenir, kira değişmez, terminale gidilmez', async () => {
    let t = (await k.W().post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    t = (await cmd(k.W(), t, { type: 'ADD_ITEM', menuItemId: k.items.kebap })).ticket;
    expect(t.lock).toMatchObject({ name: 'Ali Kasa' });
    const auth = k.app.get(PosAuthService);
    const tickets = k.app.get(PosTicketsService);
    const staff = await auth.staff(`Bearer ${k.deviceToken}`, k.sessions.M, { write: true });
    const panel = { ...staff, terminalId: null as unknown as string, terminalName: 'Panel' };
    const r1 = await tickets.command(panel, t.id, { clientOpId: randomUUID(), version: t.version, type: 'PAY', paymentMethodId: k.methods.card.id, mode: 'AMOUNT', amount: 10_000 } as never);
    expect(r1.ticket.payments[0]).toMatchObject({ kind: 'CARD', status: 'SUCCESS', source: 'PANEL', takenByName: 'Mine Müdür' });
    expect(r1.ticket.lock).toMatchObject({ name: 'Ali Kasa' });
    expect(k.fake.calls).toHaveLength(0);
    const r2 = await tickets.command(panel, t.id, { clientOpId: randomUUID(), version: r1.ticket.version, type: 'PAY', paymentMethodId: k.methods.cash.id } as never);
    expect(r2.ticket).toMatchObject({ status: 'PAID', paidTotal: 30_000 });
    const ev = (await k.db.query(`SELECT terminal_id FROM pos_ticket_events WHERE ticket_id = $1 AND type = 'PAY'`, [t.id])).rows;
    expect(ev.every((e) => e.terminal_id === null)).toBe(true);
  });

  it('belirsiz iptal ve iade şubenin bekleyen işlemlerinde görünür, cihaz isteği tekrarlanmaz', async () => {
    const open = await k.ticketWith(k.M(), [[k.items.cay, 2]]);
    const partial = (await cmd(k.M(), open, { type: 'PAY', paymentMethodId: k.methods.card.id, mode: 'AMOUNT', amount: 2_000 })).ticket;
    const paid = (await cmd(k.M(), await k.ticketWith(k.M(), [[k.items.cay, 1]]), { type: 'PAY', paymentMethodId: k.methods.card.id })).ticket;

    k.fake.queue('TIMEOUT', 'TIMEOUT');
    const failedVoid = await cmd(k.M(), partial, { type: 'PAYMENT_VOID', paymentId: partial.payments[0].id, reason: 'Yanlış tutar' }, 409);
    expect(failedVoid).toMatchObject({ code: 'PAYMENT_VOID_PENDING', ticket: { paidTotal: 2_000, remaining: 2_000, canClose: false } });
    const failedRefund = await cmd(k.M(), paid, { type: 'REFUND', reason: 'Müşteri iade etti' }, 409);
    expect(failedRefund).toMatchObject({ code: 'POS_REFUND_PENDING', ticket: { refundedTotal: 0, refunds: [] } });
    const pending = (await W2().get('/pos/payments/pending').expect(200)).body;
    expect(pending.payments).toContainEqual(expect.objectContaining({
      id: partial.payments[0].id, status: 'PENDING_DEVICE_VOID', canCheck: false, canClose: false,
    }));
    expect(pending.refunds).toContainEqual(expect.objectContaining({
      ticketId: paid.id, amount: 2_000, payments: [expect.objectContaining({ deviceState: 'SENT', failureCode: 'TIMEOUT' })],
    }));
    await cmd(k.M(), failedVoid.ticket, { type: 'PAYMENT_VOID', paymentId: partial.payments[0].id, reason: 'Yanlış tutar' }, 409);
    await cmd(k.M(), failedRefund.ticket, { type: 'REFUND', reason: 'Müşteri iade etti' }, 409);
    expect(k.fake.calls.filter(c => c.op === 'void' || c.op === 'refund').map(c => c.op)).toEqual(['void', 'refund']);
  });
});
