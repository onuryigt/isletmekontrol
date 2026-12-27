/**
 * Fişsiz iade: asıl adisyon bulunamadığında ürün ve yöntem seçilir. Para açık kasadan çıkar,
 * iade fişi ciroya ve KDV'ye eksi yazılır; hesap sahibi dışında herkes ikinci onay ister.
 */
import { randomUUID } from 'node:crypto';

import { Till, tillKit } from './pos-kasa-gun-kit';
import { istDay, pos5Setup, Pos5 } from './pos5-kit';

jest.setTimeout(180_000);

describe('fişsiz iade', () => {
  let k: Pos5;
  let reason: string;
  let O: ReturnType<Pos5['W']>;
  let methodId: string;
  let ownerId: string;
  const send = (who: ReturnType<Pos5['W']>, body: object) => who.post('/pos/loose-refunds').send({ clientOpId: randomUUID(), reason, methodId, items: [{ menuItemId: k.items.kebap, quantity: 1 }], ...body });
  const count = async (table: string) => (await k.db.query(`SELECT count(*)::int AS n FROM ${table} WHERE account_id = $1`, [k.A.accountId])).rows[0].n;
  const report = async () => (await k.M().get('/pos/reports/x?scope=branch').expect(200)).body;
  const stock = async () => (await k.db.query("SELECT COALESCE(sum(quantity), 0)::float8 AS q FROM stock_movements WHERE account_id = $1 AND source_type LIKE 'SALE%'", [k.A.accountId])).rows[0].q;

  beforeAll(async () => {
    k = await pos5Setup('İade Kafe', ['STOCK']);
    const api = k.kit.api(k.A);
    const { businessId } = k.A;
    methodId = k.methods.cash.id;
    const unitId = (await api.get('/stock/units').expect(200)).body.items.find((u: any) => u.abbreviation === 'adet').id;
    const categoryId = (await api.post('/stock/categories').send({ businessId, name: 'Hammadde' }).expect(201)).body.id;
    const productId = (await api.post('/stock/products').send({ businessId, categoryId, name: 'Kebaplık et', unitId, type: 'RAW' }).expect(201)).body.id;
    await api.post(`/stock/products/${productId}/costs`).send({ unitId, unitCost: 5_000 }).expect(201);
    const productKey = (await api.get('/pos/menu').query({ businessId }).expect(200)).body.items.find((i: any) => i.id === k.items.kebap).productKey;
    await api.post('/stock/recipes').send({ businessId, kind: 'MENU', productKey, name: 'Kebap', lines: [{ productId, quantity: 2, unitId }] }).expect(201);
    await api.put('/stock/sale-deduction/settings').send({ businessId, saleDeduction: true, allowNegative: true, restockReturns: true }).expect(200);
    reason = (await k.M().get('/pos/terminal/ops').expect(200)).body.reasons.REFUND[0].name;
    ownerId = (await k.db.query('SELECT id FROM memberships WHERE account_id = $1 AND user_id = $2', [k.A.accountId, k.A.userId])).rows[0].id;
    await api.put(`/pos/staff/${ownerId}/pin`).send({ pin: '9753' }).expect(200);
    O = k.kit.terminal(k.deviceToken, await k.kit.login(k.deviceToken, ownerId, '9753'));
  });
  afterAll(async () => k?.close());

  it('varsayılan kapalıdır', async () => {
    expect((await send(O, {}).expect(403)).body.code).toBe('POS_LOOSE_REFUND_OFF');
    await k.putSettings({ looseRefund: true });
  });

  it('yönetici de tek başına yapamaz; onaysız deneme iz bırakmaz', async () => {
    const before = [await count('pos_tickets'), await count('pos_refunds'), await count('sales')];
    for (const who of [k.W(), k.M()]) {
      const { body } = await send(who, {}).expect(403);
      expect(body.action).toBe('REFUND');
      expect(body.details).toContain('Fişsiz iade her zaman başka bir yetkilinin onayını ister.');
    }
    expect((await send(k.M(), k.approve()).expect(400)).body.code).toBe('POS_APPROVER_SELF');
    expect((await send(k.W(), { ...k.approve(), reason: undefined }).expect(400)).body.code).toBe('POS_REASON_REQUIRED');
    expect((await send(k.W(), { ...k.approve(), methodId: k.methods.unpaid.id }).expect(400)).body.code).toBe('POS_REFUND_INVALID');
    expect((await send(k.W(), { ...k.approve(), amount: 30_001 }).expect(400)).body.code).toBe('POS_REFUND_INVALID');
    await send(k.W(), { ...k.approve(), items: [] }).expect(400);
    expect([await count('pos_tickets'), await count('pos_refunds'), await count('sales')]).toEqual(before);
  });

  it('nakit iade kasadan çıkar, iade fişi yazılır, iptal ve açık adisyon oluşmaz', async () => {
    const before = await report();
    const stockBefore = await stock();
    const body = { clientOpId: randomUUID(), items: [{ menuItemId: k.items.kebap, quantity: 2 }, { menuItemId: k.items.cay, quantity: 1 }], ...k.approve() };
    const [a, b] = await Promise.all([send(k.W(), body), send(k.W(), body)]);
    expect([a.status, b.status]).toEqual([200, 200]);
    expect([a.body.duplicate, b.body.duplicate].sort()).toEqual([false, true]);
    expect(a.body.refundId).toBe(b.body.refundId);
    const r = a.body;
    expect(r).toMatchObject({ amount: 62_000, restock: false });

    const sale = (await k.db.query('SELECT * FROM sales WHERE id = $1', [r.saleId])).rows[0];
    expect(sale).toMatchObject({ type: 'RETURN', status: 'COMPLETED', total: 62_000, tax_total: Math.round((60_000 * 10) / 110) + Math.round((2_000 * 10) / 110), receipt_no: `${r.number}-İ1` });
    expect(await k.saleOf(r.ticketId)).toBeUndefined();
    const doc = (await k.db.query('SELECT kind, drawer_session_id, approval_id FROM pos_refunds WHERE id = $1', [r.refundId])).rows[0];
    expect(doc).toMatchObject({ kind: 'LOOSE', drawer_session_id: expect.any(String), approval_id: expect.any(String) });
    expect((await k.db.query('SELECT status, cancelled_by_name FROM pos_tickets WHERE id = $1', [r.ticketId])).rows[0]).toEqual({ status: 'CANCELLED', cancelled_by_name: null });
    expect((await k.db.query('SELECT count(*)::int AS n FROM pos_kitchen_items WHERE ticket_id = $1', [r.ticketId])).rows[0].n).toBe(0);
    // Stoğa dönmesi istenmedi.
    expect(await stock()).toBe(stockBefore);

    const after = await report();
    expect(after.revenue - before.revenue).toBe(-62_000);
    expect(after.refunds).toEqual([expect.objectContaining({ kind: 'CASH', name: 'Nakit', amount: 62_000 })]);
    expect(after.products.reconcile).toMatchObject({ returned: 62_000, difference: 0 });
    expect(after.waste).toEqual([]);
  });

  it('kısmi tutar kalemlere bölünür; istenirse ürün stoğa döner; tükenen ürün de iade edilir ve sayaç değişmez', async () => {
    await k.M().put('/pos/stock-outs').send({ menuItemId: k.items.kebap, out: true }).expect(200);
    const before = await stock();
    const r = (await send(k.W(), { items: [{ menuItemId: k.items.kebap, quantity: 1 }, { menuItemId: k.items.tatli, quantity: 1 }], amount: 20_000, restock: true, ...k.approve() }).expect(200)).body;
    expect(r.lines.map((l: any) => l.amount)).toEqual([15_000, 5_000]);
    expect(await stock()).toBe(before + 2);
    expect((await k.db.query('SELECT remaining FROM pos_stock_outs WHERE menu_item_id = $1', [k.items.kebap])).rows[0].remaining).toBeNull();
    await k.M().put('/pos/stock-outs').send({ menuItemId: k.items.kebap, out: false }).expect(200);
  });

  it('satıştan sonra tükenen seçenek ve ciro dışı ürün de doğru iade edilir', async () => {
    const api = k.kit.api(k.A);
    const { businessId } = k.A;
    const group = (await api.post('/pos/option-groups').send({ businessId, name: 'Süt', minSelect: 0, maxSelect: 1, options: [{ name: 'Yulaf sütü', priceDelta: 1_000 }] }).expect(201)).body;
    const category = (await api.post('/pos/menu/categories').send({ businessId, name: 'Depozito', kind: 'EXCLUDED' }).expect(201)).body.id;
    const item = async (body: object) => (await api.post('/pos/menu/items').send({ businessId, taxRateBp: 1000, ...body }).expect(201)).body.id as string;
    const latte = await item({ name: 'Latte', price: 9_000 });
    await api.put(`/pos/menu/items/${latte}/option-groups`).send({ groupIds: [group.id] }).expect(200);
    const deposit = await item({ name: 'Şişe depozitosu', price: 5_000, menuCategoryId: category });
    const optionId = (await k.db.query('SELECT id FROM pos_options WHERE group_id = $1', [group.id])).rows[0].id;
    await k.M().put('/pos/stock-outs').send({ optionId, out: true }).expect(200);
    const r = (await send(O, { items: [{ menuItemId: latte, quantity: 1, options: [{ optionId }] }, { menuItemId: deposit, quantity: 1 }] }).expect(200)).body;
    expect(r.amount).toBe(15_000);
    expect((await k.db.query('SELECT total, non_revenue_total FROM sales WHERE id = $1', [r.saleId])).rows[0]).toEqual({ total: 15_000, non_revenue_total: 5_000 });
    expect((await k.db.query('SELECT name FROM sale_items WHERE sale_id = $1 AND non_revenue', [r.saleId])).rows).toEqual([{ name: 'Şişe depozitosu' }]);
  });

  it('hesap sahibi onaysız yapar; iade raporunda ve satış ayrıntısında adıyla görünür', async () => {
    const r = (await send(O, {}).expect(200)).body;
    const api = k.kit.api(k.A);
    const row = (await api.get('/pos-admin/reports/refunds').query({ businessId: k.A.businessId }).expect(200)).body.rows.find((x: any) => x.id === r.refundId);
    expect(row).toMatchObject({ kindLabel: 'Fişsiz iade', amount: 30_000 });
    const detail = (await api.get(`/pos-admin/tickets/by-sale/${r.saleId}`).expect(200)).body;
    expect(detail.ticket.id).toBe(r.ticketId);
    const daily = (await api.get('/pos-admin/reports/daily-methods').query({ businessId: k.A.businessId }).expect(200)).body;
    const all = (await k.db.query("SELECT sum(amount)::int AS n FROM pos_refunds WHERE account_id = $1 AND kind = 'LOOSE'", [k.A.accountId])).rows[0].n;
    expect(daily.totals).toMatchObject({ sales: 0, collected: -all, refunded: all });
    expect(daily.methods).toEqual([expect.objectContaining({ methodId, amount: -all, count: 0 })]);
    // Kasadaki geçmişte ve defterde "iadeli" süzgeci bunu da bulur.
    const range = { from: istDay(), to: istDay() };
    const past = (await k.M().get('/pos/receipts').query({ ...range, refunded: 'yes' }).expect(200)).body.rows;
    expect(past.find((x: any) => x.id === r.ticketId)).toMatchObject({ number: r.number });
    const day = (await api.get('/sales-reports/ledger-day').query({ day: istDay(), refunded: 'yes' }).expect(200)).body;
    expect(JSON.stringify(day)).toContain(r.saleId);
    expect(JSON.stringify((await api.get('/sales-reports/ledger-day').query({ day: istDay(), discount: 'yes' }).expect(200)).body)).not.toContain(r.saleId);
  });

  it('yazar kasa bağlıyken ve kasa kapalıyken yapılmaz', async () => {
    await k.db.query("INSERT INTO pos_fiscal_configs (branch_id, account_id, integration) VALUES ($1, $2, 'ECR')", [k.A.branchId, k.A.accountId]);
    expect((await send(O, {}).expect(409)).body.code).toBe('POS_LOOSE_REFUND_FISCAL');
    await k.db.query('DELETE FROM pos_fiscal_configs WHERE branch_id = $1', [k.A.branchId]);
    await k.db.query('UPDATE pos_drawer_sessions SET closed_at = now() WHERE branch_id = $1 AND closed_at IS NULL', [k.A.branchId]);
    const n = await count('pos_tickets');
    expect((await send(O, {}).expect(409)).body.message).toBe('İade edilen para açık kasadan çıkar. Önce kasayı başlatın.');
    expect(await count('pos_tickets')).toBe(n);
  });
});

describe('fişsiz iadeli gün sonu ve muhasebe aktarımı', () => {
  let k: Till;
  beforeAll(async () => { k = await tillKit('İadeli gün', ['FINANCE']); });
  afterAll(async () => k?.close());

  it('sayılacak nakit iade kadar azalır, Z net tutarı yazar, iade muhasebeye satışsız gider', async () => {
    const api = () => k.kit.api(k.A);
    const url = `/pos/accounting/${k.A.branchId}`;
    const methods = (await api().get(url).expect(200)).body.methods as { key: string }[];
    await api().put(`${url}/settings`).send({ provider: 'FAKE', apiKey: 'deneme-anahtari-123', autoHourly: false }).expect(200);
    await api().put(`${url}/mappings`).send({ mappings: methods.map((m) => (m.key === k.k.methods.cash.id ? { methodKey: m.key, type: 'CASH', targetKind: 'KASA', targetCode: '100.01', targetName: 'Kasa' } : { methodKey: m.key, type: 'SKIP' })) }).expect(200);
    await k.k.putSettings({ looseRefund: true });
    const reason = (await k.M().get('/pos/terminal/ops').expect(200)).body.reasons.REFUND[0].name;

    const till = await k.open(1_000);
    await k.sell(k.items.kebap);
    const { body: r } = await k.W().post('/pos/loose-refunds').send({ clientOpId: randomUUID(), reason, methodId: k.k.methods.cash.id, items: [{ menuItemId: k.items.tatli, quantity: 1 }], ...k.k.approve() }).expect(200);

    const run = (await api().post(`${url}/run`).expect(201)).body;
    expect(run).toMatchObject({ total: 2, sent: 2, failed: 0 });
    expect(await k.rows('SELECT kind, status, amount FROM pos_accounting_transfers WHERE branch_id = $1 ORDER BY seq')).toEqual([{ kind: 'SALE', status: 'OK', amount: 30_000 }, { kind: 'REFUND', status: 'OK', amount: -10_000 }]);
    expect((await api().post(`${url}/run`).expect(201)).body.total).toBe(0);

    expect(await k.count(till.id, { cash: 21_000, carryOver: 1_000 })).toMatchObject({ dayEnded: true, totalDiff: 0, diff: { cash: 0 }, z: { total: 20_000, cashTotal: 20_000 } });
    expect(r.amount).toBe(10_000);
  });
});
