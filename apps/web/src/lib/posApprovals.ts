/**
 * POS-4b — panel: onay geçmişi (yerinde PIN kararları; uzaktan talepler
 * POS-10), şube başına onay kuralları ve "son 30 günde kaç işlem onaya
 * düşerdi" önizlemesi. Tutarlar kuruş.
 */
import { useInfiniteQuery, useQueries } from '@tanstack/react-query';

import type { PosStaffRow } from './pos';
import { financeQs } from './finance';
import type { ApprovalActionKey } from './posOps';
import { useSession } from './session';
import { numberFormat, t, tx } from '../i18n';

// ---- Onay geçmişi ----

export type ApprovalStatus = 'APPROVED' | 'PIN_FAILED';
export type ApprovalDayKind = 'VOID' | 'WASTE' | 'TREAT';

export interface ApprovalSnapshotLine {
  lineId: string;
  parentLineId: string | null;
  name: string;
  quantity: number;
  unitPrice: number;
  total: number;
  treat?: boolean;
}

export interface ApprovalItem {
  id: string;
  at: string;
  status: ApprovalStatus;
  action: string;
  actionLabel: string;
  amount: number | null;
  /** PERMISSION | LIMIT | RULE */
  reasons: string[];
  method: string | null;
  decidedVia: string | null;
  applyStatus: string | null;
  requestedAt: string | null;
  decisionMs: number | null;
  decisionSeconds: number | null;
  summary: string | null;
  requester: { membershipId: string | null; name: string | null };
  approver: { membershipId: string | null; name: string | null } | null;
  branchId: string;
  branchName: string | null;
  terminalName: string | null;
  snapshot: {
    command?: string;
    ticketId?: string;
    number?: number | string | null;
    version?: number;
    ticketTotal?: number | null;
    lines?: ApprovalSnapshotLine[];
    quantity?: number;
    unitPrice?: number;
  } | null;
  ticket: { id: string; number: number | string | null; tableName: string | null; lineCount: number | null; total: number | null; status: string | null } | null;
  requesterDay: { date: string; counts: Record<ApprovalDayKind, number>; amounts: Record<ApprovalDayKind, number> };
  flags: { key: string; label: string }[];
}

export interface ApprovalSummary {
  total: number;
  approved: number;
  pinFailed: number;
  medianDecisionSeconds: number | null;
  decisionSamples: number;
  topApprovers: { membershipId: string | null; name: string; count: number }[];
  byAction: { action: string; label: string; count: number }[];
  truncated: boolean;
}

export interface ApprovalsPage {
  from: string;
  to: string;
  items: ApprovalItem[];
  nextCursor: string | null;
  summary: ApprovalSummary;
  flagLabels: Record<string, string>;
}

export interface ApprovalsParams {
  businessId: string | undefined;
  branchId?: string;
  status?: string;
  action?: string;
  requester?: string;
  approver?: string;
  /** "YYYY-MM-DD" (yerel gün). */
  from: string;
  to: string;
}

/** Yerel günün başı / sonu (ISO). */
export function dayStartIso(day: string): string {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d, 0, 0, 0, 0).toISOString();
}
export function dayEndIso(day: string): string {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d, 23, 59, 59, 999).toISOString();
}

export function approvalsPath(p: ApprovalsParams, cursor?: string | null): string {
  return `/pos/ops/approvals${financeQs({
    businessId: p.businessId,
    branchId: p.branchId || undefined,
    status: p.status || undefined,
    action: p.action || undefined,
    requester: p.requester || undefined,
    approver: p.approver || undefined,
    from: dayStartIso(p.from),
    to: dayEndIso(p.to),
    cursor: cursor || undefined,
    limit: '50',
  })}`;
}

/** Onay geçmişi: imleçle sayfalı ("Daha fazla"). */
export function usePosApprovals(p: ApprovalsParams, enabled = true) {
  const { api, accountId } = useSession();
  const key = approvalsPath(p);
  return useInfiniteQuery({
    queryKey: ['pos-approvals', accountId, key],
    queryFn: ({ pageParam }) => api.get<ApprovalsPage>(approvalsPath(p, pageParam)),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    enabled: !!accountId && !!p.businessId && enabled,
  });
}

/** İşletmenin şubelerindeki personel (süzgeç seçenekleri; tekrarlar ayıklanır). */
export function usePosStaffOf(branchIds: string[]) {
  const { api, accountId } = useSession();
  const qs = useQueries({
    queries: branchIds.map((id) => {
      const path = `/pos/staff${financeQs({ branchId: id })}`;
      return { queryKey: ['pos-staff', accountId, path], queryFn: () => api.get<PosStaffRow[]>(path), enabled: !!accountId };
    }),
  });
  const seen = new Map<string, string>();
  for (const q of qs) for (const s of q.data ?? []) if (!seen.has(s.membershipId)) seen.set(s.membershipId, s.name);
  return [...seen.entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, 'tr'));
}

/** Süzgeçteki işlem seçenekleri (sunucudaki etiketlerle aynı). */
export const APPROVAL_ACTION_OPTIONS: { value: string; label: string }[] = [
  { value: 'LINE_VOID', label: tx('Kalem iptali') },
  { value: 'TICKET_CANCEL', label: tx('Adisyon iptali') },
  { value: 'TREAT', label: tx('İkram') },
  { value: 'PRICE_DROP', label: tx('Fiyat düşürme') },
  { value: 'PRICE_INCREASE', label: tx('Fiyat artırma') },
  { value: 'WASTE', label: tx('Zayi') },
  { value: 'DISCOUNT', label: tx('İndirim') },
  { value: 'PAYMENT_DELETE', label: tx('Ödeme silme') },
  { value: 'REFUND', label: tx('İade') },
  { value: 'MOVE_TABLE', label: tx('Masa taşıma') },
  { value: 'MERGE', label: tx('Birleştirme') },
  { value: 'MOVE_LINES', label: tx('Ürün taşıma') },
];

export const APPROVAL_STATUS_LABEL: Record<ApprovalStatus, string> = { APPROVED: tx('Onaylandı'), PIN_FAILED: tx('PIN hatalı') };

export const DAY_KIND_LABEL: Record<ApprovalDayKind, string> = { VOID: tx('İptal|sayı'), WASTE: tx('Zayi'), TREAT: tx('İkram') };

/** Karar süresi: "8,4 sn", "2 dk 5 sn". */
export function decisionText(seconds: number | null): string {
  if (seconds === null || seconds === undefined) return '—';
  if (seconds < 60) return t('{n} sn', { n: numberFormat({ maximumFractionDigits: 1 }).format(seconds) });
  const m = Math.floor(seconds / 60);
  const s = Math.round(seconds - m * 60);
  return s ? t('{m} dk {s} sn', { m, s }) : t('{n} dk', { n: m });
}

// ---- Şube kuralları ve önizleme ----

export interface BranchRule {
  branchId: string;
  branchName: string | null;
  action: ApprovalActionKey;
  label: string;
  enabled: boolean;
  threshold: number;
  permission: string | null;
  updatedByName: string | null;
  updatedAt: string | null;
}

export interface OpsBranch {
  id: string;
  name: string;
  /** Satış ekranı PIN'i ve onay yetkisi olan kişi sayısı. */
  approverCount: number;
}

export interface PreviewSide {
  count: number;
  amount: number;
  perDay: number;
  topStaff: { membershipId: string | null; name: string; count: number; amount: number }[];
}

/** Onay kuralının son 30 gündeki sonucu; `suggest` eşiği kayıtlı olsaydı `count` istek sorulmazdı, hepsi onaylanmıştı. */
export interface AskedRule {
  action: ApprovalActionKey;
  count: number;
  approved: number;
  refused: number;
  unanswered: number;
  medianSeconds: number | null;
  suggest: { threshold: number; count: number; amount: number } | null;
}

export interface RulesPreview {
  /** Eski sunucuda yok. */
  asked?: AskedRule[];
  basis: 'RULE_ONLY';
  businessId: string;
  branchId: string | null;
  timezone: string;
  days: number;
  from: string;
  to: string;
  approverEventsExcluded: number;
  truncated: boolean;
  actions: { action: ApprovalActionKey; label: string; current: PreviewSide; proposed: PreviewSide; delta: { count: number; amount: number } }[];
}

/** 422 APPROVER_REQUIRED gövdesi. */
export interface ApproverRequired {
  code: 'APPROVER_REQUIRED';
  actions: ApprovalActionKey[];
  branchId?: string;
  message: string;
}
