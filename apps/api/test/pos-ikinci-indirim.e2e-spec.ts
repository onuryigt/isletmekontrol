/**
 * Aynı adisyona art arda indirim: her biri kalan tutara uygulanır, tek tek kaldırılır,
 * sınır ve onay toplam indirimle tartılır; ödeme, iade ve rapor aynı toplamı kullanır.
 */
import { pos5Setup, Pos5 } from './pos5-kit';

jest.setTimeout(180_000);

describe('aynı adisyona ikinci indirim', () => {
  let k: Pos5;
  const reason = 'Sadık müşteri';
  const pct = (discountValue: number) => ({ type: 'DISCOUNT', addDiscount: true, discountType: 'PERCENT', discountValue, reason });
  const tl = (discountValue: number) => ({ type: 'DISCOUNT', addDiscount: true, discountType: 'AMOUNT', discountValue, reason });
  const run = async (t: any, body: any, status = 200) => k.kit.cmd(k.M(), t, body, status);
  const defined = async (name: string, value: number, maxAmount?: number) =>
    (await k.kit.api(k.A).post('/pos/ops/discounts').send({ businessId: k.A.businessId, name, type: 'PERCENT', value, ...(maxAmount ? { maxAmount } : {}) }).expect(201)).body.id;

  beforeAll(async () => {
    k = await pos5Setup('Çift İndirim Kafe');
  });
  afterAll(async () => k?.close());

  it('kalan tutara uygulanır, satışa ve iadeye toplamı geçer', async () => {
    const [a, b] = [await defined('Öğrenci', 1_000), await defined('Açılış', 5_000, 3_000)];
    let t = await k.ticketWith(k.M(), [[k.items.buyuk, 1]]);
    t = (await run(t, { type: 'DISCOUNT', addDiscount: true, discountId: a })).ticket;
    const second = await run(t, { type: 'DISCOUNT', addDiscount: true, discountId: b });
    expect(second.result).toMatchObject({ added: true, amount: 3_000, discountTotal: 13_000, percent: 13, capped: true });
    t = (await run(second.ticket, tl(7_000))).ticket;
    expect(t).toMatchObject({ total: 80_000, discountTotal: 20_000, discount: { name: 'Öğrenci', amount: 20_000 } });
    expect(t.discounts.map((d: any) => [d.name, d.amount])).toEqual([['Öğrenci', 10_000], ['Açılış', 3_000], [null, 7_000]]);
    expect((await run(t, { type: 'DISCOUNT', addDiscount: true, discountId: b }, 400)).code).toBe('POS_DISCOUNT_DUPLICATE');

    t = (await run(t, { type: 'PAY', paymentMethodId: k.methods.cash.id })).ticket;
    expect(t).toMatchObject({ status: 'PAID', total: 80_000 });
    expect(await k.saleOf(t.id)).toMatchObject({ total: 80_000, discount_total: 20_000, discount_name: 'Öğrenci + Açılış' });
    t = (await run(t, { type: 'REFUND', reason: 'Müşteri iade etti', lines: [{ lineId: t.lines[0].id, quantity: 1 }] })).ticket;
    expect(t.refundedTotal).toBe(80_000);
  });

  it('tek tek kaldırılır; ilki kalkınca sıradaki yerine geçer, eklemeyen istek hepsinin yerine geçer', async () => {
    let t = await k.ticketWith(k.M(), [[k.items.buyuk, 1]]);
    for (const body of [pct(1_000), tl(5_000), pct(2_000)]) t = (await run(t, body)).ticket;
    expect(t.total).toBe(68_000);
    const gone = await run(t, { type: 'REMOVE_DISCOUNT', discountKey: t.discounts[1].id });
    expect(gone.ticket).toMatchObject({ total: 72_000 });
    t = (await run(gone.ticket, { type: 'REMOVE_DISCOUNT', discountKey: 'FIRST' })).ticket;
    expect(t).toMatchObject({ total: 80_000, discounts: [{ id: 'FIRST', value: 2_000, amount: 20_000 }] });
    expect((await run(t, { type: 'REMOVE_DISCOUNT', discountKey: 'yok' }, 400)).code).toBe('POS_NO_DISCOUNT');
    t = (await run(t, pct(1_000))).ticket;
    t = (await run(t, { ...pct(500), addDiscount: undefined })).ticket;
    expect(t).toMatchObject({ total: 95_000 });
    expect(t.discounts).toHaveLength(1);
    t = (await run(t, pct(500))).ticket;
    t = (await run(t, { type: 'REMOVE_DISCOUNT' })).ticket;
    expect(t).toMatchObject({ total: 100_000, discount: null, discounts: [] });
  });

  it('onay eşiği toplamla tartılır: parçalara bölünen indirim eşiği aşınca onay ister', async () => {
    await k.kit.api(k.A).put('/pos/ops/rules').send({ businessId: k.A.businessId, rules: [{ action: 'DISCOUNT', enabled: true, threshold: 15_000 }] }).expect(200);
    let t = await k.ticketWith(k.W(), [[k.items.buyuk, 1]]);
    t = (await k.kit.cmd(k.W(), t, { ...tl(10_000), ...k.approve() })).ticket;
    const refused = await k.kit.cmd(k.W(), t, tl(8_000), 403);
    expect(refused).toMatchObject({ code: 'POS_APPROVAL_REQUIRED', amount: 18_000 });
    t = (await k.kit.cmd(k.W(), t, { ...tl(8_000), ...k.approve() })).ticket;
    expect(t.total).toBe(82_000);
  });

  it('en çok beş indirim; kaleme ikincisi eklenmez; kalan tutar aşılamaz', async () => {
    let t = await k.ticketWith(k.M(), [[k.items.buyuk, 1]]);
    for (let i = 0; i < 5; i++) t = (await run(t, tl(1_000))).ticket;
    expect((await run(t, tl(1_000), 400)).code).toBe('POS_DISCOUNT_LIMIT');
    expect((await run(t, { ...pct(1_000), lineId: t.lines[0].id }, 400)).code).toBe('POS_COMMAND_INVALID');
    t = (await run(t, { type: 'REMOVE_DISCOUNT', discountKey: 'FIRST' })).ticket;
    expect((await run(t, tl(96_001), 400)).code).toBe('POS_DISCOUNT_INVALID');
  });
});
