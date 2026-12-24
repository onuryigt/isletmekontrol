import type { AiRun } from '@prisma/client';

import { translateText } from '../i18n/dictionary';
import { currentLanguage } from '../i18n/language';
import { toolMeta } from './catalog';

/** Arka planda hazırlanan yanıtın durumu: ekran bunu yoklar. Çağıran önce `prepareLanguage` bekler. */
export function runView(r: AiRun) {
  return {
    id: r.id,
    requestId: r.requestId,
    conversationId: r.conversationId,
    questionId: r.questionId,
    status: r.status as 'PENDING' | 'RUNNING' | 'READY' | 'FAILED',
    /** Çalışırken: rapor okunuyor (READING) ya da yanıt yazılıyor (THINKING). */
    step: r.step as 'READING' | 'THINKING' | null,
    /** Okunan rapor ve adı. */
    reading: r.reading ? { key: r.reading, label: toolMeta(r.reading)?.question ?? r.reading } : null,
    errorCode: r.errorCode,
    error: r.error && translateText(currentLanguage(), r.error),
    credits: r.credits,
    createdAt: r.createdAt,
    startedAt: r.startedAt,
    finishedAt: r.finishedAt,
  };
}
