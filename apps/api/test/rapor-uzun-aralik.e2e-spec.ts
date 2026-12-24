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
    await k.db.query('ANALYZE');
  });
  afterAll(async () => k?.close());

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
});
