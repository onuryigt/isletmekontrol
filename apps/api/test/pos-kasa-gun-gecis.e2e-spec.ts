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
const NAME = 'isletme_test_gecis', WARN = '20270301186000_pos_acik_kasa_uyarisi', STEP = '20270301187000_pos_kasa_ve_gun', NIGHT = '20270301192000_pos_gece_yarisi_nakit', RETURN = '20270301194000_pos_acik_adisyon_iadesi', APP = 'isletme_app_test';
const root = join(__dirname, '../prisma/migrations');
const sql = (name: string) => readFileSync(join(root, name, 'migration.sql'), 'utf8');

describe('Kasa ve gün geçişi', () => {
  let admin: Client, db: Client, link: string;
  /** Geçiş sürerken aynı tabloları okuyan canlı işlemler. */
  const live: string[] = [];
  /** Aynısı, önceki geçişte: satış kapısı kasayı ve açılışı birlikte okur. */
  const liveWarn: string[] = [];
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

  /** Geçişi, her biri ilk tabloyu okumuş ve bitmemiş işlemler varken çalıştırır; geçiş beklerken ikinci tabloyu okurlar. */
  const migrate = async (name: string, url: string, orders: string[][], log: string[]) => {
    const readers = await Promise.all(orders.map(async tables => {
      const client = new Client({ connectionString: url });
      await client.connect();
      // Geçişin arkasında kalan satış burada hata olarak görünür.
      await client.query(`SET lock_timeout = '5s'`);
      await client.query('BEGIN');
      await client.query(`SELECT count(*) FROM ${tables[0]}`);
      return { client, tables };
    }));
    let done = false;
    const step = db.query(sql(name)).finally(() => { done = true; });
    step.catch(() => {});
    try {
      for (let i = 0; i < 400 && !(await admin.query(`SELECT 1 FROM pg_stat_activity WHERE datname = $1 AND wait_event_type = 'Lock'`, [NAME])).rowCount; i++) await new Promise(r => setTimeout(r, 10));
      await Promise.all(readers.map(async ({ client, tables }) => {
        await client.query(`SELECT count(*) FROM ${tables[1]}`).then(() => log.push(`${tables[1]} okundu`), e => log.push((e as Error).message));
      }));
      // Okuyanlar bitmeden geçiş hiçbir tabloyu tutmaz.
      log.push(done ? 'geçiş bitti' : 'geçiş bekledi');
    } finally {
      for (const { client } of readers) await client.end();
    }
    await step;
  };

  beforeAll(async () => {
    const { ownerUrl } = testEnv();
    admin = new Client({ connectionString: ownerUrl });
    await admin.connect();
    await admin.query(`DROP DATABASE IF EXISTS ${NAME}`);
    await admin.query(`CREATE DATABASE ${NAME}`);
    const url = new URL(ownerUrl);
    url.pathname = '/' + NAME;
    link = url.toString();
    db = new Client({ connectionString: link });
    await db.connect();
    for (const name of readdirSync(root).filter(n => /^\d+_/.test(n) && n < STEP).sort()) {
      if (name === WARN) await migrate(name, url.toString(), [['pos_drawer_sessions', 'pos_drawers']], liveWarn);
      else await db.query(sql(name));
    }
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
    // Biri gün sonu ekranının, öteki finans kapanışının okuma sırasıyla: ilk tabloyu tutar, geçiş beklerken ikincisini ister.
    await migrate(STEP, url.toString(), [['pos_drawer_sessions', 'pos_ticket_payments'], ['cash_closings', 'expenses']], live);
  });
  afterAll(async () => {
    await db?.end();
    await admin?.query(`DROP DATABASE IF EXISTS ${NAME}`);
    await admin?.end();
  });

  it('geçiş, tabloları farklı sırayla okuyan canlı işlemlerle karşılıklı beklemez', async () => {
    expect(live.sort()).toEqual(['expenses okundu', 'geçiş bekledi', 'pos_ticket_payments okundu']);
    expect((await db.query(`SELECT current_setting('lock_timeout') AS t`)).rows[0].t).toBe('0');
    expect((await db.query(`SELECT 1 FROM pg_indexes WHERE indexname = 'pos_ticket_payments_account_id_time_idx'`)).rowCount).toBe(1);
  });

  it('açık kasa uyarısının geçişi kasayı tutarak beklemez, şeması aynıdır', async () => {
    expect(liveWarn).toEqual(['pos_drawers okundu', 'geçiş bekledi']);
    expect((await db.query(`SELECT table_name, column_name, data_type, datetime_precision, is_nullable FROM information_schema.columns
      WHERE column_name IN ('max_open_hours', 'open_warned_at') ORDER BY 1`)).rows).toEqual([
      { table_name: 'pos_drawer_sessions', column_name: 'open_warned_at', data_type: 'timestamp without time zone', datetime_precision: 3, is_nullable: 'YES' },
      { table_name: 'pos_drawers', column_name: 'max_open_hours', data_type: 'integer', datetime_precision: null, is_nullable: 'YES' }]);
    expect((await db.query(`SELECT pg_get_constraintdef(oid) AS d FROM pg_constraint WHERE conname = 'pos_drawers_max_open_hours_check'`)).rows).toEqual([{ d: 'CHECK (((max_open_hours >= 1) AND (max_open_hours <= 48)))' }]);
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

  it('sonraki geçişler satışı bekletmez; önceki sürüm satmayı sürdürür, sayılan kasanın ödemesi yalnız geri verilir', async () => {
    const night: string[] = [], back: string[] = [];
    for (const name of readdirSync(root).filter(n => /^\d+_/.test(n) && n > STEP).sort()) {
      if (name === NIGHT) await migrate(name, link, [['pos_drawer_sessions', 'branches'], ['branches', 'pos_drawer_sessions']], night);
      else if (name === RETURN) await migrate(name, link, [['pos_ticket_payments', 'pos_drawer_sessions'], ['pos_drawer_sessions', 'pos_ticket_payments']], back);
      else await db.query(sql(name));
    }
    expect(night.sort()).toEqual(['branches okundu', 'geçiş bekledi', 'pos_drawer_sessions okundu']);
    expect(back.sort()).toEqual(['geçiş bekledi', 'pos_drawer_sessions okundu', 'pos_ticket_payments okundu']);
    expect((await db.query(`SELECT current_setting('lock_timeout') AS t`)).rows[0].t).toBe('0');
    expect((await db.query(`SELECT count(*)::int AS n FROM pg_class WHERE relname IN ('pos_drawer_sessions', 'branches', 'businesses', 'branch_sales_targets') AND relforcerowsecurity`)).rows[0].n).toBe(4);
    const [counted] = (await db.query('SELECT id FROM pos_ticket_payments WHERE drawer_session_id = $1 LIMIT 1', [sessions.open])).rows;
    const next = randomUUID();
    await session(next, 0, false, null);
    expect((await asApp(() => pay())).rows).toEqual([{ drawer_id: drawer, drawer_session_id: next }]);
    await expect(asApp(() => db.query(`UPDATE pos_ticket_payments SET status = 'VOIDED' WHERE id = $1`, [counted.id]))).rejects.toThrow('POS8_TILL_CLOSED');
    await asApp(() => db.query(`UPDATE pos_ticket_payments SET status = 'RETURNED', refunded_amount = amount WHERE id = $1`, [counted.id]));
    expect((await db.query('SELECT drawer_session_id FROM pos_ticket_payments WHERE id = $1', [counted.id])).rows).toEqual([{ drawer_session_id: sessions.open }]);
  });

  it('satırları göremeyen sahip rolü günleri eksik bırakmaz, hata verir', async () => {
    const role = 'isletme_gecis_sahip';
    await admin.query(`DROP ROLE IF EXISTS ${role}`);
    await admin.query(`CREATE ROLE ${role} NOSUPERUSER NOBYPASSRLS`);
    try {
      await db.query('BEGIN');
      await db.query(`GRANT SELECT, INSERT ON ALL TABLES IN SCHEMA public TO ${role}`);
      await db.query(`ALTER FUNCTION pos_drawer_days_backfill() OWNER TO ${role}`);
      await expect(db.query('SELECT pos_drawer_days_backfill()')).rejects.toThrow('POS8_BACKFILL_ROLE');
    } finally {
      await db.query('ROLLBACK');
      await admin.query(`DROP ROLE ${role}`);
    }
  });

  it('uygulama açılışta tamamlama işlevini kendi rolüyle çalıştırır', async () => {
    const app = await createTestApp();
    try { expect(await app.get(DrawerDayBackfill).run()).toEqual(expect.any(Number)); } finally { await app.close(); }
  });
});
