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

/**
 * Kişiyi yönetme kuralı: izin hesap kapsamında değilse kişinin bütün
 * birimleri kapsanmalıdır. Birimi olmayan kişi yalnız hesap kapsamında yönetilir.
 */
export function coversAllUnits(access: Access, permission: string, units: { businessId: string | null; branchId: string | null; branchBusinessId?: string }[]): boolean {
  if (access.scopeOf(permission) === 'ACCOUNT') return true;
  return units.length > 0 && units.every((u) => access.coversUnit(permission, u, u.branchBusinessId));
}

/** Yetkili bu kişinin rolünü ve birimlerini değiştirebilir ya da onu hesaptan çıkarabilir mi? */
export function managesMember(access: Access, units: MemberWithUnits['units']): boolean {
  return coversAllUnits(access, 'MEMBER_MANAGE', units.map((u) => ({ businessId: u.businessId, branchId: u.branchId, branchBusinessId: u.branch?.businessId })));
}
