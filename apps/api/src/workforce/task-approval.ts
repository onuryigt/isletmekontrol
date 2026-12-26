/**
 * Merkez onayı isteyen görev.
 *
 * Şube bitirince görev kapanmaz, onaya gönderilir: durumu OPEN kalır,
 * `submittedAt` dolar. İşletme ya da hesap kapsamında görev yöneten ("merkez")
 * ve işi göndermemiş bir kişi onaylar ya da gerekçeyle geri gönderir. Onayda
 * tamamlanma anı ve kişisi şubenin gönderdiği an ve kişidir: onayı bekletmek
 * şubeyi geç göstermez.
 */
import { ConflictException, ForbiddenException } from '@nestjs/common';

import { Access, BranchRef } from '../access/access';
import type { ChecklistItem } from './task-model';

/** Görevin merkezi: işletme ya da hesap kapsamında görev yöneten kişi. */
export function isTaskHq(access: Access, branch: BranchRef): boolean {
  const scope = access.scopeOf('TASK_MANAGE');
  return (scope === 'ACCOUNT' || scope === 'BUSINESS') && access.coversBranch('TASK_MANAGE', branch);
}

export const hqOnly = (message: string) => new ForbiddenException({ statusCode: 403, code: 'TASK_HQ_ONLY', message });

/** Onay bekleyen görevde fotoğraf, dosya, liste ve tanım değişmez. */
export function assertNotWaiting(task: { status: string; submittedAt: Date | null }) {
  if (task.status === 'OPEN' && task.submittedAt) {
    throw new ConflictException({ statusCode: 409, code: 'TASK_AWAITING_APPROVAL', message: 'Görev merkez onayı bekliyor. Değiştirmek için önce onaydan geri çekin.' });
  }
}

/** Yeniden açılan ya da geri çekilen görevde sıfırlanan onay alanları. */
export const CLEAR_SUBMISSION = { submittedAt: null, submittedById: null, approvedAt: null, approvedById: null };

/** Kontrol listesinin tanımı (işaret ve notlar hariç) değişiyor mu? */
export function checklistDefinitionChanged(a: ChecklistItem[], b: ChecklistItem[]): boolean {
  const def = (items: ChecklistItem[]) => JSON.stringify(items.map((i) => [i.id, i.text, i.photoRequired]));
  return def(a) !== def(b);
}
