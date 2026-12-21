/**
 * Panel dilleri (son tur, s-dil). Kaynak metin Türkçedir; `t('Kaydet')`
 * biçiminde sarılır. Diğer dillerin sözlüğü parçalara bölünür:
 * `locales/<dil>/<parça>.ts` (ör. `locales/en/kabuk.ts`); yalnız seçilen dilin
 * parçaları yüklenir. Sözlükte olmayan metin Türkçe görünür.
 *
 * Satış ekranı (POS) ve misafir menüsü kendi dil altyapısını kullanır
 * (`pages/pos/terminalLanguage.ts`); bu dosya panel ve giriş/kayıt içindir.
 */
export const PANEL_LANGUAGES = ['tr', 'en', 'de', 'fr', 'es', 'ru', 'ar'] as const;
export type PanelLanguage = (typeof PANEL_LANGUAGES)[number];

/** Dil adı kendi dilinde yazılır: kişi dilini bilmediği arayüzde de bulsun. */
// i18n-ignore-next-line
export const LANGUAGE_NAMES: Record<PanelLanguage, string> = {
  tr: 'Türkçe', en: 'English', de: 'Deutsch', fr: 'Français', es: 'Español', ru: 'Русский', ar: 'العربية', // i18n-ignore
};

/** Tarih ve sayı biçimi için BCP 47 etiketi. */
export const LANGUAGE_LOCALES: Record<PanelLanguage, string> = {
  tr: 'tr-TR', en: 'en-GB', de: 'de-DE', fr: 'fr-FR', es: 'es-ES', ru: 'ru-RU', ar: 'ar',
};

export const RTL_LANGUAGES: readonly PanelLanguage[] = ['ar'];

export const isPanelLanguage = (v: unknown): v is PanelLanguage =>
  typeof v === 'string' && (PANEL_LANGUAGES as readonly string[]).includes(v);

export const directionOf = (l: PanelLanguage): 'rtl' | 'ltr' => (RTL_LANGUAGES.includes(l) ? 'rtl' : 'ltr');

/** Sözlük: Türkçe kaynak metin → çeviri. */
export type Dictionary = Readonly<Record<string, string>>;
