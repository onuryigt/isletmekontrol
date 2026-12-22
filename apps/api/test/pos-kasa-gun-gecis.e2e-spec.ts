/**
 * Kasa ve günü ayıran geçiş, eski verisi olan ayrı bir veritabanında denenir:
 * önce önceki geçişler, sonra eski kayıtlar, sonra bu geçiş çalışır.
 */
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from 'pg';
import { DrawerDayBackfill } from '../src/pos/drawer/day-backfill.service';
import { createTestApp, testEnv } from './helpers';

jest.setTimeout(240000);
const NAME = 'isletme_test_gecis', STEP = '20270301187000_pos_kasa_ve_gun', APP = 'isletme_app_test';
const root = join(__dirname, '../prisma/migrations');
const sql = (name: string) => readFileSync(join(root, name, 'migration.sql'), 'utf8');

describe('Kasa ve gün geçişi', () => {
  let admin: Client, db: Client;
  const account = randomUUID(), business = randomUUID(), branch = randomUUID(), drawer = randomUUID(), closing = randomUUID();
  const sessions = { old: randomUUID(), plain: randomUUID(), open: randomUUID() }, z = randomUUID(), ticket = randomUUID(), paid = randomUUID();
  const day = async (offset: number) => (await db.query(`SELECT ((now() AT TIME ZONE 'Europe/Istanbul')::date - $1::int)::text AS day`, [offset])).rows[0].day as string;
  const session = (id: string, offset: number, closed: boolean, snapshot: object | null) => db.query(`INSERT INTO pos_drawer_sessions
    (id, account_id, branch_id, drawer_id, terminal_id, business_date, cashier_id, cashier, opened_by, opening, closed_at, closed_by, snapshot)
    VALUES ($1, $2, $3, $4, gen_random_uuid(), (now() AT TIME ZONE 'Europe/Istanbul')::date - $5::int, gen_random_uuid(), 'Ayşe', 'Ayşe', 0, CASE WHEN $6 THEN now() END, CASE WHEN $6 THEN 'Mehmet' END, $7)`,
  [id, account, branch, drawer, offset, closed, snapshot]);
  const pay = (kind = 'CASH') => db.query(`INSERT INTO pos_ticket_payments(id, account_id, ticket_id, kind, name, amount, taken_by_name, status, source)
    VALUES (gen_random_uuid(), $1, $2, $3, 'Ödeme', 100, 'Ayşe', 'SUCCESS', 'MANUAL') RETURNING drawer_id, drawer_session_id`, [account, ticket, kind]);
  /** Uygulamanın kısıtlı rolüyle, hesap bağlamında çalışır. */
  const asApp = async <T>(run: () => Promise<T>) => {
    await db.query('BEGIN');
    await db.query(`SET LOCAL ROLE ${APP}`);
    await db.query(`SELECT set_config('app.account_id', $1, true)`, [account]);
    try { const value = await run(); await db.query('COMMIT'); return value; } catch (e) { await db.query('ROLLBACK'); throw e; }
  };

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
    for (const name of readdirSync(root).filter(n => /^\d+_/.test(n) && n < STEP).sort()) await db.query(sql(name));
    await db.query(`GRANT USAGE ON SCHEMA public TO ${APP}`);
    await db.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${APP}`);
    await db.query('SET session_replication_role = replica');
    await db.query(`INSERT INTO accounts(id, name, updated_at) VALUES ($1, 'Eski işletme', now())`, [account]);
    await db.query(`INSERT INTO businesses(id, account_id, name, updated_at) VALUES ($1, $2, 'Eski işletme', now())`, [business, account]);
    await db.query(`INSERT INTO branches(id, account_id, business_id, name, timezone, updated_at) VALUES ($1, $2, $3, 'Eski şube', 'Europe/Istanbul', now())`, [branch, account, business]);
    await db.query('INSERT INTO pos_drawers(id, account_id, branch_id) VALUES ($1, $2, $3)', [drawer, account, branch]);
    await session(sessions.old, 2, true, { dayCloseId: z, totalDiff: 0 });
    await session(sessions.plain, 1, true, null);
    await session(sessions.open, 0, false, null);
    await db.query(`INSERT INTO cash_closings(id, account_id, business_id, branch_id, business_date, created_by_name, updated_at) VALUES ($1, $2, $3, $4, $5, 'Mehmet', now())`, [closing, account, business, branch, await day(2)]);
    await db.query(`INSERT INTO pos_tickets(id, account_id, business_id, branch_id, number, opened_by_name, business_date, updated_at) VALUES ($1, $2, $3, $4, 1, 'Ayşe', $5, now())`, [ticket, account, business, branch, await day(0)]);
    await db.query(`INSERT INTO pos_ticket_payments(id, account_id, ticket_id, kind, name, amount, taken_by_name, status, source) VALUES ($1, $2, $3, 'CASH', 'Nakit', 100, 'Ayşe', 'SUCCESS', 'MANUAL')`, [paid, account, ticket]);
    await db.query('SET session_replication_role = DEFAULT');
    await db.query(sql(STEP));
  });
  afterAll(async () => {
    await db?.end();
    await admin?.query(`DROP DATABASE IF EXISTS ${NAME}`);
    await admin?.end();
  });

  it('kapalı her açılış kapanmış gün olur, açık kasa ve eski ödemeler yerinde kalır', async () => {
    const rows = (await db.query('SELECT business_date::text AS day, part, closed_by, day_close_id, cash_closing_id FROM pos_drawer_days ORDER BY business_date')).rows;
    expect(rows).toEqual([{ day: await day(2), part: 1, closed_by: 'Mehmet', day_close_id: z, cash_closing_id: closing }, { day: await day(1), part: 1, closed_by: 'Mehmet', day_close_id: null, cash_closing_id: null }]);
    expect((await db.query('SELECT part, closed_at FROM pos_drawer_sessions WHERE id = $1', [sessions.open])).rows).toEqual([{ part: 1, closed_at: null }]);
    expect((await db.query('SELECT terminal_id, drawer_id, drawer_session_id FROM pos_ticket_payments WHERE id = $1', [paid])).rows).toEqual([{ terminal_id: null, drawer_id: null, drawer_session_id: null }]);
    const forced = (await db.query(`SELECT count(*)::int AS n FROM pg_class WHERE relname IN ('pos_drawer_sessions', 'cash_closings', 'pos_drawer_days') AND relrowsecurity AND relforcerowsecurity`)).rows[0].n;
    expect(forced).toBe(3);
  });

  it('yayın aralığı: önceki sürüm satış yapar, kapattığı güne satış yazılamaz, eksik satır sonradan tamamlanır', async () => {
    // Yetki adımı henüz çalışmadı; satış durmaz ve ödeme açılışa yazılır.
    expect((await asApp(() => pay())).rows).toEqual([{ drawer_id: drawer, drawer_session_id: sessions.open }]);
    await expect(asApp(() => db.query('SELECT pos_drawer_days_backfill()'))).rejects.toThrow(/permission denied/);
    // Önceki sürüm günü yalnız açılışı kapatarak bitirir.
    await asApp(() => db.query(`UPDATE pos_drawer_sessions SET closed_at = now(), closed_by = 'Mehmet', snapshot = $2 WHERE id = $1`, [sessions.open, { dayCloseId: z }]));
    for (const kind of ['CASH', 'CARD']) await expect(asApp(() => pay(kind))).rejects.toThrow('POS8_DAY_CLOSED');
    await expect(asApp(() => db.query(`UPDATE pos_ticket_payments SET status = 'VOIDED' WHERE id = $1`, [paid]))).rejects.toThrow('POS8_DAY_CLOSED');
    const fill = async () => (await db.query('SELECT pos_drawer_days_backfill() AS n')).rows[0].n;
    expect(await fill()).toBe(1);
    expect(await fill()).toBe(0);
    expect((await db.query('SELECT day_close_id FROM pos_drawer_days WHERE business_date = $1', [await day(0)])).rows).toEqual([{ day_close_id: z }]);
    await expect(asApp(() => pay('CARD'))).rejects.toThrow('POS8_DAY_CLOSED');
  });

  it('yeni sürümde yalnız sayılan kasa günü kapatmaz ve satırı tamamlanmaz', async () => {
    await db.query('DELETE FROM pos_drawer_days WHERE business_date = $1', [await day(0)]);
    await db.query(`UPDATE pos_drawer_sessions SET snapshot = '{"totalDiff": 0}' WHERE id = $1`, [sessions.open]);
    expect((await db.query('SELECT pos_drawer_days_backfill() AS n')).rows[0].n).toBe(0);
    await expect(asApp(() => pay())).rejects.toThrow('POS8_DRAWER_REQUIRED');
    expect((await asApp(() => pay('CARD'))).rows).toEqual([{ drawer_id: drawer, drawer_session_id: null }]);
    await expect(asApp(() => db.query(`UPDATE pos_ticket_payments SET status = 'VOIDED' WHERE id IN (SELECT id FROM pos_ticket_payments WHERE drawer_session_id = $1)`, [sessions.open]))).rejects.toThrow('POS8_TILL_CLOSED');
  });

  it('uygulama açılışta tamamlama işlevini kendi rolüyle çalıştırır', async () => {
    const app = await createTestApp();
    try { expect(await app.get(DrawerDayBackfill).run()).toEqual(expect.any(Number)); } finally { await app.close(); }
  });
});
