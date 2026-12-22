/** Kişi listesindeki satır: GET /members ve kasa personeli ekleme aynı biçimi döner. */
import { emailText, loginTypeOf } from './login-type';

export const MEMBER_ROW_INCLUDE = {
  user: { select: { id: true, fullName: true, email: true, phone: true, tillAccountId: true } },
  role: { select: { id: true, name: true, isOwner: true } },
  units: { include: { branch: { select: { businessId: true } } } },
} as const;

interface MemberRowSource {
  id: string;
  status: 'ACTIVE' | 'DISABLED';
  hiredOn: Date | null;
  shiftEnabled: boolean;
  leftOn: Date | null;
  leaveReason: string | null;
  user: { id: string; fullName: string; email: string | null; phone: string | null; tillAccountId: string | null };
  role: { id: string; name: string; isOwner: boolean };
  units: { businessId: string | null; branchId: string | null }[];
}

export function memberRow(m: MemberRowSource) {
  return {
    id: m.id,
    status: m.status,
    loginType: loginTypeOf(m.user),
    user: { id: m.user.id, fullName: m.user.fullName, email: emailText(m.user.email), phone: m.user.phone },
    role: m.role,
    units: m.units.map((u) => ({ businessId: u.businessId, branchId: u.branchId })),
    // Personel kartı (39. aşama): işe giriş, mesai ve ayrılış.
    hiredOn: m.hiredOn ? m.hiredOn.toISOString().slice(0, 10) : null,
    shiftEnabled: m.shiftEnabled,
    leftOn: m.leftOn ? m.leftOn.toISOString().slice(0, 10) : null,
    leaveReason: m.leaveReason,
  };
}
