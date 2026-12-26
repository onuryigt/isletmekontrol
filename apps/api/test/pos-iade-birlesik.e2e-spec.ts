/**
 * Açık adisyonda ödeme iadesi (PAYMENT_RETURN) ile puan ve Ödenmez paylı iadenin
 * cari eşleştirme, nakit sınırı ve uygulama ödemesiyle birlikte çalışması.
 */
import { randomUUID } from 'node:crypto';

import { MobileKit, mobileKit } from './mobil-tekrar-kit';
import { Till, tillKit } from './pos-kasa-gun-kit';

jest.setTimeout(240_000);
const REASON = 'Müşteri iade etti';

describe('açık adisyon iadesi: cari ve nakit sınırı', () => {
  let k: Till;
  afterAll(async () => k?.close());

  it('cari eşleşmesi çözülüp avans olur, yeni borç avansla kapanır; iade edilen nakit sınırdan ve kasadan düşer; kapanınca iade yalnız tahsil edilen paydır', async () => {
    k = await tillKit('Birleşik iade', ['FINANCE']);
    const { M, methods, items, A, kit } = k;
    const api = kit.api(A);
    await api.put('/pos/ops/policy').send({ businessId: A.businessId, serviceChargeType: 'NONE', serviceChargeValue: 0, serviceChargeAuto: false,
      serviceChargeOrderTypes: ['DINE_IN'], allowedDiscountRates: [], onlyDefinedDiscounts: false, accountsEnabled: true }).expect(200);
    const account = (await api.post('/pos/payment-methods').send({ businessId: A.businessId, kind: 'ACCOUNT', name: 'Cari' }).expect(201)).body as { id: string };
    const { id: partyId } = (await M().post('/pos/accounts').send({ name: 'Ahmet' }).expect(200)).body;
    await k.db.query('UPDATE ledger_parties SET allow_negative = true WHERE id = $1', [partyId]);
    await api.put('/pos-admin/cash-limits').send({ businessId: A.businessId, single: { mode: 'BLOCK', limit: 10_000 }, tillLimit: 15_000 }).expect(200);
    const book = async () => (await M().get(`/pos/accounts/${partyId}/open-tickets`).expect(200)).body;
    const over = async () => (await M().get('/pos/drawers/status').expect(200)).body.cashLimit;
    const get = async (id: string) => (await M().get('/pos/tickets/' + id).expect(200)).body;

    const first = await k.open(0);
    // 300 + 700 = 1.000 liralık adisyon: 200 cari, 100 nakit.
    let t = await k.ticketWith(M(), [[items.kebap, 1], [items.tatli, 7]]);
    t = await k.pay(t, account, { mode: 'AMOUNT', amount: 20_000, partyId });
    t = await k.pay(t, methods.cash, { mode: 'AMOUNT', amount: 10_000 });
    expect(await k.pay(t, methods.cash, { mode: 'AMOUNT', amount: 1 }, 422)).toMatchObject({ code: 'CASH_LIMIT_EXCEEDED' });
    const [{ id: debt }] = (await book()).items;
    const paid = (await M().post(`/pos/accounts/${partyId}/collect`).send({ clientRequestId: randomUUID(), amount: 20_000, method: 'EFT', tickets: [{ id: debt, remaining: 20_000 }] }).expect(200)).body;
    expect(paid.matching.tickets).toEqual([expect.objectContaining({ ticketId: t.id, closed: true })]);
    await k.count(first.id, { cash: 10_000, reason: 'Sayım', endDay: false });
    const second = await k.open(16_000);
    expect(await over()).toMatchObject({ over: true, cash: 16_000 });

    t = await get(t.id);
    const [byAccount, byCash] = t.payments;
    t = (await kit.cmd(M(), t, { type: 'PAYMENT_RETURN', paymentId: byCash.id, reason: REASON })).ticket;
    expect(await over()).toMatchObject({ over: false, cash: 6_000 });
    const body = { clientOpId: randomUUID(), version: t.version, type: 'PAYMENT_RETURN', paymentId: byAccount.id, reason: REASON };
    const twice = await Promise.all([1, 2].map(() => M().post(`/pos/tickets/${t.id}/commands`).send(body)));
    expect(twice.map((r) => r.status)).toEqual([200, 200]);
    expect(await book()).toMatchObject({ items: [], totals: { remaining: 0, advance: 20_000, unmatched: 0, balance: 20_000 } });

    // İade edilen nakit adisyonun sınırında sayılmaz; yeni borcu duran avans kapatır.
    t = await k.pay(await get(t.id), methods.cash, { mode: 'AMOUNT', amount: 10_000 });
    t = await k.pay(t, account, { mode: 'AMOUNT', amount: 30_000, partyId });
    expect(await book()).toMatchObject({ items: [{ ticketId: t.id, amount: 30_000, paid: 20_000, remaining: 10_000 }], totals: { advance: 0, balance: -10_000 } });
    t = await k.pay(t, methods.unpaid, { mode: 'AMOUNT', amount: 60_000, reason: 'İşletme hesabı' });
    expect(t).toMatchObject({ status: 'PAID', refundableTotal: 40_000 });

    // Tatlıların 700 lirasının 420'si Ödenmez: 280 lira cariye döner, fazla eşleşme çözülür.
    const tatli = t.lines.find((l: any) => l.name === 'Tatlı').id;
    t = (await kit.cmd(M(), t, { type: 'REFUND', reason: REASON, lines: [{ lineId: tatli, quantity: 7 }] })).ticket;
    expect(t.refundedTotal).toBe(28_000);
    expect(await book()).toMatchObject({ items: [], totals: { remaining: 0, advance: 18_000, balance: 18_000 } });
    expect(await over()).toMatchObject({ over: true, cash: 16_000 });
    t = (await kit.cmd(M(), t, { type: 'REFUND', reason: REASON })).ticket;
    expect(t).toMatchObject({ refundedTotal: 40_000, refundableTotal: 0 });
    expect((await book()).totals).toMatchObject({ remaining: 0, advance: 20_000, balance: 20_000 });
    expect(await over()).toMatchObject({ over: false, cash: 6_000 });
    const sales = await k.rows(`SELECT sum(CASE WHEN type = 'RETURN' THEN -total ELSE total END)::int AS net FROM sales WHERE branch_id = $1`);
    expect(sales).toEqual([{ net: 0 }]);
    const [{ balance }] = await k.rows('SELECT sum(amount)::int AS balance FROM pos_account_entries WHERE branch_id = $1 AND reversed_at IS NULL');
    expect(balance).toBe(20_000);
    expect(await k.count(second.id, { cash: 6_000, carryOver: 0 })).toMatchObject({ dayEnded: true, totalDiff: 0, dayDifference: 0 });
  });
});

describe('cari ve servisli iade', () => {
  let k: Till;
  afterAll(async () => k?.close());

  it('carinin aldığı ürünler: servisli kalem iadesi yalnız o kalemden ve servis payından düşer', async () => {
    k = await tillKit('Servisli cari', ['FINANCE']);
    const { M, items, A, kit } = k;
    const api = kit.api(A);
    await api.put('/pos/ops/policy').send({ businessId: A.businessId, serviceChargeType: 'PERCENT', serviceChargeValue: 1000, serviceChargeAuto: false,
      serviceChargeOrderTypes: ['DINE_IN'], allowedDiscountRates: [], onlyDefinedDiscounts: false, accountsEnabled: true }).expect(200);
    const account = (await api.post('/pos/payment-methods').send({ businessId: A.businessId, kind: 'ACCOUNT', name: 'Cari' }).expect(201)).body as { id: string };
    await k.open(0);
    const { id: partyId } = (await M().post('/pos/accounts').send({ name: 'Servisli Ahmet' }).expect(200)).body;
    await k.db.query('UPDATE ledger_parties SET allow_negative = true WHERE id = $1', [partyId]);
    let t = await k.ticketWith(M(), [[items.kebap, 1], [items.tatli, 3]]);
    t = (await kit.cmd(M(), t, { type: 'SERVICE_CHARGE', serviceCharge: 'APPLY' })).ticket;
    t = await k.pay(t, account, { partyId });
    expect(t).toMatchObject({ status: 'PAID', refundableTotal: 66_000 });
    const kebap = t.lines.find((l: any) => l.menuItemId === items.kebap).id;
    t = (await kit.cmd(M(), t, { type: 'REFUND', reason: REASON, lines: [{ lineId: kebap, quantity: 1 }] })).ticket;
    expect(t.refundedTotal).toBe(33_000);
    const { items: bought, total } = (await api.get(`/finance/parties/${partyId}/pos-products`).expect(200)).body;
    expect(total).toBe(33_000);
    expect(bought.map((r: any) => [r.kind, r.menuItemId, r.quantity, r.amount])).toEqual([['PRODUCT', items.tatli, 3, 30_000], ['SERVICE', null, null, 3_000]]);
  });
});

describe('uygulama ödemesi: açık adisyon iadesi ve puanlı satış', () => {
  let k: MobileKit;
  let t: MobileKit['a']['t'];
  let till: { id: string; session: { id: string } };
  const read = async (id: string) => { const b = (await t.get(`/pos/tickets/${id}`).expect(200)).body; return b.ticket ?? b; };
  const send = async (id: string, body: object) => t.post(`/pos/tickets/${id}/commands`).send({ clientOpId: randomUUID(), version: (await read(id)).version, ...body });
  const until = async (paymentId: string, status: string) => {
    for (let i = 0; i < 60 && (await k.refunds(paymentId)).at(-1)?.status !== status; i++) await new Promise((r) => setTimeout(r, 50));
    return (await k.refunds(paymentId)).at(-1);
  };
  /** Uygulamadan ödenmiş, kasası sayılmış, yeniden açılmış 300 liralık adisyonlar. */
  let ready: { ticketId: string; paymentId: string; row: string }[];

  beforeAll(async () => {
    k = await mobileKit();
    t = k.a.t;
  });
  beforeEach(() => k.bank.reset());
  afterAll(async () => { await k?.db.end(); await k?.app.close(); });

  it('puan ve uygulamayla ödenmiş satışta kalem iadesi: puan puana, para karta döner', async () => {
    const loyalty = (await k.a.api.post('/pos/payment-methods').send({ ...k.q, kind: 'LOYALTY', name: 'Sadakat' }).expect(201)).body.id;
    const m = await k.member('Puanlı Üye', 12_000);
    const o = await k.tableOrder(3);
    expect((await send(o.ticketId, { type: 'SET_CUSTOMER', customer: m.code })).status).toBe(200);
    expect((await send(o.ticketId, { type: 'PAY', paymentMethodId: loyalty, mode: 'AMOUNT', amount: 12_000 })).status).toBe(200);
    const paymentId = (await o.link(m).expect(201)).body.payment.id as string;
    expect(await k.payment(paymentId)).toMatchObject({ amount: 18_000, status: 'PAID' });
    const points = async () => (await k.rows('SELECT balance FROM loyalty_members WHERE id = $1', m.id))[0].balance as number;
    const sold = await points();
    const lineId = (await read(o.ticketId)).lines[0].id as string;
    expect((await send(o.ticketId, { type: 'REFUND', reason: REASON, lines: [{ lineId, quantity: 1 }] })).status).toBe(200);
    // Üç üründen biri 100 lira: 40'ı puandı, 60'ı karta döner.
    expect(await until(paymentId, 'DONE')).toMatchObject({ amount: 6_000 });
    expect(await k.payment(paymentId)).toMatchObject({ status: 'PAID', refunded_amount: 6_000 });
    // Kazanılan puanın (180 liranın yüzde 5'i) üçte biri geri alınır.
    expect((await points()) - sold).toBe(4_000 - 300);
    expect((await send(o.ticketId, { type: 'REFUND', reason: REASON })).status).toBe(200);
    for (let i = 0; i < 60 && (await k.payment(paymentId)).status !== 'REFUNDED'; i++) await new Promise((r) => setTimeout(r, 50));
    expect(await k.payment(paymentId)).toMatchObject({ status: 'REFUNDED', refunded_amount: 18_000 });
    expect(k.bank.out).toBe(18_000);
    expect(await points()).toBe(12_000);
  });

  describe('kasası sayılmış ödeme', () => {
    beforeAll(async () => {
      const m = await k.member('Birleşik Üye');
      const made = [];
      for (let i = 0; i < 3; i++) {
        const o = await k.tableOrder(3);
        made.push({ ticketId: o.ticketId, paymentId: (await o.link(m).expect(201)).body.payment.id as string });
      }
      till = (await t.get('/pos/day-end').expect(200)).body;
      await t.post(`/pos/drawers/${till.id}/close`).send({ sessionId: till.session.id, cash: 0, banks: [], mobile: 90_000, carryOver: 0, reason: 'Deneme sayımı', endDay: false }).expect(200);
      // Uygulama ödemesi kasaya yazılmaz, günü kapanınca sayılmış olur; gün beklemeden sayılan kasaya bağlanır.
      await k.rows('SET session_replication_role = replica');
      await k.rows('UPDATE pos_ticket_payments SET drawer_session_id = $1 WHERE ticket_id = ANY($2::uuid[])', till.session.id, made.map((x) => x.ticketId));
      await k.rows('SET session_replication_role = DEFAULT');
      // Kasa kapanınca cihazın oturumu biter.
      t = k.a.kit.terminal(k.a.terminal.deviceToken, await k.a.kit.login(k.a.terminal.deviceToken, k.a.membershipId, '8642'));
      await t.post(`/pos/drawers/${till.id}/open`).send({ opening: 50_000 }).expect(200);
      ready = [];
      for (const x of made) {
        expect((await send(x.ticketId, { type: 'REOPEN', reason: 'Ürün eklenecek' })).status).toBe(200);
        ready.push({ ...x, row: (await read(x.ticketId)).payments[0].id });
      }
    });
    const cash = async () => {
      const { session } = (await t.get('/pos/day-end').expect(200)).body;
      return (await t.post(`/pos/drawers/${till.id}/spot-counts`).send({ clientRequestId: randomUUID(), sessionId: session.id, cash: 50_000 }).expect(200)).body;
    };

    it('kasada iade edilince para bir kez üyenin kartına döner, çekmeceden çıkmaz; yinelenen komut ikinci iade açmaz', async () => {
      const { ticketId, paymentId, row } = ready[0];
      const body = { clientOpId: randomUUID(), version: (await read(ticketId)).version, type: 'PAYMENT_RETURN', paymentId: row, reason: REASON };
      const post = () => t.post(`/pos/tickets/${ticketId}/commands`).send(body);
      expect((await Promise.all([post(), post()])).map((r) => r.status)).toEqual([200, 200]);
      await post().expect(200);
      expect(await until(paymentId, 'DONE')).toMatchObject({ amount: 30_000, reason: REASON });
      expect(await k.payment(paymentId)).toMatchObject({ status: 'REFUNDED', refunded_amount: 30_000 });
      expect(k.bank.returned.size).toBe(1);
      expect(k.bank.out).toBe(30_000);
      expect(await read(ticketId)).toMatchObject({ status: 'OPEN', paidTotal: 0, remaining: 30_000 });
      expect(await k.rows('SELECT kind, amount FROM pos_refunds WHERE ticket_id = $1', ticketId)).toEqual([{ kind: 'OPEN_RETURN', amount: 30_000 }]);
      expect(await cash()).toMatchObject({ expected: 50_000, diff: 0 });
    });

    it('banka reddederse adisyondaki iade durur, tutar üyeye borç görünür ve bir kez yeniden denenir', async () => {
      const { ticketId, paymentId, row } = ready[1];
      k.bank.declineRefund = 1;
      expect((await send(ticketId, { type: 'PAYMENT_RETURN', paymentId: row, reason: REASON })).status).toBe(200);
      const failed = await until(paymentId, 'FAILED');
      expect(failed).toMatchObject({ status: 'FAILED', amount: 30_000 });
      const listed = (await k.a.api.get('/mobile-admin/payments').query(k.q).expect(200)).body.items.find((p: { id: string }) => p.id === paymentId);
      expect(listed).toMatchObject({ refundFailed: true });
      const retry = () => k.a.api.post(`/mobile-admin/payments/${paymentId}/refunds/${failed.id}/retry`).send(k.q);
      await Promise.all([retry(), retry()]);
      await retry().expect(200);
      expect(k.bank.out).toBe(30_000);
      expect(await k.payment(paymentId)).toMatchObject({ status: 'REFUNDED', refunded_amount: 30_000 });
      expect((await read(ticketId)).paidTotal).toBe(0);
    });

    it('kasa ile panel aynı anda iade ederse tek iade belgesi ve tek banka iadesi olur', async () => {
      const { ticketId, paymentId, row } = ready[2];
      k.bank.slow = 150;
      const both = await Promise.all([
        send(ticketId, { type: 'PAYMENT_RETURN', paymentId: row, reason: REASON }),
        k.a.api.post(`/mobile-admin/payments/${paymentId}/close`).send({ ...k.q, action: 'REFUND', reason: 'Panelden' }),
      ]);
      expect(both.filter((r) => r.status === 200).length).toBeGreaterThan(0);
      expect(both.filter((r) => ![200, 409].includes(r.status))).toEqual([]);
      await until(paymentId, 'DONE');
      expect(k.bank.out).toBe(30_000);
      expect(await k.payment(paymentId)).toMatchObject({ status: 'REFUNDED', refunded_amount: 30_000, refund_lock_at: null });
      expect((await k.rows('SELECT count(*)::int AS n FROM pos_refunds WHERE ticket_id = $1', ticketId))[0].n).toBe(1);
      expect((await read(ticketId)).paidTotal).toBe(0);
    });
  });
});
