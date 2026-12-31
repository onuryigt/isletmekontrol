/**
 * Kişinin sabit haftalık mesaisi (docs/sozlesme/sabit-mesai-gorev-takvimi.md):
 * yanıt tipleri, sorgu ve ekran hesapları. Saatler şubenin yerel saatiyle "SS:DD".
 */
import { useQuery } from '@tanstack/react-query';

import { ApiError } from '../api/client';
import { useSession } from './session';
import { t, tx } from '../i18n';

export type FixedWeekStatus = 'CREATED' | 'REMOVED' | 'SKIPPED';

export interface FixedWeek {
  weekStart: string;
  status: FixedWeekStatus;
  reasons: string[];
  startsAt: string | null;
  endsAt: string | null;
  shiftId: string | null;
  taskId: string | null;
}

export interface FixedShift {
  id: string;
  branchId: string;
  branchName: string;
  membershipId: string;
  personName: string;
  personActive: boolean;
  /** 1 = Pazartesi … 7 = Pazar. */
  weekday: number;
  start: string;
  end: string;
  overnight: boolean;
  minutes: number;
  createsShift: boolean;
  note: string | null;
  stationId: string | null;
  taskTitle: string | null;
  taskDescription: string | null;
  startsOn: string;
  endsOn: string | null;
  paused: boolean;
  canManage: boolean;
  updatedAt: string;
  weeks: FixedWeek[];
}

export interface FixedShiftCreated {
  items: FixedShift[];
  created: { shifts: number; tasks: number };
}
export interface FixedShiftUpdated {
  item: FixedShift;
  created: { shifts: number; tasks: number };
  removed: number;
  kept: number;
  /** Kaldırılan ama yeni saatle yazılamayan vardiyalar (yeni sunucu). */
  lost?: { startsAt: string; reasons: string[] }[];
}
export interface FixedShiftRemoved {
  deleted: boolean;
  removed: number;
  kept: number;
}

/** Sabit mesai değişince vardiya ve görev listeleri de değişir. */
export const FIXED_SHIFT_INVALIDATE = ['fixed-shifts', 'shifts', 'tasks', 'person-overview', 'attendance-me', 'fixed-shift-drift'];

/** Eski sunucuda uç yoktur (404); `data: null` "özellik yok" demektir, hata gösterilmez. */
export function useFixedShifts(membershipId: string, enabled = true) {
  const { api, accountId } = useSession();
  return useQuery({
    queryKey: ['fixed-shifts', accountId, membershipId],
    enabled: !!accountId && enabled,
    queryFn: async () => {
      try {
        return (await api.get<{ items: FixedShift[] }>(`/fixed-shifts?membershipId=${membershipId}`)).items;
      } catch (e) {
        if (e instanceof ApiError && e.status === 404) return null;
        throw e;
      }
    },
  });
}

const REASON_LABEL: Record<string, string> = {
  LEAVE: tx('onaylı izni var'),
  OFF_DAY: tx('haftalık izin günü'),
  OVERLAP: tx('aynı saatlerde başka vardiyası var'),
  REST: tx('iki vardiya arasında dinlenme kısa'),
  WEEKLY_HOURS: tx('haftalık süre sınırı aşılıyor'),
  DAILY_HOURS: tx('günlük süre sınırı aşılıyor'),
  AVAILABILITY: tx('kişi o saatlerde uygun değil'),
  CONSECUTIVE_DAYS: tx('üst üste çalışma günü fazla'),
  STAFFING: tx('kadro kuralına uymuyor'),
  WORK_DAY: tx('kişinin çalışma günü değil'),
  STATION: tx('kişinin istasyonu değil'),
};

/** Bilinmeyen neden ham kod olarak yazılmaz. */
export const fixedReasons = (w: Pick<FixedWeek, 'reasons'>) => w.reasons.map((r) => (REASON_LABEL[r] ? t(REASON_LABEL[r]) : '')).filter(Boolean).join(', ');

export function sortFixed(rows: readonly FixedShift[]): FixedShift[] {
  return [...rows].sort((a, b) => a.weekday - b.weekday || a.start.localeCompare(b.start) || a.branchName.localeCompare(b.branchName, 'tr'));
}

/** Haftalık toplam: yalnız vardiya yazan, bugün geçerli ve duraklatılmamış satırlar. */
export function weeklyFixedMinutes(rows: readonly FixedShift[], today: string): number {
  return rows.filter((r) => isCurrent(r, today) && r.createsShift).reduce((sum, r) => sum + r.minutes, 0);
}

export const isCurrent = (r: FixedShift, today: string) => !r.paused && r.startsOn <= today && (!r.endsOn || r.endsOn >= today);

/** Kaldırılıp yeni saatle yazılamayan vardiyalar: kaç tane ve neden. `will`: değişiklik henüz yapılmadı. */
export function lostText(lost: FixedShiftUpdated['lost'], will = false): string {
  if (!lost?.length) return '';
  const why = fixedReasons({ reasons: [...new Set(lost.flatMap((l) => l.reasons))] });
  const p = { n: lost.length, neden: why || t('o saatler artık uygun değil') };
  return will ? t('Dikkat: önümüzdeki {n} vardiya kaldırılacak ama yeni saatle yazılamayacak ({neden}).', p) : t('Önümüzdeki {n} vardiya kaldırıldı ama yeni saatle yazılamadı ({neden}). Vardiya planından elle yazın.', p);
}
