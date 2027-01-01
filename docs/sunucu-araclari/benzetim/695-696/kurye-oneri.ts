/**
 * "Kurye başına en çok paket" sınırı için geçmişe bakan öneri: kurye kaç paketle çıkınca paketler yolda belirgin
 * uzun kalıyor. Söz verilen teslim saati çoğu siparişte yazılmadığı için ölçü yol süresidir (yola çıkış → teslim).
 */
import { Prisma } from '@prisma/client';

import { byChance } from '/tmp/claude-0/s/973493848732/scratchpad/w417/apps/api/src/common/chance';
type Tx=any;type BranchScope=any;const settings:any=null;
const MIN = 60_000, DAYS = 90;
/** Bu kadar arayla yola çıkan paketler aynı turdur. */
const TOGETHER = 10 * MIN;
/** Bütün teslimler bu sürede basıldıysa anları gerçek değildir. */
const BULK = 2 * MIN;
const MIN_TOURS = 10, MIN_LONG = 5, OFTEN = 1.5, NOTABLE = 10, MOST = 5;

export interface CourierTrip { shiftId: string; left: Date; /** Yeniden yola çıkan pakette boş. */ done: Date | null }

const median = (v: number[]) => { const s = [...v].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

/** Saf hesap. `long`: paketlerinin en az yarısı `long` dakikadan uzun yolda kalan tur sayısı. */
export function limitAdvice(trips: CourierTrip[]) {
  const all: { until: number; roads: number[]; /** İlk ve son teslim. */ first: number; last: number; size: number }[] = [];
  const open = new Map<string, (typeof all)[number]>();
  for (const t of [...trips].sort((a, b) => +a.left - +b.left)) {
    let g = open.get(t.shiftId);
    if (!g || +t.left > g.until || g.first <= +t.left) { g = { until: +t.left + TOGETHER, roads: [], first: Infinity, last: 0, size: 0, hour: t.left.getUTCHours() } as any; open.set(t.shiftId, g); all.push(g); }
    g.size++;
    if (t.done) { g.first = Math.min(g.first, +t.done); g.last = Math.max(g.last, +t.done); g.roads.push(Math.max(0, +t.done - +t.left) / MIN); }
  }
  const tours = all.filter((g) => g.roads.length && !(g.roads.length > 1 && g.last - g.first < BULK));
  const base = { tours: tours.length, skipped: all.length - tours.length };
  if (!tours.length) return { ...base, usual: null, long: null, sizes: [], advice: null };
  // Olağan süre en az paketli turlardan: paketlerin çoğu kalabalık turlardaysa genel ortanca uzun yolu olağan gösterirdi.
  const few = Array.from({ length: MOST }, (_, i) => tours.filter((g) => Math.min(g.size, MOST) === i + 1)).find((g) => g.length >= MIN_TOURS) ?? tours;
  const usual = median(few.flatMap((g) => g.roads)), long = Math.max(usual * OFTEN, usual + NOTABLE);
  const seen = tours.map((g) => ({ size: g.size, roads: g.roads, hour: (g as any).hour, long: g.roads.reduce((x, y) => x + y, 0) / g.roads.length > long }));
  const sizes = Array.from({ length: MOST }, (_, i) => i + 1).flatMap((size) => {
    const own = seen.filter((g) => Math.min(g.size, MOST) === size);
    return own.length ? [{ size, tours: own.length, minutes: Math.round(median(own.flatMap((g) => g.roads))), long: own.filter((g) => g.long).length }] : [];
  });
  const hits = seen.filter((g) => g.long).length;
  const tried = Array.from({ length: MOST - 1 }, (_, i) => i + 2).map((from) => {
    const more = seen.filter((g) => g.size >= from), late = more.filter((g) => g.long).length;
    return { limit: from - 1, tours: more.length, long: late, otherTours: seen.length - more.length, otherLong: hits - late, diff: (() => { // aynı saatlerin içinde ortanca farkı
      let w = 0, sum = 0; for (const h of new Set(seen.map((g: any) => g.hour))) { const x = seen.filter((g: any) => g.hour === h && g.size >= from).flatMap((g) => g.roads), y = seen.filter((g: any) => g.hour === h && g.size < from).flatMap((g) => g.roads); if (x.length < 3 || y.length < 3) continue; const k = Math.min(x.length, y.length); w += k; sum += k * (median(x) - median(y)); } return w ? sum / w : 0; })() };
  }).filter((x) => x.tours >= MIN_TOURS && x.otherTours >= MIN_TOURS);
  const gap = (x: (typeof tried)[number]) => x.long / x.tours - x.otherLong / x.otherTours;
  const advice = tried.filter((x) => x.diff >= Math.max(5, usual * 0.25) && x.long >= MIN_LONG && x.long / x.tours >= OFTEN * (x.otherLong / x.otherTours) && !byChance({ all: seen.length, hits, picked: x.tours, got: x.long }, tried.length))
    .sort((a, b) => gap(b) - gap(a) || b.limit - a.limit)[0] ?? null;
  return { ...base, usual: Math.round(usual), long: Math.round(long), sizes, advice };
}

export async function courierLimitAdvice(tx: Tx, s: BranchScope, now = new Date()) {
  const { branch } = await settings(tx, s);
  const since = new Date(+now - DAYS * 86_400_000).toISOString();
  const rows = await tx.$queryRaw<{ shiftId: string; left: Date; done: Date; times: number }[]>(Prisma.sql`
    SELECT d.shift_id AS "shiftId", p.left, d.completed_at AT TIME ZONE 'UTC' AS done, p.times
    FROM pos_deliveries d
    CROSS JOIN LATERAL (SELECT min((e->>'at')::timestamptz) AS left, count(*)::int AS times
      FROM jsonb_array_elements(CASE WHEN jsonb_typeof(d.timeline) = 'array' THEN d.timeline ELSE '[]'::jsonb END) e WHERE e->>'action' = 'handover') p
    WHERE d.account_id = ${s.accountId}::uuid AND d.branch_id = ${s.branchId}::uuid AND d.status = 'DELIVERED' AND d.courier = 'OWN' AND d.shift_id IS NOT NULL
      AND d.completed_at IS NOT NULL AND d.created_at >= ${since}::timestamptz AT TIME ZONE 'UTC' AND p.left IS NOT NULL`);
  const limit = branch.courierLimit ?? 0;
  const r = limitAdvice(rows.map((x) => ({ shiftId: x.shiftId, left: x.left, done: x.times > 1 ? null : x.done })));
  // Sınır zaten bu kadar ya da daha sıkıysa söylenecek bir şey yoktur.
  return { days: DAYS, limit, ...r, advice: r.advice && (!limit || limit > r.advice.limit) ? r.advice : null };
}
