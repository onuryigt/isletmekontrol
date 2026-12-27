/**
 * Gün sonu, X raporu, mobil rapor ve günün finans dökümünde sıra: tutarı ya da
 * zamanı eşit satırlar her okumada aynı yerdedir. Veritabanı sırasız sorguda
 * satırı diskteki yerine göre verir; test satırları diskte ters çevirip aynı
 * raporu yeniden okur. Sıra yalnız şansa kaldıysa ikinci okuma farklı çıkar.
 */
import { randomUUID } from 'node:crypto';
import { istDay, Pos5, pos5Setup } from './pos5-kit';

jest.setTimeout(180000);

const TABLES = ['sales', 'sale_items', 'sale_payments', 'pos_tickets', 'pos_ticket_payments', 'pos_ticket_events', 'pos_refunds', 'pos_account_entries',
  'pos_cash_movements', 'pos_terminals', 'pos_menu_items', 'expenses', 'expense_categories', 'cash_closing_lines', 'other_payments', 'pos_staff_point_txs', 'loyalty_transactions'];

describe('gün sonu ve raporlarda eşit satırların sırası', () => {
  let k: Pos5;
  const names = (rows: { name: string }[]) => rows.map(r => r.name);

  /** Olay kayıtları tetikleyiciyle değişmez tutulur; test onları yalnız bu işlem süresince açar. */
  async function rewrite(table: string, sql: string, list: unknown[][]) {
    await k.db.query('BEGIN');
    await k.db.query(`ALTER TABLE ${table} DISABLE TRIGGER USER`);
    for (const params of list) await k.db.query(sql, params);
    await k.db.query(`ALTER TABLE ${table} ENABLE TRIGGER USER`);
    await k.db.query('COMMIT');
  }

  /**
   * Her tabloyu diske ters sırayla yeniden yazar; içerik aynı kalır. Satırları tek tek güncellemek
   * yetmez: tabloda başka denemelerin satırları da vardır, sayfa sonundaki boşluğa sığan satır yerinde kalır.
   */
  async function reverseRows() {
    const order = async (table: string) => (await k.db.query(`SELECT id FROM ${table} WHERE account_id = $1 ORDER BY ctid`, [k.A.accountId])).rows.map(r => r.id);
    await k.db.query('CREATE TABLE public.ters_sira (id uuid PRIMARY KEY, n bigint NOT NULL)');
    await k.db.query(`CREATE FUNCTION public.ters_sira_no(uuid) RETURNS bigint LANGUAGE sql IMMUTABLE AS 'SELECT n FROM public.ters_sira WHERE id = $1'`);
    try {
      for (const table of TABLES) {
        const before = await order(table);
        await k.db.query('TRUNCATE public.ters_sira');
        await k.db.query(`INSERT INTO public.ters_sira SELECT id, row_number() OVER (ORDER BY ctid DESC) FROM ${table}`);
        await k.db.query(`CREATE INDEX ters_sira_dizin ON ${table} (public.ters_sira_no(id))`);
        await k.db.query(`CLUSTER ${table} USING ters_sira_dizin`);
        await k.db.query('DROP INDEX ters_sira_dizin');
        expect([table, await order(table)]).toEqual([table, before.reverse()]);
      }
    } finally {
      await k.db.query('DROP INDEX IF EXISTS ters_sira_dizin');
      await k.db.query('DROP FUNCTION public.ters_sira_no(uuid)');
      await k.db.query('DROP TABLE public.ters_sira');
    }
  }

  async function readAll() {
    const panel = k.kit.api(k.A), { branchId, businessId } = k.A, day = istDay();
    const get = async (url: string, query: object = {}) => (await panel.get(url).query(query).expect(200)).body;
    const x = (await k.M().get('/pos/reports/x?scope=branch').expect(200)).body;
    const state = (await k.M().get('/pos/day-end').expect(200)).body;
    const detail = await get('/pos-admin/drawers/' + branchId);
    const mobile = await get(`/pos-admin/mobile/${branchId}/sales`, { period: 'today' });
    const form = await get('/finance/closings/form', { branchId, businessDate: day });
    const branchDay = await get('/finance/reports/daily/day', { branchId, businessDate: day });
    const spent = await get('/finance/reports/closing-expenses', { businessId, from: day, to: day });
    const expenses = await get('/finance/expenses', { businessId, from: day, to: day });
    const spending = await get('/finance/reports/expenses', { businessId, from: day, to: day });
    return { x, state, detail, mobile, form, branchDay, spent, expenses, spending };
  }

  beforeAll(async () => { k = await pos5Setup('Sıra', ['FINANCE']); });
  afterAll(async () => k?.close());

  it('satırlar diskte yer değiştirse de bütün listeler aynı sırada kalır', async () => {
    const { kit, A, M, W, items, methods, db } = k;
    const panel = kit.api(A), { businessId, branchId } = A;
    await panel.put('/pos/ops/policy').send({ businessId, serviceChargeType: 'PERCENT', serviceChargeValue: 1000, serviceChargeAuto: false,
      serviceChargeOrderTypes: ['DINE_IN'], allowedDiscountRates: [], onlyDefinedDiscounts: false, accountsEnabled: true }).expect(200);
    const kahve = (await panel.post('/pos/menu/categories').send({ businessId, name: 'Kahve' }).expect(201)).body.id;
    const latte = (await panel.post('/pos/menu/items').send({ businessId, name: 'Latte', price: 10_000, taxRateBp: 1000, menuCategoryId: kahve }).expect(201)).body.id;
    const cmd = async (t: any, body: Record<string, unknown>) => (await kit.cmd(M(), t, body)).ticket;

    // Aynı fişte iki kategori, aynı tutar; iki ödeme yöntemi, iki indirim ve iki ikram nedeni.
    const reasons = ['Sadık müşteri', 'Personel'];
    for (const [i, method] of [methods.mobile, methods.card].entries()) {
      let t = await k.ticketWith(M(), [[latte, 1], [items.tatli, 1], [items.cay, 1]], false);
      t = await cmd(t, { type: 'TREAT', lineId: t.lines.find((l: any) => l.menuItemId === items.cay).id, reason: reasons[i] });
      t = await cmd(t, { type: 'DISCOUNT', discountType: 'AMOUNT', discountValue: 1000, reason: reasons[i] });
      await cmd(t, { type: 'PAY', paymentMethodId: method.id });
    }
    // Aynı anda açılmış iki açık adisyon.
    await k.ticketWith(M(), [[items.tatli, 1]]);
    await k.ticketWith(W(), [[items.tatli, 1]]);
    // Aynı fişte iki iade: iade satırları da listededir.
    let paid = await k.ticketWith(M(), [[items.tatli, 1], [latte, 1], [items.cay, 1]], false);
    paid = await cmd(paid, { type: 'PAY', paymentMethodId: methods.cash.id });
    for (const line of paid.lines.slice(0, 2)) paid = await cmd(paid, { type: 'REFUND', lines: [{ lineId: line.id }], reason: 'Ürün hatalı' });
    const party = (await M().post('/pos/accounts').send({ name: 'Örnek cari' }).expect(200)).body;
    for (const [amount, method] of [[3000, 'CASH'], [4000, 'CARD']]) await M().post(`/pos/accounts/${party.id}/collect`).send({ amount, method }).expect(200);

    // Tutarı eşit giderler: iki kategori, iki açıklama, iki ödeme yolu.
    const till = (await M().get('/pos/day-end').expect(200)).body;
    const categories = (await panel.get('/finance/categories').query({ businessId }).expect(200)).body.items.slice(0, 2);
    for (const [i, c] of categories.entries()) {
      for (const paymentMethod of ['CASH_REGISTER', 'BANK_TRANSFER']) {
        await panel.post('/finance/expenses').send({ branchId, categoryId: c.id, businessDate: till.day, amount: 1500, paymentMethod, description: ['Pazar', 'Kargo'][i] }).expect(201);
      }
    }
    for (const kind of ['IN', 'OUT']) await M().post(`/pos/drawers/${till.id}/movements`).send({ kind, amount: 700, reason: 'Gün içi' }).expect(200);

    // Zamanı eşit satırlar: aynı işlemde ya da aynı milisaniyede yazılmış gibi.
    for (const [table, column] of [['pos_ticket_payments', 'created_at'], ['pos_cash_movements', 'created_at'], ['expenses', 'created_at'],
      ['pos_account_entries', 'created_at'], ['pos_refunds', 'created_at'], ['sales', 'sold_at']]) {
      await rewrite(table, `UPDATE ${table} SET ${column} = date_trunc('second', (SELECT max(${column}) FROM ${table} WHERE account_id = $1)) WHERE account_id = $1`, [[A.accountId]]);
    }
    await db.query(`UPDATE pos_tickets SET opened_at = date_trunc('second', now() AT TIME ZONE 'UTC') WHERE account_id = $1 AND status = 'OPEN'`, [A.accountId]);

    const first = await readAll();
    await reverseRows();
    const second = await readAll();
    // Okuma anına bağlı alanlar ölçülmez; X raporunun kendisi kasa hareketi yazar.
    for (const r of [first, second]) {
      r.detail.timeline = r.detail.timeline.filter((m: any) => m.kind !== 'X');
      r.state.timeline = r.state.timeline.filter((m: any) => m.kind !== 'X');
    }
    // Liste adı hatada görünsün diye ayrı ayrı bakılır.
    const differs = Object.entries(first).flatMap(([report, body]) => {
      const lists = { ...(body.stats ?? {}), ...(body.breakdowns ?? {}), ...body };
      const other = (second as any)[report];
      const next = { ...(other.stats ?? {}), ...(other.breakdowns ?? {}), ...other };
      return Object.keys(lists).filter(key => key !== 'stats' && key !== 'breakdowns' && JSON.stringify(lists[key]) !== JSON.stringify(next[key])).map(key => `${report}.${key}`);
    });
    expect(differs).toEqual([]);

    // Eşit tutarda ikinci anahtar addır.
    const sorted = (rows: { name: string }[]) => expect(names(rows)).toEqual([...names(rows)].sort((a, b) => a.localeCompare(b, 'tr')));
    // Fişler aynı anda kapandı; her fişin ada göre ilk kalemi Çay'dır, kategorisi önce gelir.
    expect(names(first.x.categories)).toEqual(['Kategorisiz', 'Kahve']);
    expect(first.spent.byCategory).toHaveLength(2);
    expect(names(first.spent.byDescription)).toEqual(['Kargo', 'Pazar']);
    sorted(first.spent.byCategory);
    sorted(first.expenses.byCategory);
    expect(first.expenses.byMethod.map((m: any) => m.amount)).toEqual([3000, 3000]);
    sorted(first.expenses.byMethod.map((m: any) => ({ name: m.label })));
  });

  it('puan, bahşiş ve bekleyen ödeme raporlarında da eşit satırlar yerinde kalır', async () => {
    const { kit, A, db, items } = k;
    const { accountId, businessId, branchId } = A, day = istDay();
    // İki kişinin adı aynıdır: ad da eşitse sırayı kimlik belirler.
    const line = (name: string, menuItemId: string, points: number) => ({ lineId: randomUUID(), name, menuItemId, categoryName: null, quantity: 1, points, amount: 1000 });
    const at = (await db.query(`SELECT date_trunc('second', max(created_at)) AS at FROM pos_ticket_payments WHERE account_id = $1`, [accountId])).rows[0].at;
    for (const staffName of ['Ece', 'Ece', 'Ali']) {
      await db.query(`INSERT INTO pos_staff_point_txs (id, account_id, business_id, branch_id, membership_id, staff_name, kind, points, items, by_name, created_at)
        VALUES ($1, $2, $3, $4, $5, $6, 'SPEND', -5, $7, 'Ece', $8)`, [randomUUID(), accountId, businessId, branchId, randomUUID(), staffName, JSON.stringify([line('Çay', items.cay, 5)]), at]);
    }
    // Üye kartı kurulmaz; rapor yalnız kullanım satırını ve satışı okur.
    const sales = (await db.query(`SELECT id FROM sales WHERE account_id = $1 AND type = 'SALE' ORDER BY id`, [accountId])).rows;
    await db.query('BEGIN');
    await db.query(`SET LOCAL session_replication_role = replica`);
    for (const { id } of sales) {
      await db.query(`INSERT INTO loyalty_transactions (id, account_id, business_id, member_id, branch_id, kind, points, amount, sale_id, created_by_name, created_at)
        VALUES ($1, $2, $3, $4, $5, 'REDEEM', -10, 100, $6, 'Ece', $7)`, [randomUUID(), accountId, businessId, randomUUID(), branchId, id, at]);
    }
    await db.query('COMMIT');

    const panel = kit.api(A);
    const read = async () => {
      const out: Record<string, any> = {};
      for (const report of ['point-sales', 'loyalty-point-sales', 'staff-consumption', 'loyalty-products', 'tips', 'pending']) {
        out[report] = (await panel.get('/pos-admin/reports/' + report).query({ businessId, from: day, to: day }).expect(200)).body;
      }
      return out;
    };
    const stable = async (reports: string[]) => {
      const first = await read();
      await reverseRows();
      const second = await read();
      const text = (r: any) => JSON.stringify(r).replace(/"ageSeconds":\d+/g, '');
      for (const report of reports) expect(first[report].rows.length).toBeGreaterThan(1);
      expect(reports.filter(report => text(first[report]) !== text(second[report]))).toEqual([]);
      return first;
    };
    // Aynı ödemeler önce bahşişli ve puanlı, sonra bekleyen olarak okunur.
    const pays = (await db.query(`SELECT id FROM pos_ticket_payments WHERE account_id = $1 AND status = 'SUCCESS' ORDER BY id`, [accountId])).rows;
    const products = ['Çay', 'Çay', 'Latte'];
    await rewrite('pos_ticket_payments', `UPDATE pos_ticket_payments SET kind = 'LOYALTY', tip = 100, amount = 1000, refunded_amount = 0, taken_by_name = $2, allocation = $3 WHERE id = $1`,
      pays.map((p, i) => [p.id, ['Ece', 'Ali', 'Can'][i % 3], JSON.stringify([line(products[i % 3]!, randomUUID(), 0)])]));
    const first = await stable(['point-sales', 'loyalty-point-sales', 'staff-consumption', 'loyalty-products', 'tips']);
    expect(first.tips.byStaff.map((x: any) => x.staffName)).toEqual(['Ali', 'Can', 'Ece']);
    expect(first['staff-consumption'].rows.map((x: any) => x.label)).toEqual(['Ali', 'Ece', 'Ece']);
    await rewrite('pos_ticket_payments', `UPDATE pos_ticket_payments SET status = 'PENDING', requested_at = $2, created_at = $2 WHERE id = $1`, pays.map(p => [p.id, at]));
    await stable(['pending']);
  });
});
