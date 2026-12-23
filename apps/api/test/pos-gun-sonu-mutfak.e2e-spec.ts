/** Gün sonu: kapanmış hesapların mutfakta bekleyen kartları tamamlananlara geçer, süren iş kalır. */
import { randomUUID } from 'node:crypto';
import { istDay } from './pos5-kit';
import { Till, tillKit } from './pos-kasa-gun-kit';
import { kitchenItems, until } from './pos6-kit';

jest.setTimeout(180_000);

describe('gün sonunda mutfak kartları', () => {
  let k: Till;
  let kds: ReturnType<Till['M']>;
  let methods: Till['methods'];
  beforeAll(async () => {
    k = await tillKit('Mutfaklı gün sonu', ['FINANCE']);
    methods = k.methods;
    const panel = k.kit.api(k.A);
    const terminal = await k.kit.pairedTerminal(k.A, k.A.branchId, 'Mutfak ekranı');
    const profile = (await panel.post('/pos/terminal-profiles').send({ businessId: k.A.businessId, name: 'Mutfak', role: 'KDS' }).expect(201)).body;
    await panel.patch(`/pos/terminals/${terminal.id}`).send({ profileId: profile.id }).expect(200);
    kds = k.kit.terminal(terminal.deviceToken);
  });
  afterAll(async () => k?.close());

  const cards = async (view = 'active') => (await kds.get('/pos/kds/state').query({ view }).expect(200)).body.orders.map((o: any) => o.ticketId) as string[];
  const prep = async () => (await k.kit.api(k.A).get('/pos/kitchen/report').query({ branchId: k.A.branchId }).expect(200)).body.total;
  /** Paket siparişi kaydı: hesabı kapanmış ama teslim edilmemiş sipariş. */
  const delivery = (ticketId: string, promised: string | null, status = 'ACCEPTED') => k.db.query(`INSERT INTO pos_deliveries
    (id, account_id, branch_id, ticket_id, client_op_id, channel, courier, status, payment_channel, items, note, timeline, commission_bp, promised_at, kitchen_at)
    VALUES ($1, $2, $3, $4, $5, 'PHONE', 'OWN', $6, 'ONLINE', '[]', '', '[]', 0, now() + $7::interval, now())`,
  [randomUUID(), k.A.accountId, k.A.branchId, ticketId, randomUUID(), status, promised]);

  it('ödenmiş hesabın kartı tamamlanır; teslim edilmemiş ve ileri tarihli siparişinki kalır, süre raporu değişmez', async () => {
    const s = await k.open();
    const ready = await k.sell(k.items.cay, methods.card);
    const [item] = await kitchenItems(k.db, ready.id);
    await kds.post(`/pos/kds/items/${item.id}/status`).send({ status: 'READY', version: item.version }).expect(200);
    const paid = await k.sell(k.items.cay, methods.card), future = await k.sell(k.items.cay, methods.card);
    const live = await k.sell(k.items.cay, methods.card), delivered = await k.sell(k.items.cay, methods.card);
    await delivery(future.id, '1 day');
    await delivery(live.id, null);
    await delivery(delivered.id, null, 'DELIVERED');
    expect((await cards()).sort()).toEqual([paid.id, future.id, live.id, delivered.id].sort());
    const before = await prep();
    expect(before.count).toBe(1);

    // Yalnız kasa kapanırsa gün sürer, kartlar kalır.
    await k.count(s.id, { banks: [{ name: 'Banka', amount: 10_000 }], endDay: false });
    expect(await cards()).toHaveLength(4);
    await k.finish();
    expect((await until(cards, ids => ids.length === 2)).sort()).toEqual([future.id, live.id].sort());
    expect(await cards('done')).toEqual(expect.arrayContaining([paid.id, delivered.id, ready.id]));
    expect(await prep()).toEqual(before);
    expect((await kitchenItems(k.db, paid.id))[0]).toMatchObject({ status: 'SERVED', version: 2 });
  });
});

describe('unutulan günün sonu', () => {
  let k: Till;
  beforeAll(async () => { k = await tillKit('Dünkü mutfak'); });
  afterAll(async () => k?.close());

  it('dün kapanan hesabın kartı tamamlanır; bugünün, açık masanın ve başka şubenin kartı kalır', async () => {
    const s = await k.open();
    const old = await k.sell(k.items.cay, k.methods.card);
    await k.count(s.id, { banks: [{ name: 'Banka', amount: 2_000 }], endDay: false });
    await k.dayBack();
    await k.open();
    const today = await k.sell(k.items.cay, k.methods.card);
    const table = await k.k.ticketWith(k.M(), [[k.items.cay, 1]]);
    // Aynı hesabın başka şubesindeki kart: gün sonu yalnız kendi şubesine bakar.
    const other = randomUUID(), order = randomUUID();
    await k.db.query(`INSERT INTO pos_kitchen_orders (id, account_id, branch_id, ticket_id, batch_id, ticket_number, order_type, sent_by_name, updated_at)
      SELECT $1, account_id, $2, ticket_id, batch_id, ticket_number, order_type, sent_by_name, updated_at FROM pos_kitchen_orders WHERE ticket_id = $3`, [order, other, old.id]);
    await k.db.query(`INSERT INTO pos_kitchen_items (id, account_id, branch_id, order_id, ticket_id, line_id, name, quantity, sent_at, updated_at)
      SELECT $1, account_id, $2, $3, ticket_id, line_id, name, quantity, sent_at, updated_at FROM pos_kitchen_items WHERE ticket_id = $4`, [randomUUID(), other, order, old.id]);

    await k.finish({ businessDate: istDay(1) });
    const status = async () => Object.fromEntries((await k.db.query('SELECT branch_id, ticket_id, status FROM pos_kitchen_orders WHERE account_id = $1', [k.A.accountId])).rows
      .map(r => [r.branch_id === other ? 'başka şube' : r.ticket_id, r.status]));
    expect(await until(status, r => r[old.id] === 'DONE')).toEqual({ [old.id]: 'DONE', [today.id]: 'OPEN', [table.id]: 'OPEN', 'başka şube': 'OPEN' });
  });
});
