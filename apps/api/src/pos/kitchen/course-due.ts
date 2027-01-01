import type { Tx } from '../../db/prisma.service';

interface ItemRow { ticketId: string; course: number | null; status: string; sentAt: Date | null; readyAt: Date | null; servedAt: Date | null }
interface CourseRow { ticketId: string; number: number; status: string }

const MINUTE = 60_000;
/** Yeterli kayıt yokken beklenen ara (dk). */
const DEFAULT_GAP = 20;
const MIN_GAP = 10;
const MAX_GAP = 45;
const MIN_VISITS = 20;

const doneAt = (i: ItemRow) => i.servedAt ?? i.readyAt;

function byTicket<T extends { ticketId: string }>(rows: readonly T[]): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const r of rows) { const list = out.get(r.ticketId); if (list) list.push(r); else out.set(r.ticketId, [r]); }
  return out;
}

/** Sıradaki marşın gönderilmesi gereken an. Önceki marşlar hazır işaretlenmediyse bilinmez ve yazılmaz. */
export function courseDue(courses: readonly CourseRow[], items: readonly ItemRow[], gap: number): Map<string, Date> {
  const out = new Map<string, Date>(), rows = byTicket(items);
  for (const [ticketId, list] of byTicket(courses)) {
    const held = new Set(list.filter((c) => c.status === 'HELD').map((c) => c.number));
    const live = (rows.get(ticketId) ?? []).filter((i) => i.course !== null && i.status !== 'VOIDED');
    if (!live.some((i) => i.status === 'HELD' && held.has(i.course!))) continue;
    const sent = live.filter((i) => i.status !== 'HELD');
    if (!sent.length || sent.some((i) => !doneAt(i))) continue;
    out.set(ticketId, new Date(Math.max(...sent.map((i) => doneAt(i)!.getTime())) + gap * MINUTE));
  }
  return out;
}

/** Şubenin olağan arası (dk): önceki marş bitince sonrakinin gönderilmesine kadar geçen süre; on geçişten dokuzu bu sürede olur. */
export function usualGap(items: readonly ItemRow[]): number {
  const gaps: number[] = [];
  for (const list of byTicket(items).values()) {
    const sent = list.filter((i) => i.course !== null && i.sentAt && i.status !== 'VOIDED');
    const numbers = [...new Set(sent.map((i) => i.course!))].sort((a, b) => a - b);
    for (const n of numbers.slice(1)) {
      const fired = Math.min(...sent.filter((i) => i.course === n).map((i) => i.sentAt!.getTime()));
      const before = sent.filter((i) => i.course! < n);
      if (before.some((i) => !doneAt(i))) continue;
      gaps.push(Math.max(0, fired - Math.max(...before.map((i) => doneAt(i)!.getTime()))));
    }
  }
  if (gaps.length < MIN_VISITS) return DEFAULT_GAP;
  gaps.sort((a, b) => a - b);
  return Math.min(MAX_GAP, Math.max(MIN_GAP, Math.round(gaps[Math.ceil(gaps.length * 0.9) - 1] / MINUTE)));
}

const SELECT = { ticketId: true, course: true, status: true, sentAt: true, readyAt: true, servedAt: true } as const;
const KEEP = 6 * 60 * MINUTE;
const gaps = new Map<string, { gap: number; at: number }>();

/** Açık adisyonlardan sıradaki marşı bekleyenler. Bekleyen marş yoksa tek küçük sorgudur; olağan ara altı saat saklanır. */
export async function dueCourses(tx: Tx, branchId: string, ticketIds: readonly string[], now: Date): Promise<Map<string, Date>> {
  if (!ticketIds.length) return new Map();
  const held = await tx.posKitchenItem.findMany({ where: { branchId, status: 'HELD', course: { not: null }, ticketId: { in: [...ticketIds] } }, select: { ticketId: true }, distinct: ['ticketId'] });
  if (!held.length) return new Map();
  const ids = held.map((h) => h.ticketId);
  const courses = await tx.posTicketCourse.findMany({ where: { ticketId: { in: ids } }, select: { ticketId: true, number: true, status: true } });
  const items = await tx.posKitchenItem.findMany({ where: { ticketId: { in: ids }, course: { not: null } }, select: SELECT });
  let usual = gaps.get(branchId);
  if (!usual || now.getTime() - usual.at > KEEP) {
    const past = await tx.posKitchenItem.findMany({
      where: { branchId, status: { in: ['READY', 'SERVED'] }, course: { not: null }, sentAt: { gte: new Date(now.getTime() - 30 * 24 * 60 * MINUTE) } },
      select: SELECT, orderBy: { sentAt: 'desc' }, take: 3000,
    });
    usual = { gap: usualGap(past), at: now.getTime() };
    gaps.set(branchId, usual);
  }
  return courseDue(courses, items, usual.gap);
}
