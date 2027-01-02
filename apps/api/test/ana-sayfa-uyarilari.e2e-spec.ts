/**
 * Ana sayfa uyarılarının ayrıntısı (`/overview/today?detail=true`): ikram,
 * iptal ve uzun süre açık adisyon fişi, masayı ve kişiyi taşır; birimi ürünle
 * bağdaşmayan reçete ayrı uyarıdır. Ayrıntı istenmezse yanıt eskisi gibidir.
 */
import { randomUUID } from 'node:crypto';
import request from 'supertest';

import { istDay, Pos5, pos5Setup } from './pos5-kit';
import { signup, SignedUp } from './helpers';
import { Person } from './pos-helpers';

jest.setTimeout(120_000);

describe('ana sayfa uyarı ayrıntısı', () => {
  let k: Pos5;
  let B: SignedUp;
  let second: string;
  let tables: { id: string; name: string }[];
  let far: Person;
  let seller: Person;
  let reporter: Person;
  let stocker: Person;
  type Row = { kind: string; [key: string]: any };
  const api = (who: { token: string } = k.A, account = k.A) => k.kit.api(who, account);
  const today = async (query: object = {}, who?: { token: string }, account?: SignedUp) => (await api(who, account).get('/overview/today').query(query).expect(200)).body;
  const find = async (kind: string, who?: { token: string }, query: object = {}, account?: SignedUp): Promise<Row | undefined> =>
    (await today({ detail: true, ...query }, who, account)).attention.items.find((i: Row) => i.kind === kind);
  const at = async (tableId: string, item = k.items.kebap) => {
    let t = (await k.M().post('/pos/tickets').send({ clientOpId: randomUUID(), tableId }).expect(200)).body.ticket;
    t = (await k.kit.cmd(k.M(), t, { type: 'ADD_ITEM', menuItemId: item, quantity: 2 })).ticket;
    return (await k.M().post(`/pos/tickets/${t.id}/unlock`).expect(200)).body.ticket;
  };

  beforeAll(async () => {
    k = await pos5Setup('Uyarılı Lokanta', ['SALES', 'STOCK']);
    B = await signup(k.app, 'Komşu Lokanta');
    for (const m of ['POS', 'SALES', 'STOCK']) await api(B, B).put(`/modules/${m}`).send({ enabled: true }).expect(200);
    second = (await api().post('/branches').send({ businessId: k.A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    const area = (await api().post('/pos/areas').send({ branchId: k.A.branchId, name: 'Salon' }).expect(201)).body;
    const table = (name: string, x: number) => ({ name, shape: 'RECT', x, y: 0, w: 1, h: 1, rotation: 0, seats: 4 });
    tables = (await api().put(`/pos/areas/${area.id}/layout`).send({ layoutVersion: 1, tables: [table('Masa 1', 0), table('Masa 2', 1), table('Masa 3', 2)], fixtures: [] }).expect(200)).body.tables;
    const role = (name: string, permissions: string[]) => api().post('/roles').send({ name, permissions: permissions.map((permission) => ({ permission, scope: 'BRANCH' })) }).expect(201);
    await role('Satış gören', ['SALES_VIEW']);
    await role('Kasa raporu gören', ['POS_REPORTS_VIEW']);
    await role('Stok gören', ['STOCK_VIEW']);
    far = await k.kit.invite('Şube Müdürü', [{ branchId: second }], 'Kaan Kadıköy');
    seller = await k.kit.invite('Satış gören', [{ branchId: k.A.branchId }], 'Sena Satış');
    reporter = await k.kit.invite('Kasa raporu gören', [{ branchId: k.A.branchId }], 'Rana Rapor');
    stocker = await k.kit.invite('Stok gören', [{ branchId: k.A.branchId }], 'Suna Stok');
  });
  afterAll(async () => { await k?.close(); });

  it('ikram uyarısı fişi, masayı, ikram edeni ve tutarı taşır; eski istek değişmez', async () => {
    let t = await at(tables[0].id);
    t = (await k.kit.cmd(k.M(), t, { type: 'TREAT', lineId: t.lines[0].id, quantity: 1, reason: 'İşletme ikramı' })).ticket;
    t = (await k.kit.cmd(k.M(), t, { type: 'PAY', paymentMethodId: k.methods.cash.id })).ticket;
    const sale = await k.saleOf(t.id);
    const row = await find('POS_TREAT_RATE');
    expect(row!.receipts).toEqual({ total: 1, items: [{
      saleId: sale.id, ticketId: t.id, receiptNo: String(t.number), tableName: 'Masa 1', personName: 'Mine Müdür', staffName: 'Mine Müdür',
      at: expect.any(String), minutes: null, amount: 30_000, currency: 'TRY', reason: 'İşletme ikramı', kind: 'TREAT', link: `/panel/fisler?fis=${sale.id}`,
    }] });
    const old = await today();
    expect(old.attentionDetail).toBe(false);
    const { receipts: _, ...plain } = row!;
    expect(old.attention.items.find((i: Row) => i.kind === 'POS_TREAT_RATE')).toEqual({ ...plain, at: expect.any(String) });
    // Satış yetkisi olmayan rapor yetkilisine fiş ekranı bağlantısı verilmez.
    expect((await find('POS_TREAT_RATE', reporter))!.receipts.items[0]).toMatchObject({ personName: 'Mine Müdür', link: null });
  });

  it('ödenmez kapanan adisyonda kişi ödemeyi alandır; büyük ikram üsttedir', async () => {
    let t = await k.ticketWith(k.M(), [[k.items.buyuk, 1]]);
    t = (await k.kit.cmd(k.M(), t, { type: 'PAY', paymentMethodId: k.methods.unpaid.id, reason: 'İşletme hesabı' })).ticket;
    const { receipts } = (await find('POS_TREAT_RATE'))!;
    expect(receipts.total).toBe(2);
    expect(receipts.items[0]).toMatchObject({ ticketId: t.id, tableName: null, personName: 'Mine Müdür', amount: 100_000, reason: 'Ödenmez, İşletme hesabı' });
    expect(receipts.items[1].tableName).toBe('Masa 1');
  });

  it('uzun açık adisyon masayı ve garsonu taşır; en eskisi üsttedir', async () => {
    const [t, late] = [await at(tables[1].id), await at(tables[2].id)];
    await k.db.query(`UPDATE pos_tickets SET opened_at = now() - interval '13 hours', waiter_name = 'Ali Kasa' WHERE id = $1`, [t.id]);
    await k.db.query(`UPDATE pos_tickets SET opened_at = now() - interval '15 hours', waiter_name = NULL WHERE id = $1`, [late.id]);
    const row = (await find('POS_LONG_OPEN'))!;
    expect(row.data.count).toBe(2);
    expect(row.receipts.total).toBe(2);
    expect(row.receipts.items).toMatchObject([
      { ticketId: late.id, tableName: 'Masa 3', personName: 'Mine Müdür', staffName: 'Mine Müdür' },
      { ticketId: t.id, receiptNo: String(t.number), tableName: 'Masa 2', personName: 'Ali Kasa', staffName: 'Mine Müdür', amount: 60_000, currency: 'TRY', kind: 'OPEN' },
    ]);
    expect(row.receipts.items[1].minutes).toBeGreaterThanOrEqual(13 * 60);
    expect(row.receipts.items[1].minutes).toBeLessThan(13 * 60 + 10);
    await k.db.query(`UPDATE pos_tickets SET status = 'CANCELLED', closed_at = now() WHERE id = $1`, [late.id]);
  });

  it('iptal uyarısı fişi, masayı, iptal edeni ve nedeni taşır; incelenen fiş düşer, eski istekte satır yoktur', async () => {
    const open = await at(tables[0].id);
    const t = (await k.kit.cmd(k.M(), open, { type: 'CANCEL_TICKET', reason: 'Müşteri ayrıldı' })).ticket;
    const sale = await k.saleOf(t.id);
    const row = (await find('SALE_CANCELLED'))!;
    expect(row).toMatchObject({ severity: 'warning', branchId: k.A.branchId, data: { count: 1 }, link: `/panel/fisler?sekme=supheli&sube=${k.A.branchId}` });
    expect(row.receipts).toEqual({ total: 1, items: [{
      saleId: sale.id, ticketId: t.id, receiptNo: String(t.number), tableName: 'Masa 1', personName: 'Mine Müdür', staffName: 'Mine Müdür',
      at: expect.any(String), minutes: null, amount: sale.total, currency: 'TRY', reason: 'Müşteri ayrıldı', kind: 'CANCELLED', link: `/panel/fisler?fis=${sale.id}`,
    }] });
    const old = await today();
    expect(old.attention.items.map((i: Row) => i.kind)).not.toContain('SALE_CANCELLED');
    expect(JSON.stringify(old)).not.toContain('receipts');
    // Eski günün fişi bugün iptal edildiyse bugünün uyarısıdır; eski iptal değildir.
    await k.db.query(`UPDATE sales SET given_business_date = $2::date, business_date = $2::date, created_at = created_at - interval '3 days' WHERE id = $1`, [sale.id, istDay(3)]);
    expect((await find('SALE_CANCELLED'))!.receipts.total).toBe(1);
    await k.db.query(`UPDATE sales SET cancelled_at = now() - interval '2 days' WHERE id = $1`, [sale.id]);
    expect(await find('SALE_CANCELLED')).toBeUndefined();
    await k.db.query(`UPDATE sales SET cancelled_at = now() WHERE id = $1`, [sale.id]);
    // Şubenin iptal kuralı burada da geçerlidir.
    await k.db.query(`INSERT INTO sale_alert_settings (id, account_id, branch_id, cancel_enabled, updated_at) VALUES (gen_random_uuid(), $1, $2, false, now())`, [k.A.accountId, k.A.branchId]);
    expect(await find('SALE_CANCELLED')).toBeUndefined();
    await k.db.query('UPDATE sale_alert_settings SET cancel_enabled = true WHERE branch_id = $1', [k.A.branchId]);
    expect(await find('SALE_CANCELLED')).toBeDefined();
    await k.db.query(`INSERT INTO sale_reviews (id, account_id, sale_id, status) VALUES (gen_random_uuid(), $1, $2, 'OK')`, [k.A.accountId, sale.id]);
    expect(await find('SALE_CANCELLED')).toBeUndefined();
    await k.db.query('DELETE FROM sale_reviews WHERE sale_id = $1', [sale.id]);
  });

  it('dış kasada geçmişten aktarılan iptal uyarmaz, bugün iptale dönen eski fiş uyarır', async () => {
    const src = (await api().post('/sales-sources').send({ businessId: k.A.businessId, name: 'Dış kasa', kind: 'API' }).expect(201)).body.id;
    const { key } = (await api().post(`/sales-sources/${src}/keys`).send({ branchId: k.A.branchId, name: 'Kasa' }).expect(201)).body;
    const push = (sales: object[]) => request(k.app.getHttpServer()).post('/integrations/sales').set('Authorization', `Bearer ${key}`).send({ sales }).expect(200);
    const soldAt = new Date(Date.now() - 4 * 86_400_000).toISOString();
    const mine = async () => ((await find('SALE_CANCELLED'))?.receipts.items ?? []).filter((r: Row) => r.ticketId === null);
    // İlk bağlantıda son günlerin fişleri topluca gelir; iptal anı yazılan an olur.
    await push([{ externalId: 'gecmis', soldAt, total: 100, status: 'CANCELLED' }, { externalId: 'donen', soldAt, total: 50, receiptNo: 'D-7' }]);
    expect(await mine()).toEqual([]);
    await push([{ externalId: 'donen', soldAt, total: 50, receiptNo: 'D-7', status: 'CANCELLED' }]);
    expect(await mine()).toMatchObject([{ kind: 'CANCELLED_AFTER_CLOSE', receiptNo: 'D-7', amount: 5_000, personName: null }]);
    await k.db.query('DELETE FROM sales WHERE source_id = $1', [src]);
  });

  it('birleştirilen adisyon iptal sayılmaz', async () => {
    const count = async () => (await find('SALE_CANCELLED'))?.receipts.total ?? 0;
    const before = await count();
    const [a, b] = [await at(tables[0].id), await at(tables[2].id)];
    await k.kit.cmd(k.M(), a, { type: 'MERGE', targetTicketId: b.id });
    expect((await k.db.query('SELECT status FROM pos_tickets WHERE id = $1', [a.id])).rows[0].status).toBe('MERGED');
    expect(await count()).toBe(before);
    await k.db.query(`UPDATE pos_tickets SET status = 'CANCELLED', closed_at = now() WHERE id = $1`, [b.id]);
  });

  it('şubenin uyarı sayısı, şube seçilince görünenle aynıdır: kritik stok, geciken ve onay bekleyen fatura iki şubede birden', async () => {
    await api().put('/modules/FINANCE').send({ enabled: true }).expect(200);
    const branches = [k.A.branchId, second];
    const WIDE = ['RECIPE_UNIT', 'COST_RISE', 'LEAVE_REQUESTS'];
    const same = async () => {
      const all = (await today()).attention;
      for (const id of branches) {
        const own = (await today({ branchId: id })).attention.items.filter((i: Row) => !WIDE.includes(i.kind));
        expect(all.byBranch.find((b: { branchId: string }) => b.branchId === id) ?? { branchId: id, count: 0, critical: 0 })
          .toEqual({ branchId: id, count: own.length, critical: own.filter((i: Row) => i.severity === 'critical').length });
      }
      return all.byBranch.find((b: { branchId: string }) => b.branchId === second)?.count ?? 0;
    };
    const start = await same();

    const units = (await api().get('/stock/units').expect(200)).body.items as { abbreviation: string; id: string }[];
    const unitId = units.find((u) => u.abbreviation === 'kg')!.id;
    const categoryId = (await api().post('/stock/categories').send({ businessId: k.A.businessId, name: 'Kuru gıda' }).expect(201)).body.id;
    const productId = (await api().post('/stock/products').send({ businessId: k.A.businessId, categoryId, name: 'Pirinç', unitId, type: 'RAW', criticalLevel: 5 }).expect(201)).body.id;
    const depots = (await api().get('/stock/warehouses').expect(200)).body.items as { id: string; branchId: string }[];
    for (const [i, id] of branches.entries()) {
      await api().post('/stock/entries').send({ warehouseId: depots.find((d) => d.branchId === id)!.id, lines: [{ productId, quantity: 1, unitId, unitPrice: 1000 }] }).expect(201);
      expect(await same()).toBe(start + i);
    }

    const partyId = (await api().post('/finance/parties').send({ businessId: k.A.businessId, name: 'Hal Sebze', isSupplier: true }).expect(201)).body.id;
    let n = 0;
    const invoice = async (branchId: string) => (await api().post('/finance/invoices').send({
      branchId, kind: 'PURCHASE', partyType: 'SUPPLIER', partyId, documentNo: `UY-${++n}`, documentDate: istDay(10), dueDate: istDay(3), lines: [{ productName: 'Pirinç', quantity: 1, unit: 'kg', unitPrice: 1000, vatRate: 1 }],
    }).expect(201)).body.id as string;
    for (const id of branches) {
      await api().post(`/finance/invoices/${await invoice(id)}/approve`).send({}).expect(200);
      await api().post(`/finance/invoices/${await invoice(id)}/submit`).expect(200);
      await same();
    }
    expect(await same()).toBe(start + 3);
  });

  it('birimi ürünle bağdaşmayan ve miktarı eski birimde kalan reçete ayrı uyarıdır', async () => {
    const units = (await api().get('/stock/units').expect(200)).body.items as { abbreviation: string; id: string }[];
    const unit = (a: string) => units.find((u) => u.abbreviation === a)!.id;
    const cat = (await api().post('/stock/categories').send({ businessId: k.A.businessId, name: 'Hammadde' }).expect(201)).body.id;
    const card = async (name: string, u: string) => (await api().post('/stock/products').send({ businessId: k.A.businessId, categoryId: cat, name, unitId: unit(u), type: 'RAW' }).expect(201)).body.id as string;
    const [sut, un, tuz] = [await card('Süt', 'lt'), await card('Un', 'g'), await card('Tuz', 'g')];
    const recipe = async (name: string, lines: object[], groups: object[] = []) => (await api().post('/stock/recipes')
      .send({ businessId: k.A.businessId, kind: 'MENU', productKey: `c:${name}`, name, lines, groups }).expect(201)).body.id as string;
    const latte = await recipe('Latte', [{ productId: sut, quantity: 200, unitId: unit('ml') }], [{ name: 'Ek', required: false, options: [{ name: 'Bol sütlü', lines: [{ productId: sut, quantity: 50, unitId: unit('ml') }] }] }]);
    const borek = await recipe('Börek', [{ productId: un, quantity: 250, unitId: unit('g'), wastePercent: 7 }, { productId: tuz, quantity: 0.5, unitId: unit('g') }]);
    expect(await find('RECIPE_UNIT')).toBeUndefined();
    // Birimi başka aileye geçen kartın satırı çevrilemez. Aynı ailede satır yeni birime çevrilir ve uyarı çıkmaz.
    await api().patch(`/stock/products/${sut}`).send({ unitId: unit('kg') }).expect(200);
    await api().patch(`/stock/products/${un}`).send({ unitId: unit('kg') }).expect(200);
    const converted = (await k.db.query('SELECT base_quantity::float8 AS q FROM stock_recipe_lines WHERE recipe_id = $1 AND product_id = $2', [borek, un])).rows[0].q;
    expect(converted).toBeCloseTo(0.268817, 6);
    expect((await find('RECIPE_UNIT'))!.recipes.total).toBe(2);
    // Eskiden bozulmuş satır (miktarı eski birimde kalmış) uyarıda kalır.
    await k.db.query('UPDATE stock_recipe_lines SET base_quantity = 268.817204 WHERE recipe_id = $1 AND product_id = $2', [borek, un]);
    const row = (await find('RECIPE_UNIT'))!;
    expect(row).toMatchObject({ severity: 'warning', branchId: null, link: '/panel/stok/receteler', data: { count: 2, businessName: expect.any(String) } });
    expect(row.recipes).toEqual({ total: 3, items: [
      { recipeId: borek, recipeName: 'Börek', recipeKind: 'MENU', optionName: null, productId: un, productName: 'Un', quantity: 250, unit: 'g', stockUnit: 'kg', reason: 'AMOUNT' },
      { recipeId: latte, recipeName: 'Latte', recipeKind: 'MENU', optionName: null, productId: sut, productName: 'Süt', quantity: 200, unit: 'ml', stockUnit: 'kg', reason: 'FAMILY' },
      { recipeId: latte, recipeName: 'Latte', recipeKind: 'MENU', optionName: 'Bol sütlü', productId: sut, productName: 'Süt', quantity: 50, unit: 'ml', stockUnit: 'kg', reason: 'FAMILY' },
    ] });
    expect(await find('RECIPE_UNIT', undefined, { branchId: k.A.branchId })).toBeDefined();
    expect((await today()).attention.items.map((i: Row) => i.kind)).not.toContain('RECIPE_UNIT');
    // Yeniden kaydedilen reçete düzelir, arşivlenen uyarmaz.
    await api().put(`/stock/recipes/${borek}`).send({ name: 'Börek', lines: [{ productId: un, quantity: 250, unitId: unit('g') }] }).expect(200);
    expect((await find('RECIPE_UNIT'))!.recipes.total).toBe(2);
    await k.db.query('UPDATE stock_recipes SET archived_at = now() WHERE id = $1', [latte]);
    expect(await find('RECIPE_UNIT')).toBeUndefined();
    await k.db.query('UPDATE stock_recipes SET archived_at = NULL WHERE id = $1', [latte]);
  });

  it('yetkisi olmayana, başka şubeye ve başka hesaba tutar ve kişi adı dönmez', async () => {
    const NEW = ['POS_TREAT_RATE', 'POS_LONG_OPEN', 'SALE_CANCELLED', 'RECIPE_UNIT'];
    const seen = async (who: { token: string }, account?: SignedUp, query: object = {}) => {
      const body = await today({ detail: true, ...query }, who, account);
      return { text: JSON.stringify(body), kinds: body.attention.items.map((i: Row) => i.kind).filter((x: string) => NEW.includes(x)).sort() };
    };
    expect((await seen(k.A)).kinds).toEqual([...NEW].sort());
    for (const [who, kinds] of [[seller, ['SALE_CANCELLED']], [reporter, ['POS_LONG_OPEN', 'POS_TREAT_RATE']], [stocker, ['RECIPE_UNIT']], [k.cashier, []]] as const) expect((await seen(who)).kinds).toEqual(kinds);
    for (const s of [await seen(k.cashier), await seen(stocker), await seen(far), await seen(far, undefined, { branchId: k.A.branchId }), await seen(B, B)]) {
      expect(s.text).not.toContain('Mine Müdür');
      expect(s.text).not.toContain('Masa ');
      expect(s.text).not.toContain('"amount"');
    }
    expect((await seen(B, B)).kinds).toEqual([]);
    await api(B, B).get('/overview/today').query({ detail: true, branchId: k.A.branchId }).expect(404);
    await api().get('/overview/today').query({ detail: 'evet' }).expect(400);
    expect((await today({ detail: false })).attentionDetail).toBe(false);
  });

  it('ayrıntı en çok 10 satırdır, toplamı tam sayıdır', async () => {
    const extra = await k.ticketWith(k.M(), [[k.items.cay, 1]]);
    await k.db.query(`INSERT INTO pos_tickets (id, account_id, business_id, branch_id, number, status, opened_at, opened_by_name, updated_at)
      SELECT gen_random_uuid(), account_id, business_id, branch_id, 9000 + i, 'OPEN', now() - interval '14 hours', 'Ali Kasa', now() FROM pos_tickets, generate_series(1, 11) i WHERE id = $1`, [extra.id]);
    const row = (await find('POS_LONG_OPEN'))!;
    expect(row.receipts.total).toBe(row.data.count);
    expect(row.receipts.total).toBe(12);
    expect(row.receipts.items).toHaveLength(10);
  });
});
