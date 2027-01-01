/**
 * Panel dilleri (son tur, s-dil). Kaynak metin Türkçedir; diğer diller web
 * tarafında dil başına ayrı sözlük dosyasıdır. Burada yalnız hangi dillerin
 * açık olduğu ve kimin hangisini seçtiği tutulur.
 */
export const PANEL_LANGUAGES = ['tr', 'en', 'de', 'fr', 'es', 'ru', 'ar', 'nl', 'uz', 'pl', 'ro', 'sr'] as const;
/** Çevirisi eksiksiz diller; yeni hesapta açık gelenler. */
export const COMPLETE_LANGUAGES = ['tr', 'en', 'de', 'fr', 'es', 'ru', 'ar'] as const;
export type PanelLanguage = (typeof PANEL_LANGUAGES)[number];

export const isPanelLanguage = (v: unknown): v is PanelLanguage =>
  typeof v === 'string' && (PANEL_LANGUAGES as readonly string[]).includes(v);

/**
 * Etkin dil listesini düzenler: bilinmeyeni atar, tekrarı siler, sırayı
 * PANEL_LANGUAGES sırasına getirir ve varsayılan dili her zaman ekler.
 */
export function normalizeLanguages(defaultLanguage: PanelLanguage, languages: readonly string[]): PanelLanguage[] {
  const set = new Set<string>(languages.filter(isPanelLanguage));
  set.add(defaultLanguage);
  return PANEL_LANGUAGES.filter((l) => set.has(l));
}

/**
 * Kişinin panelde göreceği dil: kendi seçimi hesapta açıksa o, değilse
 * hesabın varsayılanı. Eski ya da bozuk kayıtta Türkçe.
 */
export function effectiveLanguage(account: { defaultLanguage?: string | null; languages?: readonly string[] | null }, own?: string | null): PanelLanguage {
  const def = isPanelLanguage(account.defaultLanguage) ? account.defaultLanguage : 'tr';
  const enabled = normalizeLanguages(def, account.languages ?? COMPLETE_LANGUAGES);
  return isPanelLanguage(own) && enabled.includes(own) ? own : def;
}
