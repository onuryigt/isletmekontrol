/** Alış faturasını siparişlere satır satır bağlama. docs/sozlesme/fatura-siparis-baglari.md */
import { useQuery } from '@tanstack/react-query';

import { LEDGER_INVALIDATE } from './ledger';
import { PURCHASE_INVALIDATE } from './purchasing';
import { useSession } from './session';
import { parseQty, qtyInput } from './stock';

export interface InvoiceLinkLine {
  id: string;
  name: string;
  productId: string | null;
  productName: string | null;
  /** Fatura satırının birimiyle. */
  quantity: number;
  unit: string;
  linkedQuantity: number;
  remaining: number;
  /** Stok kartına bağlı olmayan kalem siparişe bağlanamaz. */
  linkable: boolean;
}

export interface InvoiceLinkOrderLine {
  id: string;
  productId: string;
  productName: string;
  /** Stok kartının birimi; miktarlar da bu birimdedir. */
  unit: string;
  ordered: number;
  received: number;
  linkedToOthers: number;
  available: number;
  /** Kuruş, KDV hariç. */
  unitPrice: number | null;
}

export interface InvoiceLinkOrder {
  id: string;
  no: string;
  status: string;
  orderDate: string;
  branch: { id: string; name: string };
  lines: InvoiceLinkOrderLine[];
}

export interface InvoiceLinks {
  invoice: { id: string; documentNo: string; documentDate: string; status: string; partyId: string; partyName: string; branchId: string };
  revision: string;
  wholeMatch: { id: string; orderId: string; orderNo: string } | null;
  lines: InvoiceLinkLine[];
  links: {
    id: string;
    invoiceLineId: string;
    orderId: string;
    orderLineId: string;
    orderNo: string | null;
    quantity: number;
    stockedQuantity: number;
    priceDiffPermille: number | null;
    note: string | null;
    linkedByName: string | null;
    linkedAt: string;
  }[];
  /** Kişinin görmediği siparişlere de bağlı: düzenleme kapanır. */
  hasHiddenLinks: boolean;
  orders: InvoiceLinkOrder[];
}

export const INVOICE_LINKS_INVALIDATE = ['invoice-links', ...LEDGER_INVALIDATE, ...PURCHASE_INVALIDATE];

/** Pencere her açılışta güncel bağları okur; açıkken kendiliğinden yenilenmez, yazılan miktar kaybolmaz. */
export function useInvoiceLinks(invoiceId: string) {
  const { api, accountId } = useSession();
  return useQuery({
    queryKey: ['invoice-links', accountId, invoiceId],
    queryFn: () => api.get<InvoiceLinks>(`/purchasing/invoices/${invoiceId}/links`),
    enabled: !!accountId,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: false,
  });
}

/** Miktar kutuları: `faturaSatırı:siparişSatırı` → yazılan metin. */
export type LinkDraft = Record<string, string>;
export const linkKey = (invoiceLineId: string, orderLineId: string) => `${invoiceLineId}:${orderLineId}`;

export const draftOf = (d: InvoiceLinks): LinkDraft => Object.fromEntries(d.links.map((l) => [linkKey(l.invoiceLineId, l.orderLineId), qtyInput(l.quantity)]));

/** Yazılan miktar; boş kutu 0, okunamayan ya da eksi yazı `null`. */
export function draftQty(text: string | undefined): number | null {
  if (!text?.trim()) return 0;
  const n = parseQty(text);
  return n === null || !Number.isFinite(n) || n < 0 ? null : n;
}

const round = (n: number) => Math.round(n * 10_000) / 10_000;

/** Fatura satırına uyan sipariş satırları; bağlı olan ve teslim alınan önce, sonra eski sipariş. */
export function orderRowsOf(d: InvoiceLinks, line: InvoiceLinkLine) {
  const linked = new Set(d.links.filter((l) => l.invoiceLineId === line.id).map((l) => l.orderLineId));
  return d.orders
    .flatMap((order) => order.lines.map((ol) => ({ order, ol, linked: linked.has(ol.id) })))
    .filter((r) => r.linked || (r.ol.productId === line.productId && r.ol.available > 0))
    .sort((a, b) => Number(b.linked) - Number(a.linked) || Number(b.ol.received > 0) - Number(a.ol.received > 0) || a.order.orderDate.localeCompare(b.order.orderDate) || a.order.no.localeCompare(b.order.no));
}

export const lineTotal = (draft: LinkDraft, lineId: string) =>
  round(Object.entries(draft).reduce((sum, [k, v]) => (k.startsWith(`${lineId}:`) ? sum + (draftQty(v) ?? 0) : sum), 0));

/**
 * Bağlanmamış miktarı siparişlere sırayla dağıtır; yazılmış miktara dokunmaz.
 * Birimleri farklı satır atlanır: çevrim oranı sunucudadır, miktarı kişi yazar.
 */
export function spread(d: InvoiceLinks, draft: LinkDraft): LinkDraft {
  const next = { ...draft };
  const used = (orderLineId: string) => Object.entries(next).reduce((sum, [k, v]) => (k.endsWith(`:${orderLineId}`) ? sum + (draftQty(v) ?? 0) : sum), 0);
  for (const line of d.lines) {
    if (!line.linkable) continue;
    let left = round(line.quantity - lineTotal(next, line.id));
    for (const { ol } of orderRowsOf(d, line)) {
      const key = linkKey(line.id, ol.id);
      if (left <= 0) break;
      if (ol.unit !== line.unit || next[key]?.trim()) continue;
      const take = Math.min(left, round(ol.available - used(ol.id)));
      if (take <= 0) continue;
      next[key] = qtyInput(round(take));
      left = round(left - take);
    }
  }
  return next;
}

export const linksBody = (draft: LinkDraft) =>
  Object.entries(draft)
    .map(([k, v]) => ({ invoiceLineId: k.split(':')[0], orderLineId: k.split(':')[1], quantity: draftQty(v) ?? 0 }))
    .filter((l) => l.quantity > 0);
