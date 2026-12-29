/** Personelin görevleri: aciliyete göre sıra, özet sayılar, son tarihe kalan süre. */
import type { Task } from '../../api/types';
import { t as translate } from '../../i18n';

type TaskLike = Pick<Task, 'status' | 'dueAt'> & { completedAt?: string | null; urgent?: boolean; awaitingApproval?: boolean };

export type Urgency = 'overdue' | 'today' | 'later' | 'none';

const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();

export function urgencyOf(t: TaskLike, now = new Date()): Urgency {
  if (!t.dueAt || t.awaitingApproval) return 'none';
  const due = new Date(t.dueAt);
  if (due < now) return 'overdue';
  return sameDay(due, now) ? 'today' : 'later';
}

const RANK: Record<Urgency, number> = { overdue: 0, today: 1, later: 2, none: 3 };

/** Acil görevler en üstte; sonra gecikenler, bugün bitenler, sonrakiler (son tarihe göre), tarihsizler. */
export function sortByUrgency<T extends TaskLike>(tasks: T[], now = new Date()): T[] {
  return [...tasks].sort(
    (a, b) => Number(!!a.awaitingApproval) - Number(!!b.awaitingApproval) || Number(!!b.urgent) - Number(!!a.urgent) || RANK[urgencyOf(a, now)] - RANK[urgencyOf(b, now)] || (a.dueAt ?? '').localeCompare(b.dueAt ?? ''),
  );
}

/** Tamamlamayı engelleyen ilk eksik: fotoğraf, madde fotoğrafı ya da açıklama. Yoksa null. */
export function completionGap(task: Pick<Task, 'photoRequired' | 'photos' | 'checklist' | 'noteRequired'>, note: string): string | null {
  if (task.photoRequired && task.photos.length === 0) return translate('Tamamlamak için önce fotoğraf ekleyin.');
  const missing = task.checklist.find((i) => i.photoRequired && !task.photos.some((p) => p.itemId && p.itemId === i.id));
  if (missing) return translate('"{text}" maddesine fotoğraf ekleyin.', { text: missing.text });
  if (task.noteRequired && !note.trim()) return translate('Tamamlamak için açıklama yazın.');
  return null;
}

export function taskCounts(tasks: TaskLike[], now = new Date()) {
  const open = tasks.filter((t) => t.status === 'OPEN');
  return {
    open: open.length,
    overdue: open.filter((t) => urgencyOf(t, now) === 'overdue').length,
    today: open.filter((t) => urgencyOf(t, now) === 'today').length,
    doneToday: tasks.filter((t) => t.status === 'DONE' && !!t.completedAt && sameDay(new Date(t.completedAt), now)).length,
  };
}

/** Son tarihe kalan süre: "40 dk kaldı", "3 sa kaldı", "2 gün kaldı"; geçtiyse "2 sa gecikti". */
export function dueText(dueAt: string, now = new Date()): string {
  const diff = Math.round((new Date(dueAt).getTime() - now.getTime()) / 60_000);
  const abs = Math.abs(diff);
  const amount = abs < 60 ? translate('{n} dk', { n: Math.max(1, abs) }) : abs < 1440 ? translate('{n} sa', { n: Math.floor(abs / 60) }) : translate('{n} gün', { n: Math.floor(abs / 1440) });
  return diff >= 0 ? translate('{sure} kaldı', { sure: amount }) : translate('{sure} gecikti', { sure: amount });
}
