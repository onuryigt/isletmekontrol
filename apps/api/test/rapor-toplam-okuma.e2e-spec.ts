/**
 * Bir yıllık yoğun veride açılmayan satış raporları (şube geliri, kasa özeti,
 * gün defteri, kategori karşılaştırma, şube satış adetleri): toplamlar
 * veritabanında alınır, fişler tek tek sunucuya çekilmez, kalemler bir kez
 * okunur. Sonuç, fişleri tek tek işleyen eski hesapla kuruşu kuruşuna aynıdır.
 */
import type { INestApplication } from '@nestjs/common';
import { Client } from 'pg';

import { PrismaService } from '../src/db/prisma.service';
import { type ReceiptTax, taxParts } from '../src/sales/receipt-integrity';
import { as, createTestApp, setBusinessModel, signup, SignedUp, testEnv } from './helpers';

jest.setTimeout(180_000);

const DAY = 86_400_000;
const day = (n: number) => new Date(Date.parse('2026-06-30T00:00:00Z') - n * DAY).toISOString().slice(0, 10);
/** Dönem 30 gün; önceki 30 günde de satış var. */
const range = { from: day(29), to: day(0) };
const previous = { from: day(59), to: day(30) };
const PER_DAY = 7;
const num = (v: unknown) => Number(v ?? 0);

describe('yoğun veride satış raporları', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let branches: string[];
  const seen: { rows: number; text: string }[] = [];
  let timeouts: (number | undefined)[] = [];

  const report = async (slug: string, query: Record<string, unknown> = {}) => (await as(app, A.token, A.accountId).get(`/sales-reports/${slug}`).query({ ...range, ...query }).expect(200)).body;

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Yoğun Kafe');
    await setBusinessModel(A.accountId, 'MULTI_BRANCH');
    await db.query(`INSERT INTO branches (id, account_id, business_id, name, updated_at) SELECT gen_random_uuid(), account_id, business_id, 'Şube ' || n, now() FROM branches, generate_series(1, 2) n WHERE id = $1`, [A.branchId]);
    branches = (await db.query(`SELECT id FROM branches WHERE account_id = $1 ORDER BY name`, [A.accountId])).rows.map((r) => r.id);
    const src = (await as(app, A.token, A.accountId).post('/sales-sources').send({ businessId: A.businessId, name: 'Kasa', kind: 'API' }).expect(201)).body.id;
    // Karışık fişler: iade, iptal, açık, KDV'li ve KDV'siz, servisli, indirimli, ikramlı, ciro dışı, kalemsiz, çok ödemeli, paket.
    const seed = `WITH f AS (SELECT md5(b.id::text || ':' || d || ':' || k)::uuid AS id, b.id AS bra, b.account_id AS acc, b.business_id AS biz, d, k, ('x' || substr(md5((row_number() OVER (ORDER BY b.name, d, k))::text), 1, 6))::bit(24)::int AS h
      FROM branches b, generate_series(0, 59) d, generate_series(1, ${PER_DAY}) k WHERE b.account_id = $1)`;
    await db.query(`${seed} INSERT INTO sales (id, account_id, business_id, branch_id, source_id, external_id, type, status, sold_at, business_date, total, discount_total, tax_total, guest_count, channel, channel_key, order_type, tip_total, service_charge, treat_total, non_revenue_total, updated_at)
      SELECT id, acc, biz, bra, $2::uuid, id::text, (CASE WHEN h % 7 = 0 THEN 'RETURN' ELSE 'SALE' END)::"SaleType", (CASE WHEN h % 11 = 0 THEN 'CANCELLED' WHEN h % 23 = 0 THEN 'OPEN' ELSE 'COMPLETED' END)::"SaleStatus",
        '2026-06-30'::date - d::int + interval '9 hours' + k * interval '1 hour', '2026-06-30'::date - d::int, 5000 + h % 30000, h % 4 * 125, CASE WHEN h % 3 = 0 THEN NULL ELSE 400 + h % 2000 END, h % 5,
        CASE WHEN h % 6 = 0 THEN 'Getir' END, CASE WHEN h % 6 = 0 THEN 'getir' END, CASE WHEN h % 6 = 0 THEN 'DELIVERY' ELSE 'DINE_IN' END, h % 3 * 100, CASE WHEN h % 5 < 2 THEN 351 ELSE 0 END, CASE WHEN h % 13 = 0 THEN 900 ELSE 0 END, CASE WHEN h % 17 = 0 THEN 700 ELSE 0 END, now() FROM f`, [A.accountId, src]);
    await db.query(`${seed} INSERT INTO sale_items (id, account_id, sale_id, name, category, quantity, unit_price, total, product_key, tax_rate_bp, treat, gross_total, non_revenue)
      SELECT gen_random_uuid(), acc, id, 'Ürün ' || (h + j) % 9, CASE WHEN (h + j) % 9 > 0 THEN 'Kategori ' || (h + j) % 3 END, CASE WHEN (h + j) % 5 = 0 THEN 0.355 ELSE 1 + j END, 1500, CASE WHEN h % 13 = 0 AND j = 1 THEN 0 ELSE 1501 + h * j % 9000 END,
        CASE WHEN h % 19 = 0 AND j = 2 THEN 'pos:delivery-fee' ELSE 'urun-' || (h + j) % 9 END, CASE (h + j) % 4 WHEN 0 THEN 100 WHEN 1 THEN 2000 WHEN 2 THEN 1000 END, h % 13 = 0 AND j = 1, 2000, h % 17 = 0 AND j = 2
      FROM f, generate_series(1, (h / 2 % 4)::int) j`, [A.accountId]);
    await db.query(`${seed} INSERT INTO sale_payments (id, account_id, sale_id, method, amount) SELECT gen_random_uuid(), acc, id, (ARRAY['CASH','CARD','MEAL_CARD','ACCOUNT'])[1 + (h + j) % 4]::"SalePaymentMethod", 2500 + h % 15000 FROM f, generate_series(1, 1 + (h % 4 = 0)::int) j`, [A.accountId]);
    await db.query(`${seed} INSERT INTO sale_removed_items (id, account_id, sale_id, name, quantity, unit_price, total, waste) SELECT gen_random_uuid(), acc, id, 'Silinen', 1, 1200, 1200 + h % 500, h % 2 = 0 FROM f WHERE h % 5 = 0`, [A.accountId]);
    // Paketlerin platformu adisyondan: kimi fişte birden çok sipariş kaydı var, ilki geçerlidir.
    await db.query(`${seed} INSERT INTO pos_tickets (id, account_id, business_id, branch_id, number, status, opened_by_name, sale_id, updated_at) SELECT id, acc, biz, bra, 1000 + d * 100 + k, 'PAID', 'x', id, now() FROM f WHERE h % 3 = 0`, [A.accountId]);
    await db.query(`${seed} INSERT INTO pos_deliveries (id, account_id, branch_id, ticket_id, client_op_id, channel, courier, payment_channel, items, note, timeline, commission_bp) SELECT gen_random_uuid(), acc, bra, id, gen_random_uuid(), (ARRAY['PHONE','GETIR','TRENDYOL'])[1 + h / 9 % 3], 'OWN', 'CARD', '[]', '', '[]', 0 FROM f WHERE h % 9 = 0`, [A.accountId]);
    await db.query(`INSERT INTO pos_external_orders (id, account_id, branch_id, platform, external_id, raw, delivery_id, created_at)
      SELECT gen_random_uuid(), account_id, branch_id, (ARRAY['MIGROS','FUUDY'])[n], id::text || n, '{}', id, '2026-06-01'::timestamp - n * interval '1 day' FROM pos_deliveries, generate_series(1, 2) n WHERE account_id = $1 AND channel = 'PHONE'`, [A.accountId]).catch((e) => {
      // Bir siparişe tek dış kayıt düşen kurulumda ikinci kayıt açılmaz.
      if (e.code !== '23505') throw e;
    });
    for (const t of ['sales', 'sale_items', 'sale_payments', 'pos_tickets', 'pos_deliveries', 'pos_external_orders']) await db.query(`ANALYZE ${t}`);
    const prisma = app.get(PrismaService);
    const run = prisma.run.bind(prisma);
    jest.spyOn(prisma, 'run').mockImplementation((ctx, fn, opts) => {
      timeouts.push(opts?.timeoutMs);
      return run(ctx, (tx) => fn(new Proxy(tx, {
        get: (target, key) => (key !== '$queryRaw' ? Reflect.get(target, key) : async (...args: any[]) => {
          const rows = (await (target.$queryRaw as any)(...args)) as unknown[];
          seen.push({ rows: rows.length, text: String(args[0].sql ?? args[0]) });
          return rows;
        }),
      })), opts);
    });
  });
  afterAll(async () => {
    jest.restoreAllMocks();
    await db?.end();
    await app?.close();
  });
  beforeEach(() => {
    seen.length = 0;
    timeouts = [];
  });

  /** Eski hesap: fişler tek tek okunur, KDV fiş fiş ayrılır. `keyOf` satırın anahtarı. */
  async function perReceipt(keyOf: (f: { b: string; day: string }) => string) {
    const { rows } = await db.query<ReceiptTax & { b: string; day: string }>(`
      SELECT s.branch_id::text AS b, to_char(s.business_date, 'YYYY-MM-DD') AS day, CASE WHEN s.type = 'RETURN' THEN -1 ELSE 1 END AS sign, s.total, s.tax_total AS tax, CASE WHEN s.tax_total IS NOT NULL THEN s.service_charge ELSE 0 END AS service,
        COALESCE((SELECT json_agg(x ORDER BY bp) FROM (SELECT i.tax_rate_bp AS bp, SUM(i.total) AS gross, SUM(i.total - ROUND(i.total::numeric * 10000 / (10000 + i.tax_rate_bp))) AS vat FROM sale_items i WHERE i.sale_id = s.id GROUP BY 1) x), '[]') AS rates
      FROM sales s WHERE s.account_id = $1 AND s.status = 'COMPLETED' AND s.business_date BETWEEN $2 AND $3`, [A.accountId, range.from, range.to]);
    const out = new Map<string, Record<string, number>>();
    const estimated = new Map<string, { key: string; bp: number; gross: number }>();
    for (const f of rows) {
      const key = keyOf(f);
      const row = out.get(key) ?? out.set(key, { receiptTotal: 0, taxDelta: 0, unallocated: 0, tax: 0, taxBase: 0, taxUnknown: 0, receiptTax: 0 }).get(key)!;
      const add = (bp: number, base: number, vat: number) => {
        row[`tax_${bp}`] = num(row[`tax_${bp}`]) + vat;
        row.tax += vat;
        row.taxBase += base;
      };
      const { parts, delta, difference, fromReceipt } = taxParts(f);
      // Oransız tutar, KDV'si fişteyse matraha geçer.
      const unknown = parts.reduce((n, p) => n + (p.bp === null ? p.base : 0), 0);
      if (fromReceipt) {
        row.taxBase += difference + unknown;
        row.unallocated -= difference;
        row.taxUnknown -= unknown;
        row.taxDelta -= delta;
        row.receiptTax += delta;
      }
      row.receiptTotal += f.sign * f.total;
      row.taxDelta += delta;
      row.taxBase -= delta;
      row.tax += delta;
      row.unallocated += difference;
      for (const p of parts) {
        if (p.bp === null) row.taxUnknown += p.base;
        else if (f.tax !== null) add(p.bp, p.base, p.tax);
        else {
          const k = `${key}|${f.day}|${p.bp}`;
          const e = estimated.get(k) ?? estimated.set(k, { key, bp: p.bp, gross: 0 }).get(k)!;
          e.gross += p.base + p.tax;
        }
      }
    }
    for (const { key, bp, gross } of estimated.values()) {
      const row = out.get(key)!;
      const vat = Math.round((gross * bp) / (10_000 + bp));
      row[`tax_${bp}`] = num(row[`tax_${bp}`]) + vat;
      row.tax += vat;
      row.taxBase += gross - vat;
    }
    return out;
  }

  it('gün defteri ve kasa özeti: KDV dökümü fişleri tek tek işleyen hesapla aynıdır', async () => {
    const expected = await perReceipt((f) => f.day);
    const ledger = await report('ledger');
    expect(ledger.rows).toHaveLength(30);
    for (const row of ledger.rows) expect(row).toMatchObject(expected.get(row.day)!);
    // Servisli ve KDV'li fişler (fiş fiş dağıtılan) ve ötekiler örnekte birlikte bulunmalı.
    expect(ledger.totals.unallocated).not.toBe(0);
    expect(ledger.totals.taxDelta).not.toBe(0);
    expect(ledger.totals.taxUnknown).not.toBe(0);
    const all = (await perReceipt(() => 'd')).get('d')!;
    const tax = (await report('register')).sections.find((s: any) => s.title === 'KDV dökümü').rows;
    expect(tax.find((r: any) => r.rate === '%20')).toMatchObject({ tax: all.tax_2000 });
    expect(tax.find((r: any) => r.rate === 'Fiş KDV farkı')).toMatchObject({ tax: all.taxDelta });
    expect(tax.find((r: any) => r.rate === 'Kalemlere dağılmayan')).toMatchObject({ base: all.unallocated });
    expect(tax.find((r: any) => r.rate === 'Oranı bilinmeyen')).toMatchObject({ base: all.taxUnknown });
  });

  it('şube geliri: fişleri tek tek okumaz ve tek şubeli raporların toplamıdır', async () => {
    const all = await report('branches');
    expect(all.rows).toHaveLength(3);
    // 630 fiş var; sorguların hiçbiri fiş başına satır döndürmez.
    expect(Math.max(...seen.map((q) => q.rows))).toBeLessThan(60);
    expect(timeouts).toContain(30_000);
    const single = await Promise.all(branches.map((branchId) => report('branches', { branchId })));
    const keys = all.columns.filter((c: any) => ['money', 'number'].includes(c.kind) && !['avgBasket', 'perGuest'].includes(c.key)).map((c: any) => c.key as string);
    expect(keys).toEqual(expect.arrayContaining(['pay_CARD', 'service', 'waste', 'prevNet', 'platform_TRENDYOL', 'platform_Getir']));
    for (const key of keys) expect([key, all.totals[key]]).toEqual([key, single.reduce((a, r) => a + num(r.totals[key]), 0)]);
    for (const r of single) expect(all.rows.find((x: any) => x.branch === r.rows[0].branch)).toMatchObject({ net: r.rows[0].net, prevNet: r.rows[0].prevNet, change: r.rows[0].change });
    // Önceki dönem sütunu, o dönemin kendi raporundaki net cirodur.
    expect(all.totals.prevNet).toBe((await report('branches', previous)).totals.net);
    // Platform sütunları kanal raporunun paket satırlarıyla aynıdır.
    const packages = (await report('channels')).sections[0].rows;
    expect(packages.length).toBeGreaterThan(2);
    for (const p of packages) expect([p.label, all.totals[`platform_${p.label}`]]).toEqual([p.label, p.net]);
    // 31 günü aşan dönemde paketler toplu okunur: ay ay alınan raporların toplamıyla aynıdır.
    const [long, second] = [(await report('channels', { from: previous.from })).sections[0].rows, (await report('channels', previous)).sections[0].rows];
    const net = (rows: any[], label: string) => num(rows.find((r) => r.label === label)?.net);
    expect(long.length).toBeGreaterThan(2);
    for (const p of long) expect([p.label, p.net]).toEqual([p.label, net(packages, p.label) + net(second, p.label)]);
    const both = await report('branches', { from: previous.from });
    for (const p of long) expect([p.label, both.totals[`platform_${p.label}`]]).toEqual([p.label, p.net]);
  });

  it.each(['category', 'product'])('kategori karşılaştırma (%s): kalemler bir kez okunur, iki dönem ayrı ayrı alınanla aynıdır', async (groupBy) => {
    const both = await report('category-compare', { groupBy });
    expect(seen.filter((q) => q.text.includes('sale_items'))).toHaveLength(1);
    expect(timeouts).toContain(30_000);
    const direct = async (p: { from: string; to: string }) => new Map((await db.query(`
      SELECT ${groupBy === 'product' ? 'i.name' : `COALESCE(i.category, 'Kategorisiz')`} AS label, SUM(CASE WHEN s.type = 'RETURN' THEN -1 ELSE 1 END * CASE WHEN i.product_key = 'pos:delivery-fee' THEN 0 ELSE i.quantity END)::float8 AS q, SUM(CASE WHEN s.type = 'RETURN' THEN -1 ELSE 1 END * CASE WHEN i.non_revenue THEN 0 ELSE i.total END)::float8 AS r
      FROM sales s JOIN sale_items i ON i.sale_id = s.id WHERE s.account_id = $1 AND s.status = 'COMPLETED' AND s.business_date BETWEEN $2 AND $3 GROUP BY 1`, [A.accountId, p.from, p.to])).rows.map((r) => [r.label, r]));
    // Kesişen aralıklar da: aynı satış iki tarafta da sayılır.
    for (const [res, second] of [[both, previous], [await report('category-compare', { groupBy, from2: day(40), to2: day(10) }), { from: day(40), to: day(10) }]] as const) {
      const [a, b] = [await direct(range), await direct(second)];
      expect(res.rows).toHaveLength(new Set([...a.keys(), ...b.keys()]).size);
      for (const row of res.rows) {
        expect(row).toMatchObject({ revA: num(a.get(row.label)?.r), revB: num(b.get(row.label)?.r) });
        expect(row.qtyA).toBeCloseTo(num(a.get(row.label)?.q), 3);
        expect(row.qtyB).toBeCloseTo(num(b.get(row.label)?.q), 3);
      }
    }
  });

  it('şube satış adetleri: iki dönem tek okumada; önceki dönem o dönemin kendi raporuyla aynıdır', async () => {
    for (const measure of ['quantity', 'revenue']) {
      seen.length = 0;
      const now = await report('branch-sell-counts', { measure });
      expect(seen.filter((q) => q.text.includes('sale_items'))).toHaveLength(1);
      const before = await report('branch-sell-counts', { measure, ...previous });
      for (const id of branches) {
        const name = now.columns.find((c: any) => c.key === `b_${id}`).label;
        const change = now.sections[0].rows.find((r: any) => r.branch === name);
        expect(change).toMatchObject({ current: now.totals[`b_${id}`], previous: before.totals[`b_${id}`] });
      }
    }
  });

  it('şube × seçenek ve menü ek ücreti: uzun süre sınırıyla çalışır; ek ücret araması yalnız menü içi kalemlerde yapılır', async () => {
    await report('option-sales', { byBranch: 'yes' });
    expect(timeouts).toContain(30_000);
    seen.length = 0;
    await report('branch-sell-counts', { bundle: 'yes' });
    // Fiş başına adisyon araması bütün kalemleri okuyan sorguya eklenirse milyonlarca satırda çalışır.
    expect(seen.filter((q) => q.text.includes('pos_ticket_lines')).map((q) => /AND i\.in_bundle\s+GROUP BY/.test(q.text))).toEqual([true]);
  });
});
