/**
 * POS-5: ödeme motoru uçtan uca — nakit kısmi ödeme ve para üstü kaydı,
 * kart (sahte terminal), yemek kartı sağlayıcısı, mobil, FULL/AMOUNT/ITEMS
 * biçimleri, bahşiş, fazla ödeme, indirimli + servisli adisyonda tek
 * dokunuş, ödenmiş kalem koruması, ödemeli adisyonda iptal/birleştirme,
 * "otomatik kapat" kapalıyken CLOSE, "kaydetmeden ödeme yok", cihaz
 * doğrulamasını atlama reddi, yetki, satış kaydına yansıma ve 38. aşamanın
 * "tutar hatalı" listesi. Gerçek PostgreSQL ve kısıtlı uygulama rolüyle.
 */
import { signup } from './helpers';
import { pos5Setup, istDay, Pos5 } from './pos5-kit';

jest.setTimeout(120_000);

describe('POS-5 ödeme', () => {
  let k: Pos5;
  const cmd = (...a: Parameters<Pos5['kit']['cmd']>) => k.kit.cmd(...a);
  const pays = async (saleId: string) => (await k.db.query(`SELECT method, label, amount, bank_name, card_last4, origin FROM sale_payments WHERE sale_id = $1 ORDER BY amount DESC`, [saleId])).rows;
  const voids = async (saleId: string) => (await k.db.query(`SELECT method, label, amount, state, removed_by_name FROM sale_void_payments WHERE sale_id = $1 ORDER BY amount DESC`, [saleId])).rows;

  beforeAll(async () => {
    k = await pos5Setup('Ödemeli Lokanta', ['POS_HUB']);
  });
  afterAll(async () => k?.close());
  beforeEach(() => k.fake.reset());

  it('nakit kısmi ödeme: alınan ve para üstü kaydedilir; eksik nakit kısmi ödemedir; kart kalanı kapatır (banka künyesi)', async () => {
    let t = await k.ticketWith(k.W(), [[k.items.kebap, 1], [k.items.cay, 2]]);
    expect(t).toMatchObject({ total: 34_000, remaining: 34_000, pendingTotal: 0, canClose: false, split: null });
    let r = await cmd(k.W(), t, { type: 'PAY', paymentMethodId: k.methods.cash.id, mode: 'AMOUNT', amount: 10_000, tendered: 20_000 });
    t = r.ticket;
    expect(t).toMatchObject({ status: 'OPEN', paidTotal: 10_000, remaining: 24_000, changeGiven: 10_000 });
    expect(t.payments[0]).toMatchObject({ kind: 'CASH', amount: 10_000, tendered: 20_000, change: 10_000, status: 'SUCCESS', mode: 'AMOUNT', source: 'MANUAL', takenByName: 'Ali Kasa' });
    // Kalanın tamamı istenip 20.000 alındı: 20.000'lik kısmi ödeme, para üstü yok.
    t = (await cmd(k.W(), t, { type: 'PAY', paymentMethodId: k.methods.cash.id, mode: 'FULL', tendered: 20_000 })).ticket;
    expect(t).toMatchObject({ status: 'OPEN', paidTotal: 30_000, remaining: 4_000 });
    expect(t.payments[1]).toMatchObject({ amount: 20_000, tendered: 20_000, change: 0, mode: 'FULL' });
    // Kart: sahte terminal onaylar, adisyon kapanır.
    r = await cmd(k.W(), t, { type: 'PAY', paymentMethodId: k.methods.card.id, mode: 'FULL' });
    expect(r.terminal).toEqual([expect.objectContaining({ outcome: 'APPROVED' })]);
    t = r.ticket;
    expect(t).toMatchObject({ status: 'PAID', paidTotal: 34_000, remaining: 0, closedByName: 'Ali Kasa' });
    expect(t.payments[2]).toMatchObject({ kind: 'CARD', amount: 4_000, status: 'SUCCESS', source: 'TERMINAL', bankName: 'Sahte Banka', cardLast4: '4242' });
    expect(t.payments[2].authCode).toMatch(/^\d{6}$/);
    expect(k.fake.calls).toEqual([expect.objectContaining({ op: 'charge', amount: 4_000 })]);
    const sale = await k.saleOf(t.id);
    expect(sale).toMatchObject({ status: 'COMPLETED', total: 34_000 });
    expect(await pays(sale.id)).toEqual([
      expect.objectContaining({ method: 'CASH', amount: 20_000, origin: 'Satış ekranı' }),
      expect.objectContaining({ method: 'CASH', amount: 10_000 }),
      expect.objectContaining({ method: 'CARD', amount: 4_000, bank_name: 'Sahte Banka', card_last4: '4242', origin: 'Satış ekranı · POS cihazı' }),
    ]);
  });

  it('ödeme hareketleri bankaya göre süzülür; seçenekler dönemin bankalarıdır, dosya da süzgece uyar', async () => {
    const charge = k.fake.charge.bind(k.fake);
    const spy = jest.spyOn(k.fake, 'charge').mockImplementationOnce(async (req) => ({ ...(await charge(req)), bankName: 'Örnek Bank' }));
    for (let i = 0; i < 2; i++) {
      const t = await k.ticketWith(k.W(), [[k.items.tatli, 1]]);
      expect((await cmd(k.W(), t, { type: 'PAY', paymentMethodId: k.methods.card.id, mode: 'FULL' })).ticket.status).toBe('PAID');
    }
    spy.mockRestore();
    const report = (q: Record<string, string>) => k.kit.api(k.A).get('/pos-admin/reports/payments').query(q).expect(200);
    const all = (await report({})).body;
    expect(all.options.banks).toEqual(expect.arrayContaining(['Sahte Banka', 'Örnek Bank']));
    const one = (await report({ bank: 'Örnek Bank' })).body;
    expect(one.count).toBe(1);
    expect(one.rows).toEqual([expect.objectContaining({ bankName: 'Örnek Bank', amount: 10_000, status: 'SUCCESS' })]);
    expect(one.totals.SUCCESS).toMatchObject({ count: 1, amount: 10_000 });
    const other = (await report({ bank: 'Sahte Banka' })).body;
    expect(other.count).toBe(all.rows.filter((r: any) => r.bankName === 'Sahte Banka').length);
    expect(other.count).toBeGreaterThan(0);
    expect((await report({ bank: 'Olmayan Banka' })).body.count).toBe(0);
    const csv = (await report({ bank: 'Örnek Bank', format: 'csv' })).text.trim().split('\r\n');
    expect(csv).toHaveLength(2);
    expect(csv[1]).toContain('Örnek Bank');
  });

  it('aynı yöntemle iki kısmi ödeme ve silinen ödemeden sonra aynı yöntemle yeniden ödeme satış kaydına yazılır', async () => {
    let t = await k.ticketWith(k.M(), [[k.items.kebap, 1]]);
    t = (await cmd(k.M(), t, { type: 'PAY', paymentMethodId: k.methods.cash.id, mode: 'AMOUNT', amount: 10_000 })).ticket;
    t = (await cmd(k.M(), t, { type: 'PAY', paymentMethodId: k.methods.cash.id, mode: 'AMOUNT', amount: 5_000 })).ticket;
    t = (await cmd(k.M(), t, { type: 'PAYMENT_VOID', paymentId: t.payments[1].id, reason: 'Yanlış tutar' })).ticket;
    t = (await cmd(k.M(), t, { type: 'PAY', paymentMethodId: k.methods.cash.id, mode: 'AMOUNT', amount: 5_000 })).ticket;
    t = (await cmd(k.M(), t, { type: 'PAY', paymentMethodId: k.methods.cash.id })).ticket;
    expect(t).toMatchObject({ status: 'PAID', paidTotal: 30_000 });
    const sale = await k.saleOf(t.id);
    expect((await pays(sale.id)).map((p: any) => [p.method, p.amount])).toEqual([['CASH', 15_000], ['CASH', 10_000], ['CASH', 5_000]]);
    expect(await voids(sale.id)).toEqual([expect.objectContaining({ method: 'CASH', amount: 5_000, state: 'REMOVED' })]);
  });

  it('yemek kartı sağlayıcısı ve mobil ödeme; satış paketi yöntem bayraklarını verir', async () => {
    const pkg = (await k.W().get('/pos/menu/terminal').expect(200)).body;
    expect(pkg.paymentMethods.find((m: any) => m.name === 'Multinet')).toMatchObject({ kind: 'MEAL_CARD', provider: 'MULTINET', terminal: false, allowTip: false, loyaltyAllowed: true });
    expect(pkg.paymentMethods.find((m: any) => m.name === 'Kredi kartı')).toMatchObject({ terminal: true, allowTip: true, fastPayment: true, shortcutKey: 'F9' });
    expect(pkg.paymentMethods.find((m: any) => m.name === 'Ödenmez')).toMatchObject({ kind: 'UNPAID', permission: 'POS_UNPAID' });
    let t = await k.ticketWith(k.W(), [[k.items.kebap, 1], [k.items.tatli, 1]]);
    expect((await cmd(k.W(), t, { type: 'PAY', paymentMethodId: k.methods.meal.id, mode: 'AMOUNT', amount: 25_000 }, 409)).code).toBe('EXTERNAL_CARD_CONFIRM_REQUIRED');
    t = (await cmd(k.W(), t, { type: 'PAY', paymentMethodId: k.methods.meal.id, externalCardConfirmed: true, mode: 'AMOUNT', amount: 25_000 })).ticket;
    expect(t.payments[0]).toMatchObject({ kind: 'MEAL_CARD', name: 'Multinet', provider: 'MULTINET', source: 'MANUAL', amount: 25_000 });
    const r = await cmd(k.W(), t, { type: 'PAY', paymentMethodId: k.methods.mobile.id });
    expect(r.ticket.status).toBe('PAID');
    expect(r.ticket.payments[1]).toMatchObject({ kind: 'MOBILE', source: 'TERMINAL', status: 'SUCCESS', amount: 15_000 });
    expect(k.fake.calls[0]).toMatchObject({ op: 'charge', amount: 15_000 });
    // Kısayol işletmede tekil.
    const dup = await k.kit.api(k.A).patch(`/pos/payment-methods/${k.methods.meal.id}`).send({ shortcutKey: 'F9' }).expect(400);
    expect(dup.body.code).toBe('POS_SHORTCUT_TAKEN');
  });

  it('panel: ödeme yöntemleri sürükle-bırakla sıralanır; başka işletmenin kimliği 400', async () => {
    const api = k.kit.api(k.A);
    const before = (await api.get('/pos/payment-methods').query({ businessId: k.A.businessId }).expect(200)).body.methods.filter((m: any) => !m.archived);
    const ids = before.map((m: any) => m.id).reverse();
    const after = (await api.put('/pos/payment-methods/order').send({ businessId: k.A.businessId, ids: ids.slice(0, 2) }).expect(200)).body.methods;
    expect(after.slice(0, 2).map((m: any) => m.id)).toEqual(ids.slice(0, 2));
    expect(after.map((m: any) => m.sortOrder)).toEqual(after.map((_: any, i: number) => i));
    const B = await signup(k.app, 'Başka İşletme');
    await k.kit.api(B, B).put('/modules/POS').send({ enabled: true }).expect(200);
    const foreign = (await k.kit.api(B, B).get('/pos/payment-methods').query({ businessId: B.businessId }).expect(200)).body.methods[0].id;
    const res = await api.put('/pos/payment-methods/order').send({ businessId: k.A.businessId, ids: [foreign] }).expect(400);
    expect(res.body.code).toBe('POS_PAYMENT_METHOD_INVALID');
    const t = await k.ticketWith(k.M(), [[k.items.cay, 1]]);
    const failed = await cmd(k.M(), t, { type: 'PAY', paymentMethodId: foreign, mode: 'FULL' }, 400);
    expect(failed.code).toBe('POS_PAYMENT_METHOD_INVALID');
    expect(k.fake.calls).toHaveLength(0);
    expect((await k.M().get(`/pos/tickets/${t.id}`).expect(200)).body).toMatchObject({ version: t.version, payments: [] });
  });

  it('kalem bazlı (ITEMS) ödeme ödenen adedi işaretler; ödenmiş kalem korunur (409 LINE_PAID); fazla ödeme 422', async () => {
    let t = await k.ticketWith(k.W(), [[k.items.kebap, 1], [k.items.cay, 3]]);
    const cay = t.lines.find((l: any) => l.menuItemId === k.items.cay);
    t = (await cmd(k.W(), t, { type: 'PAY', paymentMethodId: k.methods.cash.id, mode: 'ITEMS', lines: [{ lineId: cay.id, quantity: 2 }] })).ticket;
    const paidCay = t.lines.find((l: any) => l.id === cay.id);
    expect(paidCay).toMatchObject({ paidQuantity: 2, paidAmount: 4_000, unpaidNet: 2_000 });
    expect(t.payments[0]).toMatchObject({ mode: 'ITEMS', amount: 4_000, lineShares: [{ lineId: cay.id, quantity: 2, amount: 4_000 }] });
    expect(t.remaining).toBe(32_000);
    // Ödenmiş adedi aşan işlem 409; ödenmemiş adet iptal edilebilir.
    expect((await cmd(k.M(), (await k.M().post(`/pos/tickets/${t.id}/lock`).send({ takeover: true }).expect(200)).body.ticket, { type: 'VOID_LINE', lineId: cay.id, reason: 'Yanlış giriş' }, 409)).code).toBe('LINE_PAID');
    let m = (await k.M().get(`/pos/tickets/${t.id}`).expect(200)).body;
    // İkinci kalemin fiyatı aynı olsa da kısmen ödendiği için ilk kalem de değişmez.
    const first = m.lines.find((l: any) => l.menuItemId === k.items.kebap);
    const change = await cmd(k.M(), m, { type: 'PRICE_OVERRIDE', lineIds: [first.id, cay.id], unitPrice: paidCay.unitPrice, reason: 'Fiyat hatalı' }, 409);
    expect(change).toMatchObject({ code: 'LINE_PAID', lineId: cay.id });
    const current = (await k.M().get(`/pos/tickets/${t.id}`).expect(200)).body;
    expect(current.version).toBe(m.version);
    expect(current.lines.find((l: any) => l.id === first.id).unitPrice).toBe(first.unitPrice);
    expect((await cmd(k.M(), m, { type: 'TREAT', lineId: cay.id, reason: 'İşletme ikramı' }, 409)).code).toBe('LINE_PAID');
    expect((await cmd(k.M(), m, { type: 'PAY', paymentMethodId: k.methods.cash.id, mode: 'ITEMS', lines: [{ lineId: cay.id, quantity: 2 }] }, 409)).code).toBe('LINE_PAID');
    m = (await cmd(k.M(), m, { type: 'VOID_LINE', lineId: cay.id, quantity: 1, reason: 'Yanlış giriş' })).ticket;
    expect(m.lines.find((l: any) => l.id === cay.id)).toMatchObject({ quantity: 2, paidQuantity: 2, unpaidNet: 0 });
    expect(m.total).toBe(34_000);
    // Fazla ödeme.
    const over = await cmd(k.M(), m, { type: 'PAY', paymentMethodId: k.methods.cash.id, mode: 'AMOUNT', amount: 30_001 }, 422);
    expect(over).toMatchObject({ code: 'PAYMENT_EXCEEDS_REMAINING', remaining: 30_000 });
    // Biçim verilmeden kalan dışında tutar (POS-1 uyumu) 400.
    expect((await cmd(k.M(), m, { type: 'PAY', paymentMethodId: k.methods.cash.id, amount: 100 }, 400)).code).toBe('POS_PAYMENT_AMOUNT');
    m = (await cmd(k.M(), m, { type: 'PAY', paymentMethodId: k.methods.cash.id, mode: 'AMOUNT', amount: 30_000 })).ticket;
    expect(m).toMatchObject({ status: 'PAID', paidTotal: 34_000 });
  });

  it('bahşiş: yöntem izin verirse; adisyon toplamına sayılmaz, satış kaydında tipTotal; kartta tutar + bahşiş çekilir', async () => {
    let t = await k.ticketWith(k.W(), [[k.items.tatli, 1]]);
    expect((await cmd(k.W(), t, { type: 'PAY', paymentMethodId: k.methods.meal.id, tip: 500 }, 400)).code).toBe('POS_TIP_NOT_ALLOWED');
    t = (await cmd(k.W(), t, { type: 'PAY', paymentMethodId: k.methods.card.id, tip: 1_500 })).ticket;
    expect(t).toMatchObject({ status: 'PAID', paidTotal: 10_000, tipTotal: 1_500, total: 10_000 });
    expect(t.payments[0]).toMatchObject({ amount: 10_000, tip: 1_500 });
    expect(k.fake.calls[0].amount).toBe(11_500);
    const sale = await k.saleOf(t.id);
    expect(sale).toMatchObject({ total: 10_000, tip_total: 1_500 });
    // Nakitte bahşiş alınandan düşer.
    let u = await k.ticketWith(k.W(), [[k.items.cay, 1]]);
    u = (await cmd(k.W(), u, { type: 'PAY', paymentMethodId: k.methods.cash.id, tip: 500, tendered: 5_000 })).ticket;
    expect(u.payments[0]).toMatchObject({ amount: 2_000, tip: 500, tendered: 5_000, change: 2_500 });
    // Ayar kapalıysa bahşiş alınmaz.
    await k.putSettings({ tipsEnabled: false });
    const v = await k.ticketWith(k.W(), [[k.items.cay, 1]]);
    expect((await cmd(k.W(), v, { type: 'PAY', paymentMethodId: k.methods.card.id, tip: 100 }, 400)).code).toBe('POS_TIP_DISABLED');
    await k.putSettings({ tipsEnabled: null });
  });

  it('tek dokunuş (FULL): indirimli ve servis ücretli adisyon kısmi sayılmaz, tek ödemeyle kapanır', async () => {
    await k.kit.api(k.A).put('/pos/ops/policy').send({ businessId: k.A.businessId, serviceChargeType: 'PERCENT', serviceChargeValue: 1000, serviceChargeAuto: false, serviceChargeOrderTypes: ['DINE_IN'], allowedDiscountRates: [], onlyDefinedDiscounts: false }).expect(200);
    let t = await k.ticketWith(k.M(), [[k.items.kebap, 1], [k.items.cay, 3]]);
    t = (await k.M().post(`/pos/tickets/${t.id}/lock`).send({}).expect(200)).body.ticket;
    t = (await cmd(k.M(), t, { type: 'DISCOUNT', discountType: 'PERCENT', discountValue: 1500, reason: 'Sadık müşteri' })).ticket;
    t = (await cmd(k.M(), t, { type: 'SERVICE_CHARGE', serviceCharge: 'APPLY' })).ticket;
    // 36.000 − %15 = 30.600; servis %10 = 3.060 → 33.660.
    expect(t.total).toBe(33_660);
    const r = await cmd(k.M(), t, { type: 'PAY', paymentMethodId: k.methods.card.id, mode: 'FULL' });
    expect(r.ticket).toMatchObject({ status: 'PAID', paidTotal: 33_660, remaining: 0 });
    expect(r.ticket.payments).toHaveLength(1);
    expect(r.ticket.payments[0].lineShares).toBeNull();
    const ev = (await k.db.query(`SELECT payload FROM pos_ticket_events WHERE ticket_id = $1 AND type = 'PAY'`, [t.id])).rows[0].payload;
    expect(ev).toMatchObject({ mode: 'FULL', amount: 33_660, partial: false });
    await k.kit.api(k.A).put('/pos/ops/policy').send({ businessId: k.A.businessId, serviceChargeType: 'NONE', serviceChargeValue: 0, serviceChargeAuto: false, serviceChargeOrderTypes: ['DINE_IN'], allowedDiscountRates: [], onlyDefinedDiscounts: false }).expect(200);
  });

  it('kupon ve tavanlı indirim bölmede donar, ödenmiş kalem toplu fiyat değişikliğine girmez, iade net paydan düşer', async () => {
    const api = k.kit.api(k.A);
    const businessId = k.A.businessId;
    const coupon = (await api.post('/pos/ops/promotions').send({
      businessId, name: 'Deneme kuponu', effectType: 'PERCENT', effectValue: 1000, scope: 'TICKET', applyMode: 'COUPON', couponCode: 'BOL10',
    }).expect(201)).body;
    const discount = (await api.post('/pos/ops/discounts').send({
      businessId, name: 'Deneme tavanı', type: 'PERCENT', value: 5000, maxAmount: 1001, scope: 'TICKET',
    }).expect(201)).body;
    let t = await k.ticketWith(k.M(), [[k.items.tatli, 3]]);
    t = (await cmd(k.M(), t, { type: 'APPLY_PROMOTION', couponCode: 'BOL10' })).ticket;
    t = (await cmd(k.M(), t, { type: 'DISCOUNT', discountId: discount.id })).ticket;
    expect(t).toMatchObject({ total: 25999, promoTotal: 3000, discountTotal: 1001, selectedPromotionIds: [coupon.id] });
    const lineId = t.lines[0].id;
    t = (await cmd(k.M(), t, { type: 'PAY', mode: 'ITEMS', lines: [{ lineId, quantity: 2 }], paymentMethodId: k.methods.cash.id, tip: 101 })).ticket;
    expect(t).toMatchObject({ paidTotal: 17333, remaining: 8666, tipTotal: 101 });
    // Aynı kayıtta ödeme, kupon, indirim tavanı ve mutfak alanları okunabilmeli.
    const saved = await k.db.query(`
      SELECT t.selected_promo_ids, t.discount_max_amount, t.tip_total, t.bill_printed_at,
             l.paid_amount, l.discount_max_amount AS line_cap, l.course, p.qr_payload
      FROM pos_tickets t
      JOIN pos_ticket_lines l ON l.account_id = t.account_id AND l.ticket_id = t.id
      JOIN pos_ticket_payments p ON p.account_id = t.account_id AND p.ticket_id = t.id
      WHERE t.account_id = $1 AND t.id = $2 AND l.id = $3
    `, [k.A.accountId, t.id, lineId]);
    expect(saved.rows).toEqual([expect.objectContaining({
      selected_promo_ids: [coupon.id], discount_max_amount: 1001, tip_total: 101, paid_amount: 17333, line_cap: null, qr_payload: null,
    })]);
    expect((await cmd(k.M(), t, { type: 'REMOVE_PROMOTION', promotionId: coupon.id }, 409)).code).toBe('POS_TICKET_PAID');
    expect((await cmd(k.M(), t, { type: 'PRICE_OVERRIDE', lineIds: [lineId], unitPrice: 9000 }, 409)).code).toBe('LINE_PAID');
    t = (await cmd(k.M(), t, { type: 'PAY', mode: 'FULL', paymentMethodId: k.methods.card.id })).ticket;
    expect(t).toMatchObject({ status: 'PAID', paidTotal: 25999, remaining: 0, refundableTotal: 25999 });
    expect(k.fake.calls[0]).toMatchObject({ op: 'charge', amount: 8666 });
    t = (await cmd(k.M(), t, { type: 'REFUND', lines: [{ lineId, quantity: 2 }], reason: 'Müşteri iade etti' })).ticket;
    expect(t).toMatchObject({ refundedTotal: 17333, refundableTotal: 8666, tipTotal: 101 });
  });

  it('ödemeli adisyon iptal edilemez ve birleştirilemez (409 POS_TICKET_PAID); toplam ödenenin altına düşemez (409 TICKET_OVERPAID)', async () => {
    let t = await k.ticketWith(k.M(), [[k.items.kebap, 1], [k.items.cay, 1]]);
    const other = await k.ticketWith(k.M(), [[k.items.cay, 1]]);
    t = (await k.M().post(`/pos/tickets/${t.id}/lock`).send({}).expect(200)).body.ticket;
    t = (await cmd(k.M(), t, { type: 'PAY', paymentMethodId: k.methods.cash.id, mode: 'AMOUNT', amount: 31_000 })).ticket;
    expect((await cmd(k.M(), t, { type: 'CANCEL_TICKET', reason: 'Müşteri ayrıldı' }, 409)).code).toBe('POS_TICKET_PAID');
    expect((await cmd(k.M(), t, { type: 'MERGE', targetTicketId: other.id }, 409)).code).toBe('POS_TICKET_PAID');
    const kebap = t.lines.find((l: any) => l.menuItemId === k.items.kebap);
    expect((await cmd(k.M(), t, { type: 'VOID_LINE', lineId: kebap.id, reason: 'Yanlış giriş' }, 409)).code).toBe('TICKET_OVERPAID');
    // Geçmeyen ödeme sayılmaz: ödemesi reddedilen adisyon iptal edilebilir.
    let u = await k.ticketWith(k.M(), [[k.items.cay, 1]]);
    k.fake.queue('DECLINED');
    u = (await cmd(k.M(), (await k.M().post(`/pos/tickets/${u.id}/lock`).send({}).expect(200)).body.ticket, { type: 'PAY', paymentMethodId: k.methods.card.id })).ticket;
    expect(u.payments[0]).toMatchObject({ status: 'FAILED', failureCode: 'DECLINED' });
    expect((await cmd(k.M(), u, { type: 'CANCEL_TICKET', reason: 'Müşteri ayrıldı' })).ticket.status).toBe('CANCELLED');
  });

  it('"ödeme dolunca kapat" kapalıyken adisyon açık kalır, CLOSE kapatır; "kaydetmeden ödeme yok" taslak kalemi reddeder', async () => {
    await k.putSettings({ autoCloseOnPaid: false });
    let t = await k.ticketWith(k.W(), [[k.items.tatli, 1]]);
    t = (await cmd(k.W(), t, { type: 'PAY', paymentMethodId: k.methods.cash.id })).ticket;
    expect(t).toMatchObject({ status: 'OPEN', remaining: 0, canClose: true });
    t = (await cmd(k.W(), t, { type: 'CLOSE' })).ticket;
    expect(t).toMatchObject({ status: 'PAID', closedByName: 'Ali Kasa' });
    await k.putSettings({ autoCloseOnPaid: null, payRequiresSaved: true });
    let d = await k.ticketWith(k.W(), [[k.items.cay, 1]], false);
    const draft = await cmd(k.W(), d, { type: 'PAY', paymentMethodId: k.methods.cash.id }, 409);
    expect(draft).toMatchObject({ code: 'POS_DRAFT_LINES', lines: [expect.objectContaining({ name: 'Çay', mine: true })] });
    await k.putSettings({ payRequiresSaved: null });
    // Ayar kapalıyken taslaklar ödemede kayda geçer.
    d = (await cmd(k.W(), d, { type: 'PAY', paymentMethodId: k.methods.cash.id })).ticket;
    expect(d.status).toBe('PAID');
    expect(d.lines[0].sent).toBe(true);
  });

  it('cihaz doğrulamasını atlama alanı reddedilir (400); ödeme yetkisi olmayan 403; sipariş terminali ödeme alamaz', async () => {
    const t = await k.ticketWith(k.W(), [[k.items.cay, 1]]);
    expect((await cmd(k.W(), t, { type: 'PAY', paymentMethodId: k.methods.card.id, skipDeviceValidation: true }, 400)).code).toBe('POS_SKIP_VALIDATION_REJECTED');
    const roleId = (await k.kit.api(k.A).post('/roles').send({ name: 'Garson', permissions: [{ permission: 'POS_SELL', scope: 'BRANCH' }] }).expect(201)).body.id;
    const garson = await k.kit.invite('Garson', [{ branchId: k.A.branchId }], 'Veli Garson');
    void roleId;
    await k.kit.api(k.A).put(`/pos/staff/${garson.membershipId}/pin`).send({ pin: '2468' }).expect(200);
    const G = () => k.kit.terminal(k.deviceToken, sG);
    const sG = await k.kit.login(k.deviceToken, garson.membershipId, '2468');
    const g = await k.ticketWith(G(), [[k.items.cay, 1]]);
    expect((await cmd(G(), g, { type: 'PAY', paymentMethodId: k.methods.cash.id }, 403)).code).toBe('POS_PAYMENT_NOT_ALLOWED');
    expect((await cmd(G(), g, { type: 'SET_SPLIT', split: { mode: 'EQUAL', parts: 2 } }, 403)).code).toBe('POS_PAYMENT_NOT_ALLOWED');
  });

  it('satış kaydı: geçmeyen ve silinen ödeme toplamlara girmez (durum ve silen); 38. aşamanın "tutar hatalı" listesi POS fişleri için boş', async () => {
    let t = await k.ticketWith(k.M(), [[k.items.kebap, 1]]);
    t = (await k.M().post(`/pos/tickets/${t.id}/lock`).send({}).expect(200)).body.ticket;
    k.fake.queue('DECLINED');
    t = (await cmd(k.M(), t, { type: 'PAY', paymentMethodId: k.methods.card.id })).ticket;
    expect(t).toMatchObject({ status: 'OPEN', paidTotal: 0, remaining: 30_000 });
    t = (await cmd(k.M(), t, { type: 'PAY', paymentMethodId: k.methods.meal.id, externalCardConfirmed: true, mode: 'AMOUNT', amount: 5_000 })).ticket;
    const meal = t.payments.find((p: any) => p.kind === 'MEAL_CARD');
    t = (await cmd(k.M(), t, { type: 'PAYMENT_VOID', paymentId: meal.id, reason: 'Yanlış yöntem' })).ticket;
    expect(t.payments.find((p: any) => p.id === meal.id)).toMatchObject({ status: 'VOIDED', voidedByName: 'Mine Müdür', voidReason: 'Yanlış yöntem' });
    t = (await cmd(k.M(), t, { type: 'PAY', paymentMethodId: k.methods.cash.id })).ticket;
    expect(t.status).toBe('PAID');
    const sale = await k.saleOf(t.id);
    expect(sale.total).toBe(30_000);
    expect(await pays(sale.id)).toEqual([expect.objectContaining({ method: 'CASH', amount: 30_000 })]);
    expect(await voids(sale.id)).toEqual([
      expect.objectContaining({ method: 'CARD', amount: 30_000, state: 'FAILED' }),
      expect.objectContaining({ method: 'MEAL_CARD', label: 'Multinet', amount: 5_000, state: 'REMOVED', removed_by_name: 'Mine Müdür' }),
    ]);
    // Servis ücretsiz POS fişlerinde ödemeler ve kalemler fiş toplamını tutar (servis ücretli fişin kalem kontrolü pos-hub'da; bkz. rapor).
    const noService = (await k.db.query(`SELECT receipt_no FROM sales WHERE account_id = $1 AND service_charge = 0`, [k.A.accountId])).rows.map((r) => r.receipt_no);
    expect(noService.length).toBeGreaterThan(5);
    const flagged = (await k.kit.api(k.A).get('/pos-hub/flagged').query({ from: istDay(1), to: istDay(0) }).expect(200)).body;
    expect(flagged.items.filter((i: any) => noService.includes(i.receiptNo))).toEqual([]);
  });
});
