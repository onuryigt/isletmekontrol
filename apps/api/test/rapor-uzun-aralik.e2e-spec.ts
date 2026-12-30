/**
 * Kanal raporu bir yılı, masa raporu iki yılı yoğun şubede de süresi içinde açar;
 * yıllık komisyon ve hakediş, ay ay alınan raporların toplamıdır.
 */
import { istDay, Pos5, pos5Setup } from './pos5-kit';

jest.setTimeout(300_000);
const DAYS = 731;
const PER_DAY = 60;
const SALES = DAYS * PER_DAY;
const TOTAL = 4_003;
const DELIVERED = (SALES / 10) * 3;
const SEATED = SALES - DELIVERED;

describe('yoğun şubede uzun aralıklı raporlar', () => {
  let k: Pos5;
  const report = async (slug: string, from: string, to: string) => {
    const r = await k.kit.api(k.A).get('/sales-reports/' + slug).query({ from, to });
    expect({ slug, status: r.status, body: r.status === 200 ? null : r.body }).toEqual({ slug, status: 200, body: null });
    return r.body;
  };

  beforeAll(async () => {
    k = await pos5Setup('Yoğun şube', ['SALES']);
    const open = await k.ticketWith(k.M(), [[k.items.cay, 1]], false);
    await k.kit.cmd(k.M(), open, { type: 'PAY', paymentMethodId: k.methods.card.id });
    const run = (sql: string, ...v: unknown[]) => k.db.query(sql, [open.id, ...v]);
    // Bugünden geriye her güne aynı sayıda fiş; onda üçü paket, yarısı komisyonlu pazaryeri.
    const day = `($2::date - n / ${PER_DAY})`;
    await run(`INSERT INTO pos_tickets (id, account_id, business_id, branch_id, terminal_id, number, status, opened_by_membership_id, opened_by_name, opened_at, closed_at, business_date, sale_id, total, paid_total, updated_at)
      SELECT md5('uzun-fis' || n)::uuid, account_id, business_id, branch_id, terminal_id, 100000 + n, 'PAID', opened_by_membership_id, opened_by_name, ${day} + time '09:00', ${day} + time '10:00', ${day}, md5('uzun-satis' || n)::uuid, ${TOTAL}, ${TOTAL}, now()
      FROM pos_tickets, generate_series(0, $3::int - 1) n WHERE id = $1`, istDay(0), SALES);
    await run(`INSERT INTO sales (id, account_id, business_id, branch_id, source_id, external_id, sold_at, opened_at, closed_at, business_date, total, order_type, table_key, table_name, table_section, guest_count, currency, updated_at)
      SELECT md5('uzun-satis' || n)::uuid, account_id, business_id, branch_id, source_id, md5('uzun-fis' || n)::uuid::text, ${day} + time '10:00', ${day} + time '09:00', ${day} + time '10:00', ${day}, ${TOTAL},
        CASE WHEN n % 10 < 3 THEN 'DELIVERY' ELSE 'DINE_IN' END, CASE WHEN n % 10 >= 3 THEN 'masa-' || n % 60 END, CASE WHEN n % 10 >= 3 THEN 'Masa ' || n % 60 END, CASE WHEN n % 10 >= 3 THEN 'Salon' END, 2, currency, now()
      FROM sales, generate_series(0, $3::int - 1) n WHERE external_id = $1::text`, istDay(0), SALES);
    await k.db.query(`UPDATE sales SET total=0 WHERE external_id=$1::text`, [open.id]);
    await run(`INSERT INTO sale_items (id, account_id, sale_id, product_key, name, category, quantity, unit_price, total)
      SELECT gen_random_uuid(), account_id, md5('uzun-satis' || n)::uuid, 'urun-' || i, 'Ürün ' || i, 'Kahve', 1, 2000, 2000
      FROM pos_tickets, generate_series(0, $2::int - 1) n, generate_series(1, 2) i WHERE id = $1`, SALES);
    await run(`INSERT INTO pos_deliveries (id, account_id, branch_id, ticket_id, client_op_id, channel, courier, status, payment_channel, items, note, timeline, commission_bp, created_at, completed_at)
      SELECT gen_random_uuid(), account_id, branch_id, md5('uzun-fis' || n)::uuid, gen_random_uuid(), CASE WHEN n % 2 = 0 THEN 'GETIR' ELSE 'DELIVERY' END, 'OWN', 'DELIVERED', 'CARD', '[]', '', '[]', CASE WHEN n % 2 = 0 THEN 1250 ELSE 0 END, now(), now()
      FROM pos_tickets, generate_series(0, $2::int - 1) n WHERE id = $1 AND n % 10 < 3`, SALES);
    // Entegrasyondan gelen paketin platformu dış siparişindedir; paketin kanalıyla aynı olmayabilir.
    await run(`INSERT INTO pos_external_orders (id, account_id, branch_id, delivery_id, platform, external_id, raw, created_at)
      SELECT gen_random_uuid(), d.account_id, d.branch_id, d.id, CASE WHEN t.number % 20 = 0 THEN 'YEMEKSEPETI' ELSE 'GETIR' END, d.id::text, jsonb_build_object('not', repeat('x', 400)), now()
      FROM pos_deliveries d JOIN pos_tickets t ON t.id = d.ticket_id WHERE d.channel = 'GETIR' AND $1::uuid IS NOT NULL AND $2::int > 0`, SALES);
    // Köşeler: paketi olmayan ama kanalı GETIR olan fiş; ilk siparişi başka platformda olan paket; iki siparişi de GETIR olan paket.
    await run(`UPDATE sales SET channel = 'GETIR' WHERE $1::uuid IS NOT NULL AND id IN (SELECT md5('uzun-satis' || n)::uuid FROM generate_series(0, $2::int - 1) n WHERE n % 1000 = 5 OR n % 1000 = 1)`, SALES);
    await run(`INSERT INTO pos_external_orders (id, account_id, branch_id, delivery_id, platform, external_id, raw, created_at)
      SELECT gen_random_uuid(), o.account_id, o.branch_id, o.delivery_id, CASE WHEN t.number % 100 = 2 THEN 'TRENDYOL' ELSE o.platform END, o.external_id || '-once', '{}', o.created_at - interval '1 hour'
      FROM pos_external_orders o JOIN pos_deliveries d ON d.id = o.delivery_id JOIN pos_tickets t ON t.id = d.ticket_id WHERE $1::uuid IS NOT NULL AND t.number % 100 IN (2, 12) AND $2::int > 0`, SALES);
    await k.db.query('ANALYZE');
  });
  afterAll(async () => k?.close());

  it('fiş dökümü en uzun aralığında açılır; dosyada bütün fişler vardır', async () => {
    const range = { from: istDay(91), to: istDay(0) };
    const page = await report('ledger-receipts', range.from, range.to);
    expect(page.count).toBe(92 * PER_DAY + 1);
    expect(page.rows).toHaveLength(100);
    expect(page.totals.receiptTotal).toBe(92 * PER_DAY * TOTAL);
    const file = await k.kit.api(k.A).get('/sales-reports/ledger-receipts/export').query({ ...range, format: 'csv' }).expect(200);
    expect(file.text.match(/^\d{4}-\d\d-\d\d \d\d:\d\d;/gm)).toHaveLength(92 * PER_DAY + 1);
  });

  it('masa raporu, masa geçmişi, zaman kırılımı ve kuver 731 günü açar', async () => {
    const from = istDay(DAYS - 1);
    const tables = await report('tables', from, istDay(0));
    expect(tables.totals).toMatchObject({ receipts: SEATED, net: SEATED * TOTAL });
    const none = await report('tables-none', from, istDay(0));
    expect(none.totals.total).toBe(DELIVERED * TOTAL);
    const history = await report('table-history', from, istDay(0));
    expect(history.count).toBe(SEATED);
    // Kırılım verilmeyen zaman kırılımı ve kuver de aynı aralığı aylık açar.
    expect(await report('matrix', from, istDay(0))).toMatchObject({ bucket: 'month', cards: expect.arrayContaining([expect.objectContaining({ key: 'total', value: SALES * TOTAL })]) });
    expect(await report('covers', from, istDay(0))).toMatchObject({ bucket: 'month' });
  });

  it('kanal raporu 366 günü açar; komisyon ve hakediş ay ay toplamla aynıdır', async () => {
    // On iki tam ay: içinde bulunulan aydan önceki yıl.
    const [y, m] = istDay(0).split('-').map(Number);
    const iso = (month: number, day: number) => new Date(Date.UTC(y, m - 1 + month, day)).toISOString().slice(0, 10);
    const months = Array.from({ length: 12 }, (_, i) => ({ from: iso(i - 12, 1), to: iso(i - 11, 0) }));
    for (const [i, p] of months.entries()) {
      await k.kit.api(k.A).post('/sales-reports-network/channel-settlements').send({ branchId: k.A.branchId, platform: 'GETIR', periodFrom: p.from, periodTo: p.to, payoutAmount: 100_001 + i, commissionAmount: 1_003 + i }).expect(201);
    }
    const keys = ['receipts', 'net', 'commission', 'after', 'actualCommission', 'payout', 'diff'];
    const getir = (r: any) => Object.fromEntries(keys.map((key) => [key, r.sections[0].rows.find((x: any) => x.label === 'GETIR')[key]]));
    const total: Record<string, number> = {};
    for (const p of months) for (const [key, v] of Object.entries(getir(await report('channels', p.from, p.to)))) total[key] = (total[key] ?? 0) + (v as number);
    const year = await report('channels', months[0].from, months[11].to);
    expect(getir(year)).toEqual(total);
    expect(total.commission).toBeGreaterThan(0);
    expect(year).toMatchObject({ bucket: 'month', chart: { labels: months.map((p) => p.from.slice(0, 7)) } });
    const longest = await report('channels', istDay(365), istDay(0));
    expect(longest.totals.receipts).toBeGreaterThanOrEqual(366 * PER_DAY);
    const branches = await report('branches', istDay(365), istDay(0));
    for (const p of longest.sections[0].rows) expect(branches.totals['platform_' + p.label]).toBe(p.net);
  });

  it('platform süzgeci bir yılı süresi içinde açar; fişler tek tek bakılan platformla aynıdır', async () => {
    const [from, to] = [istDay(365), istDay(0)];
    // Beklenen: her fişin platformu tek tek; paketin en eski dış siparişi, yoksa kanalı; paket yoksa fişin kanalı.
    const { rows } = await k.db.query(`SELECT COALESCE(p.label, s.channel) AS label, COUNT(*)::int AS receipts, SUM(s.total)::int AS net
      FROM sales s LEFT JOIN (SELECT DISTINCT ON (t.sale_id) t.sale_id, COALESCE(o.platform, d.channel) AS label
        FROM pos_tickets t JOIN pos_deliveries d ON d.ticket_id = t.id LEFT JOIN pos_external_orders o ON o.delivery_id = d.id ORDER BY t.sale_id, o.created_at) p ON p.sale_id = s.id
      WHERE s.account_id = $1 AND s.business_date BETWEEN $2 AND $3 AND s.status = 'COMPLETED' GROUP BY 1`, [k.A.accountId, from, to]);
    const expected: Record<string, { receipts: number; net: number }> = Object.fromEntries(rows.filter((r) => r.label).map((r) => [r.label, { receipts: r.receipts, net: r.net }]));
    expect(Object.keys(expected).sort()).toEqual(['DELIVERY', 'GETIR', 'Satış ekranı', 'TRENDYOL', 'YEMEKSEPETI']);
    for (const [platform, sums] of Object.entries(expected)) {
      for (const slug of platform === 'GETIR' ? ['branches', 'register', 'channels'] : ['branches']) {
        const r = await k.kit.api(k.A).get('/sales-reports/' + slug).query({ from, to, platform });
        expect({ platform, slug, status: r.status }).toEqual({ platform, slug, status: 200 });
        if (slug === 'register') expect(r.body.cards.find((x: any) => x.key === 'net').value).toBe(sums.net);
        else expect(r.body.totals).toMatchObject(sums);
      }
    }
  });

  it('tek masanın geçmişi iki yıldan eskiye de iner; masa seçilmeden bütün zamanlar istenemez', async () => {
    // Masa 7'nin 1.000, başka masanın 1.500 gün önceki fişi.
    await k.db.query(`UPDATE sales SET business_date = $1::date - 1000, sold_at = sold_at - interval '1000 days', opened_at = opened_at - interval '1000 days', closed_at = closed_at - interval '1000 days' WHERE id = md5('uzun-satis7')::uuid`, [istDay(0)]);
    await k.db.query(`UPDATE sales SET business_date = $1::date - 1500 WHERE id = md5('uzun-satis8')::uuid`, [istDay(0)]);
    const get = (query: object, status = 200) => k.kit.api(k.A).get('/sales-reports/table-history').query(query).expect(status);
    const { rows: [{ n }] } = await k.db.query(`SELECT COUNT(*)::int AS n FROM sales WHERE table_key = 'masa-7'`);
    const all = (await get({ table: 'masa-7', allTime: 'yes' })).body;
    expect(all).toMatchObject({ range: { fromDay: istDay(1000), toDay: istDay(0) }, count: n });
    // Seçili tarih bütün zamanları daraltmaz.
    expect((await get({ table: 'masa-7', allTime: 'yes', from: istDay(3), to: istDay(1) })).body).toMatchObject({ range: all.range, count: n });
    expect((await get({ table: 'masa-7', from: istDay(DAYS - 1), to: istDay(0) })).body.count).toBe(n - 1);
    // Hiç adisyonu olmayan masa: boş liste, aralık bugün.
    expect((await get({ table: 'yok', allTime: 'yes' })).body).toMatchObject({ range: { fromDay: istDay(0), toDay: istDay(0) }, count: 0, rows: [] });
    expect((await get({ allTime: 'yes' }, 400)).body.message).toBe('Bütün zamanlar için bir masa seçin.');
    expect((await k.kit.api(k.A).get('/sales-reports').expect(200)).body.filter((r: any) => r.allTime).map((r: any) => r.slug)).toEqual(['table-history']);
    // Dosya da aynı aralığı yazar.
    const csv = await k.kit.api(k.A).get('/sales-reports/table-history/export').query({ table: 'masa-7', allTime: 'yes', format: 'csv' });
    expect(csv.status).toBe(200);
    expect(csv.text.trim().split('\n').length).toBeGreaterThanOrEqual(n);
  });
});
