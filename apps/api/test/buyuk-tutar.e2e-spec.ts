/**
 * Dört baytlık tamsayı 21.474.836,47 TL'de biter. Tek satır bu sınırın altında
 * kalır ama bir şubenin günü ya da ayı aşar: hiçbir toplam, liste ya da rapor
 * bu yüzden hata vermemeli ve rakam kuruşu kuruşuna doğru olmalıdır.
 */
import { CentralBankRates } from '../src/pos/central-bank-rates';
import { istDay, Pos5, pos5Setup } from './pos5-kit';

jest.setTimeout(300_000);
const BIG = 1_500_000_007;
const N = 3;
const TOTAL = BIG * N;
const MODULES = ['SALES', 'FINANCE', 'POS_HUB', 'STOCK', 'AI', 'ACCOUNTING', 'PURCHASING', 'PRODUCTION', 'LOYALTY', 'NETWORK', 'COUNTS', 'TREASURY'];

describe('21.474.836,47 TL üstündeki toplamlar', () => {
  let k: Pos5;
  const range = { from: istDay(0), to: istDay(0) };
  const get = async (url: string, q: object = {}) => {
    const r = await k.kit.api(k.A).get(url).query({ businessId: k.A.businessId, branchId: k.A.branchId, ...range, ...q });
    expect({ url, status: r.status, body: r.status === 200 ? undefined : r.body }).toMatchObject({ status: 200 });
    return r.body;
  };

  beforeAll(async () => {
    k = await pos5Setup('Büyük tutar');
    const api = k.kit.api(k.A);
    for (const m of MODULES) await api.put(`/modules/${m}`).send({ enabled: true });
    const open = await k.ticketWith(k.M(), [[k.items.cay, 1]], false);
    await k.kit.cmd(k.M(), open, { type: 'PAY', paymentMethodId: k.methods.cash.id });
    const run = (sql: string, ...v: unknown[]) => k.db.query(sql, [open.id, ...v]);
    // Aynı anda, aynı iş gününde N büyük adisyon ve satışı.
    await run(`INSERT INTO pos_tickets (id, account_id, business_id, branch_id, terminal_id, number, status, opened_by_membership_id, opened_by_name, opened_at, closed_at, business_date, sale_id, total, subtotal, tax_total, discount_total, treat_total, service_charge_total, refunded_total, paid_total, updated_at)
      SELECT md5('bt-fis' || n)::uuid, account_id, business_id, branch_id, terminal_id, 100000 + n, 'PAID', opened_by_membership_id, opened_by_name, opened_at, closed_at, business_date, md5('bt-satis' || n)::uuid, $2::int, $2::int, $2::int, $2::int, $2::int, $2::int, $2::int, $2::int, now()
      FROM pos_tickets, generate_series(1, $3::int) n WHERE id = $1`, BIG, N);
    await run(`INSERT INTO sales (id, account_id, business_id, branch_id, source_id, external_id, sold_at, closed_at, total, discount_total, treat_total, tax_total, service_charge, staff_name, staff_membership_id, guest_count, currency, updated_at)
      SELECT md5('bt-satis' || n)::uuid, account_id, business_id, branch_id, source_id, md5('bt-fis' || n)::uuid::text, sold_at, closed_at, $2::int, $2::int, $2::int, $2::int, 0, staff_name, staff_membership_id, 2, currency, now()
      FROM sales, generate_series(1, $3::int) n WHERE external_id = $1::text`, BIG, N);
    await run(`INSERT INTO sale_items (id, account_id, sale_id, product_key, name, category, quantity, unit_price, total, treat)
      SELECT gen_random_uuid(), account_id, md5('bt-satis' || n)::uuid, 'altin', 'Altın kaplama', 'Vitrin', 2, $2::int, $2::int, t
      FROM pos_tickets, generate_series(1, $3::int) n, (VALUES (false), (true)) v(t) WHERE id = $1`, BIG, N);
    await run(`INSERT INTO sale_payments (id, account_id, sale_id, method, amount)
      SELECT gen_random_uuid(), account_id, md5('bt-satis' || n)::uuid, m::"SalePaymentMethod", $2::int FROM pos_tickets, generate_series(1, $3::int) n, (VALUES ('CASH'), ('CARD')) v(m) WHERE id = $1`, BIG, N);
    await run(`INSERT INTO pos_ticket_payments (id, account_id, ticket_id, payment_method_id, kind, name, amount, status, taken_by_membership_id, taken_by_name, created_at, settled_at)
      SELECT gen_random_uuid(), p.account_id, md5('bt-fis' || n)::uuid, p.payment_method_id, p.kind, p.name, $2::int, p.status, p.taken_by_membership_id, p.taken_by_name, p.created_at, p.settled_at
      FROM pos_ticket_payments p, generate_series(1, $3::int) n, generate_series(1, 2) WHERE p.ticket_id = $1`, BIG, N);
    await run(`INSERT INTO pos_ticket_lines (id, account_id, ticket_id, menu_item_id, product_key, name, quantity, unit_price, tax_rate_bp, total, added_by_membership_id, added_by_name, removed_at, remove_kind, updated_at)
      SELECT gen_random_uuid(), l.account_id, md5('bt-fis' || n)::uuid, l.menu_item_id, l.product_key, l.name, 1, $2::int, l.tax_rate_bp, $2::int, l.added_by_membership_id, l.added_by_name, CASE WHEN w IS NOT NULL THEN l.created_at END, w, now()
      FROM pos_ticket_lines l, generate_series(1, $3::int) n, (VALUES (NULL), ('VOID'), ('WASTE')) v(w) WHERE l.ticket_id = $1`, BIG, N);
    await run(`INSERT INTO pos_refunds (id, account_id, business_id, branch_id, ticket_id, sale_id, seq, kind, amount, payments, lines, reason, by_name, by_membership_id, created_at)
      SELECT gen_random_uuid(), account_id, business_id, branch_id, md5('bt-fis' || n)::uuid, md5('bt-satis' || n)::uuid, 1, 'AMOUNT', $2::int, '[]', '[]', 'x', 'x', opened_by_membership_id, closed_at
      FROM pos_tickets, generate_series(1, $3::int) n WHERE id = $1`, BIG, N);
    await run(`INSERT INTO pos_courier_shifts (id, account_id, branch_id, membership_id, name, cash) SELECT md5('bt-vardiya')::uuid, account_id, branch_id, opened_by_membership_id, 'Kurye', $2::int FROM pos_tickets WHERE id = $1`, BIG);
    await run(`INSERT INTO pos_deliveries (id, account_id, branch_id, ticket_id, shift_id, client_op_id, channel, courier, status, payment_channel, items, note, timeline, commission_bp, created_at, completed_at)
      SELECT gen_random_uuid(), t.account_id, t.branch_id, md5('bt-fis' || n)::uuid, CASE WHEN c = 'CASH' THEN md5('bt-vardiya')::uuid END, gen_random_uuid(), 'PHONE', 'OWN', 'DELIVERED', c, '[]', '', '[]', 0, t.opened_at, t.closed_at
      FROM pos_tickets t, generate_series(1, $2::int) n, LATERAL (SELECT CASE WHEN n = 1 THEN 'ONLINE' ELSE 'CASH' END c) x WHERE t.id = $1`, N);
    // Veritabanı aracının kendi toplamları (`_sum`) da aynı sınırdan geçer.
    await run(`INSERT INTO expenses (id, account_id, business_id, branch_id, category_id, business_date, amount, payment_method, created_by_name, updated_at)
      SELECT gen_random_uuid(), t.account_id, t.business_id, t.branch_id, (SELECT id FROM expense_categories WHERE account_id = t.account_id LIMIT 1), (now() AT TIME ZONE 'Europe/Istanbul')::date, $2::int, 'CARD', 'x', now()
      FROM pos_tickets t, generate_series(1, $3::int) WHERE t.id = $1`, BIG, N);
    await run(`INSERT INTO other_payments (id, account_id, business_id, branch_id, direction, business_date, description, amount, payment_method, created_by_name, updated_at)
      SELECT gen_random_uuid(), t.account_id, t.business_id, t.branch_id, v::"OtherPaymentDirection", (now() AT TIME ZONE 'Europe/Istanbul')::date, 'x', $2::int, 'CARD', 'x', now()
      FROM pos_tickets t, generate_series(1, $3::int), (VALUES ('PAYMENT'), ('COLLECTION')) d(v) WHERE t.id = $1`, BIG, N);
  });
  afterAll(async () => k?.close());

  it('gün ve yöntem raporu', async () => {
    const r = await get('/pos-admin/reports/daily-methods');
    expect(r.rows[0]).toMatchObject({ sales: TOTAL + 2000, tax: expect.any(Number), voided: TOTAL, waste: TOTAL });
  });
  it('iade listesinin toplamı', async () => {
    expect(JSON.stringify(await get('/pos-admin/reports/refunds'))).toContain(String(TOTAL));
  });
  it('ödeme farkı sayacı', async () => {
    expect(JSON.stringify(await get('/pos-admin/reports/mismatch-count'))).toContain(String(TOTAL));
  });
  it('ortak kasa kapanışındaki paket kanalları', async () => {
    const day = (await k.db.query('SELECT business_date::text d FROM sales WHERE account_id = $1 LIMIT 1', [k.A.accountId])).rows[0].d;
    const r = await k.kit.api(k.A).get('/finance/closings/form').query({ branchId: k.A.branchId, businessDate: day }).expect(200);
    expect(r.body.deliveries).toEqual([expect.objectContaining({ channel: 'PHONE', count: N, total: TOTAL, online: BIG, cash: BIG * 2, card: 0, net: TOTAL })]);
  });
  it('kasa özeti, kanal, şube ve bölüm kırılımı', async () => {
    const [ledger, register, channels, branches, sections] = await Promise.all([get('/sales-reports/ledger'), get('/sales-reports/register'), get('/sales-reports/channels'), get('/sales-reports/branches'), get('/sales-reports/matrix', { dim: 'section' })]);
    const { net, tax } = ledger.totals;
    expect(net).toBeGreaterThan(TOTAL);
    expect(channels.totals.net).toBe(net);
    expect(channels.sections[0].rows).toEqual([expect.objectContaining({ label: 'PHONE', receipts: N, net: TOTAL })]);
    expect(branches.totals).toMatchObject({ net, platform_PHONE: TOTAL });
    expect(sections.rows.reduce((a: number, r: any) => a + r.total, 0)).toBe(net);
    expect(register.sections.find((s: any) => s.title === 'KDV dökümü').rows.reduce((a: number, r: any) => a + (r.tax ?? 0), 0)).toBe(tax);
    // Sınırın üstündeki iptal ve iade de sebebine göre toplanır.
    await k.db.query(`UPDATE sales SET status='CANCELLED', cancel_note='Yanlış masa · açıklama' WHERE account_id=$1 AND total=$2`, [k.A.accountId, BIG]);
    const reasons = async () => (await get('/sales-reports/register')).sections.find((s: any) => s.title === 'Sebebe göre iptal ve iade').rows;
    try {
      expect(await reasons()).toEqual([{ label: 'Yanlış masa', cancelledCount: N, cancelled: TOTAL, returnCount: 0, returns: 0 }]);
      await k.db.query(`UPDATE sales SET status='COMPLETED', type='RETURN', cancel_note=NULL WHERE account_id=$1 AND total=$2`, [k.A.accountId, BIG]);
      expect(await reasons()).toEqual([{ label: 'x', cancelledCount: 0, cancelled: 0, returnCount: N, returns: TOTAL }]);
    } finally {
      await k.db.query(`UPDATE sales SET status='COMPLETED', type='SALE', cancel_note=NULL WHERE account_id=$1 AND total=$2`, [k.A.accountId, BIG]);
    }
  });
  it('fiş uyuşmazlığında ödeme ve satır toplamı', async () => {
    const r = await k.kit.api(k.A).get('/pos-hub/flagged').query({ branchId: k.A.branchId, ...range }).expect(200);
    expect(r.body.items).toHaveLength(N);
    expect(r.body.items[0]).toMatchObject({ total: BIG / 100, paid: (BIG * 2) / 100, lines: (BIG * 2) / 100 });
  });
  it('liste fiyatı tek satırda sınırı aşan ikram', async () => {
    const day = (await k.db.query('SELECT business_date::text d FROM sales WHERE account_id = $1 LIMIT 1', [k.A.accountId])).rows[0].d;
    const r = await k.kit.api(k.A).get('/sales/breakdown').query({ branchId: k.A.branchId, from: day, to: day }).expect(200);
    expect(JSON.stringify(r.body)).toContain(String(TOTAL * 2));
  });
  it('gider ve başka ödeme toplamları', async () => {
    const r = await k.kit.api(k.A).get('/finance/expenses').query({ branchId: k.A.branchId, ...range }).expect(200);
    expect(JSON.stringify(r.body)).toContain(String(TOTAL));
  });

  it('parametresiz okuma uçlarının hiçbiri sunucu hatası vermez', async () => {
    // Merkez Bankası'nın sitesi teste girmez: site yanıt vermeyince kur ucu bilerek 503 döner.
    k.app.get(CentralBankRates).fetch = async () => new Response('<Tarih_Date Tarih="30.12.2026"><Currency CurrencyCode="USD"><Unit>1</Unit><BanknoteBuying>40.0000</BanknoteBuying></Currency></Tarih_Date>');
    const app = k.app.getHttpAdapter().getInstance();
    const stack = (app._router ?? app.router).stack as { route?: { path: string; methods: Record<string, boolean> } }[];
    const fill = (p: string) => p.replace(/:(branchId|businessId)\b/g, (_, n) => (k.A as any)[n]);
    const urls = [...new Set(stack.filter((l) => l.route?.methods.get && typeof l.route.path === 'string').map((l) => fill(l.route!.path)))].filter((u) => !u.includes(':') && !u.includes('*') && !/stream|events/.test(u));
    const bad: string[] = [];
    const seen: Record<number, number> = {};
    for (const url of urls) {
      const day = istDay(0);
      const r = await k.kit.api(k.A).get(url).query({ businessId: k.A.businessId, branchId: k.A.branchId, ...range, date: day, day, month: day.slice(0, 7), period: day.slice(0, 7), format: 'csv' }).timeout(20_000).catch((e) => ({ status: 599, body: String(e) }));
      const s = r.status === 400
        ? await strip(url, r.body)
        : r;
      seen[s.status] = (seen[s.status] ?? 0) + 1;
      if (s.status >= 500) bad.push(`${s.status} ${url}`);
    }
    expect(bad).toEqual([]);
    expect(seen[200]).toBeGreaterThan(100);
  });

  /** Uç tanımadığı süzgeci 400 ile geri çevirir: yalnız tanıdıklarıyla yeniden sorulur. */
  async function strip(url: string, body: any) {
    const q: Record<string, string> = { businessId: k.A.businessId, branchId: k.A.branchId, ...range, date: istDay(0), day: istDay(0), month: istDay(0).slice(0, 7), period: istDay(0).slice(0, 7), format: 'csv' };
    let r: { status: number; body: any } = { status: 400, body };
    for (let i = 0; i < 3 && r.status === 400; i++) {
      const text = JSON.stringify(r.body);
      const before = Object.keys(q).length;
      for (const key of Object.keys(q)) if (new RegExp(`\\b${key}\\b`).test(text)) delete q[key];
      if (Object.keys(q).length === before) break;
      r = await k.kit.api(k.A).get(url).query(q);
    }
    return r;
  }
});
