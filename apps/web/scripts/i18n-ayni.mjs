/**
 * Yeni dilde aynı yazılan iki ayrı metin: İngilizce, Almanca, Fransızca ve İspanyolcada dördünde de farklı olan iki anahtar
 * yeni dilde aynı çıkıyorsa biri yanlış anlamda çevrilmiş olabilir. Çoğu zararsızdır; liste insan gözüyle okunur.
 *   node scripts/i18n-ayni.mjs [dil ...]        izin listesinde olmayanlar
 *   node scripts/i18n-ayni.mjs --hepsi          zararsız bulunanlarla birlikte
 *   node scripts/i18n-ayni.mjs --izin-yaz       okunup zararsız bulunanları i18n-ayni-izin.json dosyasına yazar
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '../src/i18n/locales');
const LINE = /^\s*(?:'((?:\\.|[^'\\])*)'|"((?:\\.|[^"\\])*)"):\s*(?:'((?:\\.|[^'\\])*)'|"((?:\\.|[^"\\])*)"),?\s*$/;
const plain = (s) => s.replace(/\\(.)/g, '$1');

export function readLocale(lang) {
  const out = new Map();
  for (const f of readdirSync(join(root, lang))) {
    for (const line of readFileSync(join(root, lang, f), 'utf8').split('\n')) {
      const m = LINE.exec(line);
      if (m) out.set(plain(m[1] ?? m[2]), plain(m[3] ?? m[4]));
    }
  }
  return out;
}

const norm = (s) => s?.trim().toLowerCase();

/** `[çeviri, [Türkçe metinler]]`: aynı çeviriyi paylaşan, dört tam dilin hepsinde birbirinden ayrı metinler. */
export function sameWords(partial, full) {
  const groups = new Map();
  for (const [key, value] of partial) groups.set(norm(value), [...(groups.get(norm(value)) ?? []), key]);
  const apart = (a, b) => full.every((d) => d.get(a) && d.get(b) && norm(d.get(a)) !== norm(d.get(b)));
  return [...groups].flatMap(([word, keys]) => {
    const clash = keys.filter((a) => keys.some((b) => a !== b && apart(a, b)));
    return clash.length ? [[word, clash]] : [];
  });
}

export const PARTIAL = ['nl', 'uz', 'pl', 'ro', 'sr'];
const ALLOWED = join(here, 'i18n-ayni-izin.json');

/** Okunup zararsız bulunan öbeklerin dışında kalanlar. */
export function newClashes(lang, full, allowed = JSON.parse(readFileSync(ALLOWED, 'utf8'))) {
  const ok = (allowed[lang] ?? []).map((keys) => new Set(keys));
  return sameWords(readLocale(lang), full).filter(([, keys]) => !ok.some((s) => keys.every((k) => s.has(k))));
}

export const fullLocales = () => ['en', 'de', 'fr', 'es'].map(readLocale);

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const full = fullLocales();
  if (args.includes('--izin-yaz')) {
    const rows = PARTIAL.map((l) => `  "${l}": [\n${sameWords(readLocale(l), full).map(([, k]) => `    ${JSON.stringify(k)}`).join(',\n')}\n  ]`);
    writeFileSync(ALLOWED, `{\n${rows.join(',\n')}\n}\n`);
  }
  const langs = args.filter((a) => !a.startsWith('--'));
  for (const lang of langs.length ? langs : PARTIAL) {
    const found = newClashes(lang, full, args.includes('--hepsi') ? {} : undefined);
    console.log(`\n${lang}: ${found.length}`);
    for (const [word, keys] of found) console.log(`  ${word}: ${keys.map((k) => `${k} (${full[0].get(k)})`).join(' | ')}`);
  }
}
