/**
 * Kasa personelinin yetki tavanı. Kasa personeli (e-postasız, yalnız PIN ile
 * çalışan kişi) rolünden ya da kişiye özel istisnadan ne gelirse gelsin yalnız
 * buradaki izinleri, en çok bağlı olduğu şubelerde kullanır.
 *
 * Liste açık sayımdır: PERMISSIONS'a eklenen yeni izin buraya yazılana kadar
 * kasa personelinde etkisizdir. Kasada kullanılan yeni bir izin hazır rollere
 * eklendiğinde buraya da eklenir (till-permissions.spec.ts bunu denetler).
 */
import type { PermissionScope } from '@prisma/client';

import type { PermissionKey } from './permissions';

export const TILL_PERMISSIONS: readonly PermissionKey[] = [
  'POS_SELL', 'POS_TAKE_PAYMENT', 'POS_REPRINT', 'POS_TABLE_TAKEOVER', 'POS_STOCK_OUT', 'POS_ASSIGN_WAITER',
  'POS_MOVE_TABLE', 'POS_MERGE_TABLE', 'POS_MOVE_LINES', 'POS_TREAT', 'POS_VOID', 'POS_TICKET_CANCEL', 'POS_WASTE',
  'POS_DISCOUNT', 'POS_PRICE_OVERRIDE', 'POS_PRICE_INCREASE', 'POS_PAYMENT_VOID', 'POS_PAYMENT_EDIT', 'POS_REFUND',
  'POS_UNPAID', 'POS_LOYALTY', 'POS_REOPEN', 'POS_CASH_DRAWER', 'POS_RESERVATION', 'LOYALTY_OPERATE',
  'BUSINESS_VIEW', 'BRANCH_VIEW', 'SHIFT_VIEW', 'ATTENDANCE_SELF', 'ATTENDANCE_VIEW', 'LEAVE_REQUEST', 'TASK_VIEW',
  'COUNT_SUBMIT', 'BONUS_SELF',
];
const TILL_SET: ReadonlySet<string> = new Set(TILL_PERMISSIONS);

export interface ScopedPermission {
  permission: string;
  scope: PermissionScope;
}

/** Bu izin bu kapsamla kasa personeline verilebilir mi? */
export function tillAllows({ permission, scope }: ScopedPermission): boolean {
  return TILL_SET.has(permission) && (scope === 'BRANCH' || scope === 'OWN');
}

/**
 * Tavanı uygular: listede olmayan izin düşer, şubeden geniş kapsam şubeye iner.
 * Kapsamı genişletilen rol kişiyi kasadan düşürmez, fazlasını da vermez.
 */
export function applyTillCeiling(perms: Map<string, PermissionScope>): void {
  for (const [permission, scope] of perms) {
    if (!TILL_SET.has(permission)) perms.delete(permission);
    else if (!tillAllows({ permission, scope })) perms.set(permission, 'BRANCH');
  }
}

export interface TillRoleProblem {
  blockedReason: 'NO_SELL' | 'NOT_TILL_PERMISSION';
  /** Kasa personeline verilemeyen izinler; yalnız NOT_TILL_PERMISSION'da dolu. */
  blockedPermissions: ScopedPermission[];
}

/** Rol kasa personeline verilebiliyorsa null. */
export function tillRoleProblem(role: { isOwner: boolean; permissions: ScopedPermission[] }): TillRoleProblem | null {
  if (!role.isOwner && !role.permissions.some((p) => p.permission === 'POS_SELL')) return { blockedReason: 'NO_SELL', blockedPermissions: [] };
  const blockedPermissions = role.permissions.filter((p) => !tillAllows(p)).map(({ permission, scope }) => ({ permission, scope }));
  return role.isOwner || blockedPermissions.length ? { blockedReason: 'NOT_TILL_PERMISSION', blockedPermissions } : null;
}
