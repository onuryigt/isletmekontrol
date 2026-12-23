/**
 * Kasanın iş günü (docs/pos-8.md "Gece yarısından sonra nakit"). Kasa açık
 * kaldığı sürece alınan para, takvim ne derse desin kasanın açıldığı güne
 * yazılır. Sınır sonraki iş gününün sonudur: gece yarısını aşan servis ve
 * ertesi gün ilk kez giren kişi durmaz, unutulan kasa ise en çok bir günü
 * üstüne alır. Veritabanında aynı kural `pos_business_day` işlevindedir;
 * satış kaydının günü ve nakit kapısı onu kullanır.
 */
import { Prisma } from '@prisma/client';

import { addDays } from '../../common/clock';
import type { Tx } from '../../db/prisma.service';
import { dayOf } from '../../finance/finance';
import { businessToday, dayEnd, dayStart, FinBranch } from '../../finance/finance-common';

type Till = { businessDate: Date; closedAt: Date | null; coversUntil: Date | null };

/** İş gününün süresi: sonraki iş gününün sonu. Kasanın ne zaman sayıldığına bakmaz, günün bütün kasaları için aynıdır. */
const dayLimit = (site: FinBranch, day: string) => dayEnd(site, addDays(day, 1));
/** Süresi dolan günün gün sonu açık adisyonu beklemez. */
export const dayExpired = (site: FinBranch, day: string, now: Date) => now >= dayLimit(site, day);

/** Kasanın para alabildiği son an (hariç). */
export const tillLimit = (site: FinBranch, s: Pick<Till, 'businessDate' | 'coversUntil'>) =>
  s.coversUntil ?? dayLimit(site, dayOf(s.businessDate));

/**
 * Bu aralıkta süresi dolduktan sonra da açık duran kasalar. Süre dolunca yapılan
 * kurye devri o kasanın sayımına girer; raporda da takvim gününe değil kasanın gününe aittir.
 */
export async function lateTills(tx: Tx, site: FinBranch, from: Date, to: Date): Promise<{ openedAt: Date; closedAt: Date | null; limit: Date }[]> {
  const tills = await tx.posDrawerSession.findMany({
    where: { branchId: site.id, openedAt: { lt: to }, OR: [{ closedAt: null }, { closedAt: { gte: from }, coversUntil: { not: null } }] },
    select: { businessDate: true, openedAt: true, closedAt: true, coversUntil: true },
  });
  return tills.map(s => ({ openedAt: s.openedAt, closedAt: s.closedAt, limit: tillLimit(site, s) })).filter(s => !s.closedAt || s.closedAt > s.limit);
}

/** Kasanın nakit alıp alamadığı ve süresi; ekrana ve hata yanıtına aynı alanlar gider. */
export function tillState(site: FinBranch, s: Pick<Till, 'businessDate' | 'coversUntil'>, now: Date) {
  const acceptsUntil = tillLimit(site, s);
  const businessDate = dayOf(s.businessDate);
  return { businessDate, acceptsUntil, expired: now >= acceptsUntil || businessDate > businessToday(site, now) };
}

/** Kasa takvim gününü aşınca kapanışa yazılacak an; aşmadıysa boş kalır. */
export function coverAtClose(site: FinBranch, s: Till, now: Date): Date | null {
  if (s.coversUntil) return s.coversUntil;
  if (now <= dayEnd(site, dayOf(s.businessDate))) return null;
  return new Date(Math.min(+now, +tillLimit(site, s)));
}

/** Günün bittiği an: takvim günü, gününü aşan kasa varsa o kasanın sonu. */
function endOf(site: FinBranch, day: string, tills: Till[], now: Date): Date {
  let end = dayEnd(site, day);
  if (now < end) return end;
  for (const s of tills.filter((t) => dayOf(t.businessDate) === day)) {
    const until = s.coversUntil ?? (s.closedAt ? end : tillLimit(site, s));
    if (until > end) end = until;
  }
  return end;
}

/**
 * İş gününün aralığı: önceki günün bittiği yerde başlar, art arda günler ne
 * çakışır ne boşluk bırakır. `day` verilmezse süren iş günü; önceki günün kasası
 * hâlâ para alıyorsa o gündür. Önceki kasanın baştan sona kapladığı gün boş aralıktır.
 */
export async function dayWindow(tx: Tx, site: FinBranch, now: Date, day?: string) {
  const asked = day ?? businessToday(site, now);
  const tills: Till[] = await tx.posDrawerSession.findMany({
    where: { branchId: site.id, businessDate: { gte: new Date(addDays(asked, -2)), lte: new Date(asked) } },
    select: { businessDate: true, closedAt: true, coversUntil: true },
  });
  const yesterday = addDays(asked, -1);
  const date = !day && endOf(site, yesterday, tills, now) > now ? yesterday : asked;
  const before = addDays(date, -1);
  const from = now < dayStart(site, date) ? dayStart(site, date) : endOf(site, before, tills, now);
  return { day: date, from, to: endOf(site, date, tills, now) };
}

/** Bu anın ait olduğu iş günü (veritabanı kuralı). */
export async function businessDayAt(tx: Tx, accountId: string, branchId: string, at: Date): Promise<string> {
  const [row] = await tx.$queryRaw<{ day: string }[]>(Prisma.sql`
    SELECT pos_business_day(${accountId}::uuid, ${branchId}::uuid, ${at.toISOString()}::timestamptz)::text AS day`);
  return row.day;
}

/**
 * Geç gelen çevrimdışı satış `at` anının gününe mi, parasının girdiği süren güne
 * mi yazılır. O gün kapandıysa ya da süren günün açık kasası varken başka bir
 * gündeyse satış parasıyla birlikte süren güne geçer; yoksa kasa parayı sayar,
 * satış başka günde kalırdı.
 */
export async function movesToOpenDay(tx: Tx, accountId: string, branchId: string, at: Date, now: Date): Promise<boolean> {
  const day = await businessDayAt(tx, accountId, branchId, at);
  const today = await businessDayAt(tx, accountId, branchId, now);
  if (day === today) return false;
  return !!await tx.posDrawerSession.findFirst({ where: { branchId, OR: [
    { businessDate: new Date(day), closedAt: { not: null } }, { businessDate: new Date(today), closedAt: null },
  ] }, select: { id: true } });
}

/**
 * Açık kasa var ama süresi dolmuş: nakit kapısının (`pos_check_drawer`) EXPIRED
 * yanıtıyla aynı kural. Teslim edilemeyen paket varken kurye nakdi bu durumda devredilebilir.
 */
export async function tillExpired(tx: Tx, accountId: string, branchId: string): Promise<boolean> {
  const [row] = await tx.$queryRaw<{ expired: boolean | null }[]>(Prisma.sql`
    SELECT max(business_date) < pos_calendar_day(${accountId}::uuid, ${branchId}::uuid, now()) - 1 AS expired
    FROM pos_drawer_sessions WHERE account_id = ${accountId}::uuid AND branch_id = ${branchId}::uuid AND closed_at IS NULL`);
  return row?.expired === true;
}
