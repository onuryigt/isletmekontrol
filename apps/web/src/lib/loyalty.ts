/**
 * Sadakat (55. aşama, LOYALTY modülü): yanıt tipleri, sorgular ve ekranların
 * ortak hesapları. Para puan ve tutarlar kuruştur; damga programında bakiye
 * damga sayısıdır.
 */
import { keepPreviousData, useQuery } from '@tanstack/react-query';

import { financeQs } from './finance';
import { fmtMoney } from './format';
import { GIFT_KIND, type GiftKind } from './giftCards';
import type { PermissionKey } from './permissions';
import { useSession } from './session';
import { numberFormat, t as translate, tx, signMark, withSign } from '../i18n';

export type ProgramType = 'STAMP' | 'POINTS' | 'DISCOUNT';
export type Frequency = 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'UNLIMITED';
export type TxKind = 'EARN' | 'REDEEM' | 'ADJUST' | 'EXPIRE';
export type TxSource = 'SALE' | 'MANUAL' | 'GIFT' | 'GIFT_RETURN' | 'TRANSFER' | 'BIRTHDAY' | 'REFUND' | 'EXPIRY';

/** Kategori alt kategorilerini de kapsar. `all: false` ve boş listeler: seçilenlerin hepsi silinmiş. */
export interface LoyaltyScopeSide {
  all: boolean;
  items: { id: string; name: string }[];
  categories: { id: string; name: string }[];
}

export interface LoyaltyProgram {
  /** Yoksa sunucu ürün seçimini bilmiyordur. PRODUCT: ürün puanı listeleri geçerli. */
  products?: { mode: 'ALL' | 'SELECTED' | 'PRODUCT'; earn: LoyaltyScopeSide; reward: LoyaltyScopeSide };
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
  /** Şimdiki telefonun SMS koduyla doğrulandığı an; eski sunucuda yok. */
  phoneVerifiedAt?: string | null;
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

/** Üyenin ayrılmış bir şubedeki bakiyesi. */
export interface BranchBalance {
  branchId: string;
  branchName: string;
  programName: string;
  balance: number;
}

/** Üyenin kademesi; `next` boşsa en üst kademededir. */
export interface MemberTier {
  name: string;
  rateBp: number;
  spend: number;
  resetMonths: number | null;
  next: { name: string; threshold: number; left: number } | null;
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
  /** Eski sunucuda bu dört alan yoktur. */
  source?: TxSource;
  ticketId?: string | null;
  ticketNumber?: number | null;
  items?: { name: string; quantity: number; total: number }[];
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
  /** Sunucu telefon doğrulamasını bilir ve listeyi buna göre süzer. */
  phoneVerification?: boolean;
}

export interface MemberDetail extends LoyaltyMember {
  program: LoyaltyProgram;
  transactions: LoyaltyTx[];
  /** Kademe yok ya da kapalıysa boş; eski sunucuda alan yoktur. */
  tier?: MemberTier | null;
  branchBalances?: BranchBalance[];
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
  /** Eski sunucuda yok: lira sayılır. */
  currency?: string;
  partyId: string;
  isCustomer: boolean;
  program: LoyaltyProgram;
  members: LoyaltyMember[];
  transactions: LoyaltyTx[];
}

export interface LoyaltyScope {
  items: { branchId: string; branchName: string; businessId: string; businessName: string; canManage: boolean; ownProgram?: { name: string; active: boolean } | null }[];
  businesses: { id: string; name: string; canManage: boolean; programActive: boolean; programType: ProgramType | null; programName: string | null; /** Eski sunucuda yok: lira sayılır. */ currency?: string }[];
  smsEnabled: boolean;
  /** Üye raporu, üye serisi ve hareket kaynağı süzgeci; eski sunucuda yok. */
  memberReport?: boolean;
  /** Gelmeyi bırakan üyeler listesi; eski sunucuda yok. */
  lostMembers?: boolean;
  /** Paket ve hediye kartı hareketleri; eski sunucuda yok. */
  memberActivity?: boolean;
  /** Hareketlerde üye adıyla arama; eski sunucuda yok. */
  movementSearch?: boolean;
  /** Harcamaya göre kademe; eski sunucuda yok. */
  tiers?: boolean;
  /** Şubenin kendi programı; eski sunucuda yok. */
  branchPrograms?: boolean;
}

export type MemberReportSort = 'spend' | 'visits' | 'average' | 'earned' | 'redeemed' | 'lastVisit' | 'away' | 'monthly' | 'name';
export type MemberReportList = 'all' | 'once' | 'lost';
export type MemberSeriesSize = 'day' | 'week' | 'month';

export interface MemberReportRow {
  id: string;
  name: string;
  code: string;
  phone: string | null;
  visits: number;
  receipts: number;
  manualVisits: number;
  spend: number;
  refunds: number;
  average: number;
  manualSpend: number;
  earned: number;
  redeemed: number;
  adjusted: number;
  expired: number;
  balance: number;
  lifetimeVisits: number;
  lastVisitAt: string | null;
  /** Yalnız gelmeyi bırakanlarda. */
  usualGapDays?: number;
  awayDays?: number;
  monthlySpend?: number;
}

interface SalesPart { net: number; receipts: number }

export interface MemberReport {
  from: string;
  to: string;
  currency: string;
  list: MemberReportList;
  total: number;
  counts: { all: number; once: number; lost?: number };
  /** `net`, `receipts` ve `others` yalnız satışları görebilene gelir. */
  sales: { members: SalesPart; others?: SalesPart; net?: number; receipts?: number };
  totals: { visits: number; spend: number; manualSpend: number; earned: number; redeemed: number; adjusted: number; expired: number; monthlySpend?: number };
  items: MemberReportRow[];
}

interface SeriesTotals { visits: number; spend: number; manualSpend: number; earned: number; redeemed: number }

export interface MemberSeriesData {
  size: MemberSeriesSize;
  from: string;
  to: string;
  currency: string;
  points: (SeriesTotals & { key: string; from: string; to: string })[];
  totals: SeriesTotals;
}

export const LOYALTY_ALL: readonly PermissionKey[] = ['LOYALTY_MANAGE', 'LOYALTY_OPERATE'];

export const LOYALTY_PATHS = {
  members: '/panel/sadakat/uyeler',
  program: '/panel/sadakat/program',
  transactions: '/panel/sadakat/hareketler',
  report: '/panel/sadakat/rapor',
  /** Müşteri uygulaması; bölümü `?sekme=` açar. */
  app: '/panel/sadakat/mobil-uygulama',
  /** Modülü kapalı hesaba tanıtım. */
  intro: '/panel/sadakat/tanitim',
  staff: '/m/sadakat',
};

export const LOYALTY_INVALIDATE = ['loyalty-scope', 'loyalty-program', 'loyalty-members', 'loyalty-member', 'loyalty-transactions', 'loyalty-report', 'loyalty-party', 'loyalty-tiers', 'loyalty-branches'];

export const PROGRAM_TYPE_LABEL: Record<ProgramType, string> = { STAMP: tx('Damga kartı'), POINTS: tx('Para puan'), DISCOUNT: tx('Yüzde indirim') };
export const PROGRAM_TYPE_TEXT: Record<ProgramType, string> = {
  STAMP: tx('Her uygun alışverişte bir damga; eşik dolunca bir ödül.'),
  POINTS: tx('Harcamanın yüzdesi kadar para puan birikir; sonraki alışverişte indirim olarak kullanılır.'),
  DISCOUNT: tx('Üye her alışverişte yüzde indirim alır; en çok tutar ve kullanım sıklığı sınırlanabilir.'),
};
export const FREQUENCY_LABEL: Record<Frequency, string> = { DAILY: tx('Günde bir'), WEEKLY: tx('Haftada bir'), MONTHLY: tx('Ayda bir'), UNLIMITED: tx('Sınırsız') };
export const TX_KIND_LABEL: Record<TxKind, string> = { EARN: tx('Kazanım'), REDEEM: tx('Kullanım'), ADJUST: tx('Düzeltme'), EXPIRE: tx('Süre dolumu') };
export const SOURCE_LABEL: Record<TxSource, string> = {
  SALE: tx('Satış'),
  MANUAL: tx('Elle'),
  GIFT: tx('Hediye'),
  GIFT_RETURN: tx('Hediye iadesi'),
  TRANSFER: tx('Üyeler arası puan'),
  BIRTHDAY: tx('Doğum günü'),
  REFUND: tx('İade'),
  EXPIRY: tx('Süre dolumu'),
};

export type ActivityType = 'PACKAGE_SALE' | 'PACKAGE_USE' | `CARD_${GiftKind}`;
export const ACTIVITY_LABEL: Record<ActivityType, string> = {
  PACKAGE_SALE: tx('Paket satışı'),
  PACKAGE_USE: tx('Paket kullanımı'),
  CARD_LOAD: GIFT_KIND.LOAD,
  CARD_LOAD_BACK: GIFT_KIND.LOAD_BACK,
  CARD_GRANT: GIFT_KIND.GRANT,
  CARD_SPEND: GIFT_KIND.SPEND,
  CARD_RETURN: GIFT_KIND.RETURN,
  CARD_RESET: GIFT_KIND.RESET,
};
export interface MemberActivity {
  id: string;
  type: ActivityType;
  at: string;
  memberId: string;
  memberName: string;
  /** Paketin adı ya da kartın son dört hanesi. */
  name: string;
  product: string | null;
  quantity: number | null;
  amount: number | null;
  balanceAfter: number | null;
  ticketId: string | null;
  ticketNumber: number | null;
  branchId: string | null;
  branchName: string | null;
  byName: string | null;
  note: string | null;
  reversed: boolean;
}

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
export function balanceLabel(type: ProgramType | null | undefined, balance: number, currency?: string): string {
  if (type === 'STAMP') return translate('{n} damga', { n: numberFormat().format(balance) });
  if (type === 'POINTS') return translate('{puan} puan', { puan: fmtMoney(balance, currency) });
  return '–';
}

/** Hareketin türü, kaynağı ve nasıl doğrulandığı. */
export function kindText(t: LoyaltyTx) {
  const source = t.source ? ` · ${translate(SOURCE_LABEL[t.source])}${t.ticketNumber ? ` #${t.ticketNumber}` : ''}` : t.fromSale ? translate(' (satıştan)') : '';
  const verified = t.verifiedBy ? ` · ${t.verifiedBy === 'SMS' ? translate('SMS kodu') : translate('Kart kodu')}` : '';
  return `${translate(TX_KIND_LABEL[t.kind])}${source}${verified}`;
}

/** Hareketteki puanın okunuşu (işaretli). */
export function pointsLabel(type: ProgramType | null | undefined, points: number, currency?: string): string {
  if (!points) return '–';
  const sign = points > 0 ? '+' : '−';
  return type === 'POINTS' ? withSign(sign, fmtMoney(Math.abs(points), currency)) : `${signMark(sign)}${Math.abs(points)}`;
}

/** Rapor tablosunda puan miktarı: para puanda tutar, damgada adet. */
export const pointsText = (type: ProgramType | null | undefined, points: number, currency?: string | null) =>
  type === 'POINTS' ? fmtMoney(points, currency) : numberFormat().format(points);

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

export function useLoyaltyQuery<T>(name: string, path: string, enabled = true) {
  const { api, accountId } = useSession();
  return useQuery({
    queryKey: [name, accountId, path],
    queryFn: () => api.get<T>(path),
    enabled: !!accountId && enabled,
    placeholderData: keepPreviousData,
  });
}

export const useLoyaltyScope = (enabled = true, app = false) => useLoyaltyQuery<LoyaltyScope>('loyalty-scope', `/loyalty/scope${app ? '?app=true' : ''}`, enabled);
export const useLoyaltyProgram = (businessId: string | undefined) => useLoyaltyQuery<LoyaltyProgram>('loyalty-program', `/loyalty/program${financeQs({ businessId })}`, !!businessId);
export const useLoyaltyMembers = (f: { businessId?: string; q?: string; archived?: boolean; phoneVerified?: string; sort?: string; limit?: number; offset?: number; branchId?: string }, enabled = true) =>
  useLoyaltyQuery<MemberList>('loyalty-members', `/loyalty/members${financeQs(f)}`, enabled && !!f.businessId);
export const useLoyaltyMember = (id: string | null | undefined) => useLoyaltyQuery<MemberDetail>('loyalty-member', `/loyalty/members/${id}`, !!id);
export const useLoyaltyTransactions = (f: { businessId?: string; memberId?: string; q?: string; branchId?: string; kind?: string; source?: string; from?: string; to?: string; limit?: number }, enabled = true) =>
  useLoyaltyQuery<{ total: number; from: string; to: string; items: LoyaltyTx[] }>('loyalty-transactions', `/loyalty/transactions${financeQs(f)}`, enabled && !!f.businessId);
export const useMemberActivity = (f: { businessId?: string; memberId?: string; q?: string; branchId?: string; type?: string; from?: string; to?: string; limit?: number; offset?: number }, enabled = true) =>
  useLoyaltyQuery<{ total: number; from: string; to: string; /** Kart hareketlerini görebiliyor mu. */ cards: boolean; items: MemberActivity[] }>('loyalty-transactions', `/loyalty/activity${financeQs(f)}`, enabled && !!f.businessId);
export const useLoyaltyReport = (f: { businessId?: string; branchId?: string; from?: string; to?: string }, enabled = true) =>
  useLoyaltyQuery<LoyaltyReport>('loyalty-report', `/loyalty/report${financeQs(f)}`, enabled && !!f.businessId);
export const useMemberReport = (f: { businessId?: string; branchId?: string; from?: string; to?: string; list?: string; sort?: MemberReportSort; dir?: string; q?: string; limit?: number; offset?: number }, enabled = true) =>
  useLoyaltyQuery<MemberReport>('loyalty-report', `/loyalty/member-report${financeQs(f)}`, enabled && !!f.businessId);
export const useMemberSeries = (memberId: string, f: { size: MemberSeriesSize; branchId?: string; from?: string; to?: string }) =>
  useLoyaltyQuery<MemberSeriesData>('loyalty-report', `/loyalty/members/${memberId}/series${financeQs(f)}`);
export const usePartyLoyalty = (partyId: string | undefined, enabled = true) => useLoyaltyQuery<PartyLoyalty>('loyalty-party', `/loyalty/parties/${partyId}`, enabled && !!partyId);
