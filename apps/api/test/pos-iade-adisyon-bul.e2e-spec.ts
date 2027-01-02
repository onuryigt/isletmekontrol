/** Fişsiz iadeden önce asıl adisyonu bulma: seçilen ürünlerin satıldığı, iade edilebilir adisyonlar. */
import { as } from './helpers';
import { pos5Setup, Pos5 } from './pos5-kit';

jest.setTimeout(180_000);

describe('iade için adisyon bulma', () => {
  let k: Pos5;
  let pair: any, two: any, single: any, voided: any;
  const find = async (items: [string, number][], who = k.W()) =>
    (await who.get('/pos/receipts/match').query({ items: items.map(([id, q]) => `${id}:${q}`).join(',') }).expect(200)).body;
  const ids = (r: any) => r.rows.map((x: any) => x.id);
  const sell = async (lines: [string, number][]) => {
    const t = await k.ticketWith(k.W(), lines);
    return (await k.kit.cmd(k.W(), t, { type: 'PAY', paymentMethodId: k.methods.cash.id })).ticket;
  };
  const closed = (id: string, ago: string) => k.db.query(`UPDATE pos_tickets SET closed_at = now() - $2::interval WHERE id = $1`, [id, ago]);

  beforeAll(async () => {
    k = await pos5Setup('Bulan Kafe');
    single = await sell([[k.items.kebap, 1]]);
    pair = await sell([[k.items.kebap, 1], [k.items.cay, 1]]);
    two = await sell([[k.items.kebap, 1], [k.items.kebap, 1], [k.items.tatli, 1]]);
    const t = await k.ticketWith(k.M(), [[k.items.kebap, 1]]);
    voided = (await k.kit.cmd(k.M(), t, { type: 'CANCEL_TICKET', reason: 'Müşteri ayrıldı' })).ticket;
    await k.ticketWith(k.W(), [[k.items.kebap, 1]]);
    await closed(single.id, '3 hours');
    await closed(pair.id, '2 hours');
    await closed(two.id, '1 hour');
  });
  afterAll(async () => k?.close());

  it('bütün ürünleri yeterli adetle içeren ödenmiş adisyonlar, yeniden eskiye gelir', async () => {
    const r = await find([[k.items.kebap, 1]]);
    expect(ids(r)).toEqual([two.id, pair.id, single.id]);
    expect(ids(r)).not.toContain(voided.id);
    expect(r.days).toBe(30);
    expect(r.rows[1]).toMatchObject({ number: pair.number, amount: 30_000, total: pair.total, currency: 'TRY', paymentNames: ['Nakit'], closedAt: expect.any(String), lines: [{ lineId: expect.any(String), quantity: 1 }] });
    // Adet, aynı ürünün ayrı satırlarında toplanır.
    expect(await find([[k.items.kebap, 2]])).toMatchObject({ rows: [{ id: two.id, amount: 60_000 }] });
    expect(await find([[k.items.kebap, 1], [k.items.kebap, 1]])).toMatchObject({ rows: [{ id: two.id, amount: 60_000 }] });
    expect(ids(await find([[k.items.cay, 1], [k.items.kebap, 1]]))).toEqual([pair.id]);
    expect(ids(await find([[k.items.cay, 1], [k.items.tatli, 1]]))).toEqual([]);
  });

  it('iadesi yapılan adet düşer; 30 günden eskisi ve izinsiz görülen gelmez', async () => {
    const back = (await k.W().get(`/pos/tickets/${pair.id}`).expect(200)).body;
    const line = back.lines.find((l: any) => l.menuItemId === k.items.kebap);
    await k.kit.cmd(k.W(), back, { type: 'REFUND', lines: [{ lineId: line.id, quantity: 1 }], reason: 'Ürün hatalı', ...k.approve() });
    expect(ids(await find([[k.items.kebap, 1]]))).toEqual([two.id, single.id]);
    expect(ids(await find([[k.items.cay, 1]]))).toEqual([pair.id]);
    // İade edilmiş satış gizlenmez: para ikinci kez verilmesin.
    const gone = await find([[k.items.kebap, 1], [k.items.cay, 1]]);
    expect(gone.rows).toEqual([]);
    expect(gone.blocked).toEqual([{ id: pair.id, number: pair.number, tableName: null, customerLabel: null, closedAt: expect.any(String), reason: 'REFUNDED', at: expect.any(String) }]);
    expect((await find([[k.items.kebap, 1]])).blocked).toMatchObject([{ id: pair.id, reason: 'REFUNDED' }]);
    expect((await find([[k.items.kebap, 9]])).blocked).toEqual([]);

    await closed(single.id, '31 days');
    expect(ids(await find([[k.items.kebap, 1]]))).toEqual([two.id]);
    const api = as(k.app, k.A.token, k.A.accountId);
    await api.put(`/members/${k.cashier.membershipId}/permission-overrides/POS_VIEW_CLOSED_TICKETS`).send({ effect: 'REVOKE', note: 'Deneme' }).expect(200);
    expect(ids(await find([[k.items.kebap, 1]]))).toEqual([]);
    expect(ids(await find([[k.items.kebap, 1]], k.M()))).toEqual([two.id]);
  });

  it('ikram satırı sayılmaz; paket siparişi listelenmez, masadan QR siparişi listelenir', async () => {
    const t = await k.ticketWith(k.M(), [[k.items.cay, 1], [k.items.cay, 1]]);
    const treated = (await k.kit.cmd(k.M(), t, { type: 'TREAT', lineId: t.lines[0].id, quantity: 1, reason: 'İşletme ikramı' })).ticket;
    const mixed = (await k.kit.cmd(k.M(), treated, { type: 'PAY', paymentMethodId: k.methods.cash.id })).ticket;
    const r = await find([[k.items.cay, 1]], k.M());
    expect(r.rows[0]).toMatchObject({ id: mixed.id, amount: mixed.total, lines: [{ lineId: treated.lines.find((l: any) => !l.treat).id, quantity: 1 }] });
    expect(ids(await find([[k.items.cay, 2]], k.M()))).toEqual([]);

    await k.db.query(`UPDATE pos_tickets SET channel = 'WEB' WHERE id = $1`, [mixed.id]);
    expect(ids(await find([[k.items.cay, 1]], k.M()))).not.toContain(mixed.id);
    await k.db.query(`UPDATE pos_tickets SET channel = 'QR_ORDER' WHERE id = $1`, [mixed.id]);
    expect(ids(await find([[k.items.cay, 1]], k.M()))).toContain(mixed.id);
  });

  it('bulunan tutar kasadaki iade önizlemesiyle aynıdır', async () => {
    const t = await k.ticketWith(k.M(), [[k.items.kebap, 3], [k.items.tatli, 1]]);
    await as(k.app, k.A.token, k.A.accountId).put('/pos/ops/policy').send({ businessId: k.A.businessId, serviceChargeType: 'PERCENT', serviceChargeValue: 1000, serviceChargeAuto: false,
      serviceChargeOrderTypes: ['DINE_IN'], allowedDiscountRates: [], onlyDefinedDiscounts: false }).expect(200);
    const off = (await k.kit.cmd(k.M(), t, { type: 'DISCOUNT', discountType: 'AMOUNT', discountValue: 1001, reason: 'Sadık müşteri' })).ticket;
    const fee = (await k.kit.cmd(k.M(), off, { type: 'SERVICE_CHARGE', serviceCharge: 'APPLY' })).ticket;
    const paid = (await k.kit.cmd(k.M(), fee, { type: 'PAY', paymentMethodId: k.methods.cash.id })).ticket;
    const row = (await find([[k.items.kebap, 2]], k.M())).rows.find((x: any) => x.id === paid.id);
    const quote = (await k.M().post(`/pos/tickets/${paid.id}/refund-preview`).send({ lines: row.lines }).expect(200)).body;
    expect(quote.service).toBeGreaterThan(0);
    expect(row.amount).toBe(quote.amount);
  });

  it('bozuk istek 400 döner', async () => {
    for (const items of ['', 'x', `${k.items.kebap}:0`, `${k.items.kebap}:-1`]) await k.W().get('/pos/receipts/match').query({ items }).expect(400);
    await k.W().get('/pos/receipts/match').expect(400);
  });
});
