import type { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import type { PrismaService, Tx } from '../src/db/prisma.service';
import { as, createTestApp, signup, SignedUp, testEnv } from './helpers';

jest.setTimeout(120000);

/** Veritabanı bağlantılarının paylaşımı; sayı üretimdeki varsayılandır (15). */
describe('Bağlantı payı', () => {
  let app: INestApplication, db: PrismaService, gate: Client, stuck: SignedUp[], other: SignedUp;
  beforeAll(async () => {
    app = await createTestApp({ connections: 15 });
    db = app.get((await import('../src/db/prisma.service')).PrismaService);
    stuck = [];
    for (const n of [1, 2, 3, 4]) stuck.push(await signup(app, `Kilitli ${n}`));
    other = await signup(app, 'Komşu');
    gate = new Client({ connectionString: testEnv().ownerUrl });
    await gate.connect();
    await gate.query('CREATE TABLE IF NOT EXISTS kilit_deneme (id int PRIMARY KEY, n int NOT NULL DEFAULT 0)');
    await gate.query('INSERT INTO kilit_deneme VALUES (1), (2) ON CONFLICT DO NOTHING');
    await gate.query('GRANT SELECT, UPDATE ON kilit_deneme TO PUBLIC');
  });
  afterAll(async () => { await gate?.query('DROP TABLE IF EXISTS kilit_deneme'); await gate?.end(); await app?.close(); });

  const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
  const settle = <T>(work: Promise<T>) => work.then(() => 'ok', (e: Error) => e.name);
  const waitOn = (key: string) => (tx: Tx) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
  const neighbour = async () => {
    const at = Date.now();
    const res = await as(app, other.token, other.accountId).get('/branches');
    return { status: res.status, ms: Date.now() - at };
  };

  it('birkaç işletmenin kasası birden kilitliyken başka işletme beklemez', async () => {
    await gate.query('BEGIN');
    for (const s of stuck) await gate.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', ['pay:' + s.branchId]);
    const waiting = stuck.flatMap(s => Array.from({ length: 8 }, () => settle(db.run({ accountId: s.accountId, branchId: s.branchId }, waitOn('pay:' + s.branchId)))));
    await sleep(500);
    const seen = [await neighbour()];
    await sleep(1500);
    seen.push(await neighbour());
    await gate.query('COMMIT');
    await Promise.all(waiting);
    for (const n of seen) {
      expect(n.status).toBe(200);
      expect(n.ms).toBeLessThan(1000);
    }
  });

  it('işlem içinden açılan işlemler bağlantıyı tüketip kendilerini bekletmez', async () => {
    const at = Date.now();
    const nested = [...stuck, other].flatMap(s => Array.from({ length: 4 }, () => settle(db.run({ accountId: s.accountId, branchId: s.branchId }, async () => {
      await sleep(100);
      await db.run({ accountId: s.accountId }, tx => tx.$queryRaw`SELECT 1`);
    }))));
    expect(await Promise.all(nested)).toEqual(Array(20).fill('ok'));
    expect(Date.now() - at).toBeLessThan(4000);
  });

  it('süresi dolan işlemler yerlerini geri verir', async () => {
    const slow = Array.from({ length: 30 }, (_, i) => settle(db.run({ accountId: [...stuck, other][i % 5].accountId }, async tx => {
      await sleep(400);
      await tx.$queryRaw`SELECT 1`;
    }, { timeoutMs: 150 })));
    expect(new Set(await Promise.all(slow))).toEqual(new Set(['DatabaseBusy']));
    // Sıra boşalmıştır: hepsi birden yeniden yer bulur.
    const at = Date.now();
    expect(await Promise.all(Array.from({ length: 30 }, () => settle(db.run({ accountId: other.accountId }, tx => tx.$queryRaw`SELECT 1`))))).toEqual(Array(30).fill('ok'));
    expect(Date.now() - at).toBeLessThan(3000);
    expect((db as unknown as { turns: object }).turns).toMatchObject({ total: 0, queue: [] });
  });

  it('işlem sonrası iş (yazdırma, çekmece) isteğin tükenmiş bekleme payını devralmaz', async () => {
    const { dbContextStorage, onCommit, requestMetaStorage } = await import('../src/db/request-context');
    const scope = { accountId: other.accountId, branchId: other.branchId };
    let open!: () => void;
    const hold = new Promise<void>(r => { open = r; });
    let busy: Promise<unknown>[] = [];
    let job = 'çalışmadı';
    // İstek sırada 4 sn beklemiş; işlemi kaydolurken şubenin yerleri yeniden dolmuş.
    await requestMetaStorage.run({ queued: { since: Date.now(), ms: 4_000 } }, () => db.run(scope, async () => {
      onCommit(async () => { job = await settle(db.run(scope, tx => tx.$queryRaw`SELECT 1`)); });
      busy = Array.from({ length: 5 }, () => requestMetaStorage.exit(() => dbContextStorage.exit(() => db.run(scope, () => hold))));
      await sleep(300);
    }));
    await sleep(700);
    open();
    await Promise.all(busy);
    await db.settleBackground();
    expect(job).toBe('ok');
  });

  it('hesabı belli olmayan işler (giriş, dış bildirim) bütün bağlantıları alamaz', async () => {
    await gate.query('BEGIN');
    await gate.query(`SELECT pg_advisory_xact_lock(hashtextextended('pay:genel', 0))`);
    const waiting = Array.from({ length: 40 }, () => settle(db.run({}, waitOn('pay:genel'))));
    await sleep(500);
    const seen = await neighbour();
    await gate.query('COMMIT');
    await Promise.all(waiting);
    expect(seen.status).toBe(200);
    expect(seen.ms).toBeLessThan(1000);
  });

  it('satır kilidinde ve karşılıklı kilitte kalan işlem hiçbir şey yazmaz, yeniden denenebilir hata verir', async () => {
    const { DatabaseBusy } = await import('../src/db/pool');
    const ctx = { accountId: other.accountId };
    await gate.query('BEGIN');
    await gate.query('UPDATE accounts SET name = name WHERE id = $1', [other.accountId]);
    const row = await db.run(ctx, async tx => {
      await tx.$executeRaw`UPDATE kilit_deneme SET n = n + 1 WHERE id = 1`;
      await tx.account.update({ where: { id: other.accountId }, data: { name: 'Yazılmamalı' } });
    }).catch(e => e);
    await gate.query('COMMIT');
    expect(row).toBeInstanceOf(DatabaseBusy);
    const cross = (a: number, b: number) => db.run(ctx, async tx => {
      await tx.$executeRaw`UPDATE kilit_deneme SET n = n + 10 WHERE id = ${a}`;
      await sleep(300);
      await tx.$executeRaw`UPDATE kilit_deneme SET n = n + 10 WHERE id = ${b}`;
    }).then(() => 'ok', e => e);
    const both = await Promise.all([cross(1, 2), cross(2, 1)]);
    expect(both.filter(r => r === 'ok')).toHaveLength(1);
    expect(both.find(r => r !== 'ok')).toBeInstanceOf(DatabaseBusy);
    expect((await gate.query('SELECT n FROM kilit_deneme ORDER BY id')).rows).toEqual([{ n: 10 }, { n: 10 }]);
  });

  it('uzun işlem kilidi süresi kadar değil, kısa süre bekler', async () => {
    await gate.query('BEGIN');
    await gate.query(`SELECT pg_advisory_xact_lock(hashtextextended('pay:uzun', 0))`);
    const at = Date.now();
    const res = await Promise.race([settle(db.run({ accountId: other.accountId }, waitOn('pay:uzun'), { timeoutMs: 60_000 })), sleep(20_000).then(() => 'sürüyor')]);
    const ms = Date.now() - at;
    await gate.query('COMMIT');
    expect(res).toBe('DatabaseBusy');
    expect(ms).toBeLessThan(16_000);
  });
});
