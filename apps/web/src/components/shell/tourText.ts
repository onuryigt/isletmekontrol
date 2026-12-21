/**
 * Rehber turlarının dile bağlanması (kabuk).
 *
 * 1. Metin: tur dosyaları (`lib/tours`, `lib/guides`) Türkçe kaynak metni
 *    `tx()` ile işaretler; çeviri çizim anında burada yapılır (`localizeTour`).
 * 2. Hedef: adımların çoğu `main [aria-label="Süzgeçler"]` gibi metin taşıyan
 *    özniteliklerle hedeflenir. Sayfalardaki bu öznitelikler etkin dile
 *    çevrildiği için seçici de çevrilmelidir. Tur dosyalarına dokunmadan, hedef
 *    çözülürken seçicideki `aria-label`, `title`, `placeholder` ve `alt`
 *    değerleri etkin dile çevrilir; çevrilmiş seçiciyle öğe bulunamazsa Türkçe
 *    seçiciye geri düşülür (`tourTargetCandidates`, `findTourTarget`).
 *    Türkçede seçici olduğu gibi kullanılır.
 */
import type { TourDef } from '../../lib/guides';
import { currentDictionary, currentLanguage, hasTranslation, t } from '../../i18n';

/** Turun başlık, özet ve adım metinleri etkin dilde. Hedef seçiciler değişmez. */
export function localizeTour(tour: TourDef): TourDef {
  if (currentLanguage() === 'tr') return tour;
  return {
    ...tour,
    title: t(tour.title),
    summary: t(tour.summary),
    steps: tour.steps.map((s) => ({ ...s, title: t(s.title), text: t(s.text) })),
  };
}

/** Yalnız tur adı (⌘K, yardım balonu, sayfa rehberi çipi). */
export const tourTitle = (tour: Pick<TourDef, 'title'>): string => t(tour.title);

/** Metin taşıyan, sayfalarda `t()` ile çevrilen öznitelikler. */
const TEXT_ATTRS = 'aria-label|title|placeholder|alt';
/**
 * `[ad op "değer" bayrak]` biçimindeki öznitelik seçicisi. Değer tek ya da çift
 * tırnaklı olabilir, içinde kaçışlı tırnak (`\"`) bulunabilir.
 */
const ATTR_RE = new RegExp(`\\[\\s*(${TEXT_ATTRS})\\s*([~|^$*]?=)\\s*(?:"((?:[^"\\\\]|\\\\.)*)"|'((?:[^'\\\\]|\\\\.)*)')\\s*([iIsS])?\\s*\\]`, 'g');

/** CSS dizgisindeki kaçışları çözer (`\"` → `"`, `\\` → `\`, `\61 ` → `a`). */
function unescapeCss(s: string): string {
  return s.replace(/\\([0-9a-fA-F]{1,6})\s?|\\([\s\S])/g, (_, hex?: string, ch?: string) => (hex ? String.fromCodePoint(parseInt(hex, 16)) : ch!));
}

/** Çift tırnaklı CSS dizgisi için kaçış. */
function quoteCss(s: string): string {
  return `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\a ')}"`;
}

function commonPrefix(xs: string[]): string {
  if (!xs.length) return '';
  let p = xs[0]!;
  for (const x of xs) while (!x.startsWith(p)) p = p.slice(0, -1);
  return p;
}

function commonSuffix(xs: string[]): string {
  if (!xs.length) return '';
  let p = xs[0]!;
  for (const x of xs) while (!x.endsWith(p)) p = p.slice(1);
  return p;
}

/**
 * Seçicideki tek öznitelik değerinin etkin dildeki karşılığı; yoksa `null`.
 * - `=` ve `~=`, `|=`: değerin kendisi anahtardır.
 * - `^=` (ile başlar): değer anahtarsa çevirisi; değilse bu değerle başlayan
 *   anahtarların çevirilerinin ortak başı (sözgelimi `"Ürün: "` gibi kalıplar).
 * - `$=` (ile biter): aynı mantıkla ortak son.
 * - `*=` (içerir): yalnız değerin kendisi anahtarsa.
 */
function translateValue(op: string, value: string): string | null {
  if (hasTranslation(value)) return t(value);
  if (op !== '^=' && op !== '$=') return null;
  const dict = currentDictionary();
  const keys = Object.keys(dict).filter((k) => (op === '^=' ? k.startsWith(value) : k.endsWith(value)));
  if (!keys.length) return null;
  const fixed = (op === '^=' ? commonPrefix : commonSuffix)(keys.map((k) => dict[k]!));
  return fixed.trim() ? fixed : null;
}

/**
 * Tur hedefi için denenecek seçiciler, sırayla: önce etkin dile çevrilmiş
 * seçici (çevrilecek öznitelik yoksa hiç), en son özgün Türkçe seçici.
 */
export function tourTargetCandidates(selector: string): string[] {
  if (currentLanguage() === 'tr') return [selector];
  let changed = false;
  const localized = selector.replace(ATTR_RE, (whole, attr: string, op: string, dq?: string, sq?: string, flag?: string) => {
    const value = unescapeCss(dq ?? sq ?? '');
    const tr = translateValue(op, value);
    if (tr === null || tr === value) return whole;
    changed = true;
    return `[${attr}${op}${quoteCss(tr)}${flag ? ` ${flag}` : ''}]`;
  });
  return changed ? [localized, selector] : [selector];
}

/** Tur hedefini bulur: çevrilmiş seçici, bulunamazsa Türkçe seçici. Geçersiz seçici sessizce atlanır. */
export function findTourTarget(selector: string, root: ParentNode = document): Element | null {
  for (const sel of tourTargetCandidates(selector)) {
    try {
      const el = root.querySelector(sel);
      if (el) return el;
    } catch {
      /* Geçersiz seçici: sıradakini dene. */
    }
  }
  return null;
}
