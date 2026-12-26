/**
 * Neden yazılmadan yapılan yönetici düzeltmesinin nedeni. Kayda Türkçe
 * yazılır (eskiler de öyledir), okurken istek diline çevrilir. Kişinin
 * yazdığı neden olduğu gibi kalır.
 */
import { t, type Lang } from '../i18n/dictionary';
import { tmsg } from '../i18n/msg';

export const AUTO_REASON = {
  CREATED: tmsg('Yönetici kaydı elle ekledi'),
  NOTE: tmsg('Not güncellendi'),
  DEPARTMENT: tmsg('Bölüm güncellendi'),
};
const AUTO_REASONS: readonly string[] = Object.values(AUTO_REASON);

/** Çalışanın kendi talebi (`APPLIED` olmayan) metni aynı olsa da çevrilmez. */
export const correctionReason = (r: { status: string; reason: string }, lang: Lang) => (r.status === 'APPLIED' && AUTO_REASONS.includes(r.reason) ? t(lang, r.reason) : r.reason);
