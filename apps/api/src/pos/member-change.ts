/**
 * Bir kişinin (ya da bir roldeki herkesin) yetkisini değiştiren işlemin kasaya
 * etkisi, tek yerde: yetkisi artanın başkasının verdiği PIN'i kaldırılır
 * (`pin-authority`), satış yetkisini yitirenin kurye vardiyası sorulur
 * (`courier-guard`), kişinin oturumunun açık olduğu kasalar yetkileri yeniden okur.
 *
 * `beginMemberChange` hesabın PIN kilidini ve paket kilitlerini alır; işlem
 * `runPinTx` ile açılmış, üyelik satırı henüz kilitlenmemiş olmalıdır. Değişiklik
 * yazıldıktan sonra `finishMemberChange` çağrılır.
 */
import type { Access } from '../access/access';
import type { Tx } from '../db/prisma.service';
import { onCommit } from '../db/request-context';
import { lockCourierShifts, sellingShifts, settleCourierShifts, type CourierShift } from './delivery/courier-guard';
import type { PosEventsService } from './events.service';
import type { MemberFilter } from './members';
import { lockAccountPins } from './pin-assign';
import { dropGivenPins, pinAuthority, type PinAuthority } from './pin-authority';

type Who = { ids: string[] } | { roleId: string };

export interface MemberChange {
  who: Pick<MemberFilter, 'ids' | 'roleId'>;
  authority: PinAuthority;
  shifts: CourierShift[];
  selling: Set<string>;
  /** Kişilerin kasada oturumunun açık olduğu şubeler; pasife alınanın oturumu işlemde silindiği için baştan okunur. */
  branchIds: string[];
}

async function signedInBranches(tx: Tx, membershipIds: string[]): Promise<string[]> {
  if (!membershipIds.length) return [];
  const grants = await tx.posAccessGrant.findMany({
    where: { membershipId: { in: membershipIds }, kind: 'SESSION', expiresAt: { gt: new Date() } },
    select: { terminalId: true },
    distinct: ['terminalId'],
  });
  if (!grants.length) return [];
  const terminals = await tx.posTerminal.findMany({ where: { id: { in: grants.map((g) => g.terminalId) } }, select: { branchId: true }, distinct: ['branchId'] });
  return terminals.map((t) => t.branchId);
}

export async function beginMemberChange(tx: Tx, accountId: string, who: Who): Promise<MemberChange> {
  await lockAccountPins(tx, accountId);
  const ids = 'ids' in who ? who.ids : (await tx.membership.findMany({ where: { roleId: who.roleId }, select: { id: true } })).map((m) => m.id);
  const shifts = await lockCourierShifts(tx, accountId, ids);
  return { who, shifts, branchIds: await signedInBranches(tx, ids), selling: await sellingShifts(tx, accountId, shifts, who), authority: await pinAuthority(tx, accountId, who) };
}

/** PIN'i kaldırılan kişi sayısını döner. Kasalara haber, işlem kaydedilince gider. */
export async function finishMemberChange(tx: Tx, access: Access, change: MemberChange, events: PosEventsService): Promise<number> {
  if (change.branchIds.length) onCommit(() => events.publish(change.branchIds, { type: 'settings' }));
  const still = await sellingShifts(tx, access.accountId, change.shifts, change.who);
  await settleCourierShifts(tx, access, change.shifts.filter((s) => change.selling.has(s.id) && !still.has(s.id)), !!change.who.roleId);
  return (await dropGivenPins(tx, access.accountId, change.authority, change.who)).length;
}
