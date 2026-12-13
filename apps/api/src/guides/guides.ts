/**
 * Rehber turları (51. aşama): kişinin hangi turu bitirdiği, atladığı ya da
 * ertelediği (saf mantık). Turların içeriği arayüzdedir; sunucu yalnızca
 * anahtar ve durumu saklar.
 */
export const GUIDE_STATUSES = ['STARTED', 'DONE', 'SKIPPED', 'SNOOZED', 'DISMISSED'] as const;
export type GuideStatusCode = (typeof GUIDE_STATUSES)[number];

/** Bütün önerileri kapatan özel anahtar ("rehber önerilerini gösterme"). */
export const ALL_GUIDES_KEY = '*';
/** Rehber anahtarı: küçük harf, rakam ve tire; ya da `*`. */
export const GUIDE_KEY_RE = /^(\*|[a-z0-9]+(-[a-z0-9]+)*)$/;
export const GUIDE_KEY_MAX = 60;
/** "Sonra hatırlat" varsayılanı (gün) ve sınırı. */
export const DEFAULT_REMIND_DAYS = 1;
export const MAX_REMIND_DAYS = 30;
export const MAX_STEP = 50;

export function validGuideKey(key: string): boolean {
  return key.length <= GUIDE_KEY_MAX && GUIDE_KEY_RE.test(key);
}

/** Durum değişince saklanacak alanlar. */
export function progressFields(status: GuideStatusCode, opts: { step?: number; remindDays?: number }, now: Date) {
  const step = Math.max(0, Math.min(MAX_STEP, Math.floor(opts.step ?? 0)));
  const days = Math.max(1, Math.min(MAX_REMIND_DAYS, Math.floor(opts.remindDays ?? DEFAULT_REMIND_DAYS)));
  return {
    status,
    step,
    remindAt: status === 'SNOOZED' ? new Date(now.getTime() + days * 86_400_000) : null,
    completedAt: status === 'DONE' ? now : null,
  };
}

/**
 * Bu rehber kişiye kendiliğinden önerilsin mi: hiç başlamadıysa ya da
 * ertelemenin süresi dolduysa evet; bitirdi, atladı, kapattı ya da bütün
 * önerileri kapattıysa hayır. Yarıda kalan tur da önerilmez (düğmede
 * "devam et" olarak görünür).
 */
export function shouldSuggest(row: { status: GuideStatusCode; remindAt: Date | null } | undefined, allDismissed: boolean, now: Date): boolean {
  if (allDismissed) return false;
  if (!row) return true;
  if (row.status === 'SNOOZED') return !row.remindAt || row.remindAt <= now;
  return false;
}
