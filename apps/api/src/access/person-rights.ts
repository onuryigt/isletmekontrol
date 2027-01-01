/**
 * Kim kimin yetkisini ve çalışma durumunu değiştirebilir? Kimse kendininkinden
 * geniş yetkili birine dokunamaz; hesap sahibine yalnız hesap sahibi dokunur.
 *
 * Kişinin her izni sayılsaydı, satış yetkisi olmayan insan kaynakları rolü
 * sıradan kasiyerin ayrılışını bile kaydedemezdi. Bu yüzden yalnız "sıradan"
 * olmayan izinler karşılaştırılır:
 *
 *  - Yetki değişikliği (rol, birim, kişiye özel izin): Personel rolünün ve
 *    kasa personelinin izinleri sıradandır.
 *  - Çalışma durumu (pasife alma, çıkarma, işten çıkış ve geri alınması):
 *    Vardiya Sorumlusu ve Denetçi rollerininkiler de sıradandır.
 *
 * Listede olmayan her izin, sonradan eklenenler dahil, sayılır. Sayılan izni
 * yetkili en az aynı kapsamla ve kişinin onu taşıdığı bütün açık şubelerde
 * taşımalıdır. "Kendisi" kapsamındaki izin başkası üzerinde yetki vermez.
 */
import { ForbiddenException } from '@nestjs/common';

import type { Tx } from '../db/prisma.service';
import { membersWithAccess } from '../pos/members';
import type { Access, BranchRef } from './access';
import { PERMISSIONS } from './permissions';
import { ROLE_TEMPLATES } from './role-templates';
import { TILL_PERMISSIONS } from './till-permissions';

export type PersonChange = 'RIGHTS' | 'EMPLOYMENT';

const presets = (...keys: string[]) => ROLE_TEMPLATES.filter((r) => keys.includes(r.key)).flatMap((r) => r.permissions.map(([permission]) => permission as string));
const ORDINARY: Record<PersonChange, ReadonlySet<string>> = {
  RIGHTS: new Set([...TILL_PERMISSIONS, ...presets('STAFF')]),
  EMPLOYMENT: new Set([...TILL_PERMISSIONS, ...presets('STAFF', 'SHIFT_LEAD', 'AUDITOR')]),
};

/** `branches`: hesabın açık şubeleri. Birimlerin kapsanması (MEMBER_MANAGE) ayrıca denetlenir. */
export function mayChangePerson(access: Access, target: Access, change: PersonChange, branches: BranchRef[]): boolean {
  if (access.isOwner) return true;
  if (target.isOwner) return false;
  const counted = (p: string) => !ORDINARY[change].has(p);
  return (
    access.holdsAllOf(target, counted) &&
    PERMISSIONS.every(({ key }) => !counted(key) || branches.every((b) => !target.scopeCoversBranch(key, b) || access.scopeCoversBranch(key, b)))
  );
}

/** Çalışan, vardiya sorumlusu ve denetçide olmayan bir yetkisi (para, personel, ayar) var mı? */
export const hasWideRights = (target: Access) => target.isOwner || PERMISSIONS.some(({ key }) => !ORDINARY.EMPLOYMENT.has(key) && target.has(key));

/** Kişinin bugünkü yetkisine göre hangi değişiklikler yapılabilir? Pasif ve ayrılmış kişi de değerlendirilir. */
export async function personChanges(tx: Tx, access: Access, membershipId: string): Promise<Record<PersonChange, boolean>> {
  if (access.isOwner) return { RIGHTS: true, EMPLOYMENT: true };
  const [target] = await membersWithAccess(tx, access.accountId, { ids: [membershipId], anyStatus: true, regions: true });
  if (!target) return { RIGHTS: false, EMPLOYMENT: false };
  const branches = await tx.branch.findMany({ where: { archivedAt: null }, select: { id: true, businessId: true } });
  return { RIGHTS: mayChangePerson(access, target.access, 'RIGHTS', branches), EMPLOYMENT: mayChangePerson(access, target.access, 'EMPLOYMENT', branches) };
}

/** Kişi kilitlendikten sonra, değişiklikten önce çağrılır. */
export async function assertMayChange(tx: Tx, access: Access, membershipId: string, ...changes: PersonChange[]): Promise<void> {
  if (!changes.length) return;
  const may = await personChanges(tx, access, membershipId);
  if (changes.every((c) => may[c])) return;
  throw new ForbiddenException({ statusCode: 403, code: 'MEMBER_WIDER_RIGHTS', message: 'Bu kişinin yetkileri sizinkinden geniş. Bu değişikliği daha yetkili bir yönetici yapabilir.' });
}
