/** 40. aşama: izin bakiyesi, izin atama, izin ayarları, çalışma koşulları (sorgular ve saf yardımcılar). */
import { keepPreviousData, useQuery } from '@tanstack/react-query';

import { ApiError } from '../api/client';
import type {
  LeaveBalanceList,
  LeaveBalanceRow,
  LeavePreview,
  LeaveSettings,
  LeaveShiftConflict,
  OffReason,
  PersonLeaveBalance,
  WeeklyOff,
  WorkConditions,
  WorkConditionValue,
} from '../api/leaveTerms';
import type { Leave, LeaveType, ShiftAlternative } from '../api/types';
import { addDays, dayKey, fmtDate, LEAVE_TYPE_LABEL } from './format';
import { useAccountQuery } from './queries';
import { useSession } from './session';
import { numberFormat, t as translate, tx } from '../i18n';

function qs(params: Record<string, string | undefined | null>) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v) p.set(k, v);
  const s = p.toString();
  return s ? `?${s}` : '';
}

export const useLeaveSettings = (enabled = true) => useAccountQuery<LeaveSettings>('leave-settings', '/leave-settings', enabled);
export type LeavePreviewParams = { membershipId?: string; type?: LeaveType; startDate?: string; endDate?: string; startTime?: string; endTime?: string; exceptId?: string };
export const useLeavePreview = (p: LeavePreviewParams, enabled = true) =>
  useAccountQuery<LeavePreview>(
    'leave-preview',
    `/leaves/preview${qs(p)}`,
    enabled && !!p.startDate && !!p.endDate && p.startDate <= p.endDate && (!p.startTime === !p.endTime),
    [p],
  );
export const useLeaveBalances = (enabled = true) => useAccountQuery<LeaveBalanceList>('leave-balances', '/leave-balances', enabled);
/** Kişinin bakiyesi; `membershipId` verilmezse kendisininki. */
export const usePersonLeaveBalance = (membershipId?: string, enabled = true) =>
  useAccountQuery<PersonLeaveBalance>('leave-balances', membershipId ? `/leave-balances/${membershipId}` : '/leave-balances/me', enabled, ['person', membershipId ?? 'me']);
export const useWorkConditions = (membershipId?: string, enabled = true) =>
  useAccountQuery<WorkConditions>('work-conditions', `/work-conditions/${membershipId}`, !!membershipId && enabled, [membershipId]);
export const useWeeklyOffs = (p: { from: string; to: string; membershipId?: string }, enabled = true) =>
  useAccountQuery<WeeklyOff[]>('weekly-offs', `/weekly-offs${qs(p)}`, enabled, [p]);
export type LeaveRangeParams = { status?: string; type?: string; from?: string; to?: string };
/** Tarih aralığı verilince 60 günlük varsayılan pencere kalkar. */
export const useLeavesRange = (p: LeaveRangeParams, enabled = true) => useAccountQuery<Leave[]>('leaves', `/leaves${qs(p)}`, enabled, ['range', p]);

/** Onaylanırsa boşalan vardiya ve yerine yazılabilecek kişiler. */
export interface FreedShift {
  id: string;
  day: string;
  start: string;
  end: string;
  branchId: string;
  branchName: string;
  /** Saatlik izin: vardiya kişide kalır, yalnız izin saatleri boşalır. */
  partial?: boolean;
  canCover: boolean;
  /** Seçilmiş kişi, öteki seçimler yüzünden engeli çıksa da listede kalır. */
  candidates: (ShiftAlternative & { leavePending: boolean })[];
}
export interface LeaveGap {
  day: string;
  start: string;
  end: string;
  required: number;
  before: number;
  after: number;
  branchId: string;
  branchName: string;
}
export interface LeaveImpact {
  shiftCount: number;
  shifts: FreedShift[];
  /** Seçilen kişilerle birlikte hâlâ eksik kalan saatler. */
  gaps: LeaveGap[];
  /** Seçimlerin uyarılarının özeti; onayla geri gönderilir. */
  warningKey?: string | null;
}
/** Seçimler sunucuda birlikte hesaplanır; yenisi gelene kadar önceki yanıt durur. */
export function useLeaveImpact(id: string, enabled: boolean, picks: Record<string, string>) {
  const { api, accountId } = useSession();
  const cover = Object.entries(picks).filter(([, who]) => who).map((p) => p.join(':')).sort().join(',');
  return useQuery({
    queryKey: ['leave-impact', accountId, id, cover],
    queryFn: () => api.get<LeaveImpact>(`/leaves/${id}/impact${cover ? `?cover=${cover}` : ''}`),
    enabled: !!accountId && enabled,
    placeholderData: keepPreviousData,
  });
}

/** İzin ve bakiye değişince yenilenecek sorgular. */
export const LEAVE_KEYS = [
  'leaves',
  'leaves-mine',
  'leave-impact',
  'leave-balances',
  'leave-preview',
  'weekly-offs',
  'shifts',
  'timesheet',
  'approvals',
  'members',
  'notifications',
  'notifications-count',
];

/** Atama vardiyayla çakışınca dönen 409 gövdesi. */
export function leaveShiftConflict(err: unknown): LeaveShiftConflict | null {
  if (err instanceof ApiError && err.code === 'LEAVE_SHIFT_CONFLICT' && err.details && typeof err.details === 'object') return err.details as LeaveShiftConflict;
  return null;
}

const numFmt = { format: (n: number) => numberFormat({ maximumFractionDigits: 2 }).format(n) };
/** 1.5 → "1,5". */
export const fmtNum = (n: number) => numFmt.format(n);
/** 1.5 → "1,5 gün"; boş değer "–". */
export const fmtDays = (n: number | null | undefined) => (n === null || n === undefined ? '–' : translate('{n} gün', { n: fmtNum(n) }));
/** 450 → "7,5 sa". */
export const fmtHours = (minutes: number) => translate('{n} sa', { n: fmtNum(Math.round((minutes / 60) * 100) / 100) });

/** İznin süresi: saatlik izinde saatler, diğerinde iş günü (eski kayıtta takvim günü). */
export function leaveLength(l: Pick<Leave, 'days' | 'workDays' | 'startTime' | 'endTime'>): string {
  if (l.startTime && l.endTime) return `${l.startTime}–${l.endTime}`;
  if (l.workDays !== null && l.workDays !== undefined) return l.workDays === l.days ? translate('{n} gün', { n: fmtNum(l.workDays) }) : translate('{n} iş günü ({days} takvim günü)', { n: fmtNum(l.workDays), days: l.days });
  return translate('{days} gün', { days: l.days });
}

export const paidLabel = (paid: boolean | null | undefined) => (paid === null || paid === undefined ? '' : paid ? translate('Ücretli') : translate('Ücretsiz'));

export const OFF_REASON_LABEL: Record<OffReason, string> = { REST: tx('Hafta tatili'), WEEKLY_OFF: tx('Hafta tatili (işaretli)'), HOLIDAY: tx('Resmi tatil') };

export const ADJUSTMENT_KIND_LABEL: Record<'OPENING' | 'CORRECTION' | 'PAID_OUT', string> = {
  OPENING: tx('Açılış bakiyesi'),
  CORRECTION: tx('Düzeltme'),
  PAID_OUT: tx('Ücreti ödenen gün'),
};

const WEEKDAY_LONG = ['', tx('Pazartesi'), tx('Salı'), tx('Çarşamba'), tx('Perşembe'), tx('Cuma'), tx('Cumartesi'), tx('Pazar')];
export const weekdayName = (isoWeekday: number) => (WEEKDAY_LONG[isoWeekday] ? translate(WEEKDAY_LONG[isoWeekday]) : '');

/** "Haftada 6 gün · günde 7,5 sa · hafta tatili ücretli". */
export function conditionText(c: Pick<WorkConditionValue, 'weeklyDays' | 'dailyMinutes' | 'paidWeeklyOff'>): string {
  return translate('Haftada {weeklyDays} gün · günde {fmtHours} · hafta tatili {deger}', { weeklyDays: c.weeklyDays, fmtHours: fmtHours(c.dailyMinutes), deger: c.paidWeeklyOff ? 'ücretli' : 'ücretsiz' });
}

/** Bakiye durumu: boş (işe giriş yok), eksi, az, yüksek ya da olağan. */
export type BalanceTone = 'unknown' | 'negative' | 'low' | 'high' | 'ok';
export function balanceTone(r: Pick<LeaveBalanceRow, 'status' | 'remaining' | 'entitled'>): BalanceTone {
  if (r.status !== 'OK' || r.remaining === null) return 'unknown';
  if (r.remaining < 0) return 'negative';
  if (r.remaining <= 2) return 'low';
  if ((r.entitled ?? 0) > 0 && r.remaining > (r.entitled ?? 0) * 1.5) return 'high';
  return 'ok';
}

export type BalanceFilter = { q: string; branchId: string; only: '' | 'negative' | 'noHire' | 'high' | 'onLeave' };
export function filterBalances(rows: LeaveBalanceRow[], f: BalanceFilter): LeaveBalanceRow[] {
  const q = f.q.trim().toLocaleLowerCase('tr');
  return rows.filter((r) => {
    if (q && !r.personName.toLocaleLowerCase('tr').includes(q)) return false;
    if (f.branchId && !(r.branchIds.length === 0 || r.branchIds.includes(f.branchId))) return false;
    const tone = balanceTone(r);
    if (f.only === 'negative' && tone !== 'negative') return false;
    if (f.only === 'noHire' && tone !== 'unknown') return false;
    if (f.only === 'high' && tone !== 'high') return false;
    if (f.only === 'onLeave' && !r.onLeaveToday) return false;
    return true;
  });
}

const csvCell = (v: string | number | null) => {
  const s = v === null ? '' : typeof v === 'number' ? fmtNum(v) : v;
  return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
/** Ekip bakiyesini Excel'in açtığı noktalı virgüllü CSV'ye çevirir. */
export function balancesCsv(rows: LeaveBalanceRow[]): string {
  const head = [translate('Kişi'), translate('Şube'), translate('İşe giriş'), translate('Kıdem (yıl)'), translate('İzin yılı'), translate('Hak'), translate('Devreden'), translate('Düzeltme'), translate('Kullanılan'), translate('Bekleyen'), translate('Kalan'), translate('Sonraki hak')];
  const lines = rows.map((r) =>
    [
      r.personName,
      r.branchNames.join(', ') || translate('Bütün şubeler'),
      r.hiredOn ? fmtDate(r.hiredOn) : translate('Girilmemiş'),
      r.serviceYears,
      r.yearFrom && r.yearTo ? `${fmtDate(r.yearFrom)} – ${fmtDate(r.yearTo)}` : '',
      r.entitled,
      r.carriedIn,
      r.adjustments,
      r.used,
      r.pending,
      r.remaining,
      r.nextAccrual ? translate('{tarih} ({n} gün)', { tarih: fmtDate(r.nextAccrual.date), n: fmtNum(r.nextAccrual.days) }) : '',
    ]
      .map(csvCell)
      .join(';'),
  );
  return `﻿${[head.join(';'), ...lines].join('\n')}`;
}

/** Tarih kısayolları (yerel takvim). */
export type RangePreset = 'thisMonth' | 'lastMonth' | 'next30' | 'thisYear';
export const RANGE_PRESET_LABEL: Record<RangePreset, string> = { thisMonth: tx('Bu ay'), lastMonth: tx('Geçen ay'), next30: tx('Önümüzdeki 30 gün'), thisYear: tx('Bu yıl') };
export function presetRange(p: RangePreset, now = new Date()): { from: string; to: string } {
  const y = now.getFullYear();
  const m = now.getMonth();
  if (p === 'thisMonth') return { from: dayKey(new Date(y, m, 1)), to: dayKey(new Date(y, m + 1, 0)) };
  if (p === 'lastMonth') return { from: dayKey(new Date(y, m - 1, 1)), to: dayKey(new Date(y, m, 0)) };
  if (p === 'thisYear') return { from: dayKey(new Date(y, 0, 1)), to: dayKey(new Date(y, 11, 31)) };
  return { from: dayKey(now), to: dayKey(addDays(now, 30)) };
}

/** İzin formunda tarih kısayolları: yarın, gelecek hafta (pazartesi–pazar). */
export function nextWeekRange(now = new Date()): { from: string; to: string } {
  const dow = (now.getDay() + 6) % 7;
  const monday = addDays(new Date(now.getFullYear(), now.getMonth(), now.getDate()), 7 - dow);
  return { from: dayKey(monday), to: dayKey(addDays(monday, 6)) };
}

/** "Yıllık izin · Ücretli · bakiyeden düşer". */
export function typeTags(t: { paid: boolean; deductsBalance: boolean; requestable?: boolean }): string[] {
  return [t.paid ? translate('Ücretli') : translate('Ücretsiz'), ...(t.deductsBalance ? [translate('Bakiyeden düşer')] : []), ...(t.requestable === false ? [translate('Yalnız yönetici atar')] : [])];
}

export const leaveTypeOption = (t: LeaveType, settings?: LeaveSettings) => {
  const s = settings?.types.find((x) => x.type === t);
  return s ? `${translate(LEAVE_TYPE_LABEL[t])} · ${s.paid ? translate('Ücretli') : translate('Ücretsiz')}` : translate(LEAVE_TYPE_LABEL[t]);
};

/** Bakiye kartındaki kısa cümle. */
export function balanceSentence(b: Pick<PersonLeaveBalance, 'status' | 'current' | 'pendingTotal' | 'nextAccrual'>): string {
  if (b.status !== 'OK' || !b.current) return translate('İşe giriş tarihi girilmediği için yıllık izin bakiyesi hesaplanamıyor.');
  const parts = [translate('Kalan {gun}', { gun: fmtDays(b.current.remaining) })];
  if (b.pendingTotal) parts.push(translate('{gun} onay bekliyor', { gun: fmtDays(b.pendingTotal) }));
  if (b.nextAccrual) parts.push(translate('{tarih} tarihinde {gun} eklenecek', { tarih: fmtDate(b.nextAccrual.date), gun: fmtDays(b.nextAccrual.days) }));
  return parts.join(' · ');
}
