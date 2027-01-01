/**
 * "Kurye başına en çok paket" sınırı için geçmişe bakan öneri: kurye kaç paketle çıkınca paketler yolda belirgin
 * uzun kalıyor. Söz verilen teslim saati çoğu siparişte yazılmadığı için ölçü yol süresidir (yola çıkış → teslim).
 */
import { Prisma } from '@prisma/client';

import { byChance } from '../../common/chance';
import type { Tx } from '../../db/prisma.service';
import { type BranchScope, settings } from './settings';

const MIN = 60_000, DAYS = 90;
/** Bu kadar arayla yola çıkan paketler aynı turdur. */
const TOGETHER = 10 * MIN;
/** Bütün teslimler bu sürede basıldıysa anları gerçek değildir. */
const BULK = 2 * MIN;
const MIN_TOURS = 10, MIN_LONG = 5, OFTEN = 1.5, NOTABLE = 10, MOST = 5;
/** Aynı saatte çıkan kalabalık ve az paketli turun yol farkı en az bu kadar dakika ve olağan yolun bu payı olmalı; saat başına en az bu kadar paket karşılaştırılır. */
const SAME_HOUR = 5, SAME_HOUR_SHARE = 0.25, HOUR_ROADS = 3;

export interface CourierTrip { shiftId: string; left: Date; /** Yeniden yola çıkan pakette boş. */ done: Date | null }

const median = (v: number[]) => { const s = [...v].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

/** Cuma ve cumartesi akşamının trafiği hafta içiyle karşılaştırılmaz. */
const slot = (d: Date) => (['pazar', '', '', '', '', 'sonu', 'sonu'][d.getUTCDay()]) + d.getUTCHours();

/** Saf hesap. `long`: paketlerinin ortalama yolu `long` dakikayı aşan tur sayısı; tek paketi geciken kalabalık tur uzun sayılmaz. */
export function limitAdvice(trips: CourierTrip[]) {
  const all: { until: number; roads: number[]; /** İlk ve son teslim. */ first: number; last: number; size: number; /** Gün türü ve saat. */ hour: string }[] = [];
  const open = new Map<string, (typeof all)[number]>();
  for (const t of [...trips].sort((a, b) => +a.left - +b.left)) {
    let g = open.get(t.shiftId);
    if (!g || +t.left > g.until || g.first <= +t.left) { g = { until: +t.left + TOGETHER, roads: [], first: Infinity, last: 0, size: 0, hour: slot(t.left) }; open.set(t.shiftId, g); all.push(g); }
    g.size++;
    if (t.done) { g.first = Math.min(g.first, +t.done); g.last = Math.max(g.last, +t.done); g.roads.push(Math.max(0, +t.done - +t.left) / MIN); }
  }
  const tours = all.filter((g) => g.roads.length && !(g.roads.length > 1 && g.last - g.first < BULK));
  const base = { tours: tours.length, skipped: all.length - tours.length };
  if (!tours.length) return { ...base, usual: null, long: null, sizes: [], advice: null };
  // Olağan süre en az paketli turlardan: paketlerin çoğu kalabalık turlardaysa genel ortanca uzun yolu olağan gösterirdi.
  const few = Array.from({ length: MOST }, (_, i) => tours.filter((g) => Math.min(g.size, MOST) === i + 1)).find((g) => g.length >= MIN_TOURS) ?? tours;
  const usual = median(few.flatMap((g) => g.roads)), long = Math.max(usual * OFTEN, usual + NOTABLE);
  const seen = tours.map((g) => ({ size: g.size, roads: g.roads, hour: g.hour, long: g.roads.reduce((a, b) => a + b, 0) / g.roads.length > long }));
  const sizes = Array.from({ length: MOST }, (_, i) => i + 1).flatMap((size) => {
    const own = seen.filter((g) => Math.min(g.size, MOST) === size);
    return own.length ? [{ size, tours: own.length, minutes: Math.round(median(own.flatMap((g) => g.roads))), long: own.filter((g) => g.long).length }] : [];
  });
  // Kalabalık turlar akşam trafiğine denk gelir; yol aynı gün türünün aynı saatlerinin içinde de uzamıyorsa neden paket sayısı değildir.
  const hours = [...new Set(seen.map((g) => g.hour))].map((h) => seen.filter((g) => g.hour === h));
  const sameHour = (from: number) => {
    let weight = 0, sum = 0;
    for (const list of hours) {
      const more = list.flatMap((g) => (g.size >= from ? g.roads : [])), less = list.flatMap((g) => (g.size < from ? g.roads : []));
      const w = Math.min(more.length, less.length);
      if (w >= HOUR_ROADS) { weight += w; sum += w * (median(more) - median(less)); }
    }
    return weight ? sum / weight : 0;
  };
  const hits = seen.filter((g) => g.long).length;
  const tried = Array.from({ length: MOST - 1 }, (_, i) => i + 2).map((from) => {
    const more = seen.filter((g) => g.size >= from), late = more.filter((g) => g.long).length;
    return { limit: from - 1, tours: more.length, long: late, otherTours: seen.length - more.length, otherLong: hits - late };
  }).filter((x) => x.tours >= MIN_TOURS && x.otherTours >= MIN_TOURS);
  const gap = (x: (typeof tried)[number]) => x.long / x.tours - x.otherLong / x.otherTours;
  const advice = tried.filter((x) => x.long >= MIN_LONG && x.long / x.tours >= OFTEN * (x.otherLong / x.otherTours) && !byChance({ all: seen.length, hits, picked: x.tours, got: x.long }, tried.length)
    && sameHour(x.limit + 1) >= Math.max(SAME_HOUR, usual * SAME_HOUR_SHARE))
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
  // Kayıtlı sınır öneriye uyuyorsa da öneri döner; ekran sınırın kayıtlara uyduğunu yazar.
  return { days: DAYS, limit, ...limitAdvice(rows.map((x) => ({ shiftId: x.shiftId, left: x.left, done: x.times > 1 ? null : x.done }))) };
}
