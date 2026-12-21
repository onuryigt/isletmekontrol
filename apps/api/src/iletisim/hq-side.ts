/**
 * Genel merkez ↔ şube yazışmasında kişinin hangi yanda durduğu.
 *
 *  - Genel merkez (HQ): hesap sahibi ya da duyuru veya görev yönetimi izni
 *    hesap kapsamında (ya da şubenin işletmesini kapsayan işletme
 *    kapsamında) olan kişi.
 *  - Şube (BRANCH): aynı izinlerden biri yalnız şube kapsamında olan ve o
 *    şubede çalışan kişi (şube müdürü, sorumlu).
 *  - Diğerleri yazışmayı görmez.
 */
import type { Access, BranchRef } from '../access/access';

export type HqSide = 'HQ' | 'BRANCH';

const PERMS = ['ANNOUNCEMENT_MANAGE', 'TASK_MANAGE'] as const;

export function sideFor(access: Access, branch: BranchRef): HqSide | null {
  if (access.isOwner) return 'HQ';
  for (const p of PERMS) {
    const scope = access.scopeOf(p);
    if (scope === 'ACCOUNT') return 'HQ';
    if (scope === 'BUSINESS' && access.coversBusiness(p, branch.businessId)) return 'HQ';
  }
  for (const p of PERMS) if (access.scopeOf(p) === 'BRANCH' && access.coversBranch(p, branch)) return 'BRANCH';
  return null;
}

export const otherSide = (s: HqSide): HqSide => (s === 'HQ' ? 'BRANCH' : 'HQ');

export const HQ_CATEGORIES = ['GENERAL', 'OPERATIONS', 'STOCK', 'STAFF', 'FINANCE', 'TECHNICAL'] as const;
export const HQ_CATEGORY_LABELS: Record<(typeof HQ_CATEGORIES)[number], string> = {
  GENERAL: 'Genel',
  OPERATIONS: 'Operasyon',
  STOCK: 'Stok ve sevkiyat',
  STAFF: 'Personel',
  FINANCE: 'Finans',
  TECHNICAL: 'Teknik',
};

/**
 * Bir yazışmanın kimi beklediği ve gecikip gecikmediği. Son mesajı yazan
 * yan karşı yanı bekler; "yanıt beklenen zaman" geçtiyse gecikmiş sayılır.
 */
export function waitState(
  c: { status: string; lastMessageSide: string; replyDueAt: Date | null },
  me: HqSide,
  now = new Date(),
): { waitingOn: HqSide | null; waitingOnMe: boolean; overdue: boolean } {
  if (c.status !== 'OPEN') return { waitingOn: null, waitingOnMe: false, overdue: false };
  const waitingOn = otherSide(c.lastMessageSide as HqSide);
  return { waitingOn, waitingOnMe: waitingOn === me, overdue: !!c.replyDueAt && c.replyDueAt.getTime() < now.getTime() };
}

/** Bu yanın okunmamış mesajı var mı: son mesaj karşı yandan ve okunma zamanından sonra. */
export function unreadFor(
  c: { lastMessageSide: string; lastMessageAt: Date; hqReadAt: Date | null; branchReadAt: Date | null },
  me: HqSide,
): boolean {
  if (c.lastMessageSide === me) return false;
  const readAt = me === 'HQ' ? c.hqReadAt : c.branchReadAt;
  return !readAt || readAt.getTime() < c.lastMessageAt.getTime();
}
