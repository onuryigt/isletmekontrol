/** Panelden veresiye tahsilatı (docs/sozlesme/cari-adisyon-secimi.md §7). Tutarlar kuruştur. */
import { ApiError } from '../api/client';
import { LEDGER_INVALIDATE, useLedgerQuery } from './ledger';

export interface OpenTicket {
  id: string;
  ticketId: string | null;
  ticketNumber: number | null;
  at: string;
  amount: number;
  paid: number;
  remaining: number;
  /** Bugün istenecek tutar; `remaining` eski, eşleşmemiş tahsilatla karşılanmış payı da taşır. */
  due: number;
  status: 'OPEN' | 'PARTIAL' | 'UNMATCHED';
  dueAt: string | null;
  overdue: boolean;
  overdueDays: number;
}
export interface AccountSheet {
  items: OpenTicket[];
  truncated: boolean;
  totals: { remaining: number; unmatched: number; advance: number; balance: number; due: number };
  methods: { key: string; label: string }[];
  canDiscount: boolean;
  /** Borcun tamamı indirimle silinebilir (not zorunlu); eski sunucuda yok. */
  fullDiscount?: boolean;
  canReverseCollection: boolean;
}
export interface CollectionResult {
  net: number;
  duplicate?: boolean;
  entry: { id: string };
  matching?: { advance: number; tickets: { id: string; ticketNumber: number | null; amount: number; remaining: number; closed: boolean }[] };
}
export interface CollectionBody {
  clientRequestId: string;
  amount: number;
  discount?: number;
  method: string;
  note?: string;
  expectedBalance: number;
  tickets: { id: string; amount: number; remaining: number }[];
}

export const COLLECTION_INVALIDATE = [...LEDGER_INVALIDATE, 'ledger-account-sheet'];
export const MAX_PICKS = 200;
export const accountPath = (branchId: string, partyId: string) => `/pos-admin/branches/${branchId}/accounts/${partyId}`;
export const useAccountSheet = (branchId: string, partyId: string | undefined, enabled: boolean) =>
  useLedgerQuery<AccountSheet>('ledger-account-sheet', `${accountPath(branchId, partyId ?? '')}/open-tickets`, enabled && !!branchId && !!partyId);

/** Uç yok: sunucu eski. Bulunamayan cari `code` taşır. */
export const isOldServer = (e: unknown) => e instanceof ApiError && e.status === 404 && !e.code;

/** Para seçim sırasıyla dağılır; görünen kalan hep gönderilir. Seçilenlere sığmayan tutar `null` döner. */
export function spread(picked: OpenTicket[], amount: number): CollectionBody['tickets'] | null {
  let left = amount;
  const out: CollectionBody['tickets'] = [];
  for (const r of picked) {
    const part = Math.min(left, r.due);
    if (part > 0) out.push({ id: r.id, amount: part, remaining: r.remaining });
    left -= part;
  }
  return left > 0 ? null : out;
}
