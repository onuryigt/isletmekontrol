import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import type { Branch, Business, Invitation, Member, PermissionDef, Role } from '../api/types';
import { useSession } from './session';

/** Hesaba bağlı sorgular: anahtarda hesap kimliği var, hesap değişince yeniden yüklenir. */
function useAccountQuery<T>(name: string, path: string, enabled = true) {
  const { api, accountId } = useSession();
  return useQuery({
    queryKey: [name, accountId],
    queryFn: () => api.get<T>(path),
    enabled: !!accountId && enabled,
  });
}

export const useBusinesses = (enabled = true) => useAccountQuery<Business[]>('businesses', '/businesses', enabled);
export const useBranches = (enabled = true) => useAccountQuery<Branch[]>('branches', '/branches', enabled);
export const useMembers = (enabled = true) => useAccountQuery<Member[]>('members', '/members', enabled);
export const useInvitations = (enabled = true) => useAccountQuery<Invitation[]>('invitations', '/invitations', enabled);
export const useRoles = (enabled = true) => useAccountQuery<Role[]>('roles', '/roles', enabled);
export const usePermissionCatalog = (enabled = true) => useAccountQuery<PermissionDef[]>('permissions', '/permissions', enabled);

/** Değişiklik yapan istek; başarılı olunca verilen listeler yenilenir. */
export function useAccountMutation<TVars, TRes = unknown>(fn: (api: ReturnType<typeof useSession>['api'], vars: TVars) => Promise<TRes>, invalidate: string[]) {
  const { api } = useSession();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (vars: TVars) => fn(api, vars),
    onSuccess: async () => {
      await Promise.all(invalidate.map((k) => qc.invalidateQueries({ queryKey: [k] })));
    },
  });
}

/** Kimlik → ad sözlükleri: üye ve davet listelerinde birimleri adla göstermek için. */
export function unitLabel(unit: { businessId?: string | null; branchId?: string | null }, businesses: Business[] = [], branches: Branch[] = []) {
  if (unit.branchId) {
    const br = branches.find((b) => b.id === unit.branchId);
    if (!br) return 'Şube';
    const biz = businesses.find((b) => b.id === br.businessId);
    return biz ? `${biz.name} › ${br.name}` : br.name;
  }
  if (unit.businessId) {
    const biz = businesses.find((b) => b.id === unit.businessId);
    return biz ? `${biz.name} (bütün şubeler)` : 'İşletme';
  }
  return '';
}
