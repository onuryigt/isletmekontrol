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

  describe('seçenek, menü bileşeni ve yazılan fiyat', () => {
    let coffee: string, big: string, small: string, cake: string;
    const ask = async (items: string) => (await k.M().get('/pos/receipts/match').query({ items }).expect(200)).body;
    const api = () => as(k.app, k.A.token, k.A.accountId);
    const paid = async (adds: object[]) => {
      let t = await k.ticketWith(k.M(), []);
      for (const a of adds) t = (await k.kit.cmd(k.M(), t, { type: 'ADD_ITEM', ...a } as any)).ticket;
      return (await k.kit.cmd(k.M(), t, { type: 'PAY', paymentMethodId: k.methods.cash.id })).ticket;
    };
    const line = (t: any, text: string) => t.lines.find((l: any) => JSON.stringify(l).includes(text)).id;

    beforeAll(async () => {
      coffee = (await api().post('/pos/menu/items').send({ businessId: k.A.businessId, name: 'Kahve', price: 6_000, taxRateBp: 1_000 }).expect(201)).body.id;
      const g = (await api().post('/pos/option-groups').send({ businessId: k.A.businessId, name: 'Boy', kind: 'OPTION', minSelect: 0, maxSelect: 1, options: [{ name: 'Küçük', priceDelta: 0 }, { name: 'Büyük', priceDelta: 4_000 }] }).expect(201)).body;
      const { rows } = await k.db.query('SELECT id, name FROM pos_options WHERE group_id = $1', [g.id]);
      big = rows.find((r: any) => r.name === 'Büyük').id; small = rows.find((r: any) => r.name === 'Küçük').id;
      await api().put(`/pos/menu/items/${coffee}/option-groups`).send({ groupIds: [g.id] }).expect(200);
      cake = (await api().post('/pos/menu/items').send({ businessId: k.A.businessId, name: 'Pasta', price: 0, taxRateBp: 1_000, openPrice: true }).expect(201)).body.id;
    });

    it('seçilen seçeneğin satırı ve tutarı gelir; yalnız öbür seçeneği içeren adisyon gelmez', async () => {
      const both = await paid([{ menuItemId: coffee, options: [{ optionId: big }] }, { menuItemId: coffee, options: [{ optionId: small }] }]);
      const onlyBig = await paid([{ menuItemId: coffee, options: [{ optionId: big }] }]);
      expect((await ask(`${coffee}:1:${small}`)).rows).toMatchObject([{ id: both.id, amount: 6_000, lines: [{ lineId: line(both, 'Küçük'), quantity: 1 }] }]);
      expect((await ask(`${coffee}:1:${big}`)).rows).toMatchObject([{ id: onlyBig.id, amount: 10_000 }, { id: both.id, amount: 10_000, lines: [{ lineId: line(both, 'Büyük'), quantity: 1 }] }]);
      // İki seçim de aynı istekte: her biri kendi satırına gider.
      expect((await ask(`${coffee}:1:${small},${coffee}:1:${big}`)).rows).toMatchObject([{ id: both.id, amount: 16_000 }]);
      expect((await ask(`${coffee}:1,${coffee}:1:${small}`)).rows).toMatchObject([{ id: both.id, amount: 16_000 }]);
      expect((await ask(`${coffee}:2:${small}`)).rows).toEqual([]);
    });

    it('hangi satır olduğu belli değilse tutar yazılmaz, kalemi kasiyer seçer', async () => {
      const both = await paid([{ menuItemId: coffee, options: [{ optionId: big }] }, { menuItemId: coffee, options: [{ optionId: small }] }]);
      const row = (await ask(`${coffee}:1`)).rows.find((r: any) => r.id === both.id);
      expect(row).toMatchObject({ lines: [] });
      expect(row).not.toHaveProperty('amount');
      // Hepsi isteniyorsa belirsizlik yok.
      expect((await ask(`${coffee}:2`)).rows.find((r: any) => r.id === both.id)).toMatchObject({ amount: 16_000 });
    });

    it('menünün seçilen bileşeni de aranır', async () => {
      const slot = (await api().post('/pos/set-slots').send({ businessId: k.A.businessId, name: 'Ana', minSelect: 1, maxSelect: 1, items: [{ menuItemId: k.items.kebap }, { menuItemId: k.items.tatli }] }).expect(201)).body.id;
      const menu = (await api().post('/pos/menu/items').send({ businessId: k.A.businessId, name: 'Öğle menüsü', price: 20_000, taxRateBp: 1_000, kind: 'SET' }).expect(201)).body.id;
      await api().put(`/pos/menu/items/${menu}/set-slots`).send({ slots: [{ slotId: slot }] }).expect(200);
      const t = await paid([{ menuItemId: menu, components: [{ slotId: slot, menuItemId: k.items.kebap }] }]);
      expect((await ask(`${menu}:1:${k.items.kebap}`)).rows).toMatchObject([{ id: t.id, amount: t.total, lines: [{ lineId: t.lines[0].id, quantity: 1 }] }]);
      expect((await ask(`${menu}:1:${k.items.tatli}`)).rows).toEqual([]);
    });

    it('elle yazılan fiyat tutan satır önerilir, tutmuyorsa kasiyer seçer', async () => {
      const t = await paid([{ menuItemId: cake, unitPrice: 50_000 }, { menuItemId: cake, unitPrice: 70_000 }]);
      expect((await ask(`${cake}:1@70000`)).rows).toMatchObject([{ id: t.id, amount: 70_000 }]);
      expect((await ask(`${cake}:1@65000`)).rows[0]).not.toHaveProperty('amount');
      const one = await paid([{ menuItemId: cake, unitPrice: 50_000 }]);
      expect((await ask(`${cake}:1@65000`)).rows[0]).toMatchObject({ id: one.id, lines: [] });
      expect((await ask(`${cake}:1@65000`)).rows[0]).not.toHaveProperty('amount');
    });
  });

  it('bozuk istek 400 döner', async () => {
    for (const items of ['', 'x', `${k.items.kebap}:0`, `${k.items.kebap}:-1`, `${k.items.kebap}:1:x`, `${k.items.kebap}:1@`]) await k.W().get('/pos/receipts/match').query({ items }).expect(400);
    await k.W().get('/pos/receipts/match').expect(400);
  });
});
