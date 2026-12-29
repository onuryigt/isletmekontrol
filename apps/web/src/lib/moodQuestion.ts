/**
 * Ana sayfadaki kısa memnuniyet sorusunun zamanı. Yeni kullanıcıya hemen
 * sorulmaz; cevaplanınca üç ay, ertelenince iki hafta sonra yeniden gelir.
 * Zaman bu tarayıcıda, kişi ve hesap başına tutulur.
 */
const DAY = 86_400_000;
const FIRST = 14;
const LATER = 14;
export const MOOD_REPEAT_DAYS = 90;
/** Cevabın gönderildiği sayfa; öneriler listesinde bu sorunun cevabı böyle tanınır. */
export const MOOD_PAGE = '/panel?soru=memnuniyet';

const keyOf = (accountId: string, userId: string) => `ik.mood.${accountId}.${userId}`;

/** Soru şimdi sorulmalı mı? İlk bakışta zamanı başlatır. Depolama kapalıysa hiç sorulmaz (kapatılınca hatırlanamaz). */
export function moodDue(accountId: string, userId: string, now = Date.now()): boolean {
  try {
    const at = localStorage.getItem(keyOf(accountId, userId));
    if (at === 'never') return false;
    if (at === null || !Number.isFinite(Number(at))) {
      localStorage.setItem(keyOf(accountId, userId), String(now + FIRST * DAY));
      return false;
    }
    return now >= Number(at);
  } catch {
    return false;
  }
}

export function moodSnooze(accountId: string, userId: string, how: 'later' | 'answered' | 'never', now = Date.now()) {
  try {
    localStorage.setItem(keyOf(accountId, userId), how === 'never' ? 'never' : String(now + (how === 'later' ? LATER : MOOD_REPEAT_DAYS) * DAY));
  } catch {
    // Depolama kapalıysa soru zaten çıkmaz.
  }
}
