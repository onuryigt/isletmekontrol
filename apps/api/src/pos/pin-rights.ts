/**
 * Kim kimin PIN'ini yönetebilir? PIN'i belirleyen kişi kasada o kişi olarak
 * oturum açabilir; bu yüzden kimse kendininkinden geniş yetkili birinin
 * PIN'ini belirleyemez, üretemez, kaldıramaz ve durumunu göremez.
 *
 *  - Kişi kendi PIN'ini her zaman yönetir (satış yetkisi varsa).
 *  - Hesap sahibinin PIN'ini yalnız hesap sahibi yönetir.
 *  - Diğerlerinde yetkili, kişinin satış yaptığı şubelerden en az birini
 *    POS_MANAGE ile kapsar ve kişinin PIN'le kullanılabilen izinlerini en az
 *    aynı kapsamla taşır (rolü ve kişiye özel istisnalarıyla;
 *    `Access.holdsAllOf`). Panel izinleri sayılmaz: PIN'i bilen onlara
 *    ulaşamaz (`PIN_PERMISSIONS`).
 *  - Süreli geri alınmış izin de sayılır (`MemberAccess.lasting`): süre dolunca
 *    izin geri gelir, PIN aynı kalır.
 *  - Kişi kasada başkasının işlemini onaylayabiliyor ya da kasayı
 *    yönetebiliyorsa, bunu yapabildiği açık şubelerin hepsi yetkilide de olmalıdır:
 *    izin aynı olsa da iki şubenin müdürü tek şubenin müdüründen geniştir.
 *    Kasiyer ve garsonda aranmaz; iki şubede çalışanın PIN'ini iki müdür de
 *    verebilir.
 */
import type { Access, BranchRef } from '../access/access';
import { PIN_PERMISSIONS } from '../access/till-permissions';
import type { MemberAccess } from './members';

export type PinRight = 'OK' | 'NOT_SELLER' | 'NOT_COVERED' | 'WIDER_RIGHTS';

/** Kasada başkası adına karar verdiren izinler. */
export const PIN_AUTHORITY = ['POS_MANAGE', 'POS_APPROVE'] as const;

/** `branches`: hesabın açık şubeleri. */
export function pinRight(access: Access, target: Pick<MemberAccess, 'membershipId' | 'access' | 'lasting'>, branches: BranchRef[]): PinRight {
  const sells = branches.filter((b) => target.access.coversBranch('POS_SELL', b));
  if (!sells.length) return 'NOT_SELLER';
  if (target.membershipId === access.membershipId) return 'OK';
  if (!sells.some((b) => access.coversBranch('POS_MANAGE', b))) return 'NOT_COVERED';
  if (access.isOwner) return 'OK';
  // Modülün bir şubede kapalı olması yetkiyi daraltmaz: iki tarafta da yalnız kapsama bakılır.
  const reaches = PIN_AUTHORITY.every((p) => branches.every((b) => !target.lasting.scopeCoversBranch(p, b) || access.scopeCoversBranch(p, b)));
  return reaches && access.holdsAllOf(target.lasting, (p) => PIN_PERMISSIONS.has(p)) ? 'OK' : 'WIDER_RIGHTS';
}
