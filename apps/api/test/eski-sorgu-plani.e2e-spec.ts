/**
 * Bağlantı küçük tabloda seçtiği planı hatırlar: tablo büyüyünce yabancı anahtar denetimi her
 * satır için onu baştan tarar. Süresi uzatılmış toplu iş eski planlarla başlamaz.
 */
import { PrismaService, Tx } from '../src/db/prisma.service';
import { testEnv } from './helpers';

describe('toplu iş ve eski sorgu planları', () => {
  let db: PrismaService;
  const before = process.env.APP_DATABASE_URL;

  beforeAll(async () => {
    const url = new URL(testEnv().appUrl);
    url.searchParams.set('connection_limit', '1');
    process.env.APP_DATABASE_URL = url.toString();
    db = new PrismaService();
    await db.onModuleInit();
  });
  afterAll(async () => {
    await db?.onModuleDestroy();
    process.env.APP_DATABASE_URL = before;
  });

  it('uzun iş büyümüş tabloyu her satırda baştan taramaz', async () => {
    const run = <T>(fn: (tx: Tx) => Promise<T>, timeoutMs?: number) => db.run({}, fn, { timeoutMs });
    const sql = (...list: string[]) => run(async (tx) => { for (const q of list) await tx.$executeRawUnsafe(q); });
    await sql('CREATE TEMP TABLE plan_ana (id int PRIMARY KEY)', 'CREATE TEMP TABLE plan_alt (ana int REFERENCES plan_ana)', 'INSERT INTO plan_ana VALUES (0)');
    await sql('ANALYZE plan_ana');
    // Altı çalıştırmadan sonra plan sabitlenir: tek satırlık tabloda baştan tarama.
    await sql(...Array.from({ length: 12 }, () => 'INSERT INTO plan_alt VALUES (0)'));
    await sql('INSERT INTO plan_ana SELECT generate_series(1, 20000)');
    const write = (tx: Tx) => tx.$executeRawUnsafe('INSERT INTO plan_alt SELECT 20000 FROM generate_series(1, 2000)');
    const timed = async (timeoutMs: number) => {
      const t = Date.now();
      await run(write, timeoutMs);
      return Date.now() - t;
    };
    const old = await timed(14_999);
    const fresh = await timed(15_000);
    // Eski plan 40 milyon, yenisi 2 bin satıra bakar; makine yavaşlasa da ikisi birlikte yavaşlar.
    if (process.env.SURE_YAZ) process.stderr.write(`SURE eski ${old} ms, yeni ${fresh} ms\n`);
    expect(fresh * 3).toBeLessThan(old);
  });
});
