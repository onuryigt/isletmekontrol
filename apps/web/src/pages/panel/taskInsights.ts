/**
 * Görevler ekranının saf hesapları: kutucuklar, son zamana göre gruplar,
 * kişiye göre yük ve tamamlananların gün gün dökümü. Bileşenden ayrı tutulur
 * ki testle doğrudan sınansın.
 */
import type { Task } from '../../api/types';
import { addDays, dayKey, fmtDay } from '../../lib/format';
import { t as translate, tx } from '../../i18n';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export interface TaskStats {
  open: number;
  overdue: number;
  /** En eski gecikmiş görevin son zamanından bu yana geçen süre (saat). */
  oldestOverdueHours: number | null;
  /** Bugün içinde son zamanı gelen, henüz gecikmemiş açık görevler. */
  dueToday: number;
  noDue: number;
  doneToday: number;
  /** Son 7 günde tamamlanan. */
  done7: number;
  /** Son 7 günde tamamlanıp son zamanı olanlardan zamanında bitenlerin oranı (%). */
  onTimeRate7: number | null;
  lateDone7: number;
}

export const isOverdue = (t: Task, now = new Date()) => t.status === 'OPEN' && !t.awaitingApproval && !!t.dueAt && new Date(t.dueAt) < now;

/** Son zamanından sonra tamamlanan görev. */
export const isLateDone = (t: Task) => t.status === 'DONE' && !!t.dueAt && !!t.completedAt && new Date(t.completedAt) > new Date(t.dueAt);

export function taskStats(tasks: Task[], now = new Date()): TaskStats {
  const today = dayKey(now);
  const weekAgo = now.getTime() - 7 * DAY;
  const open = tasks.filter((t) => t.status === 'OPEN');
  const overdue = open.filter((t) => isOverdue(t, now));
  const done7 = tasks.filter((t) => t.status === 'DONE' && t.completedAt && new Date(t.completedAt).getTime() >= weekAgo);
  const withDue = done7.filter((t) => t.dueAt);
  const late = withDue.filter(isLateDone);
  const oldest = overdue.reduce<number | null>((min, t) => {
    const v = new Date(t.dueAt!).getTime();
    return min === null || v < min ? v : min;
  }, null);
  return {
    open: open.length,
    overdue: overdue.length,
    oldestOverdueHours: oldest === null ? null : Math.floor((now.getTime() - oldest) / HOUR),
    dueToday: open.filter((t) => t.dueAt && !t.awaitingApproval && !isOverdue(t, now) && dayKey(new Date(t.dueAt)) === today).length,
    noDue: open.filter((t) => !t.dueAt).length,
    doneToday: done7.filter((t) => dayKey(new Date(t.completedAt!)) === today).length,
    done7: done7.length,
    onTimeRate7: withDue.length ? Math.round(((withDue.length - late.length) / withDue.length) * 100) : null,
    lateDone7: late.length,
  };
}

/** "3 saat", "2 gün" gibi kısa süre. */
export function spanText(hours: number): string {
  if (hours < 1) return '1 saatten az';
  if (hours < 24) return translate('{n} saat', { n: hours });
  return translate('{floor} gün', { floor: Math.floor(hours / 24) });
}

export type OpenGroupKey = 'overdue' | 'today' | 'week' | 'later' | 'nodue' | 'waiting';
export const OPEN_GROUP_LABEL: Record<OpenGroupKey, string> = {
  overdue: tx('Süresi geçti'),
  today: tx('Bugün'),
  week: tx('Bu hafta'),
  later: tx('Daha sonra'),
  nodue: tx('Son zamanı yok'),
  waiting: tx('Merkez onayında'),
};

export function openGroupOf(t: Task, now = new Date()): OpenGroupKey {
  if (t.awaitingApproval) return 'waiting';
  if (!t.dueAt) return 'nodue';
  const due = new Date(t.dueAt);
  if (due < now) return 'overdue';
  const key = dayKey(due);
  if (key === dayKey(now)) return 'today';
  return key <= dayKey(addDays(now, 7)) ? 'week' : 'later';
}

/** Açık görevler son zamana göre; boş grup gösterilmez, sıra hep aynıdır. */
export function groupOpen(tasks: Task[], now = new Date()): { key: OpenGroupKey; label: string; tasks: Task[] }[] {
  const order: OpenGroupKey[] = ['overdue', 'today', 'week', 'later', 'nodue', 'waiting'];
  const byKey = new Map<OpenGroupKey, Task[]>(order.map((k) => [k, []]));
  for (const t of tasks) if (t.status === 'OPEN') byKey.get(openGroupOf(t, now))!.push(t);
  const due = (t: Task) => (t.dueAt ? new Date(t.dueAt).getTime() : Infinity);
  return order
    .map((key) => ({ key, label: translate(OPEN_GROUP_LABEL[key]), tasks: byKey.get(key)!.sort((a, b) => due(a) - due(b)) }))
    .filter((g) => g.tasks.length > 0);
}

/** Tamamlananlar, tamamlandığı güne göre; en yeni gün başta. */
export function groupDone(tasks: Task[], now = new Date()): { day: string; label: string; tasks: Task[] }[] {
  const map = new Map<string, Task[]>();
  for (const t of tasks) {
    if (t.status !== 'DONE' || !t.completedAt) continue;
    const k = dayKey(new Date(t.completedAt));
    map.set(k, [...(map.get(k) ?? []), t]);
  }
  const today = dayKey(now);
  const yesterday = dayKey(addDays(now, -1));
  return [...map.entries()]
    .sort(([a], [b]) => (a < b ? 1 : -1))
    .map(([day, list]) => ({
      day,
      label: day === today ? translate('Bugün') : day === yesterday ? translate('Dün') : fmtDay(`${day}T12:00:00`),
      tasks: list.sort((a, b) => Date.parse(b.completedAt!) - Date.parse(a.completedAt!)),
    }));
}

/** "" = herkes, "TEAM" = şubedeki herkese verilenler, diğerleri kişi kimliği. */
export interface TaskFilter {
  q: string;
  assignee: string;
}

const fold = (s: string) => s.toLocaleLowerCase('tr-TR');

export function filterTasks(tasks: Task[], f: TaskFilter): Task[] {
  const q = fold(f.q.trim());
  return tasks.filter((t) => {
    if (f.assignee === 'TEAM' && t.assigneeId) return false;
    if (f.assignee && f.assignee !== 'TEAM' && t.assigneeId !== f.assignee) return false;
    if (!q) return true;
    const hay = [t.title, t.description ?? '', t.branchName, t.assigneeName ?? '', ...t.checklist.map((i) => i.text)];
    return hay.some((s) => fold(s).includes(q));
  });
}

/** Görevlerde adı geçen kişiler (süzgeç için), ada göre. */
export function assigneesOf(tasks: Task[]): { id: string; name: string }[] {
  const map = new Map<string, string>();
  for (const t of tasks) if (t.assigneeId && t.assigneeName) map.set(t.assigneeId, t.assigneeName);
  return [...map.entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, 'tr'));
}

export interface WorkloadRow {
  /** Kişi kimliği; şubeye verilen görevlerde `null`. */
  id: string | null;
  name: string;
  open: number;
  overdue: number;
  done7: number;
  lateDone7: number;
}

/** Kişiye göre yük: kimde kaç açık, kaç gecikmiş, son 7 günde kaç bitti. */
export function workload(tasks: Task[], now = new Date()): WorkloadRow[] {
  const weekAgo = now.getTime() - 7 * DAY;
  const rows = new Map<string, WorkloadRow>();
  for (const t of tasks) {
    const key = t.assigneeId ?? 'TEAM';
    const row = rows.get(key) ?? { id: t.assigneeId, name: t.assigneeName ?? translate('Şubedeki herkes'), open: 0, overdue: 0, done7: 0, lateDone7: 0 };
    if (t.status === 'OPEN') {
      row.open++;
      if (isOverdue(t, now)) row.overdue++;
    } else if (t.completedAt && new Date(t.completedAt).getTime() >= weekAgo) {
      row.done7++;
      if (isLateDone(t)) row.lateDone7++;
    }
    rows.set(key, row);
  }
  return [...rows.values()].sort((a, b) => b.overdue - a.overdue || b.open - a.open || a.name.localeCompare(b.name, 'tr'));
}

/** Kontrol listesinin ilerlemesi; listesi olmayan görevde `null`. */
export function checklistProgress(t: Task): { done: number; total: number } | null {
  if (!t.checklist.length) return null;
  return { done: t.checklist.filter((i) => i.done).length, total: t.checklist.length };
}

/** Tamamlanan görevin altına yazılan satır: kim, ne zaman, gecikme. */
export function doneLine(t: Task): string {
  const parts: string[] = [];
  if (t.completedByName) parts.push(translate('{completedByName} tamamladı', { completedByName: t.completedByName }));
  if (isLateDone(t)) {
    const hours = Math.floor((Date.parse(t.completedAt!) - Date.parse(t.dueAt!)) / HOUR);
    parts.push(translate('son zamandan {sure} sonra', { sure: spanText(hours) }));
  } else if (t.dueAt) parts.push(translate('zamanında'));
  return parts.join(' · ');
}
