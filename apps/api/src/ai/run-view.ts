import type { AiRun } from '@prisma/client';

import { translateText } from '../i18n/dictionary';
import { currentLanguage } from '../i18n/language';
import { questionText, toolMeta } from './catalog';

/** Aynı sorunun denemeleri: kaç kez denendi, hepsinde kaç kredi harcandı. */
export const triesOf = (runs: AiRun[], questionId: string) => {
  const same = runs.filter((r) => r.questionId === questionId);
  return same.length ? { attempts: same.length, totalCredits: same.reduce((sum, r) => sum + r.credits, 0) } : null;
};

/** Arka planda hazırlanan yanıtın durumu: ekran bunu yoklar. Çağıran önce `prepareLanguage` bekler. */
export function runView(r: AiRun, runs: AiRun[]) {
  return {
    id: r.id,
    requestId: r.requestId,
    conversationId: r.conversationId,
    questionId: r.questionId,
    status: r.status as 'PENDING' | 'RUNNING' | 'READY' | 'FAILED',
    /** Çalışırken: rapor okunuyor (READING) ya da yanıt yazılıyor (THINKING). */
    step: r.step as 'READING' | 'THINKING' | null,
    /** Okunan rapor ve adı. */
    reading: r.reading ? { key: r.reading, label: toolMeta(r.reading) ? questionText(toolMeta(r.reading)!) : r.reading } : null,
    errorCode: r.errorCode,
    error: r.error && translateText(currentLanguage(), r.error),
    credits: r.credits,
    /** Dosyalı soruda onaylanan en yüksek kredi; öteki sorularda null. */
    approvedCredits: r.approvedCredits,
    ...triesOf(runs, r.questionId)!,
    createdAt: r.createdAt,
    startedAt: r.startedAt,
    finishedAt: r.finishedAt,
  };
}
