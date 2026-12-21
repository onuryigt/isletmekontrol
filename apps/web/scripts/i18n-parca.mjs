#!/usr/bin/env node
// Panel dili: sözlük parçaları (src/i18n/locales/<dil>/<alan>.ts). Kullanım (apps/web içinden):
//   node scripts/i18n-parca.mjs durum <alan>
//       çevrilecekler listesinde (src/i18n/cevrilecek/<alan>.json) dil başına kaç anahtar eksik
//   node scripts/i18n-parca.mjs eksik <alan> <dil> <çıktı.json>
//       o dilde çevirisi olmayan anahtarları { "anahtar": "" } kalıbı olarak yazar; çevirmen doldurur
//   node scripts/i18n-parca.mjs yaz <alan> <dil> <çeviriler.json>
//       { "Türkçe anahtar": "çeviri" } dosyasını <dil>/<alan>.ts parçasına ekler (sıralı yazar).
//       Boş çeviri, yer tutucu uyumsuzluğu ve başka parçadaki farklı çeviri reddedilir.
//       Altı dilde de çevrilen anahtarlar çevrilecekler listesinden düşer.
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { LANGS, localesDir, pendingDir, placeholders, readDictionary, readLanguage, readPending, renderPart, sameTranslation, splitContext } from './i18n-lib.mjs';

const src = join(resolve(dirname(fileURLToPath(import.meta.url)), '..'), 'src');
const [cmd, area, lang, file] = process.argv.slice(2);

function fail(msg) {
  console.error(msg);
  process.exit(1);
}
if (!cmd || !area || !/^[a-z0-9-]+$/.test(area)) fail('Kullanım: durum <alan> | eksik <alan> <dil> <çıktı.json> | yaz <alan> <dil> <çeviriler.json>');
if ((cmd === 'eksik' || cmd === 'yaz') && (!LANGS.includes(lang) || !file)) fail(`Dil şunlardan biri olmalı: ${LANGS.join(', ')}; dosya yolu gerekli.`);

function prunePending() {
  const pending = readPending(src, area);
  if (!pending.length) return pending;
  const dicts = LANGS.map((l) => readLanguage(src, l).merged);
  const left = pending.filter((k) => dicts.some((d) => !d.get(k)?.trim()));
  const f = join(pendingDir(src), `${area}.json`);
  // Liste boşalınca dosya silinir: birleştirmede boş liste dosyası kalmasın.
  if (!left.length) unlinkSync(f);
  else if (left.length !== pending.length) writeFileSync(f, JSON.stringify(left, null, 1) + '\n');
  return left;
}

if (cmd === 'durum') {
  const pending = prunePending();
  console.log(`${area}: çevrilecekler listesinde ${pending.length} anahtar`);
  for (const l of LANGS) {
    const d = readLanguage(src, l).merged;
    console.log(`  ${l}: ${pending.filter((k) => !d.get(k)?.trim()).length} eksik`);
  }
  process.exit(0);
}

if (cmd === 'eksik') {
  const d = readLanguage(src, lang).merged;
  const out = Object.fromEntries(readPending(src, area).filter((k) => !d.get(k)?.trim()).map((k) => [k, '']));
  writeFileSync(resolve(process.cwd(), file), JSON.stringify(out, null, 1) + '\n');
  console.log(`${Object.keys(out).length} anahtar yazıldı: ${file}`);
  // Bağlamlı anahtar (`Metin|bağlam`) kendi çevirisini ister; çevirmen anlamı etiketten anlar.
  // Bağlamsız metnin mevcut çevirisi ipucu olarak yazılır (dosyaya girmez).
  for (const k of Object.keys(out)) {
    const { text, context } = splitContext(k);
    if (context) console.log(`  bağlamlı: "${k}" → bağlam "${context}"${d.get(text) ? `, bağlamsız çeviri: "${d.get(text)}"` : ''}`);
  }
  process.exit(0);
}

if (cmd === 'yaz') {
  const incoming = JSON.parse(readFileSync(resolve(process.cwd(), file), 'utf8'));
  const partPath = join(localesDir(src), lang, `${area}.ts`);
  const part = existsSync(partPath) ? readDictionary(partPath) : new Map();
  const { merged } = readLanguage(src, lang);
  const errors = [];
  let added = 0;
  for (const [k, v] of Object.entries(incoming)) {
    if (typeof v !== 'string' || !v.trim()) { errors.push(`boş çeviri: ${k}`); continue; }
    if (placeholders(v) !== placeholders(k)) { errors.push(`yer tutucu uyumsuz: ${k} → ${v}`); continue; }
    if (merged.has(k) && !part.has(k) && !sameTranslation(merged.get(k), v)) { errors.push(`başka parçada farklı çevrilmiş: ${k} (${merged.get(k)}) ≠ ${v}`); continue; }
    if (!part.has(k)) added += 1;
    part.set(k, v);
  }
  if (errors.length) fail(`${errors.length} hata, hiçbir şey yazılmadı:\n  ${errors.slice(0, 40).join('\n  ')}`);
  mkdirSync(dirname(partPath), { recursive: true });
  writeFileSync(partPath, renderPart(lang, area, part));
  const left = prunePending();
  console.log(`${lang}/${area}.ts: ${added} yeni, toplam ${part.size} çeviri. Çevrilecekler listesinde ${left.length} anahtar kaldı.`);
  process.exit(0);
}

fail(`Bilinmeyen komut: ${cmd}`);
