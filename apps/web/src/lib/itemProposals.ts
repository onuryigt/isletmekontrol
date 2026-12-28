/** Şubenin merkeze ürün önerisi. docs/sozlesme/merkez-degisiklik-bildirimi.md */
import { useQuery } from '@tanstack/react-query';

import { ApiError } from '../api/client';
import { tx } from '../i18n';
import { financeQs, kurusOf } from './finance';
import type { MenuAdmin } from './pos';
import { POS_MENU_INVALIDATE } from './posPanel';
import { useSession } from './session';

export type ProposalStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'WITHDRAWN';

export interface ItemProposal {
  id: string;
  businessId: string;
  branchId: string;
  branchName: string;
  status: ProposalStatus;
  /** Şubenin yazdığı hâli; merkezin düzeltmesi yalnız açılan üründedir. */
  name: string;
  price: number;
  taxRateBp: number;
  menuCategoryId: string | null;
  code: string | null;
  barcode: string | null;
  description: string | null;
  note: string | null;
  proposedByName: string | null;
  createdAt: string;
  decidedByName: string | null;
  decidedAt: string | null;
  rejectReason: string | null;
  itemId: string | null;
}

export interface ItemProposalList {
  canDecide: boolean;
  /** Kişinin öneri yazabildiği açık şubeler. */
  proposeBranchIds: string[];
  pending: number;
  total: number;
  page: number;
  pageSize: number;
  items: ItemProposal[];
}

/** `GET /pos/menu` kökü; anahtar yoksa sunucu eskidir. */
export type MenuWithProposals = MenuAdmin & { itemProposals?: { canPropose: boolean; canDecide: boolean; pending: number } };

export const PROPOSAL_STATUS_LABEL: Record<ProposalStatus, string> = {
  PENDING: tx('Karar bekliyor'),
  APPROVED: tx('Onaylandı'),
  REJECTED: tx('Reddedildi'),
  WITHDRAWN: tx('Geri çekildi'),
};

export const ITEM_PROPOSALS_INVALIDATE = ['item-proposals', ...POS_MENU_INVALIDATE];

export function useItemProposals(filter: { businessId: string | undefined; branchId?: string; status?: ProposalStatus; page: number }, enabled: boolean) {
  const { api, accountId } = useSession();
  return useQuery({
    queryKey: ['item-proposals', accountId, filter],
    queryFn: () => api.get<ItemProposalList>(`/pos/item-proposals${financeQs({ businessId: filter.businessId, branchId: filter.branchId, status: filter.status, page: String(filter.page) })}`),
    enabled: enabled && !!accountId && !!filter.businessId,
    // İşletme değişince önceki işletmenin önerileri ekranda kalmasın.
    placeholderData: (prev, q) => ((q?.queryKey[2] as typeof filter | undefined)?.businessId === filter.businessId ? prev : undefined),
  });
}

export interface ProposalDraft {
  name: string;
  price: string;
  taxRateBp: number;
  menuCategoryId: string;
  code: string;
  barcode: string;
}

/** Öneriden farklı yazılan alanlar: onayda yalnız bunlar gider, gerisi önerideki gibi kalır. */
export function approvalBody(p: ItemProposal, d: ProposalDraft, allBranches: boolean) {
  const price = kurusOf(d.price);
  const text = (now: string, was: string | null) => (now.trim() === (was ?? '') ? undefined : now.trim() || null);
  const all = {
    name: d.name.trim() === p.name ? undefined : d.name.trim(),
    price: price === null || price === p.price ? undefined : price,
    taxRateBp: d.taxRateBp === p.taxRateBp ? undefined : d.taxRateBp,
    menuCategoryId: text(d.menuCategoryId, p.menuCategoryId),
    code: text(d.code, p.code),
    barcode: text(d.barcode, p.barcode),
    allBranches: allBranches || undefined,
  };
  return Object.fromEntries(Object.entries(all).filter(([, v]) => v !== undefined));
}

const detail = (error: unknown, key: string) => {
  const v = error instanceof ApiError && error.details && typeof error.details === 'object' ? (error.details as Record<string, unknown>)[key] : null;
  return typeof v === 'string' ? v : null;
};
/** "Bu ürün zaten var" hatasında katalogdaki ürünün kimliği. */
export const existingItemId = (error: unknown) => (error instanceof ApiError && /^POS_ITEM_(ARCHIVED_)?EXISTS$/.test(error.code ?? '') ? detail(error, 'itemId') : null);
/** Öneri bu arada başka biri tarafından sonuçlandırıldı. */
export const alreadyDecided = (error: unknown) => error instanceof ApiError && (error.code === 'POS_PROPOSAL_DECIDED' || error.status === 404);
