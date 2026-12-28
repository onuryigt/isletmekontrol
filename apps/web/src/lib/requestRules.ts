/** Şube talebinin sipariş kuralı, tutarı ve arşivi. docs/sozlesme/sube-urun-talebi.md */
import { keepPreviousData, useQuery } from '@tanstack/react-query';

import { ApiError } from '../api/client';
import { useSession } from './session';

export type RuleMode = 'WARN' | 'BLOCK';

interface RuleTerms {
  mode: RuleMode;
  /** Teslim günleri, 1 = Pazartesi; boş: her gün. */
  weekdays: number[];
  /** Son sipariş saati teslim gününden kaç gün önce. */
  leadDays: number;
  /** Talep eden şubenin saatiyle; null: günün sonu. */
  cutoffTime: string | null;
  minAmount: number | null;
  currency: string;
}

export interface RequestRule extends RuleTerms {
  id: string;
  supplyWarehouseId: string;
  supplyWarehouseName: string;
  supplyBranchName: string;
  /** null: bütün şubeler. */
  branchId: string | null;
  branchName: string | null;
  note: string | null;
  updatedByName: string | null;
  updatedAt: string;
  canEdit: boolean;
}

/** Kural kaydının tamamı gönderilir: gönderilmeyen koşul boşalır. */
export type RuleBody = Pick<RequestRule, 'supplyWarehouseId' | 'branchId' | 'mode' | 'weekdays' | 'leadDays' | 'cutoffTime' | 'minAmount' | 'note'>;

export interface CatalogOrder extends RuleTerms {
  timezone: string;
  days: { date: string; cutoffAt: string }[];
}

export interface Violation {
  code: 'DELIVERY_DAY' | 'CUTOFF' | 'MIN_AMOUNT' | 'PACK';
  blocking: boolean;
  message: string;
  nextDate?: string | null;
  productId?: string;
  productName?: string;
  suggestedQuantity?: number;
}

export interface RequestPricing {
  currency: string;
  total: number | null;
  unpricedCount: number;
}

export interface PricedLine {
  productId: string;
  unitPrice: number | null;
  exactUnitPrice?: number | null;
  discountBp?: number | null;
  lineTotal: number | null;
}

export interface RequestCheck {
  ok: boolean;
  mode: RuleMode | null;
  neededDate: string | null;
  violations: Violation[];
  pricing?: (RequestPricing & { lines: PricedLine[] }) | null;
}

export const RULES_PATH = '/stock/product-requests/rules';

export function useRequestRules() {
  const { api, accountId } = useSession();
  return useQuery({ queryKey: ['stock-request-rules', accountId], queryFn: () => api.get<{ items: RequestRule[] }>(RULES_PATH), enabled: !!accountId });
}

/** Sepetin kurala ve fiyata göre durumu; kayıt açmaz. `body` yoksa sorulmaz. */
export function useRequestCheck(body: object | null) {
  const { api, accountId } = useSession();
  return useQuery({
    queryKey: ['stock-request-check', accountId, body && JSON.stringify(body)],
    queryFn: () => api.post<RequestCheck>('/stock/product-requests/check', body!),
    enabled: !!accountId && !!body,
    placeholderData: keepPreviousData,
    retry: false,
    gcTime: 0,
    refetchOnReconnect: false,
  });
}

/** Kayıt kurala takıldıysa ihlaller; `confirmable` ise kişi yine de gönderebilir. */
export function ruleRefusal(error: unknown): { violations: Violation[]; confirmable: boolean } | null {
  if (!(error instanceof ApiError) || !['REQUEST_RULES', 'REQUEST_RULE_BLOCKED'].includes(error.code ?? '')) return null;
  const violations = (error.details as { violations?: Violation[] } | undefined)?.violations;
  return Array.isArray(violations) ? { violations, confirmable: error.code === 'REQUEST_RULES' } : null;
}
