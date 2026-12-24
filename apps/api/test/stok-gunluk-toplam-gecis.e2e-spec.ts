/**
 * Günlük stok toplamları geçişi, eski hareketleri olan ayrı bir veritabanında denenir:
 * önce önceki geçişler, sonra eski kayıtlar, sonra bu geçiş çalışır.
 */
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from 'pg';
import { testEnv } from './helpers';

jest.setTimeout(240000);
const NAME = 'isletme_test_stok_gecis', STEP = '20270301196000_agirlikli_ortalama_maliyet', APP = 'isletme_app_test';
const root = join(__dirname, '../prisma/migrations');
const sql = (name: string) => readFileSync(join(root, name, 'migration.sql'), 'utf8');

describe('günlük stok toplamları geçişi', () => {
  let admin: Client, db: Client;
  const [account, business, other, branch, product, unit, warehouse, transfer, cancelled] = Array.from({ length: 9 }, () => randomUUID());
  const move = (type: string, quantity: number, day: string, unitCost: number | null, source: [string, string] = ['X', randomUUID()]) =>
    db.query(`INSERT INTO stock_movements(id, account_id, business_id, branch_id, warehouse_id, product_id, type, quantity, balance_after, entered_quantity, entered_unit_id, unit_cost, business_date, source_type, source_id, created_by_name)
      VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6::"StockMovementType", $7, 0, $7, $8, $9, $10, $11, $12, 'Eski')`,
    [account, business, branch, warehouse, product, type, quantity, unit, unitCost, day, source[0], source[1]]);
  const totals = async () => (await db.query(`SELECT day::text, net_quantity::float8 AS net, priced_quantity::float8 AS priced, priced_value::float8 AS value FROM stock_daily_totals ORDER BY day`)).rows;

  beforeAll(async () => {
    const { ownerUrl } = testEnv();
    admin = new Client({ connectionString: ownerUrl });
    await admin.connect();
    await admin.query(`DROP DATABASE IF EXISTS ${NAME}`);
    await admin.query(`CREATE DATABASE ${NAME}`);
    const url = new URL(ownerUrl);
    url.pathname = '/' + NAME;
    db = new Client({ connectionString: url.toString() });
    await db.connect();
    for (const name of readdirSync(root).filter((n) => /^\d+_/.test(n) && n < STEP).sort()) await db.query(sql(name));
    await db.query(`GRANT USAGE ON SCHEMA public TO ${APP}`);
    await db.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${APP}`);
    await db.query('SET session_replication_role = replica');
    await db.query(`INSERT INTO accounts(id, name, updated_at) VALUES ($1, 'Eski işletme', now())`, [account]);
    await db.query(`INSERT INTO businesses(id, account_id, name, updated_at) VALUES ($1, $2, 'Eski işletme', now())`, [business, account]);
    await db.query(`INSERT INTO branches(id, account_id, business_id, name, timezone, updated_at) VALUES ($1, $2, $3, 'Eski şube', 'Europe/Istanbul', now())`, [branch, account, business]);
    await db.query(`INSERT INTO stock_products(id, account_id, business_id, category_id, name, code, unit_id, created_by_name, updated_at) VALUES ($1, $2, $3, gen_random_uuid(), 'Un', 'U1', $4, 'Eski', now())`, [product, account, business, unit]);
    await db.query(`INSERT INTO stock_units(id, account_id, name, abbreviation, family, ratio, updated_at) VALUES ($1, $2, 'Gram', 'g', 'WEIGHT', 1, now())`, [unit, account]);
    await db.query(`INSERT INTO stock_warehouses(id, account_id, business_id, branch_id, name, updated_at) VALUES ($1, $2, $3, $4, 'Depo', now())`, [warehouse, account, business, branch]);
    for (const [id, status] of [[transfer, 'RECEIVED'], [cancelled, 'CANCELLED']])
      await db.query(`INSERT INTO stock_transfers(id, account_id, document_no, source_business_id, source_branch_id, source_warehouse_id, target_business_id, target_branch_id, target_warehouse_id, status, transfer_date, sent_by_name, updated_at)
        VALUES ($1, $2, $3, $4, gen_random_uuid(), gen_random_uuid(), $5, $6, $7, $8::"StockTransferStatus", '2026-01-04', 'Eski', now())`, [id, account, status, other, business, branch, warehouse, status]);
    // 1 Ocak: fiyatlı 10 + iptal edilmiş 5; satış fiyatı ortalamaya girmez.
    await move('PURCHASE', 10, '2026-01-01', 100, ['STOCK_ENTRY', randomUUID()]);
    await move('PURCHASE', 5, '2026-01-01', 900, ['STOCK_ENTRY', randomUUID()]);
    await move('PURCHASE_REVERSAL', -5, '2026-01-01', 900, ['STOCK_ENTRY', randomUUID()]);
    await move('SALE', -4, '2026-01-01', 100);
    // 2 Ocak: fiyatsız giriş ve faturadan iade kaydı.
    await move('PURCHASE', 3, '2026-01-02', null, ['STOCK_ENTRY', randomUUID()]);
    await move('PURCHASE_REVERSAL', -1, '2026-01-02', 100, ['INVOICE', randomUUID()]);
    // 4 Ocak: başka işletmeden iki transfer; biri iptal edilmiş.
    await move('TRANSFER_IN', 10, '2026-01-04', 200, ['STOCK_TRANSFER', transfer]);
    await move('TRANSFER_IN', 7, '2026-01-04', 300, ['STOCK_TRANSFER', cancelled]);
    await move('TRANSFER_REVERSAL', -7, '2026-01-05', 100, ['STOCK_TRANSFER', cancelled]);
    await db.query('SET session_replication_role = DEFAULT');
  });
  afterAll(async () => {
    await db?.end();
    await admin?.query(`DROP DATABASE IF EXISTS ${NAME}`);
    await admin?.end();
  });

  it('günlük toplamlar hareketleri tutmazsa geçiş durur ve hiçbir şey değişmez', async () => {
    const check = '\nDO $$\nDECLARE n bigint;';
    expect(sql(STEP).split(check)).toHaveLength(2);
    const broken = sql(STEP).replace(check, () => `UPDATE stock_daily_totals SET net_quantity = net_quantity + 1 WHERE day = '2026-01-02';${check}`);
    await expect(db.query(broken)).rejects.toThrow('Günlük stok toplamları hareketlerle tutmuyor (1 kayıt).');
    expect((await db.query(`SELECT to_regclass('stock_daily_totals') AS t, (SELECT count(*)::int FROM information_schema.columns WHERE table_name = 'stock_settings' AND column_name = 'cost_method') AS n`)).rows).toEqual([{ t: null, n: 0 }]);
    expect((await db.query(`SELECT relforcerowsecurity AS f FROM pg_class WHERE relname = 'stock_movements'`)).rows[0].f).toBe(true);
  });

  it('eski hareketlerden doldurulur; önceki sürümün hareketi de toplama girer', async () => {
    await db.query(sql(STEP));
    expect((await db.query(`SELECT current_setting('lock_timeout') AS t`)).rows[0].t).toBe('0');
    expect(await totals()).toEqual([
      { day: '2026-01-01', net: 6, priced: 10, value: 1000 },
      { day: '2026-01-02', net: 2, priced: 0, value: 0 },
      { day: '2026-01-04', net: 17, priced: 10, value: 2000 },
      { day: '2026-01-05', net: -7, priced: 0, value: 0 },
    ]);
    const rls = (await db.query(`SELECT count(*)::int AS n FROM pg_class WHERE relname IN ('stock_movements', 'stock_transfers', 'stock_daily_totals') AND relrowsecurity AND relforcerowsecurity`)).rows[0].n;
    expect(rls).toBe(3);
    // Yetki adımı henüz çalışmadı; önceki sürüm yeni sütunu bilmeden hareket yazar.
    await db.query('BEGIN');
    await db.query(`SET LOCAL ROLE ${APP}`);
    await db.query(`SELECT set_config('app.account_id', $1, true)`, [account]);
    await move('PURCHASE', 2, '2026-01-06', 500, ['STOCK_ENTRY', randomUUID()]);
    await db.query('COMMIT');
    expect((await totals()).at(-1)).toEqual({ day: '2026-01-06', net: 2, priced: 2, value: 1000 });
    expect(Number((await db.query('SELECT stock_daily_totals_diff() AS n')).rows[0].n)).toBe(0);
  });
});
