/**
 * Silinen ödemeyi geri alma, normal ödemenin kurallarına uyar: fiş kesilir, ürün mutfağa gider,
 * yöntem kısıtları ve kampanya hakkı aranır, indirimden önceki pay geri gelmez.
 * Ayrıca toplu indirimde boş seçim ve art arda indirimde izinli oran sınırı.
 */
import { pos5Setup, Pos5 } from './pos5-kit';
import { Kit, setup } from './pos9-kit';

jest.setTimeout(180_000);

describe('ödeme geri alma ve indirim denetimi', () => {
  let k: Pos5, f: Kit;
  const run = (t: any, body: object, status = 200, who = k.M()) => k.kit.cmd(who, t, body as any, status);
  const pay = async (t: any, body: object = {}) => (await run(t, { type: 'PAY', paymentMethodId: k.methods.cash.id, ...body })).ticket;
  const del = async (t: any, n = 0) => (await run(t, { type: 'PAYMENT_VOID', paymentId: t.payments[n].id, reason: 'Yanlış tutar' })).ticket;
  const restore = (t: any, n = 0) => ({ type: 'PAYMENT_RESTORE', paymentId: t.payments[n].id });
  const cashRule = (body: object) => k.kit.api(k.A).patch('/pos/payment-methods/' + k.methods.cash.id).send(body).expect(200);
  const kitchen = async (id: string) => (await k.db.query('SELECT count(*)::int AS n FROM pos_kitchen_items WHERE ticket_id = $1', [id])).rows[0].n;
  /** 20 ₺'lik adisyonda 15 ₺ alınır, silinir, 5 ₺ alınır: 15 ₺ geri gelince adisyon kapanır. */
  const nearlyPaid = async () => {
    let t = await k.ticketWith(k.M(), [[k.items.cay, 1]]);
    t = await del(await pay(t, { mode: 'AMOUNT', amount: 1_500 }));
    return pay(t, { mode: 'AMOUNT', amount: 500 });
  };

  beforeAll(async () => {
    k = await pos5Setup('Geri Alma Denetimi');
    f = await setup(k);
  });
  afterAll(async () => k?.close());

  describe('fiş', () => {
    beforeAll(async () => { await f.set('OK'); await f.cfg(); });
    afterAll(async () => { await k.db.query(`UPDATE pos_fiscal_configs SET integration = 'NONE' WHERE branch_id = $1`, [k.A.branchId]); });

    it('geri alınan ödeme adisyonu kapatınca tek fiş kesilir', async () => {
      let t = await nearlyPaid();
      expect((await f.detail(t.id)).documents).toHaveLength(0);
      t = (await run(t, restore(t))).ticket;
      expect(t.status).toBe('PAID');
      const d = await f.detail(t.id);
      expect(d.documents).toEqual([expect.objectContaining({ kind: 'RECEIPT', amount: 2_000 })]);
      expect(d.state.state).toBe('ISSUED');
    });

    it('cihaz yokken geri alma, ödeme gibi kesinti nedeni ister', async () => {
      let t = await nearlyPaid();
      await f.set('OFFLINE');
      await run(t, restore(t), 503);
      await k.kit.api(k.A).patch('/pos/payment-methods/' + k.methods.cash.id).send({ allowCloseWithoutIntegration: true }).expect(200);
      await f.act(t.id, 'OPTIONS', { reason: 'Cihaz arızalı' });
      t = (await run(t, restore(t))).ticket;
      expect(t.status).toBe('PAID');
      expect((await f.detail(t.id)).state.state).toBe('UNMATCHED');
      await f.set('OK');
    });
  });

  it('cihaz kasaya bağlıysa panelden geri alma kasaya yönlendirir', async () => {
    await f.set('OK');
    await f.cfg();
    const t = await nearlyPaid();
    const terminalId = (await k.db.query('SELECT id FROM pos_terminals WHERE branch_id = $1', [k.A.branchId])).rows[0].id;
    await k.db.query('UPDATE pos_fiscal_devices SET terminal_id = $1 WHERE branch_id = $2', [terminalId, k.A.branchId]);
    try {
      await k.M().post(`/pos/tickets/${t.id}/unlock`).expect(200);
      const res = await k.kit.api(k.A).post(`/pos-admin/tickets/${t.id}/payments/${t.payments[0].id}/restore`).send({}).expect(503);
      expect(res.body).toMatchObject({ code: 'FISCAL_UNAVAILABLE', message: 'Yazarkasa kasaya bağlı. Bu ödemeyi kasadan geri alın.' });
    } finally {
      await k.db.query(`UPDATE pos_fiscal_devices SET terminal_id = NULL WHERE branch_id = $1`, [k.A.branchId]);
      await k.db.query(`UPDATE pos_fiscal_configs SET integration = 'NONE' WHERE branch_id = $1`, [k.A.branchId]);
    }
  });

  it('kaydedilmemiş ürün mutfağa gider; "kaydetmeden ödeme yok" açıkken geri çevrilir', async () => {
    const add = async (t: any) => (await run(t, { type: 'ADD_ITEM', menuItemId: k.items.cay, quantity: 1 })).ticket;
    // Son ürün hiçbir ödemede kayda geçmesin diye ödemelerden sonra eklenir.
    let t = await k.ticketWith(k.M(), [[k.items.cay, 1]]);
    t = await del(await pay(t, { mode: 'AMOUNT', amount: 1_900 }));
    expect(await kitchen(t.id)).toBe(1);
    t = await add(t);
    await k.putSettings({ payRequiresSaved: true });
    expect((await run(t, restore(t), 409)).code).toBe('POS_DRAFT_LINES');
    await k.putSettings({ payRequiresSaved: null });
    t = (await run(t, restore(t))).ticket;
    expect(t.lines.every((l: any) => l.sent)).toBe(true);
    expect(await kitchen(t.id)).toBe(2);
  });

  it('yöntemin rol kısıtı geri almada da aranır', async () => {
    const t = await nearlyPaid();
    const roles = (await k.kit.api(k.A).get('/roles').expect(200)).body;
    await cashRule({ roleIds: [roles.find((r: any) => r.name === 'Personel').id] });
    expect((await run(t, restore(t), 403)).code).toBe('POS_METHOD_ROLE');
    await cashRule({ roleIds: [] });
    expect((await run(t, restore(t))).ticket.status).toBe('PAID');
  });

  it('sınırlı kampanyanın hakkı başka adisyona gittiyse ödeme geri gelmez', async () => {
    const promo = (await k.kit.api(k.A).post('/pos/ops/promotions').send({ businessId: k.A.businessId, name: 'Bir kez', itemIds: [k.items.tatli], effectType: 'PERCENT', effectValue: 1_000, usageLimit: 1 }).expect(201)).body;
    const t = await del(await pay(await k.ticketWith(k.M(), [[k.items.tatli, 1]]), { mode: 'AMOUNT', amount: 1_000 }));
    expect(t.total).toBe(9_000);
    expect(await pay(await k.ticketWith(k.M(), [[k.items.tatli, 1]]))).toMatchObject({ status: 'PAID', total: 9_000 });
    // Para kasada olduğundan "ödeme alınmadı" denmez; yeni tutarla ikinci deneme geçer.
    const lost = await run(t, restore(t), 409);
    expect(lost).toMatchObject({ code: 'POS_PROMO_CHANGED', total: 10_000, message: 'Bir kez: kullanım hakkı doldu, yeni tutar 100,00 ₺. Ödemeyi yeniden geri alın; ardından 90,00 ₺ kalır.' });
    expect((await run(lost.ticket, restore(t))).ticket).toMatchObject({ status: 'OPEN', remaining: 9_000 });
    await k.db.query('UPDATE pos_promotions SET active = false WHERE id = $1', [promo.id]);
  });

  it('kalem sonradan indirim aldıysa eski pay geri gelmez; tutar aynıysa parça parça geri gelir', async () => {
    let t = await k.ticketWith(k.M(), [[k.items.kebap, 1], [k.items.tatli, 1]]);
    const line = t.lines[0].id;
    t = await del(await pay(t, { mode: 'ITEMS', lines: [{ lineId: line, quantity: 1 }] }));
    t = (await run(t, { type: 'DISCOUNT', lineId: line, discountType: 'PERCENT', discountValue: 1_000, reason: 'Sadık müşteri' })).ticket;
    expect((await run(t, restore(t), 409)).code).toBe('POS_PAYMENT_LINES_CHANGED');

    // 100,00 ₺ üç parçada 33,33 / 33,34 / 33,33 olur; ters sırayla da döner.
    let u = await k.ticketWith(k.M(), [[k.items.tatli, 3]]);
    u = (await run(u, { type: 'DISCOUNT', discountType: 'AMOUNT', discountValue: 20_000, reason: 'Sadık müşteri' })).ticket;
    for (let i = 0; i < 2; i++) u = await pay(u, { mode: 'ITEMS', lines: [{ lineId: u.lines[0].id, quantity: 1 }] });
    u = await del(await del(u, 0), 1);
    for (const n of [1, 0]) u = (await run(u, restore(u, n))).ticket;
    expect(u.lines[0].paidQuantity).toBe(2);
    expect((await pay(u)).status).toBe('PAID');
  });

  it('boş kalem seçimi bütün adisyona indirim yapmaz', async () => {
    let t = await k.ticketWith(k.M(), [[k.items.kebap, 1]]);
    const body = { type: 'DISCOUNT', discountType: 'PERCENT', discountValue: 1_000, reason: 'Sadık müşteri' };
    expect((await run(t, { ...body, lineIds: [] }, 400)).code).toBe('POS_COMMAND_INVALID');
    t = (await run(t, body)).ticket;
    expect((await run(t, { type: 'REMOVE_DISCOUNT', lineIds: [] }, 400)).code).toBe('POS_COMMAND_INVALID');
    expect((await run(t, { type: 'REMOVE_DISCOUNT' })).ticket.total).toBe(30_000);
  });

  it('art arda elle indirim izinli en büyük oranı aşamaz', async () => {
    await k.kit.api(k.A).put('/pos/ops/policy').send({ businessId: k.A.businessId, serviceChargeType: 'NONE', serviceChargeValue: 0, serviceChargeAuto: false, serviceChargeOrderTypes: ['DINE_IN'], onlyDefinedDiscounts: false, allowedDiscountRates: [5, 10, 20] }).expect(200);
    const pct = (discountValue: number) => ({ type: 'DISCOUNT', addDiscount: true, discountType: 'PERCENT', discountValue, reason: 'Sadık müşteri' });
    let t = await k.ticketWith(k.M(), [[k.items.buyuk, 1]]);
    for (let i = 0; i < 2; i++) t = (await run(t, pct(1_000))).ticket;
    expect(t.total).toBe(81_000);
    const over = await run(t, pct(500), 400);
    expect(over).toMatchObject({ code: 'POS_DISCOUNT_RATE_NOT_ALLOWED', max: 20 });
    await k.kit.api(k.A).put('/pos/ops/policy').send({ businessId: k.A.businessId, serviceChargeType: 'NONE', serviceChargeValue: 0, serviceChargeAuto: false, serviceChargeOrderTypes: ['DINE_IN'], onlyDefinedDiscounts: false, allowedDiscountRates: [] }).expect(200);
    expect((await run(t, pct(500))).ticket.total).toBe(76_950);
  });

  it('ilk indirimi olmayan adisyonda artakalan ek indirim yok sayılır', async () => {
    let t = await k.ticketWith(k.M(), [[k.items.buyuk, 1]]);
    for (const discountValue of [1_000, 2_000]) t = (await run(t, { type: 'DISCOUNT', addDiscount: true, discountType: 'PERCENT', discountValue, reason: 'Sadık müşteri' })).ticket;
    // Eski sürüm yalnız ilk indirimi temizler.
    await k.db.query('UPDATE pos_tickets SET discount_type = NULL, discount_value = NULL, discount_name = NULL, discount_reason = NULL WHERE id = $1', [t.id]);
    t = (await run(t, { type: 'ADD_ITEM', menuItemId: k.items.cay, quantity: 1 })).ticket;
    expect(t).toMatchObject({ total: 102_000, discountTotal: 0, discounts: [] });
    t = await pay(t);
    expect(await k.saleOf(t.id)).toMatchObject({ total: 102_000, discount_total: 0, discount_name: null });
  });
});
