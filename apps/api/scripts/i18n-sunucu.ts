/**
 * Sunucu sözlüğü aracı (apps/api içinden):
 *
 *   npx ts-node --transpile-only scripts/i18n-sunucu.ts denetim [yol...] [--liste]
 *       Kaynaktaki iletiler: kaç anahtar, dil başına eksik, `tmsg`'ye
 *       geçirilmemiş şablon dizgileri. --liste: eksikleri dosya:satır yazar.
 *   ... sozluk
 *       Sözlük tutarlılığı: eksik dil, yer tutucu uyumsuzluğu, parçalar arası çelişki.
 *   ... eksik <parça> <dil> <çıktı.json> <yol...>
 *       Verilen yollardaki anahtarlardan (ve parçanın başka dillerdeki
 *       anahtarlarından) bu dilde eksik olanları `{ "anahtar": "" }` kalıbıyla yazar.
 *   ... yaz <parça> <dil> <girdi.json>
 *       Çevirileri `src/i18n/locales/<dil>/<parça>.ts`'e sıralı ekler. Boş çeviri,
 *       yer tutucu uyumsuzluğu ya da başka parçadaki farklı çeviri varsa hiçbir
 *       şey yazmaz.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { dictionaryProblems, missingKeys, scanSources, SRC_DIR } from '../src/i18n/audit';
import { loadParts, LOCALES_DIR, placeholders, TRANSLATED_LANGUAGES, type TranslatedLang } from '../src/i18n/dictionary';

const [cmd, ...rest] = process.argv.slice(2);

function langArg(v: string): TranslatedLang {
  if (!(TRANSLATED_LANGUAGES as readonly string[]).includes(v)) throw new Error(`Bilinmeyen dil: ${v}`);
  return v as TranslatedLang;
}

function partPath(part: string, lang: TranslatedLang) {
  if (!/^[a-z0-9-]+$/.test(part)) throw new Error(`Parça adı küçük harf/rakam/tire olmalı: ${part}`);
  return join(LOCALES_DIR, lang, `${part}.ts`);
}

function readPart(part: string, lang: TranslatedLang): Record<string, string> {
  return loadParts(lang).find((p) => p.name === part)?.entries ?? {};
}

function writePart(part: string, lang: TranslatedLang, entries: Record<string, string>) {
  const keys = Object.keys(entries).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const body = keys.map((k) => `  ${JSON.stringify(k)}: ${JSON.stringify(entries[k])},`).join('\n');
  mkdirSync(join(LOCALES_DIR, lang), { recursive: true });
  writeFileSync(
    partPath(part, lang),
    `// Sunucu sözlüğü: ${part} (${lang}). Anahtar Türkçe metindir; bkz. src/i18n/dictionary.ts.\n` +
      `const sozluk: Record<string, string> = {\n${body}\n};\n\nexport default sozluk;\n`,
  );
}

function paths(args: string[]) {
  const ps = args.filter((a) => !a.startsWith('--'));
  return ps.length ? ps.map((p) => resolve(p)) : [SRC_DIR];
}

if (cmd === 'denetim') {
  const scan = scanSources(paths(rest));
  const list = rest.includes('--liste');
  const unique = new Set(scan.keys.map((k) => k.text));
  console.log(`Anahtar (yer): ${scan.keys.length}, farklı: ${unique.size}`);
  console.log(`Şablon dizgisi (tmsg'ye geçmeli): ${scan.untemplated.length}`);
  console.log(`Değişkenden gelen (denetlenemez): ${scan.dynamic.length}`);
  for (const lang of TRANSLATED_LANGUAGES) {
    const miss = missingKeys(scan, lang);
    console.log(`${lang}: eksik ${miss.length} yer, ${new Set(miss.map((m) => m.text)).size} farklı anahtar`);
  }
  if (list) {
    for (const m of missingKeys(scan, 'en')) console.log(`EKSİK ${m.file}:${m.line}  ${m.text}`);
    for (const u of scan.untemplated) console.log(`ŞABLON ${u.file}:${u.line}  ${u.text}`);
  }
} else if (cmd === 'sozluk') {
  const problems = dictionaryProblems();
  const by = new Map<string, number>();
  for (const p of problems) by.set(p.kind, (by.get(p.kind) ?? 0) + 1);
  console.log(problems.length ? [...by].map(([k, n]) => `${k}: ${n}`).join(', ') : 'Sorun yok.');
  for (const p of problems.slice(0, 200)) console.log(`${p.kind} ${p.lang ?? ''} ${p.key ? JSON.stringify(p.key) : ''} ${p.detail}`);
} else if (cmd === 'eksik') {
  const [part, l, out, ...ps] = rest;
  const lang = langArg(l);
  const have = new Set<string>();
  for (const p of loadParts(lang)) for (const k of Object.keys(p.entries)) have.add(k);
  const want = new Set<string>();
  if (ps.length) for (const k of scanSources(paths(ps)).keys) want.add(k.text);
  for (const other of TRANSLATED_LANGUAGES) for (const k of Object.keys(readPart(part, other))) want.add(k);
  const result: Record<string, string> = {};
  for (const k of [...want].sort()) if (!have.has(k)) result[k] = '';
  writeFileSync(out, JSON.stringify(result, null, 2) + '\n');
  console.log(`${Object.keys(result).length} eksik anahtar → ${out}`);
} else if (cmd === 'yaz') {
  const [part, l, input] = rest;
  const lang = langArg(l);
  const incoming = JSON.parse(readFileSync(input, 'utf8')) as Record<string, string>;
  const others = new Map<string, { value: string; part: string }>();
  for (const p of loadParts(lang)) if (p.name !== part) for (const [k, v] of Object.entries(p.entries)) others.set(k, { value: v, part: p.name });
  const errors: string[] = [];
  for (const [k, v] of Object.entries(incoming)) {
    if (typeof v !== 'string' || !v.trim()) errors.push(`boş: ${k}`);
    else if (placeholders(k).sort().join(',') !== placeholders(v).sort().join(',')) errors.push(`yer tutucu: ${k} → ${v}`);
    else if (others.has(k) && others.get(k)!.value !== v) errors.push(`çelişki (${others.get(k)!.part}: "${others.get(k)!.value}"): ${k} → ${v}`);
  }
  if (errors.length) {
    console.error(`Yazılmadı, ${errors.length} sorun:\n` + errors.slice(0, 100).join('\n'));
    process.exit(1);
  }
  const current = existsSync(partPath(part, lang)) ? readPart(part, lang) : {};
  writePart(part, lang, { ...current, ...incoming });
  console.log(`${Object.keys(incoming).length} çeviri → ${partPath(part, lang)}`);
} else {
  console.log(readFileSync(__filename, 'utf8').split('*/')[0]);
  process.exit(cmd ? 1 : 0);
}
