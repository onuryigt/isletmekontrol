/**
 * Prim paylaşımı (kapanış turu, k-egitim): saf hesap. Veritabanına dokunmaz.
 *
 * Bir prim havuzu (ör. şubenin takım hedefinden kazandığı tutar, bir
 * kampanyanın ödülü) kişilere kurala göre paylaştırılır:
 *
 * - EQUAL: herkese eşit.
 * - HOURS: dönemde çalışılan süreyle orantılı.
 * - ROLE: rol katsayısıyla orantılı (ör. şef 1,5, garson 1).
 * - HOURS_ROLE: süre × rol katsayısı.
 * - MANUAL: elle yazılan yüzdelerle (toplam 100 olmalı).
 *
 * Paya girmeyen: elle çıkarılan ve (MANUAL dışında) en az süreyi
 * doldurmayan kişi. Tutarlar kuruştur; yuvarlamadan kalan kuruşlar en büyük
 * küsurattan başlayarak birer birer dağıtılır, böylece paylar toplamı havuza
 * tam eşit olur.
 */
import { workingHoursOf } from '../workforce/working-hours';

export const SHARE_METHODS = ['EQUAL', 'HOURS', 'ROLE', 'HOURS_ROLE', 'MANUAL'] as const;
export type ShareMethod = (typeof SHARE_METHODS)[number];
export const HOURS_SOURCES = ['ATTENDANCE', 'SHIFTS'] as const;
export type HoursSource = (typeof HOURS_SOURCES)[number];

export const METHOD_LABEL: Record<ShareMethod, string> = {
  EQUAL: 'Eşit',
  HOURS: 'Çalışılan saate göre',
  ROLE: 'Rol katsayısına göre',
  HOURS_ROLE: 'Saat × rol katsayısı',
  MANUAL: 'Elle yüzde',
};

export const HOURS_SOURCE_LABEL: Record<HoursSource, string> = { ATTENDANCE: 'Giriş-çıkış kayıtları', SHIFTS: 'Planlanan vardiyalar' };

export interface ShareInput {
  membershipId: string;
  name: string;
  roleId: string | null;
  minutes: number;
  excluded: boolean;
  manualPercent: number | null;
}

export interface ShareResult extends ShareInput {
  weight: number;
  amount: number;
  /** Paya girmeme nedeni (girdiyse null). */
  skipped: 'EXCLUDED' | 'MIN_HOURS' | 'NO_WEIGHT' | null;
}

export function weightOf(method: ShareMethod, p: ShareInput, roleWeights: Record<string, number>): number {
  const rw = p.roleId && Number.isFinite(roleWeights[p.roleId]) ? Math.max(0, roleWeights[p.roleId]) : 1;
  switch (method) {
    case 'EQUAL':
      return 1;
    case 'HOURS':
      return Math.max(0, p.minutes);
    case 'ROLE':
      return rw;
    case 'HOURS_ROLE':
      return Math.max(0, p.minutes) * rw;
    case 'MANUAL':
      return Math.max(0, p.manualPercent ?? 0);
  }
}

/** En büyük küsurat yöntemiyle tam bölüştürme: sonuçların toplamı `pool`a eşittir (ağırlık varsa). */
export function apportion(pool: number, weights: number[], tieBreak: string[] = []): number[] {
  const total = weights.reduce((s, w) => s + (w > 0 ? w : 0), 0);
  if (pool <= 0 || total <= 0) return weights.map(() => 0);
  const raw = weights.map((w) => (w > 0 ? (pool * w) / total : 0));
  const out = raw.map((x) => Math.floor(x + 1e-9));
  let left = pool - out.reduce((s, x) => s + x, 0);
  const order = raw
    .map((x, i) => ({ i, frac: x - Math.floor(x + 1e-9), key: tieBreak[i] ?? '' }))
    .filter((x) => weights[x.i] > 0)
    .sort((a, b) => b.frac - a.frac || a.key.localeCompare(b.key, 'tr') || a.i - b.i);
  for (let k = 0; left > 0 && order.length > 0; k = (k + 1) % order.length, left--) out[order[k].i] += 1;
  return out;
}

export function distribute(o: { pool: number; method: ShareMethod; minMinutes: number; roleWeights: Record<string, number>; people: ShareInput[] }): { lines: ShareResult[]; totalWeight: number; percentTotal: number | null } {
  const lines: ShareResult[] = o.people.map((p) => {
    let skipped: ShareResult['skipped'] = null;
    if (p.excluded) skipped = 'EXCLUDED';
    else if (o.method !== 'MANUAL' && o.minMinutes > 0 && p.minutes < o.minMinutes) skipped = 'MIN_HOURS';
    const weight = skipped ? 0 : weightOf(o.method, p, o.roleWeights);
    if (!skipped && weight <= 0) skipped = 'NO_WEIGHT';
    return { ...p, weight, amount: 0, skipped };
  });
  const amounts = apportion(
    o.pool,
    lines.map((l) => l.weight),
    lines.map((l) => l.name),
  );
  lines.forEach((l, i) => (l.amount = amounts[i]));
  const percentTotal = o.method === 'MANUAL' ? Math.round(lines.filter((l) => !l.excluded).reduce((s, l) => s + (l.manualPercent ?? 0), 0) * 1000) / 1000 : null;
  return { lines, totalWeight: lines.reduce((s, l) => s + l.weight, 0), percentTotal };
}

export interface WorkedRecordLike {
  clockInAt: Date;
  clockOutAt: Date | null;
  breaks: { startedAt: Date; endedAt: Date | null }[];
}

/**
 * Kişinin kapanmış giriş-çıkış kayıtlarının mola düşülmüş toplam süresi
 * (dakika). Çalışma saatleri raporunun hesabıdır: iki ekran aynı süreyi verir.
 */
export function workedMinutes(records: readonly WorkedRecordLike[]): number {
  return workingHoursOf(
    [],
    records.flatMap((r) =>
      r.clockOutAt ? [{ start: r.clockInAt, end: r.clockOutAt, breaks: r.breaks.flatMap((b) => (b.endedAt ? [{ start: b.startedAt, end: b.endedAt }] : [])) }] : [],
    ),
  ).activeMinutes;
}
