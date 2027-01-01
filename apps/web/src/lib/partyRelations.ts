/**
 * Cari ilişkileri: taksitli ödeme planı, ödeme sözü, mutabakat turları ve
 * fatura itirazı. Tutarlar kuruştur. Taksit ve söz durumları sunucuda,
 * onaylı ödeme ve tahsilatlardan hesaplanır.
 */
import { tx } from '../i18n';
import { useQuery } from '@tanstack/react-query';

import type { Status } from '../components/ui';
import { readKurus } from './numberInput';
import { useAccountMutation } from './queries';
import { useSession } from './session';

export type Side = 'PAYABLE' | 'RECEIVABLE';
export type InstallmentState = 'PAID' | 'PENDING' | 'OVERDUE';
export type PromiseState = 'PENDING' | 'KEPT' | 'PARTIAL' | 'BROKEN' | 'CANCELLED';
export type LetterResponse = 'PENDING' | 'AGREED' | 'DISAGREED' | 'NO_RESPONSE';
export type DisputeStatus = 'OPEN' | 'ACCEPTED' | 'REJECTED';

export interface Installment {
  seq: number;
  dueDate: string;
  amount: number;
  paid: number;
  remaining: number;
  state: InstallmentState;
  stateLabel: string;
}

export interface PaymentPlan {
  id: string;
  partyId: string;
  side: Side;
  sideLabel: string;
  title: string;
  totalAmount: number;
  countFrom: string;
  interval: string;
  intervalLabel: string;
  invoiceIds: string[];
  note: string | null;
  status: 'ACTIVE' | 'CANCELLED';
  statusLabel: string;
  cancelReason: string | null;
  cancelledAt: string | null;
  cancelledByName: string | null;
  createdByName: string;
  createdAt: string;
  installments: Installment[];
  paidTotal: number;
  remaining: number;
  overdueAmount: number;
  overdueCount: number;
  surplus: number;
  next: { seq: number; dueDate: string; remaining: number } | null;
  completed: boolean;
}

export interface PlanCandidates {
  side: Side;
  sideLabel: string;
  balance: number;
  invoices: { id: string; documentNo: string; documentDate: string; dueDate: string | null; grandTotal: number; open: number }[];
  today: string;
}

export interface PaymentPromise {
  id: string;
  partyId: string;
  partyName: string | null;
  side: Side;
  givenOn: string;
  promiseDate: string;
  amount: number;
  promisedBy: string | null;
  note: string | null;
  collected: number;
  missing: number;
  state: PromiseState;
  stateLabel: string;
  overdue: boolean;
  cancelReason: string | null;
  cancelledAt: string | null;
  cancelledByName: string | null;
  createdByName: string;
  createdAt: string;
}

export interface RoundSummary {
  letters: number;
  sent: number;
  pending: number;
  agreed: number;
  disagreed: number;
  noResponse: number;
  answered: number;
  differenceTotal: number;
  differenceCount: number;
  balanceTotal: number;
}

export interface RoundHead {
  id: string;
  businessId: string;
  businessName: string;
  cutoffDate: string;
  title: string;
  note: string | null;
  status: 'OPEN' | 'CLOSED';
  statusLabel: string;
  closedAt: string | null;
  closedByName: string | null;
  createdByName: string;
  createdAt: string;
  /** E-postayla gönderilen mektuba PDF eklenir mi (eski sunucuda yok). */
  emailAttachPdf?: boolean;
  summary: RoundSummary;
}

export interface StatementLetter {
  id: string;
  partyId: string;
  partyName: string;
  partyEmail: string | null;
  partyTaxId: string | null;
  payable: number;
  receivable: number;
  balance: number;
  direction: 'DEBIT' | 'CREDIT' | 'ZERO';
  directionLabel: string;
  response: LetterResponse;
  responseLabel: string;
  reportedBalance: number | null;
  difference: number | null;
  responseNote: string | null;
  respondedAt: string | null;
  responseByName: string | null;
  sentAt: string | null;
  sentByName: string | null;
  /** Sistemden e-postayla gönderim (son gönderim, alıcı, sayı) ve karşı tarafın bağlantıyı açması. */
  emailedAt?: string | null;
  emailedTo?: string | null;
  emailCount?: number;
  linkOpenedAt?: string | null;
  answeredVia?: 'PANEL' | 'LINK' | null;
  reference: string;
  mail: { to: string | null; subject: string; body: string; mailto: string };
}

/** Tura toplu e-posta gönderiminin sonucu. */
export interface RoundEmailResult {
  sent: { partyName: string; to: string }[];
  skipped: { partyName: string; reason: string }[];
}

export interface RoundDetail extends RoundHead {
  letters: StatementLetter[];
  canManage: boolean;
}

export interface RoundList {
  items: RoundHead[];
  businesses: { id: string; name: string; fullScope: boolean; canCreate: boolean }[];
  today: string;
}

export interface RoundPreview {
  cutoff: string;
  items: { id: string; name: string; email: string | null; isSupplier: boolean; isCustomer: boolean; payable: number; receivable: number; balance: number; hasBalance: boolean }[];
}

export type DisputeSettlement = 'RETURN' | 'PRICE_DIFFERENCE' | 'NONE';
export interface DisputeLine {
  lineId: string;
  productName: string;
  unit: string;
  /** Boşsa yalnız tutara itiraz edilir. */
  quantity: number | null;
  amount: number;
}
export interface DisputeReason {
  code: string;
  label: string;
  needsNote: boolean;
  needsFile: boolean;
}
/** İtiraza ya da ekstre yanıtına eklenen dosya. */
export interface CaseFile {
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  uploadedById: string;
  uploadedByName: string;
  createdAt: string;
}
/** Faturanın kalanları (itirazda ve iadede kalem seçimi). */
export interface Returnable {
  invoiceId: string;
  remainingTotal: number;
  lines: { lineId: string; productName: string; unit: string; remainingQuantity: number; remainingTotal: number }[];
}
export interface InvoiceDisputes {
  items: InvoiceDispute[];
  open: InvoiceDispute | null;
  canDispute: boolean;
  canResolve: boolean;
  /** Yoksa sunucu eskidir: yalnız tutar ve gerekçe. */
  acceptsLines?: boolean;
  reasons?: DisputeReason[];
}

export interface InvoiceDispute {
  id: string;
  invoiceId: string;
  partyId: string | null;
  partyName: string | null;
  branchId: string;
  raisedBy: 'US' | 'PARTY';
  raisedByLabel: string;
  reason: string;
  amount: number;
  status: DisputeStatus;
  statusLabel: string;
  resolutionNote: string | null;
  resolvedAt: string | null;
  resolvedByName: string | null;
  createdByName: string;
  createdAt: string;
  followUp: string | null;
  invoice: { documentNo: string; documentDate: string; kind: string; kindLabel: string; grandTotal: number; status: string } | null;
  /** Kalem seçerek itiraz (docs/sozlesme/merkez-faturasina-itiraz.md); eski sunucu göndermez. */
  reasonCode?: string | null;
  reasonLabel?: string | null;
  lines?: DisputeLine[];
  /** Karşı taraf kendi şubemiz: faturayı kesen taraf sonuçlandırır. */
  internal?: boolean;
  counterInvoiceId?: string | null;
  settlement?: DisputeSettlement | null;
  settlementLabel?: string | null;
  acceptedAmount?: number | null;
  settlementInvoiceId?: string | null;
  counterSettlementInvoiceId?: string | null;
  evidenceMissing?: boolean;
  files?: CaseFile[];
  messages?: { id: string; side: 'RAISER' | 'ISSUER'; body: string; byName: string; createdAt: string }[];
  canResolve?: boolean;
  canReply?: boolean;
  /** u-muhasebe B15: tedarikçiye e-posta ve bağlantıdan gelen cevap. */
  emailedAt?: string | null;
  emailedTo?: string | null;
  emailCount?: number;
  linkOpenedAt?: string | null;
  partyReply?: 'ACCEPTED' | 'REJECTED' | null;
  partyReplyNote?: string | null;
  partyReplyName?: string | null;
  partyRepliedAt?: string | null;
}

export const INSTALLMENT_BADGE: Record<InstallmentState, Status> = { PAID: 'ahead', PENDING: 'info', OVERDUE: 'critical' };
export const PROMISE_BADGE: Record<PromiseState, Status> = { PENDING: 'info', KEPT: 'ahead', PARTIAL: 'behind', BROKEN: 'critical', CANCELLED: 'locked' };
export const LETTER_BADGE: Record<LetterResponse, Status> = { PENDING: 'info', AGREED: 'ahead', DISAGREED: 'critical', NO_RESPONSE: 'behind' };
export const DISPUTE_STATUS_LABEL: Record<DisputeStatus, string> = { OPEN: tx('Açık|itiraz'), ACCEPTED: tx('Çözüldü (kabul edildi)'), REJECTED: tx('Reddedildi') };
export const DISPUTE_BADGE: Record<DisputeStatus, Status> = { OPEN: 'behind', ACCEPTED: 'ahead', REJECTED: 'locked' };

/** Bu verileri değiştiren her işlemden sonra yenilenen sorgular. */
export const RELATIONS_INVALIDATE = ['rel-plans', 'rel-candidates', 'rel-promises', 'rel-promise-list', 'rel-rounds', 'rel-round', 'rel-round-preview', 'rel-disputes', 'rel-invoice-disputes', 'rel-dispute-list', 'rel-returnable'];

function useRelQuery<T>(name: string, path: string, enabled = true) {
  const { api, accountId } = useSession();
  return useQuery({ queryKey: [name, accountId, path], queryFn: () => api.get<T>(path), enabled: !!accountId && enabled });
}

export const usePartyPlans = (partyId: string) => useRelQuery<{ items: PaymentPlan[]; canManage: boolean; today: string }>('rel-plans', `/finance/parties/${partyId}/payment-plans`);
export const usePlanCandidates = (partyId: string, side: Side, enabled: boolean) =>
  useRelQuery<PlanCandidates>('rel-candidates', `/finance/parties/${partyId}/payment-plans/candidates?side=${side}`, enabled);
export const usePartyPromises = (partyId: string) => useRelQuery<{ items: PaymentPromise[]; canManage: boolean; today: string }>('rel-promises', `/finance/parties/${partyId}/payment-promises`);
export const usePromiseList = (state: 'OVERDUE' | 'OPEN' | 'ALL') =>
  useRelQuery<{ items: PaymentPromise[]; totals: { count: number; missing: number }; today: string }>('rel-promise-list', `/finance/payment-promises?state=${state}`);
export const useRounds = () => useRelQuery<RoundList>('rel-rounds', '/finance/statement-rounds');
export const useRound = (id: string | null) => useRelQuery<RoundDetail>('rel-round', `/finance/statement-rounds/${id}`, !!id);
export const useRoundPreview = (businessId: string, cutoff: string, enabled: boolean) =>
  useRelQuery<RoundPreview>('rel-round-preview', `/finance/statement-rounds/preview?businessId=${businessId}&cutoffDate=${cutoff}`, enabled && !!businessId && !!cutoff);
export const usePartyDisputes = (partyId: string) => useRelQuery<{ items: InvoiceDispute[]; open: number; openAmount: number }>('rel-disputes', `/finance/parties/${partyId}/invoice-disputes`);
export const useInvoiceDisputes = (invoiceId: string) => useRelQuery<InvoiceDisputes>('rel-invoice-disputes', `/finance/invoices/${invoiceId}/disputes`, !!invoiceId);
export const useReturnable = (invoiceId: string, enabled: boolean) => useRelQuery<Returnable>('rel-returnable', `/finance/invoices/${invoiceId}/returnable`, !!invoiceId && enabled);
export const useDisputeList = (status: DisputeStatus | 'ALL') =>
  useRelQuery<{ items: InvoiceDispute[]; totals: { count: number; amount: number } }>('rel-dispute-list', `/finance/invoice-disputes?status=${status}`);

/** Ortak yazma kancası: her başarıdan sonra ilişkili sorgular ve cari bakiyeleri yenilenir. */
export function useRelMutation<TVars, TRes = unknown>(fn: (api: ReturnType<typeof useSession>['api'], vars: TVars) => Promise<TRes>) {
  return useAccountMutation<TVars, TRes>(fn, [...RELATIONS_INVALIDATE, 'ledger-party', 'ledger-late-payers']);
}

// ---------------------------------------------------------------------------
// Formun anlık hesapları (sunucudaki kuralların aynısı; kaydedilen her zaman sunucununki)
// ---------------------------------------------------------------------------

export function addMonths(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number);
  const total = y * 12 + (m - 1) + n;
  const ty = Math.floor(total / 12);
  const tm = total % 12;
  const last = new Date(Date.UTC(ty, tm + 1, 0)).getUTCDate();
  return `${String(ty).padStart(4, '0')}-${String(tm + 1).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}

export function addDays(day: string, n: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
}

/** Eşit dağıtım; kuruş artığı son taksite. Geçersiz girdide boş liste. */
export function splitInstallments(total: number, count: number, firstDue: string, interval: 'WEEK' | 'MONTH'): { dueDate: string; amount: number }[] {
  if (!Number.isInteger(total) || total <= 0 || !Number.isInteger(count) || count < 1 || count > 120 || count > total || !/^\d{4}-\d{2}-\d{2}$/.test(firstDue)) return [];
  const base = Math.floor(total / count);
  return Array.from({ length: count }, (_, i) => ({
    dueDate: interval === 'WEEK' ? addDays(firstDue, 7 * i) : addMonths(firstDue, i),
    amount: i === count - 1 ? total - base * (count - 1) : base,
  }));
}

/** Kuruş → "1234,56" (form alanı için). */
export function kurusInput(kurus: number): string {
  const whole = Math.trunc(Math.abs(kurus) / 100);
  const rest = Math.abs(kurus) % 100;
  return `${kurus < 0 ? '-' : ''}${whole}${rest ? `,${String(rest).padStart(2, '0')}` : ''}`;
}

/** "1.234,56" ya da "1234.56" → kuruş; geçersizse null. */
export function parseKurus(text: string): number | null {
  return readKurus(text);
}
