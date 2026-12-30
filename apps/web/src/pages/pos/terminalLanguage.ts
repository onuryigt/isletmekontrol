import { useCallback, createContext, useContext, useSyncExternalStore } from 'react';
import { currentLocale, format, splitContext, t as panelText, useInPanel, type Vars } from '../../i18n';
import { POS_LANGUAGES, type PosLanguage } from '../../lib/posFloor';
import { translate } from './terminalWords';

const key = 'ik.pos.language';
export const LanguageScope = createContext<{ id: string; languages?: PosLanguage[] }>({ id: '' });
export const languageNames: Record<PosLanguage, string> = {
  tr: 'Türkçe', en: 'English', nl: 'Nederlands', ru: 'Русский', uz: 'O‘zbekcha', pl: 'Polski', ro: 'Română', sr: 'Srpski',
};
function subscribe(listener: () => void) {
  window.addEventListener(key, listener);
  return () => window.removeEventListener(key, listener);
}
/** Aynı kasanın ekranı ve istekleri her zaman açık dillerden aynı seçimi okur. */
export function terminalLanguage(id: string, languages?: PosLanguage[]): PosLanguage {
  const enabled = languages?.length ? languages : POS_LANGUAGES;
  try {
    const selected = localStorage.getItem(id ? key + '.' + id : key) ?? localStorage.getItem(key);
    if (selected && enabled.includes(selected as PosLanguage)) return selected as PosLanguage;
  } catch { /* Saklama kapalıysa işletme tercihi. */ }
  return enabled[0];
}

export function useLanguage() {
  const scope = useContext(LanguageScope);
  const enabled = scope.languages?.length ? scope.languages : POS_LANGUAGES;
  const storage = scope.id ? key + '.' + scope.id : key;
  const language = useSyncExternalStore(subscribe, () => terminalLanguage(scope.id, scope.languages));
  const t = useCallback((tr: string, english: string) => translate(language, tr, english), [language]);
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

export type SharedText = (tr: string, second?: string | Vars) => string;
export const turkishText: SharedText = (tr, second) => format(splitContext(tr).text, typeof second === 'object' ? second : undefined);

/**
 * Hem panelde hem terminalde çizilen bileşenlerin metni: panelde panelin dili;
 * terminalde İngilizcesi verilmişse terminalin dili, verilmemişse Türkçe.
 */
export function useSharedText(): SharedText {
  const inPanel = useInPanel();
  const { t } = useLanguage();
  return useCallback((tr, second) => {
    if (inPanel) return panelText(tr, typeof second === 'object' ? second : undefined);
    return typeof second === 'string' ? t(splitContext(tr).text, second) : turkishText(tr, second);
  }, [inPanel, t]);
}
export const useSharedLocale = () => useInPanel() ? currentLocale() : 'tr-TR';

export function localize<T extends { name: string; nameI18n?: Record<string, string> }>(items: T[], language: PosLanguage): T[] {
  return language === 'tr' ? items : items.map(i => i.nameI18n?.[language] ? { ...i, name: i.nameI18n[language] } : i);
}
