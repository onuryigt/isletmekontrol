/** Görevin akışı: başlama, planlı ve gerçek süre, merkez onayı ve takvim. */
import type { MyAccess, Task } from '../api/types';
import { qs } from './notices';
import { useAccountListQuery, useAccountQuery } from './queries';

export interface TaskCalendar {
  from: string;
  to: string;
  truncated: boolean;
  /** `inProgress` sayısı `open` içindedir. */
  summary: { total: number; open: number; inProgress: number; done: number; plannedMinutes: number; actualMinutes: number };
  items: (Task & { day: string })[];
}

export interface TaskApprovalQueue {
  count: number;
  tasks: Task[];
}

// Anahtarların ilki 'tasks': görev değişince hepsi tazelenir.
export const useTaskCalendar = (params: { from: string; to: string; branchId?: string; membershipId?: string }) =>
  useAccountListQuery<TaskCalendar>('tasks', `/tasks/calendar${qs(params)}`);
export const useTaskApprovalQueue = (branchId: string | undefined, enabled = true) =>
  useAccountQuery<TaskApprovalQueue>('tasks', `/tasks/approval-queue${qs({ branchId })}`, enabled, ['approval-queue', branchId]);

/** Merkez onayını yalnız işletme ya da hesap düzeyindeki görev yöneticisi ister. */
export function isTaskHq(access: MyAccess | undefined): boolean {
  const scope = access?.permissions.TASK_MANAGE;
  return !!access?.role.isOwner || scope === 'ACCOUNT' || scope === 'BUSINESS';
}

/** Sunucu başlama saatini tutuyor mu (eski sunucuda alan yoktur). */
export const tracksStart = (t: Task) => t.startedAt !== undefined;

/** Geri gönderilmiş ve henüz yeniden gönderilmemiş görev. */
export const isReturned = (t: Task) => !!t.returned && !t.awaitingApproval && t.status === 'OPEN';
