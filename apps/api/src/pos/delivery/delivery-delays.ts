/**
 * "Paketler nerede bekliyor?": teslim edilen paketlerin en uzun süren dörtte birinde fazladan geçen süre hangi aşamada,
 * hangi saatte ve bölgede. Süreler adımların kaydedildiği anlardan gelir; adımı eksik paket hesaba girmez.
 */
import { Prisma } from '@prisma/client';

import type { Access } from '../../access/access';
import type { Tx } from '../../db/prisma.service';
import { checkCourier, closedIn, KEY, rangeOf } from './courier-report';
import type { BranchScope } from './settings';

export const STAGES = ['ACCEPT', 'KITCHEN', 'WAIT', 'ROAD'] as const;
export type Stage = (typeof STAGES)[number];

export interface Trip { created: Date; accepted: Date | null; ready: Date | null; left: Date | null; done: Date | null; hour: number; zone: string | null }

/** Daha az pakette dörtte bir, birkaç tesadüften ibarettir. */
const ENOUGH = 20;
/** Uzun süren paketler olağandan en az bu kadar dakika uzun değilse söylenecek bir gecikme yoktur. */
const NOTABLE = 10;
/** Yoğunlaşma: uzun sürenlerin en az yarısı orada ve payı bütün paketlerdeki payının en az bir buçuk katı. */
const SHARE = 0.5;
const LIFT = 1.5;

function median(v: number[]) {
  const s = [...v].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export interface Delays {
  /** Hesaba giren ve adımı eksik olduğu için girmeyen paket. */
  packages: number;
  skipped: number;
  /** Öteki paketlerin olağan süresi (dakika); az pakette boş. */
  usual: number | null;
  slow: { count: number; minutes: number; from: number } | null;
  stages: { key: Stage; usual: number; slow: number }[];
  /** Fazladan sürenin en çoğu burada; fark küçükse boş. */
  main: Stage | null;
  /** Siparişin geldiği iki saatlik dilim, `to` dahil değildir. */
  hours: { from: number; to: number; count: number } | null;
  zone: { name: string; count: number } | null;
}

export function delaysOf(trips: Trip[]): Delays {
  const known = trips.flatMap((t) => {
    const at = [t.created, t.accepted, t.ready, t.left, t.done].map((d) => (d ? +d : NaN));
    const steps = at.slice(1).map((n, i) => (n - at[i]) / 60_000);
    // Aynı işlemde yazılan iki an birkaç milisaniye ters düşebilir.
    return steps.every((n) => n > -1) ? [{ ...t, steps: steps.map((n) => Math.max(0, n)), total: (at[4] - at[0]) / 60_000 }] : [];
  });
  const base = { packages: known.length, skipped: trips.length - known.length };
  if (known.length < ENOUGH) return { ...base, usual: null, slow: null, stages: [], main: null, hours: null, zone: null };
  const sorted = known.sort((a, b) => b.total - a.total);
  const slow = sorted.slice(0, Math.floor(sorted.length / 4));
  const rest = sorted.slice(slow.length);
  const raw = STAGES.map((key, i) => ({ key, usual: median(rest.map((t) => t.steps[i])), slow: median(slow.map((t) => t.steps[i])) }));
  const usual = median(rest.map((t) => t.total));
  // Ortanca: basmayı unutup saatler sonra kapatılan tek paket bütün sonucu değiştirmez.
  const minutes = median(slow.map((t) => t.total));
  const out: Delays = {
    ...base, usual: Math.round(usual),
    slow: { count: slow.length, minutes: Math.round(minutes), from: Math.round(slow.at(-1)!.total) },
    stages: raw.map((s) => ({ key: s.key, usual: Math.round(s.usual), slow: Math.round(s.slow) })), main: null, hours: null, zone: null,
  };
  if (minutes - usual < NOTABLE) return out;
  out.main = raw.reduce((a, b) => (b.slow - b.usual > a.slow - a.usual ? b : a)).key;
  const dense = (inside: (t: Trip) => boolean) => {
    const count = slow.filter(inside).length;
    const share = count / slow.length;
    return share >= SHARE && share >= LIFT * (known.filter(inside).length / known.length) ? count : 0;
  };
  // Tek saat yetiyorsa iki saatlik dilim, yoğunluğu başlatan saatten yazılır.
  const inHours = (from: number, len: number) => (t: Trip) => (t.hour - from + 24) % 24 < len;
  const best = [1, 2].flatMap((len) => Array.from({ length: 24 }, (_, from) => ({ from, len, count: dense(inHours(from, len)) })))
    .reduce((a, b) => (b.count > a.count ? b : a));
  if (best.count) out.hours = { from: best.from, to: (best.from + best.len) % 24, count: best.count };
  for (const name of new Set(slow.flatMap((t) => (t.zone ? [t.zone] : [])))) {
    const count = dense((t) => t.zone === name);
    if (count > (out.zone?.count ?? 0)) out.zone = { name, count };
  }
  return out;
}

export async function deliveryDelays(tx: Tx, s: BranchScope, access: Access, q: { courier?: string; from?: string; to?: string }) {
  const range = await rangeOf(tx, s, access, q.from, q.to);
  checkCourier(q.courier);
  // Saati müşterinin seçtiği ileri tarihli sipariş bilerek bekletilir. Yeniden yola çıkan paket ilk çıkışında yola çıkmıştır; ondan önceki son "hazır" geçer.
  const trips = await tx.$queryRaw<Trip[]>(Prisma.sql`
    SELECT d.created_at AT TIME ZONE 'UTC' AS created, d.accepted_at AT TIME ZONE 'UTC' AS accepted, p.ready, p.left, d.completed_at AT TIME ZONE 'UTC' AS done,
      EXTRACT(HOUR FROM d.created_at AT TIME ZONE 'UTC' AT TIME ZONE ${s.timezone})::int AS hour, d.zone_name AS zone
    FROM pos_deliveries d
    JOIN pos_tickets t ON t.id = d.ticket_id AND t.account_id = d.account_id
    LEFT JOIN pos_courier_shifts c ON c.id = d.shift_id AND c.account_id = d.account_id
    CROSS JOIN LATERAL (SELECT max(e.at) FILTER (WHERE e.action = 'prepared' AND e.at <= e.first) AS ready, max(e.first) AS left, bool_or(e.source = 'CHOSEN') AS chosen
      FROM (SELECT e->>'action' AS action, e->>'timeSource' AS source, (e->>'at')::timestamptz AS at, min((e->>'at')::timestamptz) FILTER (WHERE e->>'action' = 'handover') OVER () AS first
        FROM jsonb_array_elements(CASE WHEN jsonb_typeof(d.timeline) = 'array' THEN d.timeline ELSE '[]'::jsonb END) e) e) p
    WHERE ${closedIn(s, range)} ${q.courier ? Prisma.sql`AND ${KEY} = ${q.courier}` : Prisma.empty} AND p.chosen IS NOT TRUE`);
  return { from: range.fromDay, to: range.toDay, ...delaysOf(trips) };
}
