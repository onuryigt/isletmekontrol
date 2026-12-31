/**
 * Kişinin kendi rapor kısayolları (rapor3). Sunucuda kişi başına saklanır;
 * panodaki Kısayollar ızgarasında önce gelir. Ayrıca şube royalty oranları.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { useSession } from './session';
import { currentLocale, t } from '../i18n';

export interface ReportShortcut {
  id: string;
  path: string;
  title: string;
  createdAt: string;
}

export const MAX_SHORTCUTS = 24;

/** Sayfanın adresi (yol + süzgeçler); sayfalama ofseti ve boş değerler atılır. */
export function shortcutPath(pathname: string, search: string): string {
  const params = new URLSearchParams(search);
  params.delete('offset');
  for (const [k, v] of [...params.entries()]) if (!v) params.delete(k);
  const qs = params.toString();
  return qs ? `${pathname}?${qs}` : pathname;
}

export function useReportShortcuts(enabled = true) {
  const { api, accountId } = useSession();
  return useQuery({
    queryKey: ['report-shortcuts', accountId],
    queryFn: () => api.get<ReportShortcut[]>('/report-shortcuts'),
    enabled: !!accountId && enabled,
    staleTime: 60_000,
  });
}

export function useShortcutMutations() {
  const { api } = useSession();
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: ['report-shortcuts'] });
  const add = useMutation({
    mutationFn: (v: { path: string; title: string }) => api.post<ReportShortcut>('/report-shortcuts', v),
    onSettled: refresh,
  });
  const edit = useMutation({
    mutationFn: ({ id, ...v }: { id: string; path: string; title: string }) => api.patch<ReportShortcut>(`/report-shortcuts/${id}`, v),
    onSettled: refresh,
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.delete<void>(`/report-shortcuts/${id}`),
    onSettled: refresh,
  });
  return { add, edit, remove };
}

export interface RoyaltyRate {
  branchId: string;
  branchName: string;
  businessName: string;
  percent: number | null;
  /** Bugün geçerli oranın başlangıç günü; tarihsiz oran için null. */
  validFrom?: string | null;
  updatedAt: string | null;
  /** Tarihli oran geçmişi (eskiden yeniye); validFrom null = bütün dönemler. */
  history?: { validFrom: string | null; percent: number; updatedAt: string }[];
  canManage: boolean;
}

export function useRoyaltyRates(enabled = true) {
  const { api, accountId } = useSession();
  return useQuery({
    queryKey: ['royalty-rates', accountId],
    queryFn: () => api.get<RoyaltyRate[]>('/sales-reports-network/royalty-rates'),
    enabled: !!accountId && enabled,
  });
}

export function useSetRoyaltyRate() {
  const { api } = useSession();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { branchId: string; percent: number | null; validFrom?: string }) =>
      api.put<{ branchId: string; percent: number | null }>(`/sales-reports-network/royalty-rates/${v.branchId}`, v.validFrom ? { percent: v.percent, validFrom: v.validFrom } : { percent: v.percent }),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ['royalty-rates'] });
      void qc.invalidateQueries({ queryKey: ['sales-report'] });
    },
  });
}

/** Rapor sonucunun üretildiği saat: "Güncel · 14:05". */
export function freshnessLabel(generatedAt: string | undefined, now = new Date()): string | null {
  if (!generatedAt) return null;
  const at = new Date(generatedAt);
  if (Number.isNaN(at.getTime())) return null;
  const time = at.toLocaleTimeString(currentLocale(), { hour: '2-digit', minute: '2-digit' });
  const sameDay = at.toDateString() === now.toDateString();
  return sameDay ? t('Güncel · {time}', { time }) : t('Güncel · {padStart}.{padStart2} {time}', { padStart: String(at.getDate()).padStart(2, '0'), padStart2: String(at.getMonth() + 1).padStart(2, '0'), time });
}

/** u-rapor-satis: satış raporu eşikleri ve ödeme kesinti oranları (hesap başına). */
export interface SalesThresholds {
  paymentFees: { label: string; percent: number }[];
  discountStaffPercent: number | null;
  /** Kuruş. */
  discountStaffAmount: number | null;
  treatFactor: number | null;
  /** Kuruş. */
  treatMin: number | null;
  /** Kuruş / saat. */
  staffHourMin: number | null;
  /** Kapatma turu (51): planlanan–gerçekleşen çalışma farkı eşiği (dakika); boş: abonelik uyarısı yok. */
  workHoursDiffMin?: number | null;
  updatedByName: string | null;
  updatedAt: string | null;
  canManage: boolean;
}

export type SalesThresholdsInput = Omit<SalesThresholds, 'updatedByName' | 'updatedAt' | 'canManage'>;

export function useSalesThresholds(enabled = true) {
  const { api, accountId } = useSession();
  return useQuery({
    queryKey: ['sales-thresholds', accountId],
    queryFn: () => api.get<SalesThresholds>('/sales-report-settings'),
    enabled: !!accountId && enabled,
  });
}

export function useSaveSalesThresholds() {
  const { api } = useSession();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: SalesThresholdsInput) => api.put<SalesThresholds>('/sales-report-settings', v),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ['sales-thresholds'] });
      void qc.invalidateQueries({ queryKey: ['sales-report'] });
    },
  });
}
