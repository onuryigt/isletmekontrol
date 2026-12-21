/** Mola özetleri: oranlar, türlere ve saatlere göre dağılım. */
import type { BreakListRow } from '../../api/types';
import { t as translate } from '../../i18n';

type BreakLike = Pick<BreakListRow, 'minutes' | 'long' | 'paid' | 'typeName' | 'limitMinutes' | 'startedAt' | 'membershipId'>;

export interface BreakStats {
  count: number;
  people: number;
  avgMinutes: number;
  longCount: number;
  longPct: number;
  unpaidMinutes: number;
}

export function breakStats(rows: BreakLike[]): BreakStats {
  const count = rows.length;
  const total = rows.reduce((a, r) => a + r.minutes, 0);
  const longCount = rows.filter((r) => r.long).length;
  return {
    count,
    people: new Set(rows.map((r) => r.membershipId)).size,
    avgMinutes: count ? Math.round(total / count) : 0,
    longCount,
    longPct: count ? Math.round((longCount / count) * 100) : 0,
    unpaidMinutes: rows.filter((r) => !r.paid).reduce((a, r) => a + r.minutes, 0),
  };
}

export interface TypeRow {
  name: string;
  paid: boolean;
  count: number;
  avgMinutes: number;
  limitMinutes: number;
  longCount: number;
}

/** Mola türlerine göre: adet, ortalama süre, sınır, uzun mola sayısı; en çok kullanılandan aza. */
export function byType(rows: BreakLike[]): TypeRow[] {
  const map = new Map<string, { name: string; paid: boolean; minutes: number; count: number; limit: number; long: number }>();
  for (const r of rows) {
    const name = r.typeName ?? translate('Genel mola');
    const key = `${name}|${r.paid}`;
    const t = map.get(key) ?? { name, paid: r.paid, minutes: 0, count: 0, limit: r.limitMinutes, long: 0 };
    t.minutes += r.minutes;
    t.count += 1;
    t.limit = Math.max(t.limit, r.limitMinutes);
    if (r.long) t.long += 1;
    map.set(key, t);
  }
  return [...map.values()]
    .map((t) => ({ name: t.name, paid: t.paid, count: t.count, avgMinutes: Math.round(t.minutes / t.count), limitMinutes: t.limit, longCount: t.long }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'tr'));
}

/** Molaların başladığı saat (yerel), yalnız mola olan saatler, saat sırasıyla. */
export function byHour(rows: Pick<BreakLike, 'startedAt'>[]): { hour: number; count: number }[] {
  const counts = new Map<number, number>();
  for (const r of rows) {
    const h = new Date(r.startedAt).getHours();
    counts.set(h, (counts.get(h) ?? 0) + 1);
  }
  return [...counts.entries()].map(([hour, count]) => ({ hour, count })).sort((a, b) => a.hour - b.hour);
}

export const hourRange = (h: number) => `${String(h).padStart(2, '0')}:00–${String((h + 1) % 24).padStart(2, '0')}:00`;

/** Uzun molada sınırın ne kadar aşıldığı (dk). */
export const overLimit = (r: Pick<BreakLike, 'minutes' | 'limitMinutes'>) => Math.max(0, r.minutes - r.limitMinutes);
