/** Gelir merkezleri: şube içinde geliri ayrı izlenen satış yerleri. docs/sozlesme/gelir-merkezi.md */
import { useQuery } from '@tanstack/react-query';

import { POS_FLOOR_INVALIDATE, POS_TERMINALS_INVALIDATE } from './posPanel';
import { useSession } from './session';

export interface RevenueCenter {
  id: string;
  name: string;
  sortOrder: number;
  /** Raporda birlikte toplanan merkezlerin grubu (eski sunucuda alan yok). */
  groupName?: string | null;
  areas: { id: string; name: string }[];
  terminals: { id: string; name: string }[];
  /** Merkezde çalışan kişiler (eski sunucuda yok). */
  members?: { id: string; name: string }[];
}
export const REVENUE_CENTER_NAME_MAX = 40;
/** Merkez bağı bölüm ve cihaz kaydında durur; ikisi de tazelenir. */
export const REVENUE_CENTERS_INVALIDATE = ['revenue-centers', ...POS_FLOOR_INVALIDATE, ...POS_TERMINALS_INVALIDATE];

export function useRevenueCenters(branchId: string | undefined) {
  const { api, accountId } = useSession();
  return useQuery({
    queryKey: ['revenue-centers', accountId, branchId],
    queryFn: () => api.get<{ limit: number; centers: RevenueCenter[]; people?: { id: string; name: string }[]; groups?: string[] }>('/pos-admin/revenue-centers?branchId=' + branchId),
    enabled: !!accountId && !!branchId,
    retry: false,
  });
}
