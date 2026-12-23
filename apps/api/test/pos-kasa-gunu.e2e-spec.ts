/** Kasanın iş günü: uygulamadaki aralık ile veritabanındaki gün aynı kuraldır (docs/pos-8.md). */
import { Pos5, pos5Setup } from './pos5-kit';
import { dayWindow } from '../src/pos/drawer/session-day';
import { PrismaService } from '../src/db/prisma.service';

jest.setTimeout(120000);
const HOUR = 3600_000;

describe('kasanın iş günü', () => {
  let k: Pos5;
  let db: PrismaService;
  const site = () => ({ id: k.A.branchId, businessId: k.A.businessId, tz: 'Europe/Istanbul', shift: 4 * 60 }) as never;
  const session = (day: string, closed: string | null, until: string | null) => k.db.query(`INSERT INTO pos_drawer_sessions
    (id,account_id,branch_id,drawer_id,terminal_id,business_date,cashier_id,cashier,opened_at,opened_by,opening,closed_at,covers_until)
    SELECT gen_random_uuid(),d.account_id,d.branch_id,d.id,t.id,$2::date,m.id,'Mine',$2::date,'Mine',0,$3::timestamp,$4::timestamp
    FROM pos_drawers d JOIN pos_terminals t ON t.branch_id=d.branch_id JOIN memberships m ON m.id=$5 WHERE d.branch_id=$1`, [k.A.branchId, day, closed, until, k.manager.membershipId]);
  const sale = async (at: string) => {
    const { rows } = await k.db.query(`INSERT INTO sales (id,account_id,business_id,branch_id,source_id,external_id,sold_at,total,updated_at,business_date)
      SELECT gen_random_uuid(),$1,$2,$3,(SELECT id FROM sales_sources WHERE account_id=$1 LIMIT 1),gen_random_uuid()::text,$4::timestamp,100,now(),'2000-01-01' RETURNING id,business_date::text AS day`,
      [k.A.accountId, k.A.businessId, k.A.branchId, at]);
    return rows[0] as { id: string; day: string };
  };

  beforeAll(async () => {
    k = await pos5Setup('Kasa günü', [], false);
    db = k.app.get(PrismaService);
    await k.db.query('UPDATE branches SET day_cutoff_hour=4 WHERE id=$1', [k.A.branchId]);
    await k.M().get('/pos/day-end').expect(200);
    await k.kit.cmd(k.W(), await k.ticketWith(k.W(), [[k.items.cay, 1]]), { type: 'PAY', paymentMethodId: k.methods.card.id });
  });
  beforeEach(() => k.db.query('DELETE FROM pos_drawer_sessions WHERE branch_id=$1', [k.A.branchId]));
  afterAll(async () => k?.close());

  // İş günü İstanbul 04:00 = 01:00 UTC'de döner.
  it.each([
    ['kasa yok', []],
    ['takvim gününde kapandı', [['2026-03-10', '2026-03-10 20:00', null]]],
    ['gününü aştı, ertesi gün kapandı', [['2026-03-10', '2026-03-11 03:30', '2026-03-11 03:30']]],
    ['ertesi günün sonuna dek kapladı', [['2026-03-10', '2026-03-12 09:00', '2026-03-12 01:00']]],
    ['önceki sürüm kapattı', [['2026-03-10', '2026-03-11 03:30', null]]],
    ['hâlâ açık', [['2026-03-10', null, null]]],
    ['art arda iki gece', [['2026-03-10', '2026-03-11 03:30', '2026-03-11 03:30'], ['2026-03-11', '2026-03-12 02:00', '2026-03-12 02:00']]],
  ] as [string, [string, string | null, string | null][]][])('%s: aralıklar bitişik ve veritabanıyla aynı', async (_name, rows) => {
    for (const r of rows) await session(...r);
    const now = new Date('2026-03-20T12:00:00Z');
    await db.run({ accountId: k.A.accountId }, async tx => {
      const windows: Awaited<ReturnType<typeof dayWindow>>[] = [];
      for (const day of ['2026-03-09', '2026-03-10', '2026-03-11', '2026-03-12', '2026-03-13']) windows.push(await dayWindow(tx, site(), now, day));
      windows.slice(1).forEach((w, i) => expect(w.from).toEqual(windows[i].to));
      for (let at = +new Date('2026-03-09T01:00:00Z'); at < +new Date('2026-03-14T01:00:00Z'); at += HOUR / 2) {
        const mine = windows.filter(w => at >= +w.from && at < +w.to).map(w => w.day);
        const [{ day }] = await tx.$queryRawUnsafe<{ day: string }[]>('SELECT pos_business_day($1::uuid,$2::uuid,$3::timestamptz)::text AS day', k.A.accountId, k.A.branchId, new Date(at).toISOString());
        expect({ at: new Date(at).toISOString(), day: mine }).toEqual({ at: new Date(at).toISOString(), day: [day] });
      }
    });
  });

  it('önceki sürüm gününü aşan kasayı kapatınca sonraki günün satışı kendi gününe döner', async () => {
    await session('2026-03-10', null, null);
    const evening = await sale('2026-03-10 20:00'), night = await sale('2026-03-11 02:00');
    expect([evening.day, night.day]).toEqual(['2026-03-10', '2026-03-10']);
    await k.db.query(`UPDATE pos_drawer_sessions SET closed_at='2026-03-11 03:30' WHERE branch_id=$1`, [k.A.branchId]);
    const { rows } = await k.db.query('SELECT business_date::text AS day FROM sales WHERE id=ANY($1) ORDER BY sold_at', [[evening.id, night.id]]);
    expect(rows).toEqual([{ day: '2026-03-10' }, { day: '2026-03-11' }]);
  });

  it('göçten önce yazılmış gece satışı kapanışta kasanın gününe alınır', async () => {
    const night = await sale('2026-03-11 02:00');
    expect(night.day).toBe('2026-03-11');
    await session('2026-03-10', null, null);
    await k.db.query(`UPDATE pos_drawer_sessions SET closed_at='2026-03-11 03:30', covers_until='2026-03-11 03:30' WHERE branch_id=$1`, [k.A.branchId]);
    expect((await k.db.query('SELECT business_date::text AS day FROM sales WHERE id=$1', [night.id])).rows).toEqual([{ day: '2026-03-10' }]);
  });
});
