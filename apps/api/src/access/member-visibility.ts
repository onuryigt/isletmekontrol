import type { Access } from './access';

export interface MemberWithUnits {
  userId: string;
  units: { businessId: string | null; branchId: string | null; branch?: { businessId: string } | null }[];
}

/**
 * Üye listesi kuralı: kişi kendini, MEMBER_VIEW kapsamı hesap olan herkesi,
 * diğerleri birimlerinden en az birini kapsadığı üyeleri görür. Birimi
 * olmayan üye (hesap sahibi gibi) yalnız hesap kapsamında görünür.
 */
export function seesMember(access: Access, m: MemberWithUnits): boolean {
  if (m.userId === access.userId || access.scopeOf('MEMBER_VIEW') === 'ACCOUNT') return true;
  return m.units.some((u) => access.coversUnit('MEMBER_VIEW', { businessId: u.businessId, branchId: u.branchId }, u.branch?.businessId));
}
