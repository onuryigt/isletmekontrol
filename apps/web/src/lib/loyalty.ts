/**
 * Sadakat (55. aşama, LOYALTY modülü): yanıt tipleri, sorgular ve ekranların
 * ortak hesapları. Para puan ve tutarlar kuruştur; damga programında bakiye
 * damga sayısıdır.
 */
import { keepPreviousData, useQuery } from '@tanstack/react-query';

import { financeQs } from './finance';
import { fmtMoney } from './format';
import type { PermissionKey } from './permissions';
import { useSession } from './session';
import { numberFormat, tx } from '../i18n';

export type ProgramType = 'STAMP' | 'POINTS' | 'DISCOUNT';
export type Frequency = 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'UNLIMITED';
export type TxKind = 'EARN' | 'REDEEM' | 'ADJUST' | 'EXPIRE';

export interface LoyaltyProgram {
  businessId: string;
  saved: boolean;
  type: ProgramType;
  typeLabel: string;
  active: boolean;
  name: string;
  stampThreshold: number;
  stampReward: string;
  earnRateBp: number;
  minSpend: number;
  discountRateBp: number;
  discountCap: number | null;
  discountFrequency: Frequency;
  discountFrequencyLabel: string;
  expiryDays: number | null;
  codeFormat: 'QR' | 'BARCODE';
  cardTitle: string | null;
  updatedByName: string | null;
  updatedAt: string | null;
  canEdit: boolean;
  smsEnabled: boolean;
}

export interface LoyaltyMember {
  id: string;
  businessId: string;
  code: string;
  name: string;
  phone: string | null;
  hasPhone: boolean;
  consentAt: string;
  partyId: string | null;
  partyName: string | null;
  balance: number;
  available: number;
  earnedTotal: number;
  redeemedTotal: number;
  visitCount: number;
  lastVisitAt: string | null;
  expiresAt: string | null;
  note: string | null;
  archivedAt: string | null;
  deleted: boolean;
  createdByName: string | null;
  createdAt: string;
}

export interface LoyaltyTx {
  id: string;
  memberId: string;
  memberName: string | null;
  kind: TxKind;
  points: number;
  amount: number | null;
  branchId: string | null;
  branchName: string | null;
  fromSale: boolean;
  verifiedBy: 'SMS' | 'CARD' | null;
  note: string | null;
  reversed: boolean;
  createdByName: string | null;
  createdAt: string;
}

export interface MemberList {
  total: number;
  items: LoyaltyMember[];
  /** Yalnız puan veren personel: en az üç harfle arar, en çok on sonuç görür. */
  searchOnly: boolean;
}

export interface MemberDetail extends LoyaltyMember {
  program: LoyaltyProgram;
  transactions: LoyaltyTx[];
}

export interface LoyaltyReport {
  from: string;
  to: string;
  programType: ProgramType | null;
  programActive: boolean;
  totalMembers: number;
  newMembers: number;
  activeMembers: number;
  visits: number;
  returningMembers: number;
  returnRate: number | null;
  earned: number;
  redeemed: number;
  redemptions: number;
  expired: number;
  discountGiven: number;
  memberSpend: number;
  outstandingBalance: number;
  daily: { day: string; visits: number; redemptions: number }[];
  topMembers: { id: string; name: string; code: string; balance: number; visits: number }[];
}

export interface PartyLoyalty {
  partyId: string;
  isCustomer: boolean;
  program: LoyaltyProgram;
  members: LoyaltyMember[];
  transactions: LoyaltyTx[];
}

export interface LoyaltyScope {
  items: { branchId: string; branchName: string; businessId: string; businessName: string; canManage: boolean }[];
  businesses: { id: string; name: string; canManage: boolean; programActive: boolean; programType: ProgramType | null; programName: string | null }[];
  smsEnabled: boolean;
}

export const LOYALTY_ALL: readonly PermissionKey[] = ['LOYALTY_MANAGE', 'LOYALTY_OPERATE'];

export const LOYALTY_PATHS = {
  members: '/panel/sadakat/uyeler',
  program: '/panel/sadakat/program',
  transactions: '/panel/sadakat/hareketler',
  report: '/panel/sadakat/rapor',
  staff: '/m/sadakat',
};

export const LOYALTY_INVALIDATE = ['loyalty-scope', 'loyalty-program', 'loyalty-members', 'loyalty-member', 'loyalty-transactions', 'loyalty-report', 'loyalty-party'];

export const PROGRAM_TYPE_LABEL: Record<ProgramType, string> = { STAMP: tx('Damga kartı'), POINTS: tx('Para puan'), DISCOUNT: tx('Yüzde indirim') };
export const PROGRAM_TYPE_TEXT: Record<ProgramType, string> = {
  STAMP: tx('Her uygun alışverişte bir damga; eşik dolunca bir ödül.'),
  POINTS: tx('Harcamanın yüzdesi kadar para puan birikir; sonraki alışverişte indirim olarak kullanılır.'),
  DISCOUNT: tx('Üye her alışverişte yüzde indirim alır; en çok tutar ve kullanım sıklığı sınırlanabilir.'),
};
export const FREQUENCY_LABEL: Record<Frequency, string> = { DAILY: tx('Günde bir'), WEEKLY: tx('Haftada bir'), MONTHLY: tx('Ayda bir'), UNLIMITED: tx('Sınırsız') };
export const TX_KIND_LABEL: Record<TxKind, string> = { EARN: tx('Kazanım'), REDEEM: tx('Kullanım'), ADJUST: tx('Düzeltme'), EXPIRE: tx('Süre dolumu') };

/** Binde on → yüzde metni: 500 → "%5", 250 → "%2,5". */
export const pctOfBp = (bp: number) => `%${numberFormat({ maximumFractionDigits: 2 }).format(bp / 100)}`;

/** "%5" / "5" / "2,5" → binde on; geçersizse null. */
export function bpOf(text: string): number | null {
  const t = text.trim().replace('%', '').replace(',', '.');
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
  const v = Math.round(Number(t) * 100);
  return v > 0 ? v : null;
}

/** Bakiyenin programa göre okunuşu: "4 damga", "12,50 TL puan". */
export function balanceLabel(type: ProgramType | null | undefined, balance: number): string {
  if (type === 'STAMP') return `${balance} damga`;
  if (type === 'POINTS') return `${fmtMoney(balance)} puan`;
  return '–';
}

/** Hareketteki puanın okunuşu (işaretli). */
export function pointsLabel(type: ProgramType | null | undefined, points: number): string {
  if (!points) return '–';
  const sign = points > 0 ? '+' : '−';
  return type === 'POINTS' ? `${sign}${fmtMoney(Math.abs(points))}` : `${sign}${Math.abs(points)}`;
}

/** Damga kartı ilerlemesi: { filled, threshold, rewards }. */
export function stampProgress(balance: number, threshold: number) {
  const t = Math.max(1, threshold);
  return { rewards: Math.floor(balance / t), filled: balance % t, threshold: t };
}

/** Yüzde indirim programında bu tutara düşen indirim (sunucuyla aynı kural). */
export function discountPreview(p: Pick<LoyaltyProgram, 'discountRateBp' | 'discountCap' | 'minSpend'>, amount: number): number {
  if (!amount || amount < p.minSpend) return 0;
  const raw = Math.floor((amount * p.discountRateBp) / 10_000);
  return p.discountCap ? Math.min(raw, p.discountCap) : raw;
}

/** Puan kazanımı önizlemesi. */
export function earnPreview(p: Pick<LoyaltyProgram, 'type' | 'earnRateBp' | 'minSpend'>, amount: number): number {
  if (!amount || amount < p.minSpend) return 0;
  if (p.type === 'STAMP') return 1;
  if (p.type === 'POINTS') return Math.floor((amount * p.earnRateBp) / 10_000);
  return 0;
}

function useLoyaltyQuery<T>(name: string, path: string, enabled = true) {
  const { api, accountId } = useSession();
  return useQuery({
    queryKey: [name, accountId, path],
    queryFn: () => api.get<T>(path),
    enabled: !!accountId && enabled,
    placeholderData: keepPreviousData,
  });
}

export const useLoyaltyScope = (enabled = true) => useLoyaltyQuery<LoyaltyScope>('loyalty-scope', '/loyalty/scope', enabled);
export const useLoyaltyProgram = (businessId: string | undefined) => useLoyaltyQuery<LoyaltyProgram>('loyalty-program', `/loyalty/program${financeQs({ businessId })}`, !!businessId);
export const useLoyaltyMembers = (f: { businessId?: string; q?: string; archived?: boolean; sort?: string; limit?: number; offset?: number }, enabled = true) =>
  useLoyaltyQuery<MemberList>('loyalty-members', `/loyalty/members${financeQs(f)}`, enabled && !!f.businessId);
export const useLoyaltyMember = (id: string | null | undefined) => useLoyaltyQuery<MemberDetail>('loyalty-member', `/loyalty/members/${id}`, !!id);
export const useLoyaltyTransactions = (f: { businessId?: string; memberId?: string; branchId?: string; kind?: string; from?: string; to?: string }, enabled = true) =>
  useLoyaltyQuery<{ total: number; from: string; to: string; items: LoyaltyTx[] }>('loyalty-transactions', `/loyalty/transactions${financeQs(f)}`, enabled && !!f.businessId);
export const useLoyaltyReport = (f: { businessId?: string; branchId?: string; from?: string; to?: string }, enabled = true) =>
  useLoyaltyQuery<LoyaltyReport>('loyalty-report', `/loyalty/report${financeQs(f)}`, enabled && !!f.businessId);
export const usePartyLoyalty = (partyId: string | undefined, enabled = true) => useLoyaltyQuery<PartyLoyalty>('loyalty-party', `/loyalty/parties/${partyId}`, enabled && !!partyId);
