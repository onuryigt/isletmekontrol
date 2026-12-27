/**
 * Bir kişinin (ya da bir roldeki herkesin) yetkisini değiştiren işlemin kasaya
 * etkisi, tek yerde: yetkisi artanın başkasının verdiği PIN'i kaldırılır
 * (`pin-authority`), satış yetkisini yitirenin kurye vardiyası sorulur
 * (`courier-guard`).
 *
 * `beginMemberChange` hesabın PIN kilidini ve paket kilitlerini alır; işlem
 * `runPinTx` ile açılmış, üyelik satırı henüz kilitlenmemiş olmalıdır. Değişiklik
 * yazıldıktan sonra `finishMemberChange` çağrılır.
 */
import type { Access } from '../access/access';
import type { Tx } from '../db/prisma.service';
import { lockCourierShifts, sellingShifts, settleCourierShifts, type CourierShift } from './delivery/courier-guard';
import type { MemberFilter } from './members';
import { lockAccountPins } from './pin-assign';
import { dropGivenPins, pinAuthority, type PinAuthority } from './pin-authority';

type Who = { ids: string[] } | { roleId: string };

export interface MemberChange {
  who: Pick<MemberFilter, 'ids' | 'roleId'>;
  authority: PinAuthority;
  shifts: CourierShift[];
  selling: Set<string>;
}

export async function beginMemberChange(tx: Tx, accountId: string, who: Who): Promise<MemberChange> {
  await lockAccountPins(tx, accountId);
  const ids = 'ids' in who ? who.ids : (await tx.membership.findMany({ where: { roleId: who.roleId }, select: { id: true } })).map((m) => m.id);
  const shifts = await lockCourierShifts(tx, accountId, ids);
  return { who, shifts, selling: await sellingShifts(tx, accountId, shifts, who), authority: await pinAuthority(tx, accountId, who) };
}

/** PIN'i kaldırılan kişi sayısını döner. */
export async function finishMemberChange(tx: Tx, access: Access, change: MemberChange): Promise<number> {
  const still = await sellingShifts(tx, access.accountId, change.shifts, change.who);
  await settleCourierShifts(tx, access, change.shifts.filter((s) => change.selling.has(s.id) && !still.has(s.id)), !!change.who.roleId);
  return (await dropGivenPins(tx, access.accountId, change.authority, change.who)).length;
}
