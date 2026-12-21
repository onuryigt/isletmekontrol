/**
 * İzinde planlanan ile gerçekleşen (u-rapor-isletme, denetim satırı 52).
 * Onaylı ve başlamış her gün izninde planlanan izin günü ile kişinin o
 * günlerde giriş kaydı olan gün sayısı ve çalıştığı dakika karşılaştırılır:
 * "izinliyken çalıştı" farkı. Gün, giriş yapılan şubenin yerel saatiyle
 * belirlenir. Saatlik izinler kısmi gün olduğu için hesaba girmez.
 */
import type { Tx } from '../db/prisma.service';

export interface LeaveActual {
  /** Planlanan izin günü (iş günü; eski kayıtta takvim günü). Başlamamış izinde bugüne kadar olan değil, tamamı. */
  plannedDays: number;
  /** İzin aralığında bugüne kadar geçen takvim günü. */
  elapsedDays: number;
  /** İzin günlerinden giriş kaydı olan gün sayısı. */
  workedDays: number;
  /** O günlerde çalışılan dakika (çıkışı unutulan kayıt sıfır). */
  workedMinutes: number;
  /** Gerçekleşen izin günü: planlanan − çalışılan (en az 0). */
  actualDays: number;
  /** Gerçekleşen − planlanan (çalışılan gün kadar eksi). */
  diffDays: number;
}

export interface LeaveActualInput {
  id: string;
  membershipId: string;
  status: string;
  startDate: string;
  endDate: string;
  days: number;
  workDays: number | null;
  startTime: string | null;
}

const dayMs = 86_400_000;
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / dayMs) + 1;

/** Gün listesinden ve kayıtlardan sonucu çıkarır (saf; sınanır). */
export function leaveActual(l: LeaveActualInput, today: string, worked: { day: string; minutes: number }[]): LeaveActual | null {
  if (l.status !== 'APPROVED' || l.startTime !== null || l.startDate > today) return null;
  const planned = l.workDays ?? l.days;
  const last = l.endDate < today ? l.endDate : today;
  const inRange = worked.filter((w) => w.day >= l.startDate && w.day <= l.endDate);
  const workedDays = new Set(inRange.map((w) => w.day)).size;
  const workedMinutes = inRange.reduce((a, w) => a + w.minutes, 0);
  const actualDays = Math.max(0, Math.round((planned - workedDays) * 100) / 100);
  return { plannedDays: planned, elapsedDays: daysBetween(l.startDate, last), workedDays, workedMinutes, actualDays, diffDays: Math.round((actualDays - planned) * 100) / 100 };
}

/** Kişi ve yerel gün başına çalışılan dakika (giriş şubesinin saat dilimiyle). */
export async function workedByDay(tx: Tx, membershipIds: string[], from: string, to: string): Promise<Map<string, { day: string; minutes: number }[]>> {
  const out = new Map<string, { day: string; minutes: number }[]>();
  if (!membershipIds.length || from > to) return out;
  const rows = await tx.$queryRaw<{ membership_id: string; day: string; minutes: number }[]>`
    SELECT a.membership_id::text AS membership_id,
      to_char((a.clock_in_at AT TIME ZONE 'UTC') AT TIME ZONE COALESCE(b.timezone, bu.timezone), 'YYYY-MM-DD') AS day,
      COALESCE(SUM(CASE WHEN a.clock_out_missing OR a.clock_out_at IS NULL THEN 0
        ELSE EXTRACT(EPOCH FROM (a.clock_out_at - a.clock_in_at)) / 60 END), 0)::int AS minutes
    FROM attendance_records a
    JOIN branches b ON b.id = a.branch_id
    JOIN businesses bu ON bu.id = b.business_id
    WHERE a.membership_id = ANY(${membershipIds}::uuid[])
      AND a.clock_in_at >= (${from}::date - 1)::timestamp
      AND a.clock_in_at < (${to}::date + 2)::timestamp
    GROUP BY 1, 2`;
  for (const r of rows) {
    if (r.day < from || r.day > to) continue;
    const list = out.get(r.membership_id) ?? [];
    list.push({ day: r.day, minutes: Number(r.minutes) });
    out.set(r.membership_id, list);
  }
  return out;
}
