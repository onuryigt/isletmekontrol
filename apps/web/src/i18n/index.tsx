import { CacheProvider } from '@emotion/react';
import createCache from '@emotion/cache';
import { createTheme, ThemeProvider, type Theme } from '@mui/material/styles';
import { Fragment, type ReactNode, useCallback, useEffect, useMemo, useSyncExternalStore } from 'react';

import { type Dictionary, directionOf, isPanelLanguage, LANGUAGE_LOCALES, PANEL_LANGUAGES, type PanelLanguage } from './languages';
import { rtlPlugin } from './rtl';

export * from './languages';

type Vars = Readonly<Record<string, string | number>>;

/**
 * Dil başına ayrı dosya; Vite her birini ayrı parçaya böler, yalnız seçilen
 * dil indirilir. Türkçe kaynak dildir, dosyası yoktur.
 */
const loaders: Record<Exclude<PanelLanguage, 'tr'>, () => Promise<{ default: Dictionary }>> = {
  en: () => import('./locales/en'),
  de: () => import('./locales/de'),
  fr: () => import('./locales/fr'),
  es: () => import('./locales/es'),
  ru: () => import('./locales/ru'),
  ar: () => import('./locales/ar'),
};

/** Son seçilen dil bu cihazda saklanır: giriş ekranı ve erişim yanıtı gelene kadar. */
export const LANGUAGE_STORAGE_KEY = 'ik.panel.dil';

interface State { language: PanelLanguage; dict: Dictionary }
const EMPTY: Dictionary = {};
let state: State = { language: 'tr', dict: EMPTY };
let requested: PanelLanguage = 'tr';
const cache = new Map<PanelLanguage, Dictionary>([['tr', EMPTY]]);
const listeners = new Set<() => void>();

function emit(next: State) {
  state = next;
  for (const l of listeners) l();
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function loadDictionary(language: PanelLanguage): Promise<Dictionary> {
  const hit = cache.get(language);
  if (hit) return Promise.resolve(hit);
  return loaders[language as Exclude<PanelLanguage, 'tr'>]().then((m) => {
    cache.set(language, m.default);
    return m.default;
  });
}

/**
 * Paneli verilen dile geçirir. Sözlük gelene kadar önceki dil görünür; arka
 * arkaya iki seçimde son seçilen kazanır. Yüklenemezse Türkçe kalır.
 */
export async function setLanguage(language: PanelLanguage, opts: { remember?: boolean } = {}): Promise<void> {
  requested = language;
  if (opts.remember !== false) {
    try { localStorage.setItem(LANGUAGE_STORAGE_KEY, language); } catch { /* Saklama kapalıysa bu sekmede geçerli. */ }
  }
  if (state.language === language) return;
  let dict: Dictionary;
  try {
    dict = await loadDictionary(language);
  } catch {
    dict = EMPTY;
    language = 'tr';
  }
  if (requested !== language && language !== 'tr') return;
  emit({ language, dict });
}

export function rememberedLanguage(): PanelLanguage | null {
  try {
    const v = localStorage.getItem(LANGUAGE_STORAGE_KEY);
    return isPanelLanguage(v) ? v : null;
  } catch {
    return null;
  }
}

/** Giriş ekranı için: önce bu cihazda son seçilen, sonra tarayıcı dili, yoksa Türkçe. */
export function guessLanguage(): PanelLanguage {
  const own = rememberedLanguage();
  if (own) return own;
  const nav = typeof navigator === 'undefined' ? [] : (navigator.languages ?? [navigator.language]);
  for (const tag of nav) {
    const base = String(tag).toLowerCase().split('-')[0];
    if (isPanelLanguage(base)) return base;
  }
  return 'tr';
}

export const currentLanguage = () => state.language;

function format(text: string, vars?: Vars): string {
  if (!vars) return text;
  return text.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
}

/**
 * Türkçe kaynak metni seçili dile çevirir. `{ad}` biçimindeki yer tutucular
 * `vars` ile doldurulur. Sözlükte yoksa Türkçe metin döner.
 *
 * Çizim sırasında (bileşen ya da işlev içinde) doğrudan çağrılabilir: panel
 * `LanguageDirection` ile sarılıdır ve dil değişince yeniden kurulur. Modül
 * düzeyindeki sabitlerde `t()` DEĞİL `tx()` kullanın (yükleme anında bir kez
 * çalışır, dil değişimini görmez); denetim testi bunu yakalar.
 */
export function t(text: string, vars?: Vars): string {
  return format(state.dict[text] ?? text, vars);
}

/**
 * Metni çevrilecek diye işaretler, çevirmez. Sabit listelerde (menü
 * açıklamaları, durum adları) kullanılır; çizerken `t(değer)` ile çevrilir.
 * Denetim betiği ve eksik çeviri testi bu işaretli metinleri de anahtar sayar.
 */
export const tx = <S extends string>(text: S): S => text;

export function useLanguage() {
  const s = useSyncExternalStore(subscribe, () => state, () => state);
  const translate = useCallback((text: string, vars?: Vars) => format(s.dict[text] ?? text, vars), [s]);
  return useMemo(() => ({
    t: translate,
    language: s.language,
    dir: directionOf(s.language),
    locale: LANGUAGE_LOCALES[s.language],
    /** Eski iki dilli kod için: seçili dil Türkçe değil mi? */
    foreign: s.language !== 'tr',
  }), [s, translate]);
}

/** Kısa yol: `const t = useT();` */
export const useT = () => useLanguage().t;

const rtlCache = createCache({ key: 'ikrtl', stylisPlugins: [rtlPlugin as never] });

/**
 * Seçili dilin yönünü uygular: belge `lang` ve `dir`, MUI teması ve (sağdan
 * sola dilde) sol/sağ kenar boşluklarını çeviren stil önbelleği. Panel ve
 * giriş ekranları bununla sarılır; satış ekranı kendi dilini kullanır.
 */
export function LanguageDirection({ children }: { children: ReactNode }) {
  const { language, dir } = useLanguage();
  useEffect(() => {
    const html = document.documentElement;
    const before = { lang: html.lang, dir: html.dir };
    html.lang = language;
    html.dir = dir;
    return () => { html.lang = before.lang || 'tr'; html.dir = before.dir || 'ltr'; };
  }, [language, dir]);
  // Üstte tema yoksa (giriş ekranı testleri gibi) varsayılan tema temel alınır.
  const withDirection = useCallback((outer: Theme) => ({ ...(outer?.breakpoints ? outer : createTheme()), direction: dir }), [dir]);
  // Dil değişince alt ağaç yeniden kurulur: çizimde global `t()` kullanan her
  // bileşen (sayfa gövdeleri dahil) yeni dille çizilsin. Dil seyrek değişir.
  const body = <Fragment key={language}>{children}</Fragment>;
  if (dir === 'ltr') return body;
  return (
    <CacheProvider value={rtlCache}>
      <ThemeProvider theme={withDirection}>{body}</ThemeProvider>
    </CacheProvider>
  );
}

/** Test ve önizleme için: sözlüğü elle yükler. */
export function __setDictionaryForTest(language: PanelLanguage, dict: Dictionary) {
  cache.set(language, dict);
}

export const ALL_LANGUAGES = PANEL_LANGUAGES;
