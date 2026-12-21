/**
 * Prim paylaşımı (kapanış turu, k-egitim): bir prim havuzunu ekibe kurala
 * göre dağıtır ve personel ödemelerine hak ediş olarak aktarır.
 */
import { useAccountMutation, useAccountQuery } from './queries';

export const BONUS_SHARE_PATH = '/panel/prim-paylasimi';
export const BONUS_SHARE_KEYS = ['bonus-shares', 'staff-payments'];

export type ShareMethod = 'EQUAL' | 'HOURS' | 'ROLE' | 'HOURS_ROLE' | 'MANUAL';
export type HoursSource = 'ATTENDANCE' | 'SHIFTS';

export const SHARE_METHOD_LABEL: Record<ShareMethod, string> = {
  EQUAL: 'Eşit',
  HOURS: 'Çalışılan saate göre',
  ROLE: 'Rol katsayısına göre',
  HOURS_ROLE: 'Saat × rol katsayısı',
  MANUAL: 'Elle yüzde',
};
export const SHARE_METHOD_HELP: Record<ShareMethod, string> = {
  EQUAL: 'Paya giren herkes aynı tutarı alır.',
  HOURS: 'Dönemde çalışılan süreyle orantılı; molalar düşülür.',
  ROLE: 'Her rolün katsayısıyla orantılı (ör. şef 1,5, garson 1).',
  HOURS_ROLE: 'Çalışılan süre rol katsayısıyla çarpılır.',
  MANUAL: 'Her kişiye elle yüzde verin; toplam 100 olmalı.',
};
export const HOURS_SOURCE_LABEL: Record<HoursSource, string> = { ATTENDANCE: 'Giriş-çıkış kayıtları', SHIFTS: 'Planlanan vardiyalar' };

export interface BonusShareRow {
  id: string;
  name: string;
  branchName: string | null;
  periodStart: string;
  periodEnd: string;
  poolAmount: number;
  method: ShareMethod;
  methodLabel: string;
  status: 'DRAFT' | 'FINAL';
  people: number;
  distributed: number;
  finalizedAt: string | null;
}

export interface BonusShareLine {
  membershipId: string;
  personName: string;
  roleId: string | null;
  roleName: string;
  minutes: number;
  weight: number;
  manualPercent: number | null;
  excluded: boolean;
  amount: number;
  share: number;
  skippedReason: string | null;
}

export interface BonusShareDetail {
  id: string;
  businessId: string;
  businessName: string | null;
  branchId: string | null;
  branchName: string | null;
  name: string;
  periodStart: string;
  periodEnd: string;
  poolAmount: number;
  sourcePlanId: string | null;
  sourcePlanName: string | null;
  method: ShareMethod;
  methodLabel: string;
  hoursSource: HoursSource;
  hoursSourceLabel: string;
  minMinutes: number;
  roleWeights: Record<string, number>;
  roleIds: string[];
  status: 'DRAFT' | 'FINAL';
  note: string | null;
  calculatedAt: string | null;
  finalizedAt: string | null;
  finalizedByName: string | null;
  createdByName: string;
  totals: { people: number; distributed: number; minutes: number; percentTotal: number | null };
  warnings: string[];
  lines: BonusShareLine[];
}

export interface PlanPool {
  planId: string;
  planName: string;
  periodStart: string;
  periodEnd: string;
  label: string;
  ended: boolean;
  amount: number;
  members: number;
}

export const useBonusShares = () => useAccountQuery<BonusShareRow[]>('bonus-shares', '/bonus/shares');
export const useBonusShare = (id: string | null) => useAccountQuery<BonusShareDetail>('bonus-shares', `/bonus/shares/${id}`, !!id, [id]);
export const useBonusShareMutation = <TVars, TRes = unknown>(fn: Parameters<typeof useAccountMutation<TVars, TRes>>[0]) => useAccountMutation<TVars, TRes>(fn, BONUS_SHARE_KEYS);

/** Kuruş → "1.234,56 ₺". */
export const tl = (kurus: number) => (kurus / 100).toLocaleString('tr-TR', { style: 'currency', currency: 'TRY' });
/** "1.234,56" gibi girişi kuruşa çevirir; geçersizse null. */
export function kurusFromInput(v: string): number | null {
  const t = v.trim().replace(/\s|₺/g, '').replace(/\./g, '').replace(',', '.');
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
  return Math.round(Number(t) * 100);
}
export const hoursOf = (minutes: number) => `${(Math.round((minutes / 60) * 10) / 10).toLocaleString('tr-TR')} sa`;
