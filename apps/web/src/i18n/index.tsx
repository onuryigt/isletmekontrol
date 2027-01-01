import { CacheProvider } from '@emotion/react';
import createCache from '@emotion/cache';
import { arSA, deDE, enUS, esES, frFR, nlNL, plPL, roRO, ruRU, srRS, trTR, type Localization } from '@mui/material/locale';
import { createTheme, ThemeProvider, type Theme } from '@mui/material/styles';
import { createContext, Fragment, type ReactNode, useCallback, useContext, useEffect, useMemo, useSyncExternalStore } from 'react';

import { type Dictionary, directionOf, isPanelLanguage, isPartialLanguage, LANGUAGE_LOCALES, PANEL_LANGUAGES, type PanelLanguage } from './languages';
import { rtlPlugin } from './rtl';

export * from './languages';

export type Vars = Readonly<Record<string, string | number>>;

/**
 * Sözlük dil ve alan parçalarına bölünür: `locales/<dil>/<alan>.ts`
 * (ör. `en/kabuk.ts`, `en/finance.ts`). Her alan ekibi yalnız kendi parçasına
 * yazar. Vite her parçayı ayrı dosyaya böler; yalnız seçilen dilin parçaları
 * indirilir ve birleştirilir. Türkçe kaynak dildir, dosyası yoktur.
 */
const PARTS = import.meta.glob<{ default: Dictionary }>('./locales/*/*.ts');

function partsOf(language: PanelLanguage): (() => Promise<{ default: Dictionary }>)[] {
  const prefix = `./locales/${language}/`;
  return Object.keys(PARTS).filter((p) => p.startsWith(prefix)).sort().map((p) => PARTS[p]);
}

async function loadParts(language: PanelLanguage): Promise<Dictionary> {
  const parts = partsOf(language);
  if (!parts.length) throw new Error(`Sözlük yok: ${language}`); // i18n-ignore (geliştirici hatası)
  const [base, mods] = await Promise.all([isPartialLanguage(language) ? loadDictionary('en') : EMPTY, Promise.all(parts.map((load) => load()))]);
  return Object.assign({}, base, ...mods.map((m) => m.default)) as Dictionary;
}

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
  return loadParts(language).then((dict) => {
    cache.set(language, dict);
    return dict;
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
export function guessLanguage(allowed: readonly PanelLanguage[] = PANEL_LANGUAGES): PanelLanguage {
  const own = rememberedLanguage();
  if (own && allowed.includes(own)) return own;
  const nav = typeof navigator === 'undefined' ? [] : (navigator.languages ?? [navigator.language]);
  for (const tag of nav) {
    const base = String(tag).toLowerCase().split('-')[0];
    if (isPanelLanguage(base) && allowed.includes(base)) return base;
  }
  return 'tr';
}

export const currentLanguage = () => state.language;

/** Etkin dilin yerel ayarı (tarih ve sayı biçimi): "tr-TR", "en-GB" … */
export const currentLocale = () => LANGUAGE_LOCALES[state.language];

const numberFormats = new Map<string, Intl.NumberFormat>();
const dateFormats = new Map<string, Intl.DateTimeFormat>();

/**
 * Etkin dilin sayı biçimcisi; yerel ayar ve seçeneklere göre önbelleklenir.
 * Para birimi seçilen dilden bağımsız TL kalır (`currency: 'TRY'`); simge
 * her dilde ₺ görünsün diye `currencyDisplay: 'narrowSymbol'` varsayılır.
 */
export function numberFormat(opts: Intl.NumberFormatOptions = {}): Intl.NumberFormat {
  const locale = currentLocale();
  const o = opts.style === 'currency' && !opts.currencyDisplay ? { ...opts, currencyDisplay: 'narrowSymbol' as const } : opts;
  const key = locale + JSON.stringify(o);
  let f = numberFormats.get(key);
  if (!f) { f = new Intl.NumberFormat(locale, o); numberFormats.set(key, f); }
  return f;
}

/** Etkin dilin tarih biçimcisi; yerel ayar ve seçeneklere göre önbelleklenir. */
export function dateFormat(opts: Intl.DateTimeFormatOptions = {}, locale = currentLocale()): Intl.DateTimeFormat {
  const key = locale + JSON.stringify(opts);
  let f = dateFormats.get(key);
  if (!f) { f = new Intl.DateTimeFormat(locale, opts); dateFormats.set(key, f); }
  return f;
}

/** Sağdan sola dilde Latin harfli ad, yanındaki sayıyı ve noktalamayı yerinden oynatmasın diye yalıtılır. */
const isolated = (v: unknown): string => {
  const s = String(v);
  return directionOf(state.language) === 'rtl' && typeof v === 'string' && /\p{Script=Latin}/u.test(s) ? `\u2068${s}\u2069` : s;
};

/** Ekran için konan yalıtma işaretlerini siler: düzenlenecek alana ve kayda yalnız yazının kendisi girer. */
export const plainText = (s: string): string => s.replace(/[\u2068\u2069]/g, '');

/** "+" ve "−" sağdan sola dilde sayının öteki yanına geçmesin diye yön işaretiyle yazılır. */
export const signMark = <S extends '+' | '-' | '−'>(s: S): string => (directionOf(state.language) === 'rtl' ? `\u200e${s}` : s);

/** İşaretli tutar. Arapça tutar kendi yön işaretiyle başlar; artı ya da eksi ondan sonra gelmezse sayının öteki yanına düşer. */
export const withSign = (sign: '' | '+' | '-' | '−', text: string): string =>
  !sign ? text : text.startsWith('\u200f') ? `\u200f${signMark(sign)}${text.slice(1)}` : `${signMark(sign)}${text}`;

export function format(text: string, vars?: Vars): string {
  if (!vars) return text;
  // Değişken adı Türkçe olabilir ({ödül}, {şube}); `\w` bu harfleri tanımaz.
  return text.replace(/\{([\p{L}\p{N}_]+)\}/gu, (m, k: string) => (k in vars ? isolated(vars[k]) : m));
}

/**
 * Bağlamlı anahtar: `Metin|bağlam` (ör. `t('İptal|sayı')`, `t('Puan|sadakat')`).
 * Aynı Türkçe sözcük farklı yerlerde farklı anlam taşıyorsa her anlam kendi
 * çevirisini alır. Kural (betiklerdeki `splitContext` ile aynı):
 * - yalnız SON `|` ayırıcıdır;
 * - ondan sonrası 1–24 karakterlik, boşluksuz, küçük harfli bir etikettir
 *   (harf ile başlar; harf, rakam ve tire);
 * - `|`'dan önceki metin boş değildir ve boşlukla bitmez.
 * Uymayan `|` metnin parçasıdır (ör. `'A | B'`, `'Nakit|Kart'`).
 */
const CONTEXT_RE = /^(.*\S)\|([a-zçğıöşü][a-zçğıöşü0-9-]{0,23})$/su;

export function splitContext(key: string): { text: string; context?: string } {
  const m = CONTEXT_RE.exec(key);
  return m ? { text: m[1]!, context: m[2]! } : { text: key };
}

/**
 * Sözlükte arama: önce tam anahtar (`'İptal|sayı'`), yoksa bağlamsız anahtarın
 * (`'İptal'`) çevirisi, o da yoksa Türkçe metin (bağlam etiketi atılır).
 */
function lookup(dict: Dictionary, key: string): string {
  const hit = dict[key];
  if (hit !== undefined) return hit;
  const { text, context } = splitContext(key);
  return context ? (dict[text] ?? text) : key;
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
  return format(lookup(state.dict, text), vars);
}

/** Etkin dilde bu anahtarın (bağlamsız düşüş dahil) çevirisi var mı? Türkçede her zaman hayır. */
export function hasTranslation(text: string): boolean {
  if (state.dict[text] !== undefined) return true;
  const { text: base, context } = splitContext(text);
  return !!context && state.dict[base] !== undefined;
}

/** Etkin dilin birleşik sözlüğü (salt okunur; Türkçede boş). */
export const currentDictionary = (): Readonly<Dictionary> => state.dict;

/**
 * Metni çevrilecek diye işaretler, çevirmez. Sabit listelerde (menü
 * açıklamaları, durum adları) kullanılır; çizerken `t(değer)` ile çevrilir.
 * Denetim betiği ve eksik çeviri testi bu işaretli metinleri de anahtar sayar.
 */
export const tx = <S extends string>(text: S): S => text;

/**
 * Belge başlığı (`index.html` <title>): panel ve giriş ekranlarında etkin dilde.
 * Herkese açık sayfalar kendi başlığını `usePageMeta` ile verir; dokunulmaz.
 */
export const APP_TITLE = tx('İşletme Kontrol: işletme ve şube yönetimi');

export function useLanguage() {
  const s = useSyncExternalStore(subscribe, () => state, () => state);
  const translate = useCallback((text: string, vars?: Vars) => format(lookup(s.dict, text), vars), [s]);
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

const PanelTree = createContext(false);

/** Bileşen panel (`LanguageDirection`) içinde mi çiziliyor? Satış terminaliyle ortak bileşenler dili buna göre seçer. */
export const useInPanel = () => useContext(PanelTree);

export const rtlCache = createCache({ key: 'ikrtl', stylisPlugins: [rtlPlugin as never] });

/**
 * MUI bileşenlerinin kendi metinleri (tablo sayfalama "Sayfa başına satır",
 * "1–10 / 25", sayfalama düğmelerinin erişilebilir adları, Autocomplete
 * "Seçenek yok", "Yükleniyor…", "Temizle", Alert "Kapat", Rating …) etkin
 * dilde. Sayfa bir etiketi kendisi verirse o geçerlidir.
 */
export const MUI_LOCALES: Record<PanelLanguage, Localization> = { tr: trTR, en: enUS, de: deDE, fr: frFR, es: esES, ru: ruRU, ar: arSA, nl: nlNL, pl: plPL, ro: roRO, sr: srRS, uz: enUS };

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
    // Başlık uygulamanın varsayılan başlığıysa çevrilir; sayfanın kendi başlığına dokunulmaz.
    const title = document.title;
    const ownTitle = title === APP_TITLE;
    if (ownTitle) document.title = t(APP_TITLE);
    return () => {
      html.lang = before.lang || 'tr';
      html.dir = before.dir || 'ltr';
      if (ownTitle) document.title = title;
    };
  }, [language, dir]);
  // Üstte tema yoksa (giriş ekranı testleri gibi) varsayılan tema temel alınır.
  // Yön ve MUI'nin kendi metinleri (yerel ayar) dile göre eklenir.
  const withLanguage = useCallback(
    (outer: Theme) => createTheme({ ...(outer?.breakpoints ? outer : createTheme()), direction: dir }, MUI_LOCALES[language]),
    [dir, language],
  );
  // Dil değişince alt ağaç yeniden kurulur: çizimde global `t()` kullanan her
  // bileşen (sayfa gövdeleri dahil) yeni dille çizilsin. Dil seyrek değişir.
  const body = <ThemeProvider theme={withLanguage}><PanelTree.Provider value><Fragment key={language}>{children}</Fragment></PanelTree.Provider></ThemeProvider>;
  if (dir === 'ltr') return body;
  return <CacheProvider value={rtlCache}>{body}</CacheProvider>;
}

/** Test ve önizleme için: sözlüğü elle yükler. */
export function __setDictionaryForTest(language: PanelLanguage, dict: Dictionary) {
  cache.set(language, dict);
}

export const ALL_LANGUAGES = PANEL_LANGUAGES;
