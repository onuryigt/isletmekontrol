import { answerLocale } from './say';

/** Rapor yanıtlarının sayı yazımı. */
export const num = (v: unknown) => (v === null || v === undefined ? 0 : Number(v));
export const nf = (v: number) => v.toLocaleString(answerLocale());
// `|| 0`: "-0" yazılmaz.
export const pctText = (v: number) => (answerLocale() === 'tr-TR' ? `%${nf(v || 0)}` : `${nf(v || 0)}%`);
export const signedPct = (v: number) => `${v > 0 ? '+' : ''}${nf(v)}%`;
/** Raporlardaki değişim: bir ondalık; önceki dönem sıfırsa boş. */
export const change = (now: number, before: number) => (before ? Math.round(((now - before) / Math.abs(before)) * 1000) / 10 : null);
