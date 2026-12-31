import { useCallback, createContext, useContext, useRef, useSyncExternalStore } from 'react';
import { currentLocale, format, splitContext, t as panelText, useInPanel, type Vars } from '../../i18n';
import { DEFAULT_SETTINGS, POS_LANGUAGES, type PosLanguage, type TerminalSettings } from '../../lib/posFloor';
import { SHARED_ENGLISH } from './sharedEnglish';
import { onWords, word, wordsReady } from './terminalDictionary';

const key = 'ik.pos.language';
export const LanguageScope = createContext<{ id: string; languages?: PosLanguage[] }>({ id: '' });
export const languageNames: Record<PosLanguage, string> = {
  tr: 'Türkçe', en: 'English', nl: 'Nederlands', ru: 'Русский', uz: 'O‘zbekcha', pl: 'Polski', ro: 'Română', sr: 'Srpski', de: 'Deutsch', fr: 'Français', ar: 'العربية', es: 'Español',
};
/** Terminalin açık dilleri: kökteki tam liste, yoksa (eski sunucu) ayardaki liste. */
export function openLanguages(cfg?: Pick<TerminalSettings, 'settings' | 'languages'> | null): PosLanguage[] | undefined {
  const known = cfg?.languages?.filter((code) => POS_LANGUAGES.includes(code));
  return known?.length ? known : cfg?.settings?.languages;
}
function subscribe(listener: () => void) {
  window.addEventListener(key, listener);
  return () => window.removeEventListener(key, listener);
}
/** Aynı kasanın ekranı ve istekleri her zaman açık dillerden aynı seçimi okur. */
export function terminalLanguage(id: string, languages?: PosLanguage[]): PosLanguage {
  const enabled = languages?.length ? languages : DEFAULT_SETTINGS.languages;
  try {
    const selected = localStorage.getItem(id ? key + '.' + id : key) ?? localStorage.getItem(key);
    if (selected && enabled.includes(selected as PosLanguage)) return selected as PosLanguage;
  } catch { /* Saklama kapalıysa işletme tercihi. */ }
  return enabled[0];
}

export function useLanguage() {
  const scope = useContext(LanguageScope);
  const enabled = scope.languages?.length ? scope.languages : DEFAULT_SETTINGS.languages;
  const storage = scope.id ? key + '.' + scope.id : key;
  const language = useSyncExternalStore(subscribe, () => terminalLanguage(scope.id, scope.languages));
  // Sözlük sonradan inerse yazılar yenilenir.
  const ready = useSyncExternalStore(onWords, wordsReady);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const t = useCallback((tr: string, english: string, vars?: Vars) => format(word(language, tr, english), vars), [language, ready]);
  return {
    language, enabled, en: language === 'en', t,
    tableState: (state: string, tr: string) => t(tr, ({ EMPTY: 'Free', OPEN: 'Open', WAITING: 'Waiting', DIRTY: 'Needs cleaning', BILL: 'Bill requested', PAYING: 'Paying' } as Record<string, string>)[state] ?? tr),
    choose(next: PosLanguage) {
      if (!enabled.includes(next)) return;
      try { localStorage.setItem(storage, next); } catch { return; }
      window.dispatchEvent(new Event(key));
    },
  };
}

export type Say = (tr: string, english: string, vars?: Vars) => string;
/** Terminalin dilinde metin; dil değişse de aynı işlev kalır, geri çağrılar ve okumalar yeniden başlamaz. */
export function useSteadyText(): Say {
  const { t } = useLanguage();
  const latest = useRef(t);
  latest.current = t;
  return useCallback<Say>((tr, english, vars) => latest.current(tr, english, vars), []);
}

/** Geçen süre terminalin dilinde (`durationText` panelin dilini izler). */
export function terminalDuration(t: (tr: string, english: string, vars?: Vars) => string, min: number | null): string {
  if (min === null) return '';
  if (min < 60) return t('{n} dk', '{n} min', { n: min });
  const h = Math.floor(min / 60);
  return min % 60 ? t('{h} sa {m} dk', '{h} h {m} min', { h, m: min % 60 }) : t('{h} sa', '{h} h', { h });
}

/** Kişilere bölmede kayda giden "Kişi 2" adı, ekranda terminalin dilinde. Elle verilen ad değişmez. */
export function personLabel(t: (tr: string, english: string, vars?: Vars) => string, label: string): string {
  const n = /^Kişi (\d+)$/.exec(label)?.[1];
  return n ? t('Kişi {n}', 'Person {n}', { n }) : label;
}

export type SharedText = (tr: string, second?: string | Vars) => string;
export const turkishText: SharedText = (tr, second) => format(splitContext(tr).text, typeof second === 'object' ? second : undefined);

/**
 * Hem panelde hem terminalde çizilen bileşenlerin metni: panelde panelin dili;
 * terminalde terminalin dili (İngilizcesi yanında ya da `SHARED_ENGLISH` içinde).
 * İngilizcesi hiç yazılmamış metin (sunucudan gelen ad) olduğu gibi kalır.
 */
export function useSharedText(): SharedText {
  const inPanel = useInPanel();
  const { t } = useLanguage();
  return useCallback((tr, second) => {
    if (inPanel) return panelText(tr, typeof second === 'object' ? second : undefined);
    if (typeof second === 'string') return t(splitContext(tr).text, second);
    return Object.hasOwn(SHARED_ENGLISH, tr) ? t(splitContext(tr).text, SHARED_ENGLISH[tr], second) : turkishText(tr, second);
  }, [inPanel, t]);
}
const LOCALES: Record<PosLanguage, string> = {
  tr: 'tr-TR', en: 'en-GB', nl: 'nl-NL', ru: 'ru-RU', uz: 'uz-Latn-UZ', pl: 'pl-PL', ro: 'ro-RO', sr: 'sr-Latn-RS', de: 'de-DE', fr: 'fr-FR', ar: 'ar-u-nu-latn', es: 'es-ES',
};
/** Tarih ve saatin yazılacağı yerel ayar: panelde panelin, terminalde terminalin dili. */
export function useSharedLocale(): string {
  const inPanel = useInPanel();
  const { language } = useLanguage();
  return inPanel ? currentLocale() : LOCALES[language];
}

export function localize<T extends { name: string; nameI18n?: Record<string, string> }>(items: T[], language: PosLanguage): T[] {
  return language === 'tr' ? items : items.map(i => i.nameI18n?.[language] ? { ...i, name: i.nameI18n[language] } : i);
}
