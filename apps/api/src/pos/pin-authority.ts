/**
 * Yetkisi artan kişinin PIN'i. PIN'i belirleyen kişi onu bilir; kişi sonradan
 * başkasının işlemini onaylayabilir ya da kasayı yönetebilir hale gelirse o
 * PIN'i bilen de aynı işi yapabilirdi. Bu yüzden POS_APPROVE ya da POS_MANAGE
 * iznini ilk kez ya da yeni bir şubede kazanan kişinin, kendisinin seçmediği
 * PIN'i kaldırılır (`removeGivenPin`); o PIN'le açılmış kasa oturumları da
 * biter. Bu izinleri kazanmayan kişide hiçbir şey değişmez.
 *
 * Kullanım: `lockAccountPins` alındıktan sonra, değişiklikten önce
 * `pinAuthority`; değişiklik yazıldıktan sonra `dropGivenPins`. Pasif kişi de
 * sayılır (PIN'i durur, etkinleşince geçerlidir), kapalı modül de (açılınca
 * yetki kendiliğinden geri gelir).
 */
import type { Tx } from '../db/prisma.service';
import { membersWithAccess, type MemberFilter } from './members';
import { removeGivenPin } from './pin-assign';
import { PIN_AUTHORITY } from './pin-rights';

/** Kişi → "izin şube" çiftleri. */
export type PinAuthority = Map<string, Set<string>>;

export async function pinAuthority(tx: Tx, accountId: string, who: Pick<MemberFilter, 'ids' | 'roleId'>): Promise<PinAuthority> {
  const members = await membersWithAccess(tx, accountId, { ...who, anyStatus: true, everyModule: true });
  const branches = members.length ? await tx.branch.findMany({ select: { id: true, businessId: true } }) : [];
  return new Map(
    members.map((m) => [m.membershipId, new Set(PIN_AUTHORITY.flatMap((p) => branches.filter((b) => m.access.scopeCoversBranch(p, b)).map((b) => `${p} ${b.id}`)))]),
  );
}

/** Yetkisi artanlardan PIN'i kaldırılan kişi sayısı. `before`da olmayan kişi yeni katılmıştır. */
export async function dropGivenPins(tx: Tx, accountId: string, before: PinAuthority, who: Pick<MemberFilter, 'ids' | 'roleId'>): Promise<number> {
  let removed = 0;
  for (const [id, now] of await pinAuthority(tx, accountId, who)) {
    const had = before.get(id);
    if ([...now].some((right) => !had?.has(right)) && (await removeGivenPin(tx, accountId, id))) removed += 1;
  }
  return removed;
}
