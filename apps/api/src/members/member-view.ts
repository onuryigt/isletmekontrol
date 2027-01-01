/**
 * Personelin gözünden görmenin sınırları (saf kurallar).
 *
 * Yetki: kişinin izinlerinden yalnız bakanın da taşıdıkları kalır. Bir izin,
 * kişinin onu kullandığı bütün işletme ve şubelerde bakanda da en az aynı
 * kapsamla yoksa tümüyle düşer (kısmen gösterilmez). "Kendisi" kapsamındaki
 * izinlerden yalnız kişinin vardiyası, mesaisi ve görevleri kalır (`OWN_WORK`);
 * kişiye özel alanlar hiç taşınmaz.
 *
 * Kimlik: görüntüleme kişinin kendisi sayılmaz. İstekler kişinin üyelik ve
 * kullanıcı kimliğiyle değil, görüntülemenin kimliğiyle çalışır; "kendi
 * kaydım" diye açılan yerler kişinin kaydını getirmez. Tek istisna, bakanın
 * zaten gördüğü vardiya, mesai ve görev listeleridir. Kişinin kendi hakkında
 * göremediği kayıtlar (uyarı, ikaz, düzeltme isteği) hem bakan hem görülen
 * kişi için kapalı kalır (`Access.isAbout`).
 *
 * Yollar: izin bildirmeyen uç, aşağıdaki listede yoksa kapalıdır.
 */
import type { Access, BranchRef } from '../access/access';
import { PERMISSIONS, SCOPE_RANK } from '../access/permissions';

/** Kişinin asistanı, dış asistan bağlantıları ve destek yazışmaları. */
export const PRIVATE_PERMISSIONS = new Set(['AI_USE', 'AI_CONNECT', 'AI_MANAGE', 'SUPPORT_CREATE']);

/** Kişinin kendi vardiyası, mesaisi ve görevleri: işi gösterir, özel değildir. */
export const OWN_WORK = ['SHIFT_VIEW', 'ATTENDANCE_VIEW', 'TASK_VIEW'] as const;
export type OwnWork = (typeof OWN_WORK)[number];
const OWN_WORK_PATHS: Record<OwnWork, RegExp> = { SHIFT_VIEW: /^\/shifts$/, ATTENDANCE_VIEW: /^\/attendance$/, TASK_VIEW: /^\/tasks(\/(day|calendar))?$/ };

export interface ViewScope {
  /** Hesabın bütün şube ve işletmeleri (kapatılanlar dahil). */
  branches: BranchRef[];
  businessIds: string[];
  /** Kişinin çalıştığı ve bu türden kaydı olan şubeler. */
  worksAt: Record<OwnWork, string[]>;
  viewId: string;
  path: string;
}

export function viewedAccess(person: Access, viewer: Access, s: ViewScope): Access {
  // Kişinin kendi işini yalnız o işi her şubede görebilen kişi görür.
  const seesWork = (key: OwnWork) => {
    const at = new Set(s.worksAt[key]);
    return s.branches.every((b) => !at.has(b.id) || viewer.scopeCoversBranch(key, b));
  };
  const shared = PERMISSIONS.map((p) => p.key as string).filter((key) => {
    const theirs = person.scopeOf(key);
    const mine = viewer.scopeOf(key);
    if (!theirs || !mine || PRIVATE_PERMISSIONS.has(key)) return false;
    if (theirs === 'OWN') return isOwnWork(key) && mine !== 'OWN' && seesWork(key);
    return (
      SCOPE_RANK[mine] >= SCOPE_RANK[theirs] &&
      s.branches.every((b) => !person.scopeCoversBranch(key, b) || viewer.scopeCoversBranch(key, b)) &&
      s.businessIds.every((id) => !person.coversBusiness(key, id) || viewer.coversBusiness(key, id))
    );
  });
  const work = OWN_WORK.find((key) => OWN_WORK_PATHS[key].test(s.path));
  const own = !!work && shared.includes(work) && seesWork(work);
  return person.only(new Set(shared), {
    userId: s.viewId,
    membershipId: own ? person.membershipId : s.viewId,
    // Hesap sahibi kendi hakkındaki kayıtları zaten görür.
    about: viewer.isOwner ? [person.membershipId] : [person.membershipId, viewer.membershipId],
  });
}

const isOwnWork = (key: string): key is OwnWork => (OWN_WORK as readonly string[]).includes(key);

/** Kişinin kendine ait sayfaları: izni olsa da açılmaz. */
const PRIVATE_PATHS = [
  /(^|\/)(my|mine|me|my-file|received)(\/|$)/,
  /^\/(notifications|hq-messages|feedback|support|ai|overview\/mobile)(\/|$)/,
  /^\/members\/:id\/(sessions|phone-link|view)(\/|$)/,
];

/** İzin bildirmeyen, yetkiyi kendi içinde denetleyen iş ekranları. */
const SELF_CHECKED_PATHS = [
  /^\/me\/access$/,
  /^\/(modules|network-branch-regions|search)$/,
  /^\/modules\/branches\/:branchId\/runtime$/,
  /^\/settings\/overview$/,
  /^\/overview\/(daily|today|team|people|activity|recent-entries)$/,
  /^\/(accounting|finance|production|purchasing|stock|loyalty|mobile-admin)(\/|$)/,
  /^\/personnel\/people\/:id(\/overview)?$/,
  /^\/pos\/(kitchen|waiter-calls)\/report$/,
  /^\/pos\/accounting\/:branchId(\/|$)/,
  /^\/(ack-documents|training|training-needs|training-sessions)(\/|$)/,
  /^\/inspection-surveys\/summary$/,
  /^\/attendance\/late$/,
  /^\/leaves$/,
];

/** `path`: sunucudaki yol kalıbı. `guarded`: uç bir izin bildiriyor. */
export function memberViewOpens(path: string, guarded: boolean): boolean {
  if (path === '/me/access') return true;
  if (PRIVATE_PATHS.some((p) => p.test(path))) return false;
  return guarded || SELF_CHECKED_PATHS.some((p) => p.test(path));
}
