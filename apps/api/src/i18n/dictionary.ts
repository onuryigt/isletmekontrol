/**
 * Sunucu sözlüğü. Web'deki ilkeyle aynı: anahtar Türkçe metnin kendisidir,
 * değer gömülen metinlerde değişkenler `{ad}` yer tutucusudur. Her dilin her
 * parçası ayrı dosyadır: `locales/<dil>/<parça>.ts` (varsayılan dışa aktarım
 * `Record<string, string>`). Türkçenin dosyası yoktur; çevirisi bulunmayan
 * metin Türkçe kalır; çevirisi süren dilde İngilizce görünür.
 *
 * Parçalar dizinden okunur; yeni parça açmak için kayıt gerekmez.
 */
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { COMPLETE_LANGUAGES, type PanelLanguage } from '../accounts/languages';

import { PLACEHOLDER, render, type Vars } from './msg';
export { PLACEHOLDER, render, type Vars } from './msg';

export type Lang = PanelLanguage;
export type TranslatedLang = Exclude<PanelLanguage, 'tr'>;
/** Bütün metni çevrili diller. Ötekilerde olmayan metin İngilizce görünür. */
export const TRANSLATED_LANGUAGES = COMPLETE_LANGUAGES.filter((l) => l !== 'tr');
const isComplete = (l: TranslatedLang) => (TRANSLATED_LANGUAGES as readonly string[]).includes(l);

export const LOCALES_DIR = join(__dirname, 'locales');

/** Yer tutucu adları, geçiş sırasıyla (tekrar edenler bir kez). */
export function placeholders(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(PLACEHOLDER)) if (!out.includes(m[1])) out.push(m[1]);
  return out;
}

export interface Part {
  /** Parça adı (dosya adı, uzantısız). */
  name: string;
  file: string;
  entries: Record<string, string>;
}

const PART_FILE = /^[^.].*\.(ts|js)$/;

/** Bir dilin parça dosyaları (tanım ve harita dosyaları hariç). */
export function partFiles(lang: TranslatedLang, dir = LOCALES_DIR): string[] {
  const d = join(dir, lang);
  if (!existsSync(d)) return [];
  return readdirSync(d)
    .filter((f) => PART_FILE.test(f) && !f.endsWith('.d.ts') && !f.endsWith('.spec.ts'))
    .sort();
}

export function loadParts(lang: TranslatedLang, dir = LOCALES_DIR): Part[] {
  return partFiles(lang, dir).map((f) => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require(join(dir, lang, f));
    const entries = (mod?.default ?? mod) as Record<string, string>;
    return { name: f.replace(/\.(ts|js)$/, ''), file: join(dir, lang, f), entries };
  });
}

interface Template {
  key: string;
  re: RegExp;
  names: string[];
  /** Sabit harf sayısı: daha belirgin şablon önce denenir. */
  weight: number;
}

interface Compiled {
  exact: Map<string, string>;
  templates: Template[];
}

const compiled = new Map<TranslatedLang, Compiled>();

function escapeRe(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function compileTemplate(key: string): Template | null {
  const names: string[] = [];
  let src = '';
  let last = 0;
  let weight = 0;
  for (const m of key.matchAll(PLACEHOLDER)) {
    const lit = key.slice(last, m.index);
    src += escapeRe(lit);
    weight += lit.length;
    const seen = names.indexOf(m[1]);
    if (seen >= 0) src += `\\${seen + 1}`;
    else {
      names.push(m[1]);
      src += '([\\s\\S]*?)';
    }
    last = (m.index ?? 0) + m[0].length;
  }
  if (!names.length) return null;
  const tail = key.slice(last);
  src += escapeRe(tail);
  weight += tail.length;
  // Neredeyse yalnız yer tutucudan oluşan şablon her metni yakalar: geri okumada kullanılmaz.
  if (weight < 4) return null;
  return { key, re: new RegExp(`^${src}$`), names, weight };
}

function compile(lang: TranslatedLang): Compiled {
  let c = compiled.get(lang);
  if (c) return c;
  const exact = new Map<string, string>();
  for (const part of isComplete(lang) ? loadParts(lang) : [...loadParts(lang), ...loadParts('en')]) for (const [k, v] of Object.entries(part.entries)) if (!exact.has(k)) exact.set(k, v);
  const templates: Template[] = [];
  for (const k of exact.keys()) {
    const t = compileTemplate(k);
    if (t) templates.push(t);
  }
  templates.sort((a, b) => b.weight - a.weight);
  c = { exact, templates };
  compiled.set(lang, c);
  return c;
}

/** Testler için: sözlüğü yeniden okut. */
export function resetDictionaryCache() {
  compiled.clear();
}

/** Anahtarın çevirisi (yoksa `undefined`). */
export function lookup(lang: TranslatedLang, key: string): string | undefined {
  return compile(lang).exact.get(key);
}

/**
 * Anahtarı (Türkçe şablon) verilen dile çevirip değerleri yerleştirir.
 * Türkçede ya da çeviri yoksa Türkçe şablon doldurulur.
 */
export function t(lang: Lang | null | undefined, key: string, vars?: Vars): string {
  if (!lang || lang === 'tr') return render(key, vars);
  return render(lookup(lang, key) ?? key, vars);
}

export interface CompiledText {
  /** Metin bu anahtardan üretilmişse çevirisi, değilse `null`. `value` metinden geri okunan değeri çevirir. */
  translate(lang: TranslatedLang, text: string, value?: (v: string) => string): string | null;
}

/**
 * Tek anahtarın geri okunması: hangi anahtarların denendiği belliyse
 * (kaydedilmiş notlar) sözlüğün bütün şablonları taranmaz, başka ekranın
 * benzer cümlesi de araya girmez.
 */
export function compileText(key: string): CompiledText {
  const tpl = compileTemplate(key);
  return {
    translate(lang, text, value = (v) => v) {
      const vars: Vars = {};
      if (tpl) {
        const m = tpl.re.exec(text);
        if (!m) return null;
        tpl.names.forEach((n, i) => { vars[n] = value(m[i + 1]); });
      } else if (text !== key) return null;
      return t(lang, key, vars);
    },
  };
}

/**
 * Daha önce Türkçe olarak oluşturulmuş metni çevirir: önce birebir anahtar,
 * sonra şablonlar (`Stok yetersiz: {ad}` → değer metinden geri okunur).
 * Bulunamazsa metin olduğu gibi döner.
 */
export function translateText(lang: Lang | null | undefined, text: string): string {
  if (!lang || lang === 'tr' || typeof text !== 'string' || !text) return text;
  const c = compile(lang);
  const hit = c.exact.get(text);
  if (hit !== undefined) return hit;
  for (const tpl of c.templates) {
    const m = tpl.re.exec(text);
    if (!m) continue;
    const vars: Vars = {};
    tpl.names.forEach((n, i) => { vars[n] = m[i + 1]; });
    return render(c.exact.get(tpl.key)!, vars);
  }
  return text;
}
