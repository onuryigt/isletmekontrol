import { pos5Setup, Pos5 } from './pos5-kit';
jest.setTimeout(240_000);
describe('zz713', () => {
  let k: Pos5; const api = () => k.kit.api(k.A); const out: any[] = [];
  const list = async () => (await api().get('/pos/menu/steady-prices').query({ businessId: k.A.businessId }).expect(200)).body.items;
  beforeAll(async () => { k = await pos5Setup('ZZ Kafe'); });
  afterAll(async () => { require('fs').writeFileSync('/tmp/zz713.txt', out.map((x) => JSON.stringify(x)).join('\n')); await k?.close(); });
  const yay = (key: string) => k.db.query(`WITH src AS (SELECT s.*, i.id AS item_id FROM sales s JOIN sale_items i ON i.sale_id=s.id WHERE i.product_key=$1 AND s.type='SALE' LIMIT 1), n AS (INSERT INTO sales SELECT (jsonb_populate_record(NULL::sales, to_jsonb(src) - 'item_id' || jsonb_build_object('id', gen_random_uuid(), 'external_id', $1 || g, 'sold_at', now() - make_interval(days => g % 30 + 1), 'business_date', current_date - (g % 30 + 1)))).* FROM src, generate_series(1,60) g RETURNING id) INSERT INTO sale_items SELECT (jsonb_populate_record(NULL::sale_items, to_jsonb(i) || jsonb_build_object('id', gen_random_uuid(), 'sale_id', n.id))).* FROM n, src JOIN sale_items i ON i.id=src.item_id`, [key]);
  it('set menü payı', async () => {
    const mk = (b: any) => api().post('/pos/menu/items').send({ businessId: k.A.businessId, taxRateBp: 1000, ...b }).expect(201).then((r: any) => r.body);
    const corba = await mk({ name: 'Günün çorbası', price: 10000, openPrice: true }); const ana = await mk({ name: 'Ana yemek', price: 20000 }); const menu = await mk({ name: 'Öğle menüsü', price: 25000, kind: 'SET' });
    const slot = async (name: string, id: string) => { const r = await api().post('/pos/set-slots').send({ businessId: k.A.businessId, name, minSelect: 1, maxSelect: 1, allowRepeat: false, items: [{ menuItemId: id }] }); out.push(['slot', r.status, r.body.message]); return r.body.id; };
    const a = await slot('Çorba', corba.id), b = await slot('Ana', ana.id); const pu = await api().put(`/pos/menu/items/${menu.id}/set-slots`).send({ businessId: k.A.businessId, slots: [{ slotId: a }, { slotId: b }] }); const pu2 = pu.status < 300 ? pu : await api().put(`/pos/menu/items/${menu.id}/set-slots`).send({ slots: [{ slotId: a }, { slotId: b }] }); out.push(['bağla', pu2.status, pu2.body.message]);
    let t = (await k.M().post('/pos/tickets').send({ clientOpId: require('crypto').randomUUID() })).body.ticket; t = (await k.kit.cmd(k.M(), t, { type: 'ADD_ITEM', menuItemId: menu.id, quantity: 1, components: [{ slotId: a, menuItemId: corba.id, quantity: 1 }, { slotId: b, menuItemId: ana.id, quantity: 1 }] })).ticket; await k.kit.cmd(k.M(), t, { type: 'PAY', paymentMethodId: k.methods.cash.id });
    out.push(['satır', (await k.db.query(`SELECT name, unit_price, in_bundle FROM sale_items WHERE product_key=$1`, [corba.productKey])).rows]); await yay(corba.productKey); out.push(['öneri', await list()]);
  });
  it('kanal fiyatı', async () => {
    const pasta = (await api().post('/pos/menu/items').send({ businessId: k.A.businessId, name: 'Pasta', price: 0, taxRateBp: 1000, openPrice: true }).expect(201)).body;
    await k.db.query(`INSERT INTO pos_channel_prices (id, account_id, branch_id, channel, target, price) VALUES (gen_random_uuid(), $1, $2, 'TAKEAWAY', $3, 35000)`, [k.A.accountId, k.A.branchId, 'item:' + pasta.id]);
    const sat = async (b: any, x: any) => { let t = (await k.M().post('/pos/tickets').send({ clientOpId: require('crypto').randomUUID() })).body.ticket; const r = await k.kit.cmd(k.M(), t, { type: 'ADD_ITEM', menuItemId: pasta.id, quantity: 1, ...x }); return r.ticket; };
    const t = await sat({ orderType: 'TAKEAWAY' }, { unitPrice: 40000 }); out.push(['elle paket', t.orderType, t.lines?.[0]?.unitPrice]); await k.kit.cmd(k.M(), t, { type: 'PAY', paymentMethodId: k.methods.cash.id }); await yay(pasta.productKey); out.push(['öneri', await list()]);
    await api().patch(`/pos/menu/items/${pasta.id}`).send({ openPrice: false, price: 40000 }).expect(200); const u = await sat({ orderType: 'TAKEAWAY' }, {}); out.push(['sabitlenince paket', u.orderType, u.lines?.[0]?.unitPrice]); const v = await sat({}, {}); out.push(['salon', v.orderType, v.lines?.[0]?.unitPrice]);
  });
});
