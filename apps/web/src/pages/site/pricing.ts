import { useQuery } from '@tanstack/react-query';

import type { BillingPeriod, Plans, Quote } from '../../api/types';
import { CONTACT_EMAIL } from '../../config';
import { useSession } from '../../lib/session';

/**
 * Fiyatlar tek yerden gelir: API'nin herkese açık `GET /billing/plans` ve
 * `GET /billing/quote` uçları (sunucuda `BILLING_PRICING_JSON`). Tanıtım
 * sitesinde hiçbir tutar elle yazılmaz.
 */
export function usePlans() {
  const { api } = useSession();
  return useQuery({
    queryKey: ['plans'],
    queryFn: () => api.get<Plans>('/billing/plans', { account: false }),
    staleTime: 5 * 60_000,
  });
}

export function usePublicQuote(branches: number, period: BillingPeriod, enabled = true) {
  const { api } = useSession();
  return useQuery({
    queryKey: ['quote', branches, period],
    queryFn: () => api.get<Quote>(`/billing/quote?branches=${branches}&period=${period}`, { account: false }),
    enabled: enabled && Number.isInteger(branches) && branches >= 1,
    placeholderData: (prev) => prev,
  });
}

/** Fiyat gizliyken düğmelerin açtığı e-posta; konu, sorulan paketi ya da modülü yazar. */
export const priceMail = (about?: string) =>
  `mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent(about ? `Roof POS fiyatı: ${about}` : 'Roof POS fiyatı')}`;

const whole = new Intl.NumberFormat('tr-TR', { style: 'currency', currency: 'TRY', maximumFractionDigits: 0 });
const cents = new Intl.NumberFormat('tr-TR', { style: 'currency', currency: 'TRY', minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Kuruş → "₺990" (tam liraysa kuruşsuz), "₺1.234,50". */
export function lira(kurus: number): string {
  return kurus % 100 === 0 ? whole.format(kurus / 100) : cents.format(kurus / 100);
}

/** En düşük şube başı aylık ücret (en çok şubeli kademe). */
export function lowestPerBranch(p: Plans): number {
  return Math.min(...p.tiers.map((t) => t.monthlyPerBranchKurus));
}

export function tierLabel(t: Plans['tiers'][number]): string {
  if (t.toBranch === null) return `${t.fromBranch}. şubeden itibaren her şube`;
  if (t.fromBranch === t.toBranch) return t.fromBranch === 1 ? 'Tek şube' : `${t.fromBranch}. şube`;
  return `${t.fromBranch}–${t.toBranch} şube`;
}

export function tierDetail(t: Plans['tiers'][number]): string {
  if (t.toBranch === null) return `${t.fromBranch - 1} şubeden sonra eklenen her şube için`;
  if (t.fromBranch === t.toBranch) return 'Tek şubeli işletmeler için';
  return `${t.fromBranch} ile ${t.toBranch} arası şubede her şube için`;
}

export function freeMonthsText(p: Plans): string | null {
  if (p.yearlyFreeMonths <= 0) return null;
  return `Yıllık ödemede ${p.yearlyFreeMonths} ay bedava`;
}
