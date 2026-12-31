/** Üye uygulamasından bahşiş: karttan hesapla birlikte çekilir, adisyonda ayrı yazılır, hesap geri verilirse o da döner. */
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { MobilePosService } from '../src/mobile-app/mobile-pos.service';
import { MobileKit, mobileKit } from './mobil-tekrar-kit';

jest.setTimeout(240_000);

describe('Üye uygulamasından bahşiş', () => {
  let k: MobileKit;
  let m: Awaited<ReturnType<MobileKit['member']>>;
  const settings = (s: object) => k.a.api.put('/pos/settings').send({ businessId: k.a.businessId, settings: s }).expect(200);
  const ON = { mobileTips: true, tipPresets: [5, 10], mobileTipDefault: 10 };
  /** Masada sipariş; `tip` uygulamadan ödemeyle gider. */
  const table = async (tip?: number, quantity = 1) => {
    const o = await k.tableOrder(quantity);
    return { ...o, pay: () => o.link(m, 'APP', tip === undefined ? {} : { tip }) };
  };
  const row = async (id: string) => (await k.rows('SELECT amount, tip, refunded_amount AS refunded, status, posted_at IS NOT NULL AS posted FROM mobile_payments WHERE id = $1', id))[0];
  const out = async (amount: number) => {
    for (let i = 0; i < 60 && k.bank.out !== amount; i++) await new Promise((r) => setTimeout(r, 50));
    return k.bank.out;
  };
  const tips = async (id: string) => (await k.rows('SELECT status, paid_total AS paid, tip_total AS tip FROM pos_tickets WHERE id = $1', id))[0];
  const paid = async (tip: number, quantity = 1) => {
    const o = await table(tip, quantity);
    return { ticketId: o.ticketId, id: (await o.pay().expect(201)).body.payment.id as string };
  };
  const reopen = async (id: string) => expect((await k.cmd(id, { type: 'REOPEN', reason: 'Ürün eklenecek' })).status).toBe(200);
  const pickupQuote = async () => {
    const menu = (await k.http().get(`/mobile-app/pickup/${k.a.branchId}`).set(m.h).expect(200)).body;
    return (await m.post(`/pickup/${k.a.branchId}/quote`, { session: randomUUID(), requestId: randomUUID(), ticketToken: menu.ticketToken, lines: [k.a.line] }).expect(200)).body;
  };

  beforeAll(async () => {
    k = await mobileKit();
    m = await k.member('Bahşiş Bırakan');
  });
  beforeEach(() => k.bank.reset());
  afterAll(async () => { await k?.db.end(); await k?.app.close(); });

  it('ayar kapalıyken önerilmez; gönderilirse para çekilmez, sipariş kalır ve bahşişsiz ödenir', async () => {
    expect(await pickupQuote()).not.toHaveProperty('appTips');
    expect((await (await k.pickup(m, { tip: 500 })).send().expect(400)).body.code).toBe('APP_TIP_OFF');
    const o = await k.tableOrder();
    expect((await o.link(m, 'APP', { tip: 500 }).expect(201)).body).toMatchObject({ payment: null, paymentCode: 'APP_TIP_OFF' });
    expect(k.bank.charges).toBe(0);
    expect((await o.link(m).expect(201)).body.payment).toMatchObject({ status: 'PAID', posted: true });
    expect(k.bank.in).toBe(10_000);
  });

  it('masada bahşiş hesapla birlikte bir kez çekilir, adisyonda ayrı yazılır ve hesap kapanır', async () => {
    await settings(ON);
    const o = await table(1_000);
    const first = (await o.pay().expect(201)).body.payment;
    expect((await o.pay().expect(201)).body.payment.id).toBe(first.id);
    expect([k.bank.charges, k.bank.in]).toEqual([1, 11_000]);
    expect(await row(first.id)).toEqual({ amount: 11_000, tip: 1_000, refunded: 0, status: 'PAID', posted: true });
    expect(await tips(o.ticketId)).toEqual({ status: 'PAID', paid: 10_000, tip: 1_000 });
    expect((await m.me()).payments[0]).toMatchObject({ id: first.id, amount: 11_000, tip: 1_000 });
    const listed = (await k.a.api.get('/mobile-admin/payments').query(k.q).expect(200)).body.items[0];
    expect(listed).toMatchObject({ id: first.id, amount: 11_000, tip: 1_000 });
  });

  it('garson onayı bekleyen siparişte masanın o anki hesabı karttan çekilmez', async () => {
    const first = await k.tableOrder();
    const o = await k.tableOrder(2, first, false);
    expect((await o.link(m, 'APP', { tip: 500 }).expect(201)).body).toMatchObject({ payment: null, paymentCode: 'APP_PAY_AFTER_APPROVAL' });
    expect(k.bank.charges).toBe(0);
    expect((await k.rows('SELECT pay_mode FROM mobile_orders WHERE ticket_id = $1', o.ticketId))[0].pay_mode).toBe('CASHIER');
  });

  it('hesabı aşan bahşiş çekilmez', async () => {
    const o = await table(10_001);
    expect((await o.pay().expect(201)).body).toMatchObject({ payment: null, paymentCode: 'APP_TIP_LIMIT' });
    expect((await (await k.pickup(m, { tip: 10_001 })).send().expect(400)).body.code).toBe('APP_TIP_LIMIT');
    expect((await (await k.pickup(m, { tip: 500, payMode: 'CASHIER' })).send().expect(400)).body.code).toBe('APP_TIP_OFF');
    expect(k.bank.charges).toBe(0);
  });

  it('kasada ödeme silinince hesap ve bahşiş birlikte döner', async () => {
    const p = await paid(1_000);
    await reopen(p.ticketId);
    const [{ id }] = await k.rows(`SELECT ticket_payment_id AS id FROM mobile_payments WHERE id = $1`, p.id);
    expect((await k.cmd(p.ticketId, { type: 'PAYMENT_VOID', paymentId: id, reason: 'Yanlış tutar' })).status).toBe(200);
    expect(await out(11_000)).toBe(11_000);
    expect(await tips(p.ticketId)).toEqual({ status: 'OPEN', paid: 0, tip: 0 });
  });

  it('açık adisyonda kısmi iade bahşişe dokunmaz; hesabın kalanı da iade edilince bahşiş döner', async () => {
    const p = await paid(1_000);
    await reopen(p.ticketId);
    const refund = (amount: number, id = randomUUID()) => k.a.api.post(`/mobile-admin/payments/${p.id}/refunds`).send({ ...k.q, amount, reason: 'Ürün soğuktu', clientRequestId: id });
    const info = async () => (await k.a.api.get(`/mobile-admin/payments/${p.id}/refunds`).query(k.q).expect(200)).body;
    expect(await info()).toMatchObject({ amount: 11_000, remaining: 10_000, tip: 1_000 });
    await refund(4_000).expect(200);
    expect(k.bank.out).toBe(4_000);
    expect(await tips(p.ticketId)).toMatchObject({ paid: 6_000, tip: 1_000 });
    expect(await info()).toMatchObject({ remaining: 6_000, tip: 1_000 });
    expect((await refund(6_500).expect(409)).body.code).toBe('MOBILE_REFUND_EXCEEDS');
    const key = randomUUID();
    await refund(6_000, key).expect(200);
    expect((await refund(6_000, key).expect(200)).body.duplicate).toBe(true);
    expect(k.bank.out).toBe(11_000);
    expect(await row(p.id)).toMatchObject({ refunded: 11_000, status: 'REFUNDED' });
    expect(await tips(p.ticketId)).toMatchObject({ paid: 0, tip: 0 });
  });

  it('değerlendirme satırında o fişin bahşişi yazar; bahşiş yoksa boştur', async () => {
    const rate = async (tip?: number) => {
      const o = await table(tip);
      const { id } = (await o.pay().expect(201)).body;
      await m.post('/ratings', { kind: 'ORDER', refId: id, stars: 5 }).expect(201);
      return id as string;
    };
    const [tipped, plain] = [await rate(700), await rate()];
    const items = (await k.a.api.get('/mobile-admin/ratings').query(k.q).expect(200)).body.items as { refId: string; tip: unknown }[];
    const tipOf = (id: string) => items.find((i) => i.refId === id)?.tip;
    expect(tipOf(tipped)).toEqual({ amount: 700, currency: 'TRY' });
    expect(tipOf(plain)).toBeNull();
  });

  it('kapanmış adisyonun iadesinde personele yazılmış bahşiş kalır', async () => {
    const p = await paid(1_000);
    expect((await k.cmd(p.ticketId, { type: 'REFUND', reason: 'Müşteri iade etti' })).status).toBe(200);
    expect(await out(10_000)).toBe(10_000);
    expect(await row(p.id)).toMatchObject({ refunded: 10_000, status: 'PAID' });
    expect(await tips(p.ticketId)).toMatchObject({ tip: 1_000 });
    const info = (await k.a.api.get(`/mobile-admin/payments/${p.id}/refunds`).query(k.q).expect(200)).body;
    expect(info).toMatchObject({ remaining: 0 });
  });

  it('gel-al: teklifte seçenekler, ödemede hesap ile bahşiş, teslimde adisyona bahşiş; iptalde tamamı döner', async () => {
    expect((await pickupQuote()).appTips).toEqual({ kind: 'PERCENT', options: [{ value: 5, amount: 500 }, { value: 10, amount: 1_000 }], default: 10 });
    const order = async () => {
      const p = await k.pickup(m, { tip: 1_000, seenTotal: 10_000 });
      await p.send().expect(201);
      return (await k.rows('SELECT ticket_id, delivery_id, payment_id FROM mobile_orders WHERE client_op_id = $1', p.requestId))[0];
    };
    const done = await order();
    expect(k.bank.in).toBe(11_000);
    for (const step of ['approve', 'prepared', 'deliver']) await k.a.act(done.delivery_id, step);
    expect(await tips(done.ticket_id)).toEqual({ status: 'PAID', paid: 10_000, tip: 1_000 });
    const back = await order();
    await k.a.act(back.delivery_id, 'reject', { reason: 'Stok yok' });
    await k.a.api.post(`/mobile-admin/payments/${back.payment_id}/close`).send({ ...k.q, action: 'REFUND', reason: 'Sipariş reddedildi' }).expect(200);
    expect(k.bank.out).toBe(11_000);
  });

  it('kasiyer işlenemeyen ödemeyi hesap tutarıyla elle işleyince bağlanır; silinince bahşiş de döner', async () => {
    const post = jest.spyOn(k.app.get(MobilePosService), 'postPayment').mockResolvedValue('RETRY');
    const p = await paid(1_000);
    post.mockRestore();
    await k.rows(`UPDATE mobile_payments SET post_error = 'Adisyona işlenemedi' WHERE id = $1`, p.id);
    const [{ id: methodId }] = await k.rows(`SELECT id FROM pos_payment_methods WHERE business_id = $1 AND kind = 'MOBILE'`, k.a.businessId);
    expect((await k.cmd(p.ticketId, { type: 'PAY', paymentMethodId: methodId, mode: 'AMOUNT', amount: 10_000, externalCardConfirmed: true })).body).toMatchObject({ ticket: { status: 'PAID' } });
    expect(await row(p.id)).toMatchObject({ posted: true });
    await reopen(p.ticketId);
    const [{ id }] = await k.rows(`SELECT ticket_payment_id AS id FROM mobile_payments WHERE id = $1`, p.id);
    expect((await k.cmd(p.ticketId, { type: 'PAYMENT_VOID', paymentId: id, reason: 'Yanlış tutar' })).status).toBe(200);
    expect(await out(11_000)).toBe(11_000);
  });

  it('bahşiş raporu: uygulama bahşişi adisyonun garsonuna yazılır, havuzda uygulama pay almaz', async () => {
    const report = async () => (await k.a.api.get('/pos-admin/reports/tips').query({ branchId: k.a.branchId }).expect(200)).body as { byStaff: { staffName: string; tip: number }[]; totals: { tip: number } };
    const app = (r: { byStaff: { staffName: string }[] }) => r.byStaff.filter((x) => x.staffName === 'Mobil uygulama');
    const before = await report();
    const p = await paid(1_000);
    const [{ waiter }] = await k.rows('SELECT waiter_name AS waiter FROM pos_tickets WHERE id = $1', p.ticketId);
    const of = (r: { byStaff: { staffName: string; tip: number }[] }) => r.byStaff.find((x) => x.staffName === waiter)?.tip ?? 0;
    const after = await report();
    expect(app(after)).toEqual([]);
    expect(of(after) - of(before)).toBe(1_000);
    const rule = (tipDistribution: string) => k.a.api.put('/pos/ops/policy').send({ ...k.q, serviceChargeType: 'NONE', serviceChargeValue: 0, serviceChargeAuto: false, serviceChargeOrderTypes: [], allowedDiscountRates: [], onlyDefinedDiscounts: false, tipDistribution }).expect(200);
    await rule('POOL');
    const pool = await report();
    expect(app(pool)).toEqual([]);
    expect(pool.totals.tip).toBe(after.totals.tip);
    await rule('TAKER');
  });

  it('kasası sayılmış ödemenin iadesinde bahşiş personelde kalır ve bir kez sayılır', async () => {
    const [part, full] = [await paid(1_000), await paid(1_000)];
    const till = (await k.a.t.get('/pos/day-end').expect(200)).body;
    await k.a.t.post(`/pos/drawers/${till.id}/close`).send({ sessionId: till.session.id, cash: 0, banks: [], mobile: 0, carryOver: 0, reason: 'Deneme sayımı', endDay: false }).expect(200);
    // Uygulama ödemesi hiçbir kasaya yazılmaz; gün beklemeden sayılmış olsun diye sayılan kasaya bağlanır.
    await k.rows('SET session_replication_role = replica');
    await k.rows('UPDATE pos_ticket_payments SET drawer_session_id = $1 WHERE ticket_id = ANY($2::uuid[])', till.session.id, [part.ticketId, full.ticketId]);
    await k.rows('SET session_replication_role = DEFAULT');
    const t = k.a.kit.terminal(k.a.terminal.deviceToken, await k.a.kit.login(k.a.terminal.deviceToken, k.a.membershipId, '8642'));
    await t.post(`/pos/drawers/${till.id}/open`).send({ opening: 100_000 }).expect(200);
    const read = async (id: string) => { const b = (await t.get(`/pos/tickets/${id}`).expect(200)).body; return b.ticket ?? b; };
    const run = async (id: string, body: object) => t.post(`/pos/tickets/${id}/commands`).send({ clientOpId: randomUUID(), version: (await read(id)).version, ...body }).expect(200);
    for (const { ticketId } of [part, full]) await run(ticketId, { type: 'REOPEN', reason: 'Ürün eklenecek' });
    const pays = (id: string) => k.rows('SELECT amount, tip, status FROM pos_ticket_payments WHERE ticket_id = $1 ORDER BY created_at', id);
    const refund = (amount: number) => k.a.api.post(`/mobile-admin/payments/${part.id}/refunds`).send({ ...k.q, amount, reason: 'Ürün soğuktu', clientRequestId: randomUUID() }).expect(200);
    const info = async () => (await k.a.api.get(`/mobile-admin/payments/${part.id}/refunds`).query(k.q).expect(200)).body;

    expect(await info()).toMatchObject({ remaining: 10_000, tip: 0 });
    await refund(4_000);
    const sealed = { amount: 10_000, tip: 1_000, status: 'RETURNED' };
    expect(await pays(part.ticketId)).toEqual([sealed, { amount: 6_000, tip: 0, status: 'SUCCESS' }]);
    expect(await info()).toMatchObject({ remaining: 6_000, tip: 0 });
    await refund(6_000);
    expect(k.bank.out).toBe(10_000);
    expect(await row(part.id)).toMatchObject({ refunded: 10_000, status: 'REFUNDED' });

    await k.a.api.post(`/mobile-admin/payments/${full.id}/close`).send({ ...k.q, action: 'REFUND', reason: 'Panelden iade' }).expect(200);
    expect(k.bank.out).toBe(20_000);
    expect(await pays(full.ticketId)).toEqual([sealed]);
    expect(await row(full.id)).toMatchObject({ refunded: 10_000, status: 'REFUNDED' });
  });
});
