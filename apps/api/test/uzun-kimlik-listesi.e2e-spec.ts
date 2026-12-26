/**
 * Uzun kimlik listesi alan ortak sorgular (kilitler, satış yazımı, ikram
 * tutarı, prim), PostgreSQL'in seçtiği plandan bağımsız hızlı kalmalı.
 *
 * Genel planda `id = ANY(liste)` liste uzunluğunu bilmez, hesabı da ortalama
 * büyüklükte sanır: listeyi hesabın her satırında yeniden kimliğe çevirip
 * baştan tarar. O an burada sabitlenir: istatistik yalnız küçük hesaplar
 * varken alınır (bkz. pos-fiyat-plani).
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';

import { BonusService } from '../src/bonus/bonus.service';
import { lockRows as lockMembers } from '../src/db/row-lock';
import { PrismaService, Tx } from '../src/db/prisma.service';
import { discover, resolve } from '../src/pos-hub/resolve';
import { treatTotalsOf } from '../src/sales/treat-sql';
import { lockSales } from '../src/sales/sales-writer';
import { lockRows } from '../src/stock/stock-locks';
import { lockForUnitChange, lockUnits } from '../src/stock/stock-unit-change';
import { createTestApp, signup, SignedUp, testEnv } from './helpers';

jest.setTimeout(240_000);

const N = 10_000;
/** Doğru planda en uzunu 1 sn dolayındadır; listeyi satır başına tarayan plan 10 saniyeyi geçer. */
const LIMIT_MS = 6_000;
const TABLES = ['sales', 'sale_items', 'sale_payments', 'sale_removed_items', 'stock_products', 'stock_recipes', 'memberships'];

describe('Uzun kimlik listesi: küçük hesapların istatistiğiyle büyük hesap', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let sales: string[];
  let products: string[];
  let members: string[];
  const source = randomUUID();
  const waiter = randomUUID();
  const small = Array.from({ length: 6_000 }, () => randomUUID());
  const times: string[] = [];

  const fast = async <T>(name: string, work: (tx: Tx) => Promise<T>, limit = LIMIT_MS): Promise<T> => {
    const start = Date.now();
    const result = await app.get(PrismaService).run({ accountId: A.accountId }, async (tx) => {
      // Genel plan altıncı çalıştırmada değil baştan kullanılır; takılan sorgu dakikalarca beklenmez.
      await tx.$executeRaw`SET LOCAL plan_cache_mode = force_generic_plan`;
      await tx.$executeRawUnsafe(`SET LOCAL statement_timeout = ${limit}`);
      return work(tx);
    }, { timeoutMs: 120_000 });
    times.push(`${name}: ${Date.now() - start} ms`);
    return result;
  };
  const ids = async (sql: string) => (await db.query<{ id: string }>(sql, [A.accountId])).rows.map((r) => r.id);
  const count = async (sql: string) => (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${sql}`, [A.accountId])).rows[0].n;

  /** Hesap başına `n` fiş, kart ve kişi; `$1` hesaplar. İşletme ve şube kimliği küçük hesaplarda hesabın kendisidir. */
  const fill = async (accounts: string[], n: number, business: string | null, branch: string | null, src: string | null) => {
    const args = [accounts, n, business, branch, src, waiter];
    const from = 'FROM unnest($1::uuid[]) a CROSS JOIN generate_series(1, $2::int) n CROSS JOIN (SELECT $3::uuid AS biz, $4::uuid AS br, $5::uuid AS src, $6::uuid AS who) x';
    await db.query(`INSERT INTO sales (id, account_id, business_id, branch_id, source_id, external_id, sold_at, business_date, total, treat_total, staff_ref, updated_at)
      SELECT gen_random_uuid(), a, COALESCE(biz, a), COALESCE(br, a), COALESCE(src, a), 'f' || n, '2026-03-02 09:00', '2026-03-02', 100, 50, 'g1', now() ${from}`, args);
    await db.query(`INSERT INTO sale_items (id, account_id, sale_id, name, quantity, unit_price, total, gross_total, product_key, staff_ref, staff_membership_id, treat)
      SELECT gen_random_uuid(), s.account_id, s.id, 'Çay', 1, 50, 50, 50, 'çay', 'g1', CASE WHEN NOT v.t THEN $2::uuid END, v.t FROM sales s CROSS JOIN (VALUES (true), (false)) v(t) WHERE s.account_id = ANY($1::uuid[])`, [accounts, waiter]);
    await db.query(`INSERT INTO sale_payments (id, account_id, sale_id, method, amount, label_key, label)
      SELECT gen_random_uuid(), s.account_id, s.id, 'CASH', 100, 'nakit', 'Nakit' FROM sales s WHERE s.account_id = ANY($1::uuid[])`, [accounts]);
    await db.query(`INSERT INTO sale_removed_items (id, account_id, sale_id, name, quantity, unit_price, total, removed_by_ref)
      SELECT gen_random_uuid(), s.account_id, s.id, 'Çay', 1, 50, 50, 'g1' FROM sales s WHERE s.account_id = ANY($1::uuid[])`, [accounts]);
    await db.query(`INSERT INTO stock_products (id, account_id, business_id, category_id, name, code, unit_id, created_by_name, updated_at)
      SELECT gen_random_uuid(), a, COALESCE(biz, a), a, 'Kart ' || n, 'U-' || n, a, 'Test', now() ${from}`, args);
    await db.query(`INSERT INTO stock_recipes (id, account_id, business_id, kind, name, stock_product_id, created_by_name, updated_at)
      SELECT gen_random_uuid(), p.account_id, p.business_id, 'SEMI', p.name, p.id, 'Test', now() FROM stock_products p WHERE p.account_id = ANY($1::uuid[])`, [accounts]);
    await db.query(`INSERT INTO memberships (id, account_id, user_id, role_id, updated_at)
      SELECT gen_random_uuid(), a, gen_random_uuid(), a, now() ${from}`, args);
  };

  beforeAll(async () => {
    app = await createTestApp();
    A = await signup(app, 'Uzun Liste');
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    await db.query('SET session_replication_role = replica');
    await fill(small, 1, null, null, null);
    await db.query(`ANALYZE ${TABLES.join(', ')}`);
    await db.query(`INSERT INTO sales_sources (id, account_id, business_id, name, kind, updated_at) VALUES ($1, $2, $3, 'Kasa', 'API', now())`, [source, A.accountId, A.businessId]);
    await fill([A.accountId], N, A.businessId, A.branchId, source);
    sales = await ids('SELECT id FROM sales WHERE account_id = $1');
    products = await ids('SELECT id FROM stock_products WHERE account_id = $1');
    members = await ids('SELECT id FROM memberships WHERE account_id = $1');
  });

  afterAll(async () => {
    console.log(times.join('\n'));
    await app?.close();
    for (const t of [...TABLES, 'sales_sources', 'pos_mappings']) await db.query(`DELETE FROM ${t} WHERE account_id = ANY($1::uuid[])`, [[...small, A.accountId]]);
    await db.query('SET session_replication_role = DEFAULT');
    await db.query(`ANALYZE ${TABLES.join(', ')}`);
    await db.end();
  });

  it('yazılan fişler kilitlenir', async () => {
    expect(await fast('satış kilidi', (tx) => lockSales(tx, sales))).toBe(N);
  });

  it('kasa eşlemeleri yalnız verilen fişlere uygulanır', async () => {
    const some = sales.slice(0, N - 1);
    await fast('eşleme keşfi', (tx) => discover(tx, { accountId: A.accountId, sourceId: source, saleIds: some }));
    expect((await db.query('SELECT kind::text, external_key AS key, seen_count AS n FROM pos_mappings WHERE source_id = $1 ORDER BY 1', [source])).rows).toEqual([
      { kind: 'PAYMENT', key: 'nakit', n: N - 1 }, { kind: 'PRODUCT', key: 'çay', n: 2 * (N - 1) }, { kind: 'STAFF', key: 'g1', n: N - 1 },
    ]);
    await db.query("UPDATE pos_mappings SET membership_id = $2 WHERE source_id = $1 AND kind = 'STAFF'", [source, members[0]]);
    await fast('eşleme uygulama', (tx) => resolve(tx, { accountId: A.accountId, sourceId: source, saleIds: some }));
    expect(await count(`sales WHERE account_id = $1 AND staff_membership_id = '${members[0]}'`)).toBe(N - 1);
    expect(await count(`sale_items WHERE account_id = $1 AND staff_membership_id = '${members[0]}'`)).toBe(2 * (N - 1));
  });

  it('stok kartları, reçeteler ve kişiler kilitlenir', async () => {
    await fast('stok kilidi', (tx) => lockRows(tx, 'stock_products', products));
    await fast('birim değişimi kilidi', (tx) => lockForUnitChange(tx, products));
    await fast('birim okuma kilidi', (tx) => lockUnits(tx, products));
    await fast('kişi kilidi', (tx) => lockMembers(tx, 'memberships', members));
  });

  it('ikram tutarı okunur', async () => {
    expect((await fast('ikram', (tx) => treatTotalsOf(tx, sales))).size).toBe(N);
  });

  it('fişin alt sorguları pahalı görünse de ikram tutarı hızlı okunur', async () => {
    // İki planın maliyet farkı sabit, alt sorguların payı büyüdükçe fark yüzde 1'in altına iner ve planlayıcı iç içe döngüye geçerdi.
    expect((await fast('ikram, pahalı okuma', async (tx) => {
      await tx.$executeRaw`SET LOCAL random_page_cost = 16`;
      return treatTotalsOf(tx, sales);
    }, 2_000)).size).toBe(N);
  });

  it('prim, kalemini başka garsonun girdiği fişleri okur', async () => {
    const range = { accountId: A.accountId, branchIds: [A.branchId], from: new Date('2026-03-01'), to: new Date('2026-04-01') };
    await db.query('UPDATE sale_items SET staff_membership_id = $2 WHERE account_id = $1 AND NOT treat', [A.accountId, members[1]]);
    const facts: { items: unknown[] }[] = await fast('prim', (tx) => (app.get(BonusService) as any).loadSales(tx, range, { items: null, byStaff: true, payments: null }, new Map()));
    expect(facts.flatMap((f) => f.items)).toHaveLength(N);
  });
});
