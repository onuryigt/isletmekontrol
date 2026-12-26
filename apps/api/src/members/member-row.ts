/** Kişi listesindeki satır: GET /members ve kasa personeli ekleme aynı biçimi döner. */
import type { Access } from '../access/access';
import { managesMember } from '../access/member-visibility';
import { emailText, loginTypeOf } from './login-type';
import { memberVersion } from './member-version';
import { canRemoveTillStaff } from './till-rules';

export const MEMBER_ROW_INCLUDE = {
  user: { select: { id: true, fullName: true, email: true, phone: true, tillAccountId: true } },
  role: { select: { id: true, name: true, isOwner: true } },
  units: { include: { branch: { select: { businessId: true, archivedAt: true } } } },
} as const;

interface UnitSource {
  businessId: string | null;
  branchId: string | null;
  branch: { businessId: string; archivedAt: Date | null } | null;
}

/**
 * Kişinin birimleri, yetkilinin gözünden. Yetkilinin seçebildiği şubeler
 * arasında olmayan şube iki nedenle gizlidir ve ekran ikisini ayırmalıdır:
 * `archived` şube kapatılmıştır, kişi oradan çıkarılabilir; `locked` şubede
 * yetkilinin PIN yönetme yetkisi yoktur, kasa personelini oradan çıkaramaz.
 * Şubenin adı verilmez, yalnız zaten yanıtta olan kimliği işaretlenir.
 */
export function unitViews(access: Access, m: { user: { tillAccountId: string | null }; units: UnitSource[] }) {
  const till = loginTypeOf(m.user) === 'TILL';
  return m.units.map((u) => ({
    businessId: u.businessId,
    branchId: u.branchId,
    archived: !!u.branch?.archivedAt,
    locked: till && !!u.branch && !canRemoveTillStaff(access, { id: u.branchId!, businessId: u.branch.businessId, archivedAt: u.branch.archivedAt }),
  }));
}

interface MemberRowSource {
  id: string;
  userId: string;
  roleId: string;
  status: 'ACTIVE' | 'DISABLED';
  hiredOn: Date | null;
  shiftEnabled: boolean;
  leftOn: Date | null;
  leaveReason: string | null;
  leaveNote: string | null;
  departedAt: Date | null;
  user: { id: string; fullName: string; email: string | null; phone: string | null; tillAccountId: string | null };
  role: { id: string; name: string; isOwner: boolean };
  units: UnitSource[];
}

export function memberRow(access: Access, m: MemberRowSource) {
  return {
    id: m.id,
    /** Değişiklik isteklerinde `expectedVersion` olarak geri gönderilir. */
    version: memberVersion(m),
    status: m.status,
    loginType: loginTypeOf(m.user),
    user: { id: m.user.id, fullName: m.user.fullName, email: emailText(m.user.email), phone: m.user.phone },
    role: m.role,
    units: unitViews(access, m),
    // Personel kartı (39. aşama): işe giriş, mesai ve ayrılış.
    hiredOn: m.hiredOn ? m.hiredOn.toISOString().slice(0, 10) : null,
    shiftEnabled: m.shiftEnabled,
    leftOn: m.leftOn ? m.leftOn.toISOString().slice(0, 10) : null,
    leaveReason: m.leaveReason,
    /** Kişinin bütün birimlerini yönetebilir mi? Kaydetme de aynı kurala bakar. */
    manageable: managesMember(access, m.units),
  };
}
