/**
 * Kişinin geçmişine göre sapma ve şüpheli işlem bildiriminin alıcıları
 * (`docs/sozlesme/supheli-islem.md`). Tutar içermez; oranlar yüzdedir.
 */
import type { SaleAlertBranchSettings, SaleAlertRow, SaleAlertSettings, SaleReview } from '../api/types';
import { useAccountListQuery, useAccountQuery } from './queries';
import { PAGE_SIZE, type ReceiptFilters } from './receipts';

export interface DeviationMetric {
  metric: 'CANCEL' | 'RETURN' | 'DISCOUNT';
  /** Kişinin dilinde gelir. */
  label: string;
  rate: number;
  events: number;
  receipts: number;
  ownRate: number | null;
  branchRate: number | null;
  score: number | null;
  deviates: boolean;
}

export interface DeviationRow {
  branchId: string;
  branchName: string;
  /** null: kasadaki personel kimseyle eşleşmemiş; `name` kasadaki adıdır. */
  membershipId: string | null;
  name: string | null;
  status: 'DEVIATES' | 'NORMAL' | 'INSUFFICIENT';
  score: number | null;
  reasons: string[];
  insufficient: { code: string; have: number; need: number; text: string }[];
  metrics: DeviationMetric[];
}

export interface DeviationReport {
  period: { from: string; to: string; timeZone: string };
  history: { from: string; to: string; days: number };
  rules: { minReceipts: number; minOwnHistory: number; minBranchHistory: number; minEvents: number; factor: number; minPoints: number };
  total: number;
  deviating: number;
  rows: DeviationRow[];
}

export interface AlertRecipient {
  membershipId: string;
  name: string;
  roleName: string | null;
  selected: boolean;
  /** false: daha önce seçilmiş, bu şubenin satışlarını artık görmeyen kişi. */
  canReceive: boolean;
}

export interface AlertRecipients {
  branchId: string;
  everyone: boolean;
  members: AlertRecipient[];
}

/** Sunucu ikram, ödenmez, alıcı ve sapmayı tanıyor mu (eski sunucuda alan yoktur). */
export const supportsTreatAlerts = (s: SaleAlertSettings | undefined) => s?.defaults.treatEnabled !== undefined;

/** Bildirimi açık ama seçilen hiç kimsenin artık göremediği şubeler: bildirim kimseye gitmez. */
export const unreachableBranches = (branches: SaleAlertBranchSettings[]) => branches.filter((b) => b.rules.notifyEnabled && b.activeRecipientCount === 0);

export function deviationsPath(f: ReceiptFilters): string {
  const p = new URLSearchParams({ from: f.from, to: f.to });
  if (f.branchId) p.set('branchId', f.branchId);
  else if (f.businessId) p.set('businessId', f.businessId);
  if (f.staffId) p.set('staffId', f.staffId);
  p.set('historyDays', String(f.historyDays));
  p.set('limit', String(PAGE_SIZE));
  if (f.page > 0) p.set('offset', String(f.page * PAGE_SIZE));
  return `/sales-alerts/deviations?${p}`;
}

export interface OddReceipt {
  id: string;
  externalId: string;
  receiptNo: string | null;
  branchId: string;
  branchName: string;
  soldAt: string;
  type: SaleAlertRow['type'];
  status: SaleAlertRow['status'];
  total: number;
  discountTotal: number;
  currency?: string;
  staffMembershipId: string | null;
  staffName: string | null;
  /** 0-100; nedenlerin puanlarının toplamı. */
  score: number;
  /** Metin kişinin dilinde gelir. */
  reasons: { code: string; points: number; text: string }[];
  review: SaleReview | null;
}

export interface OddReceipts {
  history: { from: string; to: string; days: number; needed: number };
  minScore: number;
  scored: number;
  total: number;
  branches: { branchId: string; branchName: string; receipts: number; compared: boolean }[];
  rows: OddReceipt[];
}

/** Sunucu fişlere sıra dışılık puanı veriyor mu (eski sunucuda alan yoktur). */
export const supportsOddReceipts = (s: SaleAlertSettings | undefined) => s?.oddity === true;

export function oddReceiptsPath(f: ReceiptFilters): string {
  const p = new URLSearchParams({ from: f.from, to: f.to });
  if (f.branchId) p.set('branchId', f.branchId);
  else if (f.businessId) p.set('businessId', f.businessId);
  if (f.staffId) p.set('staffId', f.staffId);
  if (f.review !== 'ALL') p.set('review', f.review);
  p.set('limit', String(PAGE_SIZE));
  if (f.page > 0) p.set('offset', String(f.page * PAGE_SIZE));
  return `/sales-alerts/oddities?${p}`;
}

export const useOddReceipts = (path: string, enabled = true) => useAccountListQuery<OddReceipts>('sale-oddities', path, enabled);
export const useSaleDeviations = (path: string, enabled = true) => useAccountListQuery<DeviationReport>('sale-deviations', path, enabled);
export const useAlertRecipients = (branchId: string | undefined, enabled = true) =>
  useAccountQuery<AlertRecipients>('sale-alert-recipients', `/sales-alerts/settings/${branchId}/recipients`, enabled && !!branchId, [branchId]);
