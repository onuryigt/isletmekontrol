/**
 * Prim paylaşımı (kapanış turu, k-egitim): bir prim havuzunu ekibe kurala
 * göre dağıtır ve personel ödemelerine hak ediş olarak aktarır.
 */
import { useAccountMutation, useAccountQuery } from './queries';
import { numberFormat, t, tx } from '../i18n';

export const BONUS_SHARE_PATH = '/panel/prim-paylasimi';
export const BONUS_SHARE_KEYS = ['bonus-shares', 'staff-payments'];

export type ShareMethod = 'EQUAL' | 'HOURS' | 'ROLE' | 'HOURS_ROLE' | 'MANUAL';
export type HoursSource = 'ATTENDANCE' | 'SHIFTS';

export const SHARE_METHOD_LABEL: Record<ShareMethod, string> = {
  EQUAL: tx('Eşit'),
  HOURS: tx('Çalışılan saate göre'),
  ROLE: tx('Rol katsayısına göre'),
  HOURS_ROLE: tx('Saat × rol katsayısı'),
  MANUAL: tx('Elle yüzde'),
};
export const SHARE_METHOD_HELP: Record<ShareMethod, string> = {
  EQUAL: tx('Paya giren herkes aynı tutarı alır.'),
  HOURS: tx('Dönemde çalışılan süreyle orantılı; molalar düşülür.'),
  ROLE: tx('Her rolün katsayısıyla orantılı (ör. şef 1,5, garson 1).'),
  HOURS_ROLE: tx('Çalışılan süre rol katsayısıyla çarpılır.'),
  MANUAL: tx('Her kişiye elle yüzde verin; toplam 100 olmalı.'),
};
export const HOURS_SOURCE_LABEL: Record<HoursSource, string> = { ATTENDANCE: tx('Giriş-çıkış kayıtları'), SHIFTS: tx('Planlanan vardiyalar') };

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
  /** Havuz tahsil edilen bahşişten geliyor (eski sunucu göndermez). */
  tipPool?: boolean;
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
  tipPool?: boolean;
  /** Yalnız bahşiş havuzunda; `difference` 0 değilse tahsilat sonradan değişmiştir. */
  tips?: { collected: number; difference: number; cashPayout: number; ended: boolean; days: TipDay[] } | null;
}

export interface TipDay {
  branchId: string;
  businessDate: string;
  amount: number;
}

/** Seçilen şube ve dönemde tahsil edilen net bahşiş (docs/sozlesme/bahsis-havuzu.md). */
export interface TipPool {
  amount: number;
  cashPayout: number;
  ended: boolean;
  rule: 'TAKER' | 'WAITER' | 'POOL';
  ruleLabel: string;
  days: TipDay[];
  /** Başka havuzun ayırdığı günler; doluysa bu dönem kaydedilemez. */
  taken: { branchId: string; branchName: string; from: string; to: string; shareId: string | null; shareName: string | null }[];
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
export const useTipPool = (q: { businessId: string; branchId: string; from: string; to: string }, enabled: boolean) => {
  const p = new URLSearchParams({ businessId: q.businessId, ...(q.branchId ? { branchId: q.branchId } : {}), periodStart: q.from, periodEnd: q.to });
  return useAccountQuery<TipPool>('bonus-shares', `/bonus/shares/tip-pool?${p}`, enabled && !!q.businessId && !!q.from && !!q.to && q.from <= q.to, ['tip-pool', q.businessId, q.branchId, q.from, q.to]);
};
export const useBonusShareMutation = <TVars, TRes = unknown>(fn: Parameters<typeof useAccountMutation<TVars, TRes>>[0]) => useAccountMutation<TVars, TRes>(fn, BONUS_SHARE_KEYS);

/** Kuruş → "1.234,56 ₺". */
export const tl = (kurus: number) => numberFormat({ style: 'currency', currency: 'TRY' }).format(kurus / 100);
/** Tutar alanının değeri: etkin dilin yazımıyla ("12.500,00", "12,500.00"). */
export const amountInput = (kurus: number) => numberFormat({ minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(kurus / 100);

/**
 * Etkin dilin yazımıyla girilen tutarı ("1.234,56", "1,234.56", "1 234,56")
 * kuruşa çevirir; geçersizse null. Arap-Hint rakamları da okunur.
 */
export function kurusFromInput(v: string): number | null {
  const parts = numberFormat().formatToParts(12345.6);
  const group = parts.find((p) => p.type === 'group')?.value ?? '.';
  const decimal = parts.find((p) => p.type === 'decimal')?.value ?? ',';
  let s = v.trim()
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06f0-\u06f9]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[\s\u00a0\u202f₺\u066c]/g, '');
  if (group.trim() && group !== '\u066c') s = s.split(group).join('');
  s = s.replace(decimal, '.').replace('\u066b', '.');
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  return Math.round(Number(s) * 100);
}
export const hoursOf = (minutes: number) => t('{n} sa', { n: numberFormat().format(Math.round((minutes / 60) * 10) / 10) });
