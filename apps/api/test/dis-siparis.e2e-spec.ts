/** Dış programdan müşteri, paket siparişi ve adisyon (docs/sozlesme/dis-siparis.md). */
import { randomUUID } from 'node:crypto';
import request from 'supertest';

import { ApiUsageRecorder } from '../src/api-access/api-key.guard';
import { PosEventsService } from '../src/pos/events.service';
import { as, setBusinessModel, signup, SignedUp } from './helpers';
import { Till, tillKit } from './pos-kasa-gun-kit';
import { istDay } from './pos5-kit';

jest.setTimeout(180_000);

const ALL = ['CUSTOMERS_WRITE', 'ORDERS_WRITE', 'TICKETS_WRITE', 'TICKETS_PAY', 'TICKETS_CANCEL'];

describe('dış programdan sipariş, adisyon ve müşteri', () => {
  let k: Till;
  let B: SignedUp;
  let kadikoy: string;
  let key: string;
  let other: string;
  let foreign: string;
  let old: string;
  let cup: string;
  let warehouse: string;

  const api = (who = k.A) => as(k.app, who.token, who.accountId);
  const newKey = async (body: object = {}, who = k.A) => (await api(who).post('/api-access/keys').send({ name: 'Çağrı merkezi', scope: 'READ_WRITE', ...body }).expect(201)).body.key as string;
  const post = (path: string, body: object, opts: { key?: string; op?: string | null } = {}) => {
    const r = request(k.app.getHttpServer()).post('/v1/' + path).set('Authorization', `Bearer ${opts.key ?? key}`);
    if (opts.op !== null) r.set('Idempotency-Key', opts.op ?? randomUUID());
    return r.send(body);
  };
  const get = (path: string, by = key) => request(k.app.getHttpServer()).get('/v1/' + path).set('Authorization', `Bearer ${by}`);
  const sql = async <T = any>(q: string, args: unknown[] = []) => (await k.db.query(q, args)).rows as T[];
  const count = async (table: string) => Number((await sql(`SELECT count(*) FROM ${table} WHERE branch_id = $1`, [k.A.branchId]))[0].count);
  const line = (item: string, quantity = 1, extra: object = {}) => ({ menuItemId: item, quantity, ...extra });
  const openTicket = async () => {
    const res = await post('tickets', { branchId: k.A.branchId, items: [line(k.items.cay)] });
    if (res.status !== 200) throw new Error(JSON.stringify(res.body));
    return res.body;
  };
  const cups = async () => Number((await sql('SELECT quantity FROM stock_levels WHERE warehouse_id = $1 AND product_id = $2', [warehouse, cup]))[0]?.quantity ?? 0);
  const order = (extra: object = {}) => ({ branchId: k.A.branchId, orderType: 'TAKEAWAY', paymentOnDelivery: 'CASH', items: [line(k.items.kebap)], ...extra });

  beforeAll(async () => {
    k = await tillKit('Dış sipariş lokantası', ['API_ACCESS', 'STOCK']);
    const { A } = k;
    await setBusinessModel(A.accountId, 'MULTI_BRANCH');
    kadikoy = (await api().post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    B = await signup(k.app, 'Başka lokanta');
    for (const m of ['API_ACCESS', 'POS']) await api(B).put('/modules/' + m).send({ enabled: true }).expect(200);
    key = await newKey({ dataGroups: ALL, branchIds: [A.branchId] });
    other = await newKey({ dataGroups: ALL, branchIds: [kadikoy] });
    foreign = await newKey({ dataGroups: ALL }, B);
    old = await newKey();

    // Çayın reçetesi: bir bardak.
    const unit = (await api().get('/stock/units').expect(200)).body.items.find((u: any) => /adet/i.test(u.name)).id;
    warehouse = (await api().get('/stock/warehouses').expect(200)).body.items.find((w: any) => w.branchId === A.branchId && w.isSales).id;
    const categoryId = (await api().post('/stock/categories').send({ businessId: A.businessId, name: 'Ambalaj' }).expect(201)).body.id;
    cup = (await api().post('/stock/products').send({ businessId: A.businessId, categoryId, name: 'Bardak', unitId: unit, type: 'RAW' }).expect(201)).body.id;
    await api().post('/stock/entries').send({ warehouseId: warehouse, entryDate: istDay(1), lines: [{ productId: cup, quantity: 100, unitId: unit, unitPrice: 150 }] }).expect(201);
    const [{ product_key: productKey }] = await sql('SELECT product_key FROM pos_menu_items WHERE id = $1', [k.items.cay]);
    await api().post('/stock/recipes').send({ businessId: A.businessId, kind: 'MENU', productKey, name: 'Çay', lines: [{ productId: cup, quantity: 1, unitId: unit }] }).expect(201);
    await api().put('/stock/sale-deduction/settings').send({ businessId: A.businessId, saleDeduction: true, allowNegative: true, restockReturns: false }).expect(200);
  });
  afterAll(async () => {
    await k?.app.get(ApiUsageRecorder).flush();
    await k?.close();
  });

  it('yazma izinleri ayrıdır: eski anahtar ve öteki izinler geçmez, izin yalnız okuma ve yazma anahtarına verilir', async () => {
    const calls: [string, string, object][] = [
      ['CUSTOMERS_WRITE', 'customers', {}], ['CUSTOMERS_WRITE', 'customers/find', {}], ['ORDERS_WRITE', 'orders', {}],
      ['TICKETS_WRITE', 'tickets', {}], ['TICKETS_WRITE', `tickets/${randomUUID()}/items`, {}], ['TICKETS_WRITE', `tickets/${randomUUID()}/note`, {}],
      ['TICKETS_WRITE', `tickets/${randomUUID()}/lock`, { seconds: 1 }], ['TICKETS_WRITE', `tickets/${randomUUID()}/unlock`, { x: 1 }],
      ['TICKETS_PAY', `tickets/${randomUUID()}/close`, {}], ['TICKETS_CANCEL', `tickets/${randomUUID()}/cancel`, {}],
    ];
    const wide = await newKey({ dataGroups: ['SALES', 'STAFF', 'STOCK', 'CATALOG_WRITE'] });
    for (const [group, path, body] of calls) {
      const rest = await newKey({ dataGroups: ALL.filter((g) => g !== group) });
      for (const by of [old, wide, rest]) expect((await post(path, body, { key: by }).expect(403)).body.code).toBe('SCOPE');
      expect((await post(path, body).expect(400)).body.code).toBe('VALIDATION');
    }
    await get('tickets?branchId=' + k.A.branchId, old).expect(403);
    await request(k.app.getHttpServer()).get('/v1/branches').set('Authorization', `Bearer ${old}`).expect(200);
    for (const group of ALL) await api().post('/api-access/keys').send({ name: 'Olmaz', scope: 'READ', dataGroups: [group] }).expect(400);
    expect((await api().get('/api-access/keys').expect(200)).body.acceptsOrderGroups).toBe(true);
    expect((await api().get('/api-access/keys').expect(200)).body.acceptsTicketCancel).toBe(true);
  });

  it('müşteri ve paket siparişi bir kez açılır, fiyat sunucudan gelir, mutfağa pano onayıyla gider', async () => {
    const { A, items } = k;
    const person = { branchId: A.branchId, name: 'Ayşe Yılmaz', phone: '0532 111 22 33', address: 'Lale Sokak 5', addressNote: 'Zil bozuk' };
    const op = randomUUID();
    const [one, two] = await Promise.all([post('customers', person, { op }), post('customers', person, { op })]);
    expect([one.status, two.status]).toEqual([200, 200]);
    expect([one.body.replayed, two.body.replayed].sort()).toEqual([false, true]);
    const { customerId, addressId } = one.body;
    expect(one.body).toMatchObject({ customerId: two.body.customerId, addressId: expect.any(String), created: true, nameMatches: true });
    // Aynı numara başka adla gelirse kayıtlı kart kullanılır; ad değişmez ve sızmaz.
    const again = (await post('customers', { ...person, name: 'Başka Ad', addressNote: undefined }).expect(200));
    expect(again.body).toEqual({ customerId, addressId, created: false, nameMatches: false, replayed: false });
    expect(await sql('SELECT c.name, a.note FROM pos_customers c JOIN pos_addresses a ON a.customer_id = c.id WHERE c.branch_id = $1', [A.branchId])).toEqual([{ name: 'Ayşe Yılmaz', note: 'Zil bozuk' }]);
    expect((await post('customers/find', { branchId: A.branchId, phone: '+905321112233' }, { op: null }).expect(200)).body).toEqual({ customerId, name: expect.stringMatching(/^Ayşe Y\.?$/) });
    await post('customers/find', { branchId: A.branchId, phone: '0532111' }, { op: null }).expect(400);
    await post('customers/find', { branchId: B.branchId, phone: person.phone }, { op: null, key: foreign }).expect(404);

    const body = order({ orderType: 'DELIVERY', customerId, addressId, items: [line(items.kebap, 2)], note: 'Az acılı', expectedTotal: 600 });
    const send = randomUUID();
    const pair = await Promise.all([post('orders', body, { op: send }), post('orders', body, { op: send })]);
    expect(pair.map((r) => r.status)).toEqual([200, 200]);
    expect(pair[0].body.orderId).toBe(pair[1].body.orderId);
    expect(pair[0].body).toMatchObject({ total: 600, status: 'PENDING', ticketId: expect.any(String) });
    expect((await post('orders', { ...body, note: 'Çok acılı' }, { op: send }).expect(409)).body.code).toBe('IDEMPOTENCY_CONFLICT');
    expect(await count('pos_deliveries')).toBe(1);
    const [d] = await sql('SELECT d.status, payment_channel, collected, timeline, t.total, t.opened_by_name FROM pos_deliveries d JOIN pos_tickets t ON t.id = d.ticket_id WHERE d.branch_id = $1', [A.branchId]);
    expect(d).toMatchObject({ status: 'PENDING', payment_channel: 'CASH', collected: false, total: 60_000, opened_by_name: 'Dış program: Çağrı merkezi' });
    expect(JSON.stringify(d.timeline)).toContain('Dış program: Çağrı merkezi');
    const kitchen = () => sql('SELECT status FROM pos_kitchen_items WHERE ticket_id = $1', [pair[0].body.ticketId]);
    expect(await kitchen()).toEqual([]);
    await k.M().post('/pos/terminal/delivery/orders/' + pair[0].body.orderId).send({ action: 'approve', minutes: 15 }).expect(201);
    expect(await kitchen()).toHaveLength(1);

    // Dış fiyat atlanmaz, açık hata olur; tutmayan toplam ve ön ödeme de sipariş açmaz.
    for (const bad of [{ items: [line(items.kebap, 1, { unitPrice: 1 })] }, { discount: 10 }, { items: [line(items.kebap, 1, { taxRate: 1 })] }]) {
      expect((await post('orders', order(bad)).expect(400)).body.code).toBe('PRICE_NOT_ALLOWED');
    }
    expect((await post('orders', order({ expectedTotal: 1 })).expect(409)).body).toMatchObject({ code: 'TOTAL_CHANGED', total: 300 });
    await post('orders', order({ paymentOnDelivery: 'ONLINE' })).expect(400);
    expect((await post('orders', order(), { op: null }).expect(400)).body.code).toBe('IDEMPOTENCY_REQUIRED');
    // Başka şube, başka hesap ve başka şubenin müşterisi.
    expect((await post('orders', order(), { key: other }).expect(403)).body.code).toBe('BRANCH_SCOPE');
    await post('orders', order(), { key: foreign }).expect(404);
    await post('orders', order({ branchId: kadikoy, customerId }), { key: other }).expect(404);
    expect(await count('pos_deliveries')).toBe(1);
    expect(await sql("SELECT meta->>'route' AS route, actor_user_id FROM audit_logs WHERE account_id = $1 AND action = 'api.order_written' ORDER BY created_at", [A.accountId])).toEqual([
      { route: 'customers', actor_user_id: null }, { route: 'customers', actor_user_id: null }, { route: 'orders', actor_user_id: null },
    ]);
    // Telefon istek kaydına düşmez.
    await k.app.get(ApiUsageRecorder).flush();
    const logs = await sql('SELECT to_jsonb(r) AS row FROM api_request_logs r WHERE account_id = $1', [A.accountId]);
    // Rastgele kimlik ve zaman damgasında aynı rakamlar çıkabilir; metin alanlarına bakılır, yoldaki kimlik çıkarılır.
    expect(logs.some(({ row }) => row.path.endsWith('/customers/find'))).toBe(true);
    for (const { row: { id, account_id, key_id, created_at, ...text } } of logs) expect(JSON.stringify(text).replace(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, '<kimlik>')).not.toMatch(/5321112233|0532/);
  });

  it('adisyon açılır, ürün eklenir ve kapatılır: tekrar ikinci kayıt üretmez, stok ve kasa satış ekranıyla aynıdır', async () => {
    const { A, items, methods } = k;
    const before = { tickets: await count('pos_tickets'), cups: await cups() };
    const op = randomUUID();
    const body = { branchId: A.branchId, items: [line(items.cay, 2)] };
    const opened = await Promise.all([post('tickets', body, { op }), post('tickets', body, { op })]);
    expect(opened.map((r) => r.status)).toEqual([200, 200]);
    const id = opened[0].body.ticketId;
    expect(opened[1].body.ticketId).toBe(id);
    expect(opened[0].body).toMatchObject({ status: 'OPEN', total: 40, paid: 0, remaining: 40 });
    expect(await count('pos_tickets')).toBe(before.tickets + 1);

    const add = randomUUID();
    const added = await Promise.all([post(`tickets/${id}/items`, { items: [line(items.kebap)] }, { op: add }), post(`tickets/${id}/items`, { items: [line(items.kebap)] }, { op: add })]);
    expect(added.map((r) => [r.status, r.body.total])).toEqual([[200, 340], [200, 340]]);
    expect((await post(`tickets/${id}/items`, { items: [line(items.kebap, 2)] }, { op: add }).expect(409)).body.code).toBe('IDEMPOTENCY_CONFLICT');
    // Bir satır geçersizse hiçbiri eklenmez.
    await post(`tickets/${id}/items`, { items: [line(items.cay), line(randomUUID())] }).expect(400);
    expect((await post(`tickets/${id}/items`, { items: [line(items.cay, 1, { price: 0 })] }).expect(400)).body.code).toBe('PRICE_NOT_ALLOWED');
    expect((await get('tickets/' + id).expect(200)).body).toMatchObject({ total: 340, lines: [{ name: 'Çay', quantity: 2, total: 40 }, { name: 'Kebap', quantity: 1, total: 300 }] });
    expect(await sql('SELECT count(*)::int AS n FROM pos_ticket_lines WHERE ticket_id = $1 AND sent_at IS NULL', [id])).toEqual([{ n: 0 }]);
    expect(await sql('SELECT count(*)::int AS n FROM pos_kitchen_items WHERE ticket_id = $1', [id])).toEqual([{ n: 2 }]);
    expect(await cups()).toBe(before.cups - 2);
    expect((await k.M().get('/pos/tickets').expect(200)).body.find((t: any) => t.id === id)).toMatchObject({ total: 34_000, openedByName: 'Dış program: Çağrı merkezi' });

    // Başka şube ve başka hesap adisyonu görmez.
    for (const by of [other, foreign]) {
      await get('tickets/' + id, by).expect(404);
      await post(`tickets/${id}/items`, { items: [line(items.cay)] }, { key: by }).expect(404);
      await post(`tickets/${id}/close`, { paymentMethodId: methods.cash.id, expectedRemaining: 340 }, { key: by }).expect(404);
    }
    expect((await get('tickets?branchId=' + A.branchId, other).expect(403)).body.code).toBe('BRANCH_SCOPE');

    // Kasa kapalıyken nakit alınmaz; reddedilen istek aynı kimlikle yinelenir.
    const close = randomUUID();
    const pay = { paymentMethodId: methods.cash.id, expectedRemaining: 340, tendered: 400 };
    expect((await post(`tickets/${id}/close`, pay, { op: close }).expect(409)).body.code).toBe('DRAWER_REQUIRED');
    const till = await k.open(0);
    expect((await post(`tickets/${id}/close`, { ...pay, expectedRemaining: 1 }).expect(409)).body).toMatchObject({ code: 'TOTAL_CHANGED', remaining: 340 });
    for (const m of [methods.meal, methods.mobile, methods.unpaid]) expect((await post(`tickets/${id}/close`, { paymentMethodId: m.id, expectedRemaining: 340 }).expect(400)).body.code).toBe('PAYMENT_METHOD_NOT_ALLOWED');
    const closed = await Promise.all([post(`tickets/${id}/close`, pay, { op: close }), post(`tickets/${id}/close`, pay, { op: close })]);
    expect(closed.map((r) => [r.status, r.body.status, r.body.paid, r.body.remaining, r.body.change])).toEqual([[200, 'PAID', 340, 0, 60], [200, 'PAID', 340, 0, 60]]);
    expect(await sql('SELECT amount, tendered, change, kind, drawer_session_id, taken_by_name FROM pos_ticket_payments WHERE ticket_id = $1', [id])).toEqual([
      { amount: 34_000, tendered: 40_000, change: 6_000, kind: 'CASH', drawer_session_id: till.id, taken_by_name: 'Dış program: Çağrı merkezi' },
    ]);
    expect(await sql('SELECT status, total FROM sales WHERE external_id = $1', [id])).toEqual([{ status: 'COMPLETED', total: 34_000 }]);
    expect(await cups()).toBe(before.cups - 2);
    expect((await post(`tickets/${id}/items`, { items: [line(items.cay)] }).expect(409)).body.code).toBe('TICKET_CLOSED');
    // Kaydı silinen eski kimlik yine ikinci adisyon açmaz.
    await sql('DELETE FROM api_write_requests WHERE account_id = $1 AND request_id = $2', [A.accountId, op]);
    expect((await post('tickets', body, { op }).expect(409)).body.code).toBe('IDEMPOTENCY_EXPIRED');
    expect(await count('pos_tickets')).toBe(before.tickets + 1);
  });

  it('açık adisyona not kasada görünür, kasanın notunu silmez; kapanmış adisyon, paket ve başka şube reddedilir', async () => {
    const { M, kit, items, methods, cashier } = k;
    let t = await k.ticketWith(M(), [[items.cay, 1]]);
    t = (await kit.cmd(M(), t, { type: 'SET_TICKET_NOTE', ticketNote: 'Pencere kenarı' })).ticket;
    // Adisyon kasada açıkken de not bırakılır; ürün ve ödeme beklemelidir.
    await M().post(`/pos/tickets/${t.id}/lock`).send({}).expect(200);
    const op = randomUUID();
    const both = await Promise.all([post(`tickets/${t.id}/note`, { note: 'Oda 204 havlu istedi' }, { op }), post(`tickets/${t.id}/note`, { note: 'Oda 204 havlu istedi' }, { op })]);
    expect(both.map((r) => r.status)).toEqual([200, 200]);
    expect((await M().get('/pos/tickets/' + t.id).expect(200)).body).toMatchObject({ ticketNote: 'Pencere kenarı · Oda 204 havlu istedi' });
    const busy = (await post(`tickets/${t.id}/items`, { items: [line(items.cay)] }).expect(409)).body;
    expect(busy.code).toBe('TICKET_LOCKED');
    expect(JSON.stringify(busy)).not.toMatch(new RegExp(`Mine|${cashier.name}`));
    expect((await post(`tickets/${t.id}/close`, { paymentMethodId: methods.cash.id, expectedRemaining: 20 }).expect(409)).body.code).toBe('TICKET_LOCKED');
    await post(`tickets/${t.id}/note`, { note: 'x'.repeat(141) }).expect(400);
    await post(`tickets/${t.id}/note`, { note: '   ' }).expect(400);
    await post(`tickets/${t.id}/note`, { note: 'y'.repeat(140) }).expect(200);
    await post(`tickets/${t.id}/note`, { note: 'z'.repeat(140) }).expect(409).expect((r) => expect(r.body.code).toBe('NOTE_FULL'));
    for (const by of [other, foreign]) await post(`tickets/${t.id}/note`, { note: 'Olmaz' }, { key: by }).expect(404);

    const [paket] = await sql('SELECT ticket_id FROM pos_deliveries WHERE branch_id = $1', [k.A.branchId]);
    expect((await post(`tickets/${paket.ticket_id}/note`, { note: 'Olmaz' }).expect(409)).body.code).toBe('TICKET_DELIVERY');
    t = (await M().get('/pos/tickets/' + t.id).expect(200)).body;
    await k.pay(t, methods.cash);
    expect((await post(`tickets/${t.id}/note`, { note: 'Geç kaldı' }).expect(409)).body.code).toBe('TICKET_CLOSED');
  });

  it('adisyon dışarıdan iptal edilir: sebep listeden, stok geri döner, ödenmiş ve onay isteyen adisyon iptal edilmez', async () => {
    const { A, items, methods } = k;
    const { cancelReasons } = (await get('tickets/options?branchId=' + A.branchId).expect(200)).body;
    expect(cancelReasons).toContainEqual({ name: 'Müşteri ayrıldı', needsNote: false });
    const before = await cups();
    const { ticketId: id } = await openTicket();
    expect(await cups()).toBe(before - 1);
    const body = { reason: 'Müşteri ayrıldı', note: 'Telefonla vazgeçti', expectedTotal: 20 };
    const refused = async (b: object, code: string, status: number, opts = {}) => expect((await post(`tickets/${id}/cancel`, b, opts).expect(status)).body.code).toBe(code);
    await refused({ ...body, reason: 'Uydurma' }, 'POS_REASON_INVALID', 400);
    await refused({ ...body, reason: undefined }, 'VALIDATION', 400);
    await refused({ reason: body.reason }, 'VALIDATION', 400);
    await refused({ ...body, expectedTotal: 19 }, 'TOTAL_CHANGED', 409);
    for (const by of [other, foreign]) await refused(body, 'NOT_FOUND', 404, { key: by });

    // Onay kuralı dış programı da bağlar; onay kasada verilir.
    const [rule] = await sql(`INSERT INTO pos_approval_rules (id, account_id, business_id, action, enabled, threshold, updated_at) VALUES (gen_random_uuid(), $1, $2, 'TICKET_CANCEL', true, 0, now())
      ON CONFLICT DO NOTHING RETURNING id`, [A.accountId, A.businessId]);
    expect(rule).toBeDefined();
    await refused(body, 'APPROVAL_REQUIRED', 409);
    await sql('DELETE FROM pos_approval_rules WHERE id = $1', [rule.id]);

    const op = randomUUID();
    const done = await Promise.all([post(`tickets/${id}/cancel`, body, { op }), post(`tickets/${id}/cancel`, body, { op })]);
    expect(done.map((r) => [r.status, r.body.status, r.body.remaining])).toEqual([[200, 'CANCELLED', 0], [200, 'CANCELLED', 0]]);
    expect(done.map((r) => r.body.replayed).sort()).toEqual([false, true]);
    expect(await sql('SELECT status, cancel_reason, cancel_note, cancelled_by_name FROM pos_tickets WHERE id = $1', [id])).toEqual([
      { status: 'CANCELLED', cancel_reason: 'Müşteri ayrıldı', cancel_note: 'Telefonla vazgeçti', cancelled_by_name: 'Dış program: Çağrı merkezi' },
    ]);
    expect(await sql("SELECT amount FROM pos_ticket_events WHERE ticket_id = $1 AND type = 'CANCEL_TICKET'", [id])).toEqual([{ amount: 2_000 }]);
    expect(await cups()).toBe(before);
    await refused(body, 'TICKET_CLOSED', 409);

    // Parası alınmış adisyon.
    const t = await k.ticketWith(k.M(), [[items.cay, 2]]);
    await k.kit.cmd(k.M(), t, { type: 'PAY', paymentMethodId: methods.card.id, mode: 'AMOUNT', amount: 1_000 });
    await k.M().post(`/pos/tickets/${t.id}/unlock`).send({}).expect(200);
    expect((await post(`tickets/${t.id}/cancel`, { ...body, expectedTotal: 40 }).expect(409)).body.code).toBe('POS_TICKET_PAID');
    const paid = (await k.M().get('/pos/tickets/' + t.id).expect(200)).body;
    await k.kit.cmd(k.M(), paid, { type: 'PAYMENT_VOID', paymentId: paid.payments[0].id, reason: 'Yanlış yöntem' });
    const free = (await k.M().get('/pos/tickets/' + t.id).expect(200)).body;
    await k.kit.cmd(k.M(), free, { type: 'CANCEL_TICKET', reason: 'Müşteri ayrıldı' });
  });

  it('dış programın tuttuğu adisyona kasa ve başka program yazamaz; kendisi yazar, bırakınca ya da süre dolunca açılır', async () => {
    const { A, items } = k;
    const rival = await newKey({ name: 'Başka program', dataGroups: ALL, branchIds: [A.branchId] });
    const { ticketId: id } = await openTicket();
    const lockedFor = async (seconds: number) => {
      const from = Date.now();
      const { body } = await post(`tickets/${id}/lock`, { seconds }).expect(200);
      expect(Date.parse(body.lockedUntil) - from).toBeGreaterThanOrEqual(seconds * 1000);
      expect(Date.parse(body.lockedUntil) - from).toBeLessThan(seconds * 1000 + 20_000);
    };
    await lockedFor(60);
    await lockedFor(300);
    await post(`tickets/${id}/lock`, { seconds: 301 }).expect(400);

    const view = (await k.M().get('/pos/tickets/' + id).expect(200)).body;
    expect(view.lock).toMatchObject({ name: 'Dış program: Çağrı merkezi', terminalId: null });
    const till = () => k.M().post(`/pos/tickets/${id}/commands`).send({ clientOpId: randomUUID(), version: view.version, type: 'ADD_ITEM', menuItemId: items.cay, quantity: 1 });
    expect((await till().expect(409)).body.code).toBe('TICKET_LOCKED');
    expect((await k.M().post(`/pos/tickets/${id}/lock`).send({}).expect(409)).body.code).toBe('TICKET_LOCKED');
    for (const [path, body] of [['lock', {}], ['items', { items: [line(items.cay)] }], ['cancel', { reason: 'Müşteri ayrıldı', expectedTotal: 20 }]] as const) {
      expect((await post(`tickets/${id}/${path}`, body, { key: rival }).expect(409)).body.code).toBe('TICKET_LOCKED');
    }
    expect((await post(`tickets/${id}/unlock`, {}, { key: rival }).expect(200)).body.released).toBe(false);

    // Tutan program ürün ekler; kira ve süresi aynen kalır.
    expect((await post(`tickets/${id}/items`, { items: [line(items.cay)] }).expect(200)).body.total).toBe(40);
    const after = (await k.M().get('/pos/tickets/' + id).expect(200)).body;
    expect(after.lock.expiresAt).toBe(view.lock.expiresAt);
    expect((await post(`tickets/${id}/unlock`, {}).expect(200)).body).toMatchObject({ status: 'OPEN', released: true });
    expect((await k.M().post(`/pos/tickets/${id}/lock`).send({}).expect(200)).body.ticket.lock.name).toMatch(/^Mine/);
    // Kasada açıkken dış program alamaz ve kasanın kirasını bırakamaz.
    expect((await post(`tickets/${id}/lock`, {}).expect(409)).body.code).toBe('TICKET_LOCKED');
    expect((await post(`tickets/${id}/unlock`, {}).expect(200)).body.released).toBe(false);
    expect((await post(`tickets/${id}/cancel`, { reason: 'Müşteri ayrıldı', expectedTotal: 40 }).expect(409)).body.code).toBe('TICKET_LOCKED');
    await k.M().post(`/pos/tickets/${id}/unlock`).send({}).expect(200);

    // Süre dolunca kasa beklemeden alır.
    await lockedFor(10);
    await sql("UPDATE pos_tickets SET lock_expires_at = now() at time zone 'utc' - interval '1 second' WHERE id = $1", [id]);
    await k.M().post(`/pos/tickets/${id}/lock`).send({}).expect(200);
    await k.M().post(`/pos/tickets/${id}/unlock`).send({}).expect(200);
    // İptal kirayı da kaldırır.
    await lockedFor(10);
    await post(`tickets/${id}/cancel`, { reason: 'Müşteri ayrıldı', expectedTotal: 40 }).expect(200);
    expect(await sql('SELECT status, lock_membership_id FROM pos_tickets WHERE id = $1', [id])).toEqual([{ status: 'CANCELLED', lock_membership_id: null }]);
  });

  it('masa, kart, yazarkasa ve gün sonu kuralları aynı kalır', async () => {
    const { A, items, methods, kit } = k;
    const area = (await api().post('/pos/areas').send({ branchId: A.branchId, name: 'Salon' }).expect(201)).body;
    await api().put(`/pos/areas/${area.id}/layout`).send({ layoutVersion: 1, tables: [{ name: 'M1', shape: 'RECT', x: 0, y: 0, w: 1, h: 1, rotation: 0, seats: 4 }], fixtures: [] }).expect(200);
    const options = (await get('tickets/options?branchId=' + A.branchId).expect(200)).body;
    expect(options.tables).toEqual([{ id: expect.any(String), name: 'M1', area: 'Salon' }]);
    expect(options.paymentMethods.every((m: any) => ['CASH', 'CARD'].includes(m.kind))).toBe(true);
    const tableId = options.tables[0].id;
    // Terminalde görünen bölüm ayarı dış programı durdurmaz: bağlantının terminali yoktur.
    const terrace = (await api().post('/pos/areas').send({ branchId: A.branchId, name: 'Teras' }).expect(201)).body;
    await k.putSettings({ areaIds: [terrace.id] });
    // Ayrı kimlikli eşzamanlı iki istek de masaya ikinci adisyon açmaz.
    const pair = await Promise.all([0, 1].map(() => post('tickets', { branchId: A.branchId, tableId, items: [line(items.tatli)] })));
    expect(pair.map((r) => r.body.code ?? r.status).sort()).toEqual([200, 'TABLE_OCCUPIED']);
    const t = pair.find((r) => r.status === 200)!.body;
    expect(t).toMatchObject({ table: 'M1', orderType: 'DINE_IN', total: 100 });
    expect((await get('tickets?branchId=' + A.branchId).expect(200)).body.tickets).toMatchObject([{ ticketId: t.ticketId, table: 'M1', remaining: 100 }]);
    await k.putSettings({ areaIds: [] });

    // Cihaz onayı zorunlu kart dışarıdan alınmaz.
    await sql('UPDATE pos_payment_methods SET allow_close_without_integration = false WHERE id = $1', [methods.card.id]);
    await post(`tickets/${t.ticketId}/close`, { paymentMethodId: methods.card.id, expectedRemaining: 100 }).expect(409).expect((r) => expect(r.body.code).toBe('TERMINAL_UNAVAILABLE'));
    await sql('UPDATE pos_payment_methods SET allow_close_without_integration = true WHERE id = $1', [methods.card.id]);
    await sql("INSERT INTO pos_fiscal_configs (branch_id, account_id, integration) VALUES ($1, $2, 'AUTO')", [A.branchId, A.accountId]);
    expect((await post(`tickets/${t.ticketId}/close`, { paymentMethodId: methods.card.id, expectedRemaining: 100 }).expect(409)).body.code).toBe('FISCAL_DEVICE_REQUIRED');
    await sql('DELETE FROM pos_fiscal_configs WHERE branch_id = $1', [A.branchId]);
    // Otomatik kapanma kapalıyken de tek istek öder ve kapatır.
    await k.putSettings({ autoCloseOnPaid: false });
    expect((await post(`tickets/${t.ticketId}/close`, { paymentMethodId: methods.card.id, expectedRemaining: 100 }).expect(200)).body).toMatchObject({ status: 'PAID', paid: 100, change: 0 });
    await k.putSettings({ autoCloseOnPaid: true });

    // Ürünsüz açılış da satış ekranına anında yayılır.
    const publish = jest.spyOn(k.app.get(PosEventsService), 'publish');
    const empty = (await post('tickets', { branchId: A.branchId }).expect(200)).body.ticketId;
    expect(publish).toHaveBeenCalledWith(A.branchId, expect.objectContaining({ type: 'ticket', ticketId: empty }));
    publish.mockRestore();
    await kit.cmd(k.M(), { id: empty, version: 1 }, { type: 'DISCARD' });

    // Gün sonu: nakit iki satış (340 + 20) ve kart farksız kapanır.
    const { session } = await k.state();
    const late = await openTicket();
    await kit.cmd(k.M(), { id: late.ticketId, version: (await k.M().get('/pos/tickets/' + late.ticketId)).body.version }, { type: 'CANCEL_TICKET', reason: 'Müşteri ayrıldı' });
    const [paket] = await sql('SELECT id FROM pos_deliveries WHERE branch_id = $1', [A.branchId]);
    await k.M().post('/pos/terminal/delivery/orders/' + paket.id).send({ action: 'cancel', reason: 'Müşteri ayrıldı' }).expect(201);
    const day = await k.count(session.id, { cash: 36_000, banks: [{ name: 'Garanti', amount: 10_000 }], endDay: true });
    expect(day).toMatchObject({ z: { total: 46_000, receiptCount: 3, cashTotal: 36_000, cardTotal: 10_000 } });
    // Gün bitti: ne yeni satış ne ödeme yazılır, iz kalmaz.
    const tickets = await count('pos_tickets');
    expect((await post('tickets', { branchId: A.branchId, items: [line(items.cay)] }).expect(409)).body.code).toBe('DAY_CLOSED');
    expect(await count('pos_tickets')).toBe(tickets);
  });

  it('satış ekranı kapalı şubeye yazılmaz; müşteri uçlarının ayrı istek sınırı vardır', async () => {
    const path = `/modules/branches/${kadikoy}/policy`;
    const { revision } = (await api().get(path).expect(200)).body;
    await api().put(path).send({ revision, blocked: ['POS'] }).expect(200);
    expect((await post('tickets', { branchId: kadikoy }, { key: other }).expect(403)).body.code).toBe('MODULE_DISABLED');
    const seen = new Set<number>();
    for (let i = 0; i < 31; i++) seen.add((await post('customers/find', { branchId: k.A.branchId, phone: `0533000${String(1000 + i)}` }, { key: foreign, op: null })).status);
    expect([...seen].sort()).toEqual([404, 429]);
  });
});
