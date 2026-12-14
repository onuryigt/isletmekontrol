/**
 * POS-5: tutar eşitliği — 0,01 ₺ eksikle kapatma 409 TICKET_UNBALANCED,
 * ödenenin altına düşen toplam 409 TICKET_OVERPAID, bekleyen kart ödemesi
 * varken kapanmaz (409 PAYMENT_PENDING); geçmeyen kart ödemesi adisyonu
 * kapatmaz ve ciroya girmez.
 */
import { pos5Setup, Pos5 } from './pos5-kit';

jest.setTimeout(120_000);

describe('POS-5 tutar eşitliği', () => {
  let k: Pos5;
  const cmd = (...a: Parameters<Pos5['kit']['cmd']>) => k.kit.cmd(...a);

  beforeAll(async () => {
    k = await pos5Setup('Kuruşu Kuruşuna');
    await k.putSettings({ autoCloseOnPaid: false });
  });
  afterAll(async () => k?.close());
  beforeEach(() => k.fake.reset());

  it('0,01 ₺ eksik ödemeyle kapatma 409 TICKET_UNBALANCED; tam ödemeyle kapanır', async () => {
    let t = await k.ticketWith(k.W(), [[k.items.kebap, 1]]);
    expect((await cmd(k.W(), t, { type: 'CLOSE' }, 409)).code).toBe('TICKET_UNBALANCED');
    t = (await cmd(k.W(), t, { type: 'PAY', paymentMethodId: k.methods.cash.id, mode: 'AMOUNT', amount: 29_999 })).ticket;
    expect(t).toMatchObject({ status: 'OPEN', remaining: 1, canClose: false });
    const res = await cmd(k.W(), t, { type: 'CLOSE' }, 409);
    expect(res).toMatchObject({ code: 'TICKET_UNBALANCED', total: 30_000, paidTotal: 29_999, remaining: 1 });
    t = (await cmd(k.W(), t, { type: 'PAY', paymentMethodId: k.methods.cash.id, mode: 'AMOUNT', amount: 1 })).ticket;
    expect(t.canClose).toBe(true);
    t = (await cmd(k.W(), t, { type: 'CLOSE' })).ticket;
    expect(t).toMatchObject({ status: 'PAID', paidTotal: 30_000 });
  });

  it('ödemeli adisyonda indirim toplamı ödenenin altına düşürürse 409 TICKET_OVERPAID (önce ödeme silinir)', async () => {
    let t = await k.ticketWith(k.M(), [[k.items.kebap, 1]]);
    t = (await k.M().post(`/pos/tickets/${t.id}/lock`).send({}).expect(200)).body.ticket;
    t = (await cmd(k.M(), t, { type: 'PAY', paymentMethodId: k.methods.cash.id })).ticket;
    expect(t.status).toBe('OPEN');
    expect((await cmd(k.M(), t, { type: 'DISCOUNT', discountType: 'AMOUNT', discountValue: 100, reason: 'Sadık müşteri' }, 409)).code).toBe('TICKET_OVERPAID');
    t = (await cmd(k.M(), t, { type: 'PAYMENT_VOID', paymentId: t.payments[0].id, reason: 'Yanlış tutar' })).ticket;
    t = (await cmd(k.M(), t, { type: 'DISCOUNT', discountType: 'AMOUNT', discountValue: 100, reason: 'Sadık müşteri' })).ticket;
    expect(t.total).toBe(29_900);
    t = (await cmd(k.M(), t, { type: 'PAY', paymentMethodId: k.methods.cash.id })).ticket;
    t = (await cmd(k.M(), t, { type: 'CLOSE' })).ticket;
    expect(t).toMatchObject({ status: 'PAID', paidTotal: 29_900 });
  });

  it('bekleyen kart ödemesi varken kapanmaz (409 PAYMENT_PENDING) ve kalan ayrılır; geçmeyen ödeme ciroya girmez', async () => {
    let t = await k.ticketWith(k.W(), [[k.items.kebap, 1]]);
    t = (await cmd(k.W(), t, { type: 'PAY', paymentMethodId: k.methods.cash.id, mode: 'AMOUNT', amount: 10_000 })).ticket;
    k.fake.queue('TIMEOUT');
    t = (await cmd(k.W(), t, { type: 'PAY', paymentMethodId: k.methods.card.id })).ticket;
    expect(t).toMatchObject({ status: 'OPEN', pendingTotal: 20_000, remaining: 0, canClose: false });
    expect((await cmd(k.W(), t, { type: 'CLOSE' }, 409)).code).toBe('PAYMENT_PENDING');
    expect((await cmd(k.W(), t, { type: 'PAY', paymentMethodId: k.methods.cash.id, mode: 'AMOUNT', amount: 100 }, 409)).code).toBe('PAYMENT_PENDING');
    const pending = t.payments.find((p: any) => p.status === 'PENDING');
    // Terminal reddeder: ödeme başarısız, kalan geri gelir, adisyon kapanmaz.
    k.fake.queue('DECLINED');
    const chk = (await k.W().post(`/pos/tickets/${t.id}/payments/${pending.id}/check`).expect(200)).body;
    expect(chk.payment).toMatchObject({ status: 'FAILED', failureCode: 'DECLINED' });
    expect(chk.ticket).toMatchObject({ status: 'OPEN', pendingTotal: 0, remaining: 20_000, paidTotal: 10_000 });
    const sale = await k.saleOf(t.id);
    const pays = (await k.db.query(`SELECT method, amount FROM sale_payments WHERE sale_id = $1`, [sale.id])).rows;
    expect(pays).toEqual([{ method: 'CASH', amount: 10_000 }]);
    const failed = (await k.db.query(`SELECT method, amount, state FROM sale_void_payments WHERE sale_id = $1`, [sale.id])).rows;
    expect(failed).toEqual([{ method: 'CARD', amount: 20_000, state: 'FAILED' }]);
  });
});
