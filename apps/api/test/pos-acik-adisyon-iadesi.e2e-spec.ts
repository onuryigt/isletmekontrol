/**
 * Kasası sayılmış ödeme açık adisyonda iade edilir (docs/pos-8.md "Açık
 * adisyonda ödeme iadesi"). Sayım ve kapanan gün değişmez; para bugün açık
 * kasadan çıkar, adisyonun kalanı düzelir ve adisyon iptal edilebilir.
 */
import { randomUUID } from 'node:crypto';

import { Till, tillKit } from './pos-kasa-gun-kit';
import { istDay } from './pos5-kit';
import { setup as fiscalSetup } from './pos9-kit';

jest.setTimeout(240000);
const REASON = 'Müşteri iade etti';

describe('açık adisyonda ödeme iadesi', () => {
  let k: Till;
  let refundReason: string;
  afterEach(async () => { await k?.close(); });

  const setup = async (name: string, modules: string[] = ['FINANCE']) => {
    k = await tillKit(name, modules);
    refundReason = (await k.M().get('/pos/terminal/ops').expect(200)).body.reasons.REFUND[0]?.name ?? REASON;
  };
  const get = async (id: string) => (await k.M().get('/pos/tickets/' + id).expect(200)).body;
  const back = (t: any, paymentId: string, status = 200, extra: object = {}, by = k.M()) =>
    k.kit.cmd(by, t, { type: 'PAYMENT_RETURN', paymentId, reason: refundReason, ...extra }, status);
  const session = async (id: string) => (await k.rows('SELECT * FROM pos_drawer_sessions WHERE branch_id = $1 AND id = $2', [id]))[0];
  const cancel = (t: any, status = 200) => k.kit.cmd(k.M(), t, { type: 'CANCEL_TICKET', reason: 'Müşteri ayrıldı' }, status);

  it('nakit kısmi ödeme: sayım ve Z değişmez, para yeni kasadan çıkar, adisyon iptal edilir', async () => {
    await setup('Kalkan masa');
    const { open, pay, count, state, methods, items, M, kit } = k;
    const first = await open(1000);
    let t = await pay(await k.ticketWith(M(), [[items.kebap, 1]]), methods.cash, { mode: 'AMOUNT', amount: 12000 });
    const paymentId = t.payments[0].id;
    // Kasa sayılmadan ödeme silinir; iade yolu kapalıdır ve silmeyi söyler.
    expect(t.payments[0]).not.toHaveProperty('returnable');
    expect((await back(t, paymentId, 409)).message).toBe('Bu ödemenin kasası henüz sayılmadı. İade yerine ödemeyi silin.');
    await count(first.id, { cash: 13000, carryOver: 1000, endDay: false });
    const counted = await session(first.id);

    t = await get(t.id);
    expect(t.payments[0]).toMatchObject({ status: 'SUCCESS', returnable: true });
    expect((await cancel(t, 409)).message).toBe('Ödemesi alınmış adisyon iptal edilemez; önce ödemeyi silin ya da iade edin.');
    // Açık kasa yoksa önce kasa başlatılır.
    expect(await back(t, paymentId, 409)).toMatchObject({ code: 'DRAWER_REQUIRED', message: 'İade edilen para açık kasadan çıkar. Önce kasayı başlatın.' });
    const second = await open(20000);
    const { ticket, duplicate } = await back(t, paymentId);
    expect(duplicate).toBe(false);
    expect(ticket).toMatchObject({ status: 'OPEN', paidTotal: 0, remaining: 30000, refundedTotal: 0 });
    expect(ticket.payments).toEqual([expect.objectContaining({ id: paymentId, status: 'RETURNED', amount: 12000, refundedAmount: 12000 })]);
    const [doc] = await k.rows('SELECT * FROM pos_refunds WHERE branch_id = $1');
    expect(doc).toMatchObject({ kind: 'OPEN_RETURN', amount: 12000, drawer_session_id: second.id, sale_id: null, lines: [], reason: refundReason });
    expect(await session(first.id)).toEqual(counted);
    expect((await k.payment(t.id)).drawer_session_id).toBe(first.id);

    const done = (await cancel(ticket)).ticket;
    expect(done.status).toBe('CANCELLED');
    expect((await M().post(`/pos/drawers/${k.drawerId}/spot-counts`).send({ clientRequestId: randomUUID(), sessionId: second.id, cash: 8000 }).expect(200)).body).toMatchObject({ expected: 8000, diff: 0 });
    const end = await count(second.id, { cash: 8000, carryOver: 0 });
    expect(end).toMatchObject({ dayEnded: true, totalDiff: 0, dayDifference: 0, z: { total: 0 },
      tills: [{ sessionId: first.id, share: { cash: 12000 } }, { sessionId: second.id, totalDiff: 0, share: { cash: -12000, refund: 12000 } }] });
    // Aynı gün alınıp verilen para kapanışta iz bırakmaz.
    const closing = (await kit.api(k.A).get('/finance/closings/form').query({ branchId: k.A.branchId, businessDate: istDay() }).expect(200)).body.closing;
    expect(closing).toMatchObject({ totalDiff: 0, carriedCollections: null });
    expect((await state()).closed).toBe(true);
    const report = (await kit.api(k.A).get('/pos-admin/reports/refunds').query({ businessId: k.A.businessId, branchId: k.A.branchId, from: istDay(), to: istDay() }).expect(200)).body;
    expect(report.rows).toEqual([expect.objectContaining({ kind: 'OPEN_RETURN', kindLabel: 'Açık adisyon iadesi', amount: 12000 })]);
  });

  it('günü kapanmış ödeme sonra iade edilir; o günün kapanışı değişmez, iki günde de fark çıkmaz', async () => {
    await setup('Dünden kalan masa');
    const { open, pay, count, methods, items, M } = k;
    const first = await open();
    let t = await pay(await k.ticketWith(M(), [[items.kebap, 1]]), methods.cash, { mode: 'AMOUNT', amount: 10000 });
    await k.dayBack(); await k.dayBack();
    const ended = await count(first.id, { cash: 10000, carryOver: 0 });
    expect(ended).toMatchObject({ dayEnded: true, dayDifference: 0 });
    const day = async () => (await k.rows('SELECT * FROM pos_drawer_days WHERE branch_id = $1 ORDER BY business_date'))[0];
    const before = await day();
    t = await get(t.id);
    expect(t.payments[0].returnable).toBe(true);
    const second = await open(10000);
    t = (await back(t, t.payments[0].id)).ticket;
    // Adisyon yeniden ödenir ve kapanır.
    t = await pay(t, methods.cash);
    expect(t).toMatchObject({ status: 'PAID', paidTotal: 30000 });
    expect(await day()).toEqual(before);
    const end = await count(second.id, { cash: 30000, carryOver: 0 });
    expect(end).toMatchObject({ dayEnded: true, totalDiff: 0, dayDifference: 0, z: { total: 30000 } });
    const form = async (ago: number) => (await k.kit.api(k.A).get('/finance/closings/form').query({ branchId: k.A.branchId, businessDate: istDay(ago) }).expect(200)).body.closing;
    expect(await form(2)).toMatchObject({ totalDiff: 0, carriedCollections: { total: 10000, open: 10000, earlier: 0 } });
    expect(await form(0)).toMatchObject({ totalDiff: 0, carriedCollections: { total: -10000, open: 0, earlier: 10000 } });
    // Kapanan adisyonun iadesi yalnız geçerli ödemeyi verir.
    expect(t.refundableTotal).toBe(30000);
  });

  it('aynı istek ve aynı anda gelen iki istek parayı bir kez çıkarır', async () => {
    await setup('Çift dokunuş', []);
    const { open, pay, count, methods, items, M } = k;
    const first = await open();
    let t = await pay(await k.ticketWith(M(), [[items.kebap, 1]]), methods.cash, { mode: 'AMOUNT', amount: 5000 });
    await count(first.id, { cash: 5000, endDay: false });
    await open(5000);
    t = await get(t.id);
    const body = { type: 'PAYMENT_RETURN', paymentId: t.payments[0].id, reason: refundReason, version: t.version };
    const clientOpId = randomUUID();
    const send = (id: string) => M().post(`/pos/tickets/${t.id}/commands`).send({ ...body, clientOpId: id });
    const res = await Promise.all([send(clientOpId), send(clientOpId), send(randomUUID())]);
    expect(res.map(r => r.status).sort()).toEqual(expect.arrayContaining([409]));
    expect((await send(clientOpId)).body.duplicate ?? 'red').toBeTruthy();
    expect(await k.rows('SELECT amount FROM pos_refunds WHERE branch_id = $1')).toEqual([{ amount: 5000 }]);
    const now = await get(t.id);
    expect(now).toMatchObject({ paidTotal: 0, remaining: 30000 });
    expect(await back(now, body.paymentId, 400)).toMatchObject({ code: 'POS_PAYMENT_STATE', message: 'Bu ödeme zaten iade edildi.' });
    expect((await k.kit.cmd(M(), now, { type: 'PAYMENT_VOID', paymentId: body.paymentId, reason: 'Yanlış yöntem' }, 400)).code).toBe('POS_PAYMENT_STATE');
  });

  it('yetki, sebep ve ikinci onay iadenin kuralıyla aynıdır', async () => {
    await setup('Onaylı iade', []);
    const { open, pay, count, methods, items, M, W, kit, A } = k;
    const first = await open();
    let t = await pay(await k.ticketWith(M(), [[items.kebap, 1]]), methods.cash, { mode: 'AMOUNT', amount: 5000 });
    await count(first.id, { cash: 5000, endDay: false });
    await open(5000);
    await M().post(`/pos/tickets/${t.id}/unlock`).expect(200);
    t = await get(t.id);
    const id = t.payments[0].id;
    expect((await kit.cmd(M(), t, { type: 'PAYMENT_RETURN', paymentId: id }, 400)).code).toBe('POS_REASON_REQUIRED');
    expect(await back(t, id, 403, {}, W())).toMatchObject({ code: 'POS_APPROVAL_REQUIRED', action: 'REFUND', amount: 5000 });
    const ok = (await back(t, id, 200, k.approve(), W())).ticket;
    expect(ok.payments[0].status).toBe('RETURNED');
    expect(await k.rows('SELECT action, amount, approver_name FROM pos_approvals WHERE branch_id = $1')).toEqual([{ action: 'REFUND', amount: 5000, approver_name: 'Mine Müdür' }]);
    expect((await k.rows('SELECT approval_id FROM pos_refunds WHERE branch_id = $1'))[0].approval_id).toBeTruthy();

  });

  it('uzaktan onay kartı yalnız iade edilecek ödemeyi seçili ve türüyle gösterir', async () => {
    await setup('Uzaktan iade', []);
    const { open, pay, count, methods, items, M, W, kit } = k;
    const first = await open();
    let t = await pay(await k.ticketWith(M(), [[items.kebap, 1]]), methods.cash, { mode: 'AMOUNT', amount: 5000 });
    t = await pay(t, methods.unpaid, { mode: 'AMOUNT', amount: 1000, reason: 'İşletme hesabı' });
    t = await pay(t, methods.cash, { mode: 'AMOUNT', amount: 3000 });
    await count(first.id, { cash: 8000, endDay: false });
    await open(8000);
    await M().post(`/pos/tickets/${t.id}/unlock`).expect(200);
    t = await get(t.id);
    await W().post(`/pos/terminal/approvals/ticket/${t.id}`).send({ clientOpId: randomUUID(), version: t.version, type: 'PAYMENT_RETURN', paymentId: t.payments[0].id, reason: refundReason }).expect(201);
    const [row] = await k.rows('SELECT id, action, amount, snapshot FROM pos_approval_requests WHERE branch_id = $1');
    expect(row).toMatchObject({ action: 'REFUND', amount: 5000 });
    expect(row.snapshot.payments.map((p: any) => [p.kind, p.amount, p.selected, p.requestedRefund]).sort((a: any, b: any) => a[1] - b[1]))
      .toEqual([['UNPAID', 1000, false, undefined], ['CASH', 3000, false, undefined], ['CASH', 5000, true, undefined]]);
    expect(row.snapshot).not.toHaveProperty('restock');
    expect((await kit.api(k.manager).post(`/pos/approvals/${row.id}/decision`).send({ decision: 'APPROVED' }).expect(200)).body.result).toBe('APPLIED');
    expect((await get(t.id)).payments.map((p: any) => p.status)).toEqual(['RETURNED', 'SUCCESS', 'SUCCESS']);
  });

  it('cihazdan alınan kart cihazda iade edilir; yanıt gelmeden ödeme değişmez', async () => {
    await setup('Kart iadesi');
    const { open, pay, count, methods, items, M, fake } = k;
    const first = await open();
    let t = await pay(await k.ticketWith(M(), [[items.kebap, 1]]), methods.card, { mode: 'AMOUNT', amount: 9000, tip: 500 });
    await count(first.id, { cash: 0, banks: [{ name: 'Banka', amount: 9500 }], reason: 'Bahşiş çekmeceden', endDay: false });
    await open();
    t = await get(t.id);
    const id = t.payments[0].id;
    fake.queue('DECLINED');
    expect((await back(t, id, 409)).code).toBe('POS_REFUND_FAILED');
    t = await get(t.id);
    expect(t).toMatchObject({ paidTotal: 9000, payments: [{ status: 'SUCCESS', returnable: true }] });
    fake.reset();
    t = (await back(t, id)).ticket;
    expect(fake.calls).toEqual([expect.objectContaining({ op: 'refund', paymentId: id, amount: 9000 })]);
    expect(t).toMatchObject({ paidTotal: 0, remaining: 30000, payments: [{ status: 'RETURNED' }] });
    const s = await k.state();
    const end = await count(s.session.id, { cash: 0, banks: [{ name: 'Banka', amount: -0 }], mobile: 0, reason: 'Kart iadesi', endDay: false });
    expect(end.system).toMatchObject({ card: -9000, cash: 0, refund: 9000 });
    expect(end.paymentBreakdown.rows).toEqual([expect.objectContaining({ kind: 'CARD', refunded: 9000 })]);
  });

  it('bekleyen cihaz iadesinde ödeme alınmaz ve adisyon kapanmaz', async () => {
    await setup('Yanıtsız cihaz', []);
    const { open, pay, count, methods, items, M, fake } = k;
    const first = await open();
    let t = await pay(await k.ticketWith(M(), [[items.kebap, 1]]), methods.card, { mode: 'AMOUNT', amount: 9000 });
    await count(first.id, { banks: [{ name: 'Banka', amount: 9000 }], endDay: false });
    await open();
    t = await get(t.id);
    fake.queue('TIMEOUT');
    expect((await back(t, t.payments[0].id, 409)).code).toBe('POS_REFUND_PENDING');
    t = await get(t.id);
    expect((await pay(t, methods.cash, {}, 409)).code).toBe('POS_REFUND_PENDING');
    expect((await back(t, t.payments[0].id, 409)).code).toBe('POS_REFUND_PENDING');
    expect((await cancel(t, 409)).code).toBe('POS_TICKET_PAID');
  });

  it('kalem payı, bölme ve ödenmez geri alınır; ödenmezde para çıkmaz', async () => {
    await setup('Bölünen masa', []);
    const { open, pay, count, methods, items, M, kit } = k;
    const first = await open();
    let t = await k.ticketWith(M(), [[items.cay, 3]]);
    const line = t.lines[0].id;
    t = await pay(t, methods.cash, { mode: 'ITEMS', lines: [{ lineId: line, quantity: 1 }] });
    t = await pay(t, methods.unpaid, { mode: 'AMOUNT', amount: 1000, reason: 'Personel yemeği' }).catch(async () => {
      const reason = (await M().get('/pos/terminal/ops').expect(200)).body.reasons.UNPAID[0].name;
      return pay(t, methods.unpaid, { mode: 'AMOUNT', amount: 1000, reason });
    });
    await count(first.id, { cash: 2000, endDay: false });
    t = await get(t.id);
    const cash = t.payments.find((p: any) => p.kind === 'CASH'), unpaid = t.payments.find((p: any) => p.kind === 'UNPAID');
    // Ödenmez kasadan para çıkarmaz, açık kasa istemez.
    t = (await back(t, unpaid.id)).ticket;
    expect(await k.rows('SELECT 1 FROM pos_refunds WHERE branch_id = $1')).toEqual([]);
    await open(2000);
    t = (await back(t, cash.id)).ticket;
    expect(t).toMatchObject({ paidTotal: 0, remaining: 6000 });
    expect(t.lines[0]).toMatchObject({ paidQuantity: 0 });
    // Kalem yeniden serbest: iptal edilir, sonra bölünerek ödenir.
    t = (await kit.cmd(M(), t, { type: 'VOID_LINE', lineId: line, quantity: 1, reason: 'Müşteri vazgeçti' })).ticket;
    t = (await kit.cmd(M(), t, { type: 'SET_SPLIT', split: { mode: 'EQUAL', parts: 2 } })).ticket;
    t = await pay(t, methods.cash, { mode: 'SPLIT' });
    expect(t.split).toMatchObject({ paidParts: 1, parts: 2 });
  });

  it('cari harcama geri alınır, kasa gerekmez; sadakat puanı geri gelir', async () => {
    await setup('Veresiye masa', ['FINANCE', 'LOYALTY']);
    const { open, pay, count, items, M, kit, A, db } = k;
    const api = kit.api(A);
    const method = async (kind: string, name: string) => (await api.post('/pos/payment-methods').send({ businessId: A.businessId, kind, name }).expect(201)).body;
    const account = await method('ACCOUNT', 'Cari'), loyalty = await method('LOYALTY', 'Sadakat');
    await api.put('/pos/ops/policy').send({ businessId: A.businessId, serviceChargeType: 'NONE', serviceChargeValue: 0, serviceChargeAuto: false,
      serviceChargeOrderTypes: ['DINE_IN'], allowedDiscountRates: [], onlyDefinedDiscounts: false, accountsEnabled: true }).expect(200);
    const party = (await M().post('/pos/accounts').send({ name: 'Ahmet' }).expect(200)).body;
    await api.patch('/finance/parties/' + party.id).send({ allowNegative: true, creditLimit: 100000 }).expect(200);
    await api.put('/loyalty/program').send({ businessId: A.businessId, type: 'POINTS', name: 'Puan', active: true, earnRateBp: 1000 }).expect(200);
    const member = (await api.post('/loyalty/members').send({ businessId: A.businessId, name: 'Ayşe', phone: '05321112233', consent: true }).expect(201)).body;
    await api.post(`/loyalty/members/${member.id}/adjust`).send({ points: 3000, note: 'açılış' }).expect(201);
    const balance = async () => (await db.query('SELECT balance FROM loyalty_members WHERE id = $1', [member.id])).rows[0].balance;
    const debt = async () => (await M().get('/pos/accounts/pick').query({ q: 'ahmet' }).expect(200)).body.items[0].balance;

    const first = await open();
    let t = await k.ticketWith(M(), [[items.kebap, 1]]);
    t = (await kit.cmd(M(), t, { type: 'SET_CUSTOMER', customer: '05321112233' })).ticket;
    t = await pay(t, account, { mode: 'AMOUNT', amount: 4000, partyId: party.id });
    t = await pay(t, loyalty, { mode: 'AMOUNT', amount: 1000 });
    expect([await debt(), await balance()]).toEqual([-4000, 2000]);
    await count(first.id, { endDay: false });
    t = await get(t.id);
    for (const p of t.payments) t = (await back(t, p.id)).ticket;
    expect(t).toMatchObject({ paidTotal: 0, remaining: 30000 });
    expect([await debt(), await balance()]).toEqual([0, 3000]);
    expect((await cancel(t)).ticket.status).toBe('CANCELLED');
    expect(await k.finish()).toMatchObject({ dayDifference: 0, totalDiff: 0 });
  });

  it('süresi dolan kasa önce o günün sonunu ister; panel aynı iadeyi yapar', async () => {
    await setup('Panel iadesi');
    const { open, pay, count, methods, items, M, kit, A } = k;
    const first = await open();
    let t = await pay(await k.ticketWith(M(), [[items.kebap, 1]]), methods.cash, { mode: 'AMOUNT', amount: 5000 });
    await count(first.id, { cash: 5000, endDay: false });
    await open(5000);
    await M().post(`/pos/tickets/${t.id}/unlock`).expect(200);
    await k.dayBack(); await k.dayBack();
    t = await get(t.id);
    expect(await back(t, t.payments[0].id, 409)).toMatchObject({ code: 'DRAWER_REQUIRED', reason: 'EXPIRED', businessDate: istDay(2) });
    const s = (await k.rows('SELECT id FROM pos_drawer_sessions WHERE branch_id = $1 AND closed_at IS NULL'))[0];
    await count(s.id, { cash: 5000, carryOver: 5000 });
    await open(5000);
    const url = `/pos-admin/tickets/${t.id}`;
    await M().post(`/pos/tickets/${t.id}/unlock`).expect(200);
    const detail = (await kit.api(A).get(url).expect(200)).body;
    expect(detail.panel).toMatchObject({ can: { returnPayment: true } });
    expect(detail.ticket.payments[0].returnable).toBe(true);
    // Eski günün onaylı kasa kapanışı bugünden yapılan iadeye engel değildir.
    expect((await k.db.query(`UPDATE cash_closings c SET status = 'APPROVED' FROM pos_tickets t WHERE t.id = $1 AND c.branch_id = t.branch_id AND c.business_date = t.business_date`, [t.id])).rowCount).toBe(1);
    const done = (await kit.api(A).post(`${url}/payments/${t.payments[0].id}/return`).send({ reason: refundReason }).expect(200)).body.ticket;
    expect(done).toMatchObject({ paidTotal: 0, payments: [{ status: 'RETURNED' }] });
    const events = (await kit.api(A).get(url).expect(200)).body.events;
    expect(events.at(-1)).toMatchObject({ type: 'PAYMENT_RETURN', label: 'Ödeme iade edildi', amount: 5000 });
  });

  it('gece yarısını geçen kasadan yapılan iade raporda o kasanın gününde, panelde adisyonun iadelerinde görünür', async () => {
    await setup('Gece iadesi');
    const { open, pay, count, methods, items, M, kit, A } = k;
    const first = await open();
    let t = await pay(await k.ticketWith(M(), [[items.kebap, 1]]), methods.cash, { mode: 'AMOUNT', amount: 5000 });
    await count(first.id, { cash: 5000, endDay: false });
    const second = await open(5000);
    await k.dayBack();
    t = await get(t.id);
    await back(t, t.payments[0].id);
    expect(await k.rows('SELECT drawer_session_id FROM pos_refunds WHERE branch_id = $1')).toEqual([{ drawer_session_id: second.id }]);
    const report = async (day: string) => (await kit.api(A).get('/pos-admin/reports/refunds').query({ businessId: A.businessId, branchId: A.branchId, from: day, to: day }).expect(200)).body.rows;
    expect(await report(istDay(1))).toEqual([expect.objectContaining({ kind: 'OPEN_RETURN', amount: 5000, businessDate: istDay(1) })]);
    expect(await report(istDay())).toEqual([]);
    const detail = (await kit.api(A).get('/pos-admin/tickets/' + t.id).expect(200)).body;
    expect(detail.refunds).toEqual([expect.objectContaining({ kind: 'OPEN_RETURN', amount: 5000, seq: 1 })]);
  });

  it('açık adisyon iadesi sonradan kesilen fişin iptalini engellemez', async () => {
    await setup('Fişli masa', []);
    const f = await fiscalSetup(k);
    await f.set('OK'); await f.cfg();
    const first = await k.open();
    let t = await k.pay(await k.ticketWith(k.M(), [[k.items.cay, 1]]), k.methods.cash, { mode: 'AMOUNT', amount: 500 });
    await k.count(first.id, { cash: 500, endDay: false });
    await k.open(500);
    t = await get(t.id);
    t = (await back(t, t.payments[0].id)).ticket;
    t = await k.pay(t, k.methods.cash);
    expect((await f.detail(t.id)).documents).toEqual([expect.objectContaining({ kind: 'RECEIPT', amount: 2000 })]);
    await f.act(t.id, 'VOID');
    expect((await f.detail(t.id)).documents[0].status).toBe('VOID');
  });
});
