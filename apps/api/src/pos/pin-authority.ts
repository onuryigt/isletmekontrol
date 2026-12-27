/**
 * Yetkisi artan kişinin PIN'i. PIN'i belirleyen kişi onu bilir; kişi sonradan
 * başkasının işlemini onaylayabilir ya da kasayı yönetebilir hale gelirse o
 * PIN'i bilen de aynı işi yapabilirdi. Bu yüzden POS_APPROVE ya da POS_MANAGE
 * iznini ilk kez ya da yeni bir şubede kazanan kişinin, kendisinin seçmediği
 * PIN'i kaldırılır (`removeGivenPin`); o PIN'le açılmış kasa oturumları da
 * biter.
 *
 * Bir şubede onay veren kişinin orada POS_REFUND ya da POS_PAYMENT_VOID
 * kazanması da böyledir: iade ya da ödeme silme onaycısı olur ve PIN'ini
 * belirlemiş olan müdür kendi iadesini onun adına onaylayabilirdi (PIN yazma
 * kuralı: `refund-rule.assertApproverPinKept`). Onay vermeyen kasiyerin iade
 * izni kazanması PIN'ini düşürmez. Bu yetkileri kazanmayan kişide hiçbir şey
 * değişmez.
 *
 * Süreli geri alınan izin yitirilmiş sayılmaz (`MemberAccess.lasting`): eklemek ya
 * da kaldırmak PIN'i düşürmez, süre dolunca da bilinen PIN'le yetki doğmaz;
 * kalıcı geri almaya süre konması ise izni kazandırır.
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

/** Yalnız aynı şubede POS_APPROVE ile birlikte sayılan izinler. */
const APPROVER_ONLY = ['POS_REFUND', 'POS_PAYMENT_VOID'];

/** Kişi → "izin şube" çiftleri. */
export type PinAuthority = Map<string, Set<string>>;

export async function pinAuthority(tx: Tx, accountId: string, who: Pick<MemberFilter, 'ids' | 'roleId'>): Promise<PinAuthority> {
  const members = await membersWithAccess(tx, accountId, { ...who, anyStatus: true, everyModule: true });
  const branches = members.length ? await tx.branch.findMany({ select: { id: true, businessId: true } }) : [];
  return new Map(
    members.map(({ membershipId, lasting }) => {
      const rights = branches.flatMap((b) => {
        const counted = lasting.scopeCoversBranch('POS_APPROVE', b) ? [...PIN_AUTHORITY, ...APPROVER_ONLY] : PIN_AUTHORITY;
        return counted.filter((p) => lasting.scopeCoversBranch(p, b)).map((p) => `${p} ${b.id}`);
      });
      return [membershipId, new Set(rights)];
    }),
  );
}

/** Yetkisi artanlardan PIN'i kaldırılan kişiler. `before`da olmayan kişi yeni katılmıştır. */
export async function dropGivenPins(tx: Tx, accountId: string, before: PinAuthority, who: Pick<MemberFilter, 'ids' | 'roleId'>): Promise<string[]> {
  const removed: string[] = [];
  for (const [id, now] of await pinAuthority(tx, accountId, who)) {
    const had = before.get(id);
    if ([...now].some((right) => !had?.has(right)) && (await removeGivenPin(tx, accountId, id))) removed.push(id);
  }
  return removed;
}
