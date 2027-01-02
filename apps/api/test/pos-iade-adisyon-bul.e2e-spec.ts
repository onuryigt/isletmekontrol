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
    expect(r.rows[1]).toMatchObject({ number: pair.number, amount: 30_000, total: pair.total, currency: 'TRY', paymentNames: ['Nakit'], closedAt: expect.any(String) });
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

    await closed(single.id, '31 days');
    expect(ids(await find([[k.items.kebap, 1]]))).toEqual([two.id]);
    const api = as(k.app, k.A.token, k.A.accountId);
    await api.put(`/members/${k.cashier.membershipId}/permission-overrides/POS_VIEW_CLOSED_TICKETS`).send({ effect: 'REVOKE', note: 'Deneme' }).expect(200);
    expect(ids(await find([[k.items.kebap, 1]]))).toEqual([]);
    expect(ids(await find([[k.items.kebap, 1]], k.M()))).toEqual([two.id]);
  });

  it('bozuk istek 400 döner', async () => {
    for (const items of ['', 'x', `${k.items.kebap}:0`, `${k.items.kebap}:-1`]) await k.W().get('/pos/receipts/match').query({ items }).expect(400);
    await k.W().get('/pos/receipts/match').expect(400);
  });
});
