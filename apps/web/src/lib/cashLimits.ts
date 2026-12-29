/** Nakit sınırı ayarı ve sınırı aşan nakit kayıtları. docs/sozlesme/nakit-siniri.md; tutarlar kuruştur. */
import { useQuery } from '@tanstack/react-query';

import type { PosUnitBranch } from './posPanel';
import { useSession } from './session';

export type CashMode = 'OFF' | 'WARN' | 'BLOCK';
export interface SingleLimit { mode: CashMode; limit: number | null }
/** `null` alan: şubede işletmenin sınırı geçer, işletmede sınır kapalıdır. */
export interface OwnLimits { single: SingleLimit | null; tillLimit: number | null; updatedByName: string | null; updatedAt: string }
export interface BranchLimits {
  id: string;
  name: string;
  own: OwnLimits | null;
  effective: { single: { mode: 'WARN' | 'BLOCK'; limit: number } | null; till: number | null };
}
export interface CashLimitsView { canEditBusiness: boolean; business: OwnLimits | null; branches: BranchLimits[] }
export interface CashLimitsBody { businessId: string; branchId?: string; single?: SingleLimit | null; tillLimit?: number | null }

export interface CashBreach {
  id: string;
  source: 'TICKET' | 'COLLECTION';
  ticketNumber: number | null;
  accountName: string | null;
  mode: 'WARN' | 'BLOCK';
  limit: number;
  cashTotal: number;
  amount: number;
  over: number;
  offline: boolean;
  active: boolean;
  byName: string | null;
  at: string;
}

export const CASH_LIMIT_MAX = 1_000_000_000;
export const BREACH_MAX_DAYS = 92;

export function useCashLimits(businessId: string | undefined) {
  const { api, accountId } = useSession();
  return useQuery({ queryKey: ['cash-limits', accountId, businessId], queryFn: () => api.get<CashLimitsView>('/pos-admin/cash-limits?businessId=' + businessId), enabled: !!accountId && !!businessId, retry: false });
}

export function useCashBreaches(branchId: string | undefined, range: { from: string; to: string }) {
  const { api, accountId } = useSession();
  return useQuery({
    queryKey: ['cash-limit-breaches', accountId, branchId, range.from, range.to],
    queryFn: () => api.get<{ truncated: boolean; items: CashBreach[] }>(`/pos-admin/cash-limits/breaches?branchId=${branchId}&from=${range.from}&to=${range.to}`),
    enabled: !!accountId && !!branchId,
    retry: false,
  });
}

/** Tutarları görebildiği şubeler; ayar yetkisinden ayrıdır. */
export function useReportBranches(enabled: boolean) {
  const { api, accountId } = useSession();
  return useQuery({ queryKey: ['cash-report-branches', accountId], queryFn: () => api.get<PosUnitBranch[]>('/me/branches?permission=POS_REPORTS_VIEW'), enabled: enabled && !!accountId });
}
