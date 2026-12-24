import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { MobileAppService } from '../src/mobile-app/mobile-app.service';
import { MobileClock } from '../src/mobile-app/mobile-clock';
import { MobilePosService } from '../src/mobile-app/mobile-pos.service';
import { MobileKit, mobileKit } from './mobil-tekrar-kit';

jest.setTimeout(240_000);

/** Uygulama ödemesi: ağ nerede koparsa kopsun aynı para bir kez alınır, bir kez geri verilir ve sonuç belli olur. */
describe('Uygulama ödemesi · istek tekrarı', () => {
  let k: MobileKit;
  const statuses = (r: { status: number }[]) => r.map((x) => x.status).sort();
  const old = (table: string, id: string, minutes: number, column = 'created_at') => k.rows(`UPDATE ${table} SET ${column} = ${column} - make_interval(mins => ${minutes}) WHERE id = $1`, id);
  const tick = () => k.app.get(MobileClock).tick();
  const ordersOf = (requestId: string) => k.rows('SELECT id, ticket_id, payment_id FROM mobile_orders WHERE client_op_id = $1', requestId);
  const paymentsOf = (memberId: string) => k.rows('SELECT id, status, amount, refunded_amount, ticket_id FROM mobile_payments WHERE member_id = $1 ORDER BY created_at', memberId);

  beforeAll(async () => { k = await mobileKit(); });
  beforeEach(() => k.bank.reset());
  afterAll(async () => { await k?.db.end(); await k?.app.close(); });

  it('ödeme: aynı istek bir kez tahsil edilir; içerik ya da kişi değişirse reddedilir; eski ekran aynen çalışır', async () => {
    const m = await k.member('Ödeyen Üye');
    const body = { amount: 5000, note: 'Hesap', clientRequestId: randomUUID() };
    k.bank.slow = 300;
    const all = await Promise.all([0, 1, 2, 3].map(() => m.post('/payments', body)));
    expect(statuses(all)).toEqual([201, 201, 201, 201]);
    expect(new Set(all.map((r) => r.body.id))).toEqual(new Set([body.clientRequestId]));
    expect(all.filter((r) => r.body.duplicate)).toHaveLength(3);
    k.bank.slow = 0;
    expect((await m.post('/payments', body).expect(201)).body).toMatchObject({ id: body.clientRequestId, status: 'PAID', duplicate: true });
    expect([k.bank.charges, k.bank.in]).toEqual([1, 5000]);
    const other = await k.member('Başka Ödeyen');
    const foreign = await k.member('Başka Hesap', 0, k.b);
    for (const [who, change] of [[m, { amount: 6000 }], [m, { note: 'Bahşiş' }], [other, {}], [foreign, {}]] as const) {
      expect((await who.post('/payments', { ...body, ...change }).expect(409)).body.code).toBe('REQUEST_ID_REUSED');
    }
    expect(k.bank.charges).toBe(1);
    // Kimliksiz iki istek iki ödemedir.
    const [x, y] = [await m.post('/payments', { amount: 700 }).expect(201), await m.post('/payments', { amount: 700, clientRequestId: null }).expect(201)];
    expect(x.body.id).not.toBe(y.body.id);
    expect(x.body).toEqual({ id: expect.any(String), status: 'PAID', provider: 'FAKE' });
  });

  it('ödeme: banka yanıtı kaybolursa sonuç sorulur, yeniden tahsil edilmez; reddin tekrarı aynı rettir', async () => {
    const m = await k.member('Yanıtsız Üye');
    // Banka hem tahsil etti hem sonucu söylemiyor.
    k.bank.lose = 1;
    k.bank.down = true;
    const body = { amount: 5000, clientRequestId: randomUUID() };
    const lost = (await m.post('/payments', body).expect(409)).body;
    expect(lost).toMatchObject({ code: 'PAYMENT_PENDING', paymentId: body.clientRequestId });
    // Eski ekranın bilmediği durum listeye girmez, ayrı alanda durur.
    const seen = await m.me();
    expect(seen.payments).toEqual([]);
    expect(seen.pendingPayments).toEqual([expect.objectContaining({ id: body.clientRequestId, amount: 5000 })]);
    const panel = (await k.a.api.get('/mobile-admin/payments').query(k.q).expect(200)).body;
    expect(panel.items.map((p: { id: string }) => p.id)).not.toContain(body.clientRequestId);
    expect(panel.pending).toContainEqual(expect.objectContaining({ id: body.clientRequestId, status: 'PENDING' }));
    k.bank.down = false;
    expect((await m.post('/payments', body).expect(201)).body).toMatchObject({ status: 'PAID', duplicate: true });
    expect([k.bank.charges, k.bank.in]).toEqual([1, 5000]);

    k.bank.decline = 1;
    const refused = { amount: 900, clientRequestId: randomUUID() };
    for (let i = 0; i < 2; i++) expect((await m.post('/payments', refused).expect(409)).body).toMatchObject({ code: 'PAYMENT_FAILED', message: 'Banka reddetti.' });
    expect(k.bank.charges).toBe(2);
    // Yeni kimlik yeni denemedir.
    await m.post('/payments', { ...refused, clientRequestId: randomUUID() }).expect(201);
  });

  it('ödeme: üye vazgeçse de saat sonucu bulur; bankaya hiç ulaşmamış ödeme alınmamış sayılır', async () => {
    const m = await k.member('Kapatan Üye');
    k.bank.lose = 1;
    k.bank.down = true;
    const [paid, never] = [randomUUID(), randomUUID()];
    await m.post('/payments', { amount: 5000, clientRequestId: paid }).expect(409);
    await m.post('/payments', { amount: 5000, clientRequestId: never }).expect(201);
    await k.rows(`UPDATE mobile_payments SET status = 'PENDING', provider_ref = NULL WHERE id = $1`, never);
    k.bank.taken.delete(never);
    k.bank.down = false;
    // Yeni istek hâlâ bankada olabilir: saat hemen karar vermez.
    await tick();
    expect((await k.payment(never)).status).toBe('PENDING');
    for (const id of [paid, never]) await old('mobile_payments', id, 5);
    await tick();
    expect([(await k.payment(paid)).status, (await k.payment(never)).status]).toEqual(['PAID', 'FAILED']);
    expect(k.bank.charges).toBe(2);
  });

  it('ödeme: kimlik göndermeyen eski ekran, sonucu beklenen ödemeyi yineleyince ikinci kez tahsil edilmez', async () => {
    const m = await k.member('Eski Ekranlı');
    k.bank.lose = 1;
    k.bank.down = true;
    const body = { amount: 5000, note: 'Hesap' };
    const lost = (await m.post('/payments', body).expect(409)).body;
    expect(lost.code).toBe('PAYMENT_PENDING');
    k.bank.down = false;
    expect((await m.post('/payments', body).expect(201)).body).toMatchObject({ id: lost.paymentId, status: 'PAID', duplicate: true });
    expect([k.bank.charges, k.bank.in]).toEqual([1, 5000]);
    // Sonuç belli olduktan sonraki istek yeni ödemedir.
    await m.post('/payments', body).expect(201);
    expect(k.bank.charges).toBe(2);
  });

  it('ödeme: bankada hâlâ süren tahsilat "alınmadı" sayılmaz; sonuç belli olunca yazılır', async () => {
    const m = await k.member('Süren Ödeme');
    k.bank.lose = 1;
    k.bank.running = true;
    const clientRequestId = randomUUID();
    await m.post('/payments', { amount: 5000, clientRequestId }).expect(409);
    await old('mobile_payments', clientRequestId, 30);
    await tick();
    expect((await k.payment(clientRequestId)).status).toBe('PENDING');
    k.bank.running = false;
    await tick();
    expect((await k.payment(clientRequestId)).status).toBe('PAID');
  });

  it('panel: iade kararı verilirken adisyona işlenen ödeme, adisyondan silinmeden iade edilmez', async () => {
    const m = await k.member('Araya Giren');
    const o = await k.tableOrder();
    const [app, pos] = [k.app.get(MobileAppService), k.app.get(MobilePosService)];
    const post = jest.spyOn(pos, 'postPayment').mockResolvedValue('RETRY');
    const id = (await o.link(m).expect(201)).body.payment.id as string;
    post.mockRestore();
    // Saat, panelin iki adımı arasında ödemeyi adisyona işler.
    const close = app.closePayment.bind(app);
    const between = jest.spyOn(app, 'closePayment').mockImplementationOnce(async (...args) => {
      expect(await pos.postPayment(k.a.accountId, id)).toBe('POSTED');
      return close(...args);
    });
    const res = await k.a.api.post(`/mobile-admin/payments/${id}/close`).send({ ...k.q, action: 'REFUND', reason: 'Vazgeçti' });
    between.mockRestore();
    expect([res.status, k.bank.out]).toEqual([409, 0]);
    expect(await k.payment(id)).toMatchObject({ status: 'PAID', refunded_amount: 0 });
    expect(await k.ticket(o.ticketId)).toMatchObject({ status: 'PAID', paidTotal: 10_000 });
  });

  it('gel-al: aynı sipariş aynı anda ya da yanıt kaybolduktan sonra yinelenirse tek sipariş ve tek tahsilat olur', async () => {
    const m = await k.member('Gelal Ödeyen');
    const p = await k.pickup(m);
    k.bank.slow = 300;
    const all = await Promise.all([0, 1, 2].map(() => p.send()));
    expect(statuses(all)).toEqual([201, 201, 201]);
    expect(new Set(all.map((r) => r.body.id)).size).toBe(1);
    expect([k.bank.in, k.bank.out]).toEqual([10_000, 0]);
    expect(await ordersOf(p.requestId)).toHaveLength(1);

    k.bank.reset();
    k.bank.lose = 1;
    k.bank.down = true;
    const q = await k.pickup(m);
    expect((await q.send().expect(409)).body.code).toBe('PAYMENT_PENDING');
    k.bank.down = false;
    await q.send().expect(201);
    expect([k.bank.charges, k.bank.in, k.bank.out]).toEqual([1, 10_000, 0]);

    // Reddedilen karttan sonra aynı sipariş (ekran kimliği değiştirmez) yeniden ödenebilir.
    k.bank.reset();
    k.bank.decline = 1;
    const r = await k.pickup(m);
    expect((await r.send().expect(409)).body.code).toBe('PAYMENT_FAILED');
    await r.send().expect(201);
    expect([k.bank.in, k.bank.out]).toEqual([10_000, 0]);
    const cash = await k.pickup(m, { payMode: 'CASHIER' });
    expect(statuses(await Promise.all([0, 1, 2].map(() => cash.send())))).toEqual([201, 201, 201]);
    expect(await ordersOf(cash.requestId)).toHaveLength(1);
  });

  it('gel-al: sipariş açılamazsa para bir kez iade edilir; sunucu arada kapanırsa saat iade eder', async () => {
    const m = await k.member('Açılamayan Üye');
    const p = await k.pickup(m);
    // Banka tahsil ederken fiyat değişti: sipariş açılamaz.
    k.bank.slow = 600;
    const sending = p.send().then((r) => r);
    await new Promise((r) => setTimeout(r, 300));
    await k.rows('UPDATE pos_menu_items SET price = 12000 WHERE id = $1', k.a.item);
    k.bank.loseRefund = 1;
    expect((await sending).status).toBe(409);
    k.bank.slow = 0;
    await k.rows('UPDATE pos_menu_items SET price = 10000 WHERE id = $1', k.a.item);
    const [row] = await paymentsOf(m.id);
    expect(await k.refunds(row.id)).toEqual([expect.objectContaining({ status: 'PENDING', amount: 10_000 })]);
    await k.rows(`UPDATE mobile_payment_refunds SET attempted_at = attempted_at - interval '5 minutes' WHERE payment_id = $1`, row.id);
    await tick();
    expect((await k.payment(row.id)).status).toBe('CANCELLED');
    expect([k.bank.in, k.bank.out]).toEqual([10_000, 10_000]);

    // Tahsilattan sonra sunucu kapandı: siparişsiz ödeme.
    k.bank.reset();
    const orphan = randomUUID();
    await k.rows(`INSERT INTO mobile_payments (id, account_id, business_id, member_id, amount, provider, provider_ref, status, request_id, created_at)
      VALUES ($1, $2, $3, $4, 10000, 'FAKE', 'banka-x', 'PAID', $5, now() AT TIME ZONE 'UTC')`, orphan, k.a.accountId, k.a.businessId, m.id, randomUUID());
    await tick();
    expect((await k.payment(orphan)).status).toBe('PAID');
    await old('mobile_payments', orphan, 20);
    await tick();
    await tick();
    expect((await k.payment(orphan)).status).toBe('CANCELLED');
    expect(k.bank.out).toBe(10_000);
  });

  it('masa siparişi: yinelenen istek aynı ödemeyi döndürür; yanıt kaybolursa saat adisyona bir kez işler', async () => {
    const m = await k.member('Masada Ödeyen');
    const o = await k.tableOrder();
    k.bank.slow = 300;
    const all = await Promise.all([0, 1, 2].map(() => o.link(m)));
    expect(statuses(all)).toEqual([201, 201, 201]);
    expect(new Set(all.map((r) => r.body.payment?.id)).size).toBe(1);
    k.bank.slow = 0;
    expect((await o.link(m).expect(201)).body.payment).toMatchObject({ status: 'PAID', posted: true });
    expect(k.bank.in).toBe(10_000);
    expect(await k.ticket(o.ticketId)).toMatchObject({ status: 'PAID', paidTotal: 10_000 });

    k.bank.reset();
    k.bank.lose = 1;
    k.bank.down = true;
    const o2 = await k.tableOrder();
    expect((await o2.link(m).expect(201)).body).toMatchObject({ payment: null, paymentCode: 'PAYMENT_PENDING' });
    k.bank.down = false;
    const id = (await k.rows('SELECT payment_id FROM mobile_orders WHERE ticket_id = $1', o2.ticketId))[0].payment_id;
    await old('mobile_payments', id, 5);
    await tick();
    expect(await k.ticket(o2.ticketId)).toMatchObject({ status: 'PAID', paidTotal: 10_000 });
    expect((await o2.link(m).expect(201)).body.payment).toMatchObject({ id, posted: true });
    expect([k.bank.charges, k.bank.in]).toEqual([1, 10_000]);

    // Ret sonrası aynı sipariş yeniden ödenebilir.
    k.bank.reset();
    k.bank.decline = 1;
    const o3 = await k.tableOrder();
    expect((await o3.link(m).expect(201)).body).toMatchObject({ payment: null, paymentError: 'Banka reddetti.' });
    expect((await o3.link(m).expect(201)).body.payment).toMatchObject({ status: 'PAID', posted: true });
    expect(k.bank.in).toBe(10_000);
  });

  it('aynı masada iki üye aynı anda öderse hesap iki kez alınmaz', async () => {
    const [x, y] = [await k.member('Masa Arkadaşı Bir'), await k.member('Masa Arkadaşı İki')];
    const one = await k.tableOrder();
    const two = await k.tableOrder(1, one);
    expect(two.ticketId).toBe(one.ticketId);
    k.bank.slow = 300;
    const both = await Promise.all([one.link(x), two.link(y)]);
    expect(statuses(both)).toEqual([201, 201]);
    expect(k.bank.in - k.bank.out).toBe(20_000);
    expect(await k.ticket(one.ticketId)).toMatchObject({ status: 'PAID', paidTotal: 20_000 });
  });

  it('panel: aynı ödeme aynı anda iki kez kapatılırsa ya da iade yanıtı kaybolursa para bir kez geri verilir', async () => {
    const m = await k.member('İadeli Üye');
    const pay = async (amount = 5000) => (await m.post('/payments', { amount }).expect(201)).body.id as string;
    const close = (id: string, extra: object = {}) => k.a.api.post(`/mobile-admin/payments/${id}/close`).send({ ...k.q, action: 'REFUND', reason: 'Müşteri istedi', ...extra });
    const part = (id: string, extra: object = {}) => k.a.api.post(`/mobile-admin/payments/${id}/refunds`).send({ ...k.q, amount: 2000, reason: 'Eksik ürün', ...extra });
    const first = await pay();
    k.bank.slow = 200;
    expect(statuses(await Promise.all([0, 1, 2].map(() => close(first))))).toEqual([200, 409, 409]);
    expect(k.bank.out).toBe(5000);
    expect((await k.payment(first)).status).toBe('REFUNDED');

    // Kısmi iade kimlikle yinelenir.
    k.bank.reset();
    const second = await pay();
    const clientRequestId = randomUUID();
    const done = (await part(second, { clientRequestId }).expect(200)).body;
    expect(done).toMatchObject({ refund: { amount: 2000, status: 'DONE' }, payment: { refundedAmount: 2000 } });
    expect((await part(second, { clientRequestId }).expect(200)).body).toMatchObject({ refund: { id: done.refund.id }, payment: { refundedAmount: 2000 }, duplicate: true });
    expect((await part(second, { clientRequestId, amount: 1000 }).expect(409)).body.code).toBe('REQUEST_ID_REUSED');
    expect((await close(second, { clientRequestId }).expect(409)).body.code).toBe('REQUEST_ID_REUSED');
    expect(k.bank.out).toBe(2000);

    // Banka iadeyi yaptı ama yanıt gelmedi: tutar ayrılmış kalır, aynı kimlikle yeniden sorulur.
    k.bank.loseRefund = 1;
    const closing = randomUUID();
    const hung = (await close(second, { clientRequestId: closing }).expect(200)).body;
    expect(hung).toMatchObject({ status: 'PAID', refundedAmount: 5000, refundPending: true });
    await close(second).expect(409);
    await part(second).expect(409);
    await tick();
    await k.rows(`UPDATE mobile_payment_refunds SET attempted_at = attempted_at - interval '5 minutes' WHERE client_request_id = $1`, closing);
    await tick();
    expect(await k.payment(second)).toMatchObject({ status: 'REFUNDED', refunded_amount: 5000 });
    expect(k.bank.out).toBe(5000);
    expect((await close(second, { clientRequestId: closing }).expect(200)).body).toMatchObject({ status: 'REFUNDED', duplicate: true });

    // Kesin ret: hiçbir şey ayrılmış kalmaz, yeniden denenebilir.
    k.bank.reset();
    const third = await pay();
    k.bank.declineRefund = 1;
    const declined = randomUUID();
    expect((await part(third, { clientRequestId: declined }).expect(409)).body).toMatchObject({ code: 'REFUND_FAILED', message: 'Banka iadeyi reddetti.' });
    expect((await part(third, { clientRequestId: declined }).expect(409)).body.code).toBe('REFUND_FAILED');
    expect(await k.payment(third)).toMatchObject({ status: 'PAID', refunded_amount: 0, refund_lock_at: null });
    expect((await k.a.api.get(`/mobile-admin/payments/${third}/refunds`).query(k.q).expect(200)).body).toMatchObject({ remaining: 5000, refunds: [], acceptsRequestId: true });
    await part(third).expect(200);
    expect(k.bank.out).toBe(2000);
  });

  it('banka yavaşken bağlantı havuzu tükenmez: ödeme beklerken başka istekler yanıt alır', async () => {
    const m = await k.member('Yavaş Banka');
    k.bank.slow = 2500;
    const slow = Array.from({ length: 30 }, (_, i) => m.post('/payments', { amount: 500 + i }).then((r) => r.status));
    await new Promise((r) => setTimeout(r, 1200));
    const started = Date.now();
    await m.me();
    expect(Date.now() - started).toBeLessThan(1000);
    expect(new Set(await Promise.all(slow))).toEqual(new Set([201]));
  });
});
