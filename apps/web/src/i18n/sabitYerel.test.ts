/**
 * Bekçi: panelde ve ortak bileşenlerde ekrana basılan sayı/tarih biçimi etkin
 * dili izler (`numberFormat`, `dateFormat`, `currentLocale`). Sabit `'tr-TR'`
 * yalnız aşağıdaki gerekçeli izinlerle kalabilir.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const src = join(dirname(fileURLToPath(import.meta.url)), '..');
const ROOTS = ['pages/panel', 'components'];

/**
 * Bilerek Türkçe kalan kullanımlar. Kural: Türkçe veri üzerinde büyük/küçük
 * harf katlama ve sıralama (İ/ı doğru katlansın; arama ve sıralama verinin
 * diline bağlıdır, ekranda biçim değildir).
 */
const ALLOWED_CALLS = /\.(toLocaleLowerCase|toLocaleUpperCase)\(\s*['"]tr-TR['"]|\.localeCompare\([^()]*?['"]tr-TR['"]|Intl\.Collator\(\s*['"]tr-TR['"]/g;

/** Tek tek izin verilen satırlar: dosya → satırda geçen parça ve gerekçe. Şu an boş. */
const ALLOWED_LINES: { file: string; contains: string; reason: string }[] = [];

function sources(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) { out.push(...sources(p)); continue; }
    if (/\.(ts|tsx)$/.test(name) && !/\.(test|spec)\.tsx?$/.test(name)) out.push(p);
  }
  return out;
}

function fixedTurkishLocale(file: string, text: string): string[] {
  const hits: string[] = [];
  text.split('\n').forEach((line, i) => {
    if (!/['"]tr-TR['"]/.test(line)) return;
    const rest = line.replace(ALLOWED_CALLS, '');
    if (!/['"]tr-TR['"]/.test(rest)) return;
    if (ALLOWED_LINES.some((a) => a.file === file && line.includes(a.contains))) return;
    hits.push(`${file}:${i + 1}  ${line.trim().slice(0, 120)}`);
  });
  return hits;
}

describe('sabit Türkçe yerel ayar bekçisi', () => {
  it('panel ve bileşenlerde ekrana basılan biçim sabit tr-TR kullanmaz', () => {
    const hits = ROOTS.flatMap((r) => sources(join(src, r))).flatMap((p) => fixedTurkishLocale(relative(src, p).split(sep).join('/'), readFileSync(p, 'utf8')));
    expect(hits).toEqual([]);
  });

  it('kural: biçim yakalanır, harf katlama ve sıralama serbest', () => {
    expect(fixedTurkishLocale('x.tsx', "const a = n.toLocaleString('tr-TR');")).toHaveLength(1);
    expect(fixedTurkishLocale('x.tsx', 'const a = new Intl.NumberFormat("tr-TR");')).toHaveLength(1);
    expect(fixedTurkishLocale('x.tsx', "rec.lang = 'tr-TR';")).toHaveLength(1);
    expect(fixedTurkishLocale('x.tsx', "s.toLocaleLowerCase('tr-TR').includes(q)")).toEqual([]);
    expect(fixedTurkishLocale('x.tsx', "a.localeCompare(b, 'tr-TR')")).toEqual([]);
    expect(fixedTurkishLocale('x.tsx', "new Intl.Collator('tr-TR').compare")).toEqual([]);
    expect(fixedTurkishLocale('x.tsx', "a.localeCompare(b, 'tr-TR'); x.toLocaleDateString('tr-TR')")).toHaveLength(1);
  });
});
