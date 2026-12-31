/** Ciro neden değişti: iki dönemin farkı (docs/sozlesme/ciro-neden-degisti.md). Tutarlar kuruş. */
import { useQuery } from '@tanstack/react-query';

import { useSession } from './session';

export type WhyCompare = 'week' | 'previous' | 'lastYear';
export interface RevenueWhySide { net: number; gross: number; returns: number; receipts: number; avgBasket: number; discount: number; cancelled: number; days: number; itemsPerReceipt: number }
export interface RevenueWhyChange { key: string; name: string | null; before: number; after: number; diff: number }
export interface RevenueWhyDimension<T = RevenueWhyChange> { items: T[]; rest: { count: number; diff: number } }
export interface RevenueWhy {
  period: { from: string; to: string };
  previous: { from: string; to: string };
  compare: WhyCompare;
  currency: string | null;
  comparable: boolean;
  /** Para birimi farklı dönemle kıyas yapılmaz. */
  result: null | {
    before: RevenueWhySide; after: RevenueWhySide; diff: number;
    split: { receipts: number; basket: number; returns: number };
    branches: RevenueWhyDimension; channels: RevenueWhyDimension; hours: RevenueWhyDimension;
    products: RevenueWhyDimension<RevenueWhyChange & { beforeQty: number; afterQty: number }>;
    hints: { laterSales: number; fewerDays: { branchId: string; name: string; before: number; after: number }[] };
  };
}
export interface RevenueWhyScope { from: string; to: string; businessId?: string; branchId?: string; /** Süren günde kıyas dönemi de bu saatte kesilir. */ sameTime?: boolean; /** Arşivlenen şubeler sayılmaz. */ open?: boolean; /** Her şube kendi süren iş günüyle. */ ownDay?: boolean }

export function useRevenueWhy(s: RevenueWhyScope, compare: WhyCompare) {
  const { api, accountId } = useSession();
  const p = new URLSearchParams({ from: s.from, to: s.to, compare });
  if (s.branchId) p.set('branchId', s.branchId);
  else if (s.businessId) p.set('businessId', s.businessId);
  if (s.sameTime) p.set('sameTime', '1');
  if (s.open) p.set('open', '1');
  if (s.ownDay) p.set('ownDay', '1');
  const path = `/sales/why?${p}`;
  return useQuery({ queryKey: ['sales-why', accountId, path], queryFn: () => api.get<RevenueWhy>(path), enabled: !!accountId });
}
