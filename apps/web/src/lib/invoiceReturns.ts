/** Asıl faturadan iade açma ve elle girilmiş iadeyi bağlama. docs/sozlesme/fatura-iadesi.md */
import { useQuery } from '@tanstack/react-query';

import { tx } from '../i18n';
import type { ReturnRef, ReturnState } from './ledger';
import { useSession } from './session';

export type ReturnBlocked = 'KIND' | 'IS_RETURN' | 'OWN_BRANCH' | 'MANAGED_ELSEWHERE' | 'NOT_APPROVED';

export interface ReturnableLine {
  lineId: string;
  productName: string;
  unit: string;
  quantity: number;
  returnedQuantity: number;
  pendingQuantity: number;
  remainingQuantity: number;
  /** Satırın kalanı iade edilirse karşı taraftan alınacak tutar. */
  remainingTotal: number;
}

export interface Returnable {
  invoiceId: string;
  documentNo: string;
  documentDate: string;
  partyName: string | null;
  canReturn: boolean;
  blockedReason: ReturnBlocked | null;
  state: ReturnState;
  returnedTotal: number;
  pendingTotal: number;
  remainingTotal: number;
  /** KDV hariç. */
  remainingShipping: number;
  shippingVatRate: number;
  lines: ReturnableLine[];
  returns: ReturnRef[];
}

/** Sunucunun metni yalnız Türkçedir; neden buradan yazılır. */
export const RETURN_BLOCKED: Record<ReturnBlocked, string> = {
  KIND: tx('İade yalnız alış ve satış faturasından açılır.'),
  IS_RETURN: tx('Bu belge zaten bir iade.'),
  OWN_BRANCH: tx('Şubeler arası faturanın iadesi stok aktarımıyla yapılır.'),
  MANAGED_ELSEWHERE: tx('Bu belge başka bir ekrandan yönetiliyor; iadesi buradan açılamaz.'),
  NOT_APPROVED: tx('Yalnız onaylı faturanın iadesi açılır.'),
};

/** Pencere her açılışta güncel kalanı okur. Anahtarı fatura listeleriyle yenilenmez: kayıt sürerken form kapanır, açılan iadeye geçilmezdi. Bağlantı gelince de yenilenmez: yazılanlar ve istek kimliği silinir, ikinci iade açılabilirdi. */
export function useReturnable(invoiceId: string | null) {
  const { api, accountId } = useSession();
  return useQuery({
    queryKey: ['invoice-returnable', accountId, invoiceId],
    queryFn: () => api.get<Returnable>(`/finance/invoices/${invoiceId}/returnable`),
    enabled: !!accountId && !!invoiceId,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
}

/** Seçilen miktarların yaklaşık tutarı; kesin tutarı sunucu kuruş kuruş hesaplar. */
export function estimate(r: Returnable, quantities: Record<string, number>, shipping: number): number {
  const lines = r.lines.reduce((sum, l) => sum + (l.remainingQuantity ? (l.remainingTotal * (quantities[l.lineId] ?? 0)) / l.remainingQuantity : 0), 0);
  return Math.round(lines + shipping * (1 + r.shippingVatRate / 100));
}
