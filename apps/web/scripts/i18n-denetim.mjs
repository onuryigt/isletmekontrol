#!/usr/bin/env node
// Panel dili denetimi. Kullanım (apps/web içinden):
//   node scripts/i18n-denetim.mjs              alan alan sarılmamış metin sayısı ve eksik çeviriler
//   node scripts/i18n-denetim.mjs --kapsam     yalnız birinci aşama kapsamı; kalan varsa çıkış kodu 1
//   node scripts/i18n-denetim.mjs --dosya <yol> [<yol>…]   dosyadaki sarılmamış metinler satır satır
//   node scripts/i18n-denetim.mjs --anahtarlar <çıktı.json>  kaynaktaki bütün t()/tx() anahtarları
//   --genis  (yukarıdakilerle birlikte verilebilir) Türkçe harf içermeyen görünür metni ve
//            tx() sabitinin t() olmadan çizildiği yeri de sayar; ölçüt i18n-lib.mjs `looksVisibleWide`.
//            Varsayılan sayım ve i18n.test.ts'in birinci aşama bekçisi bu kipten etkilenmez.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { areaOf, inScope, LANGS, partsOf, pendingDir, placeholders, readLanguage, scanFile, scanTree, splitContext, txConstantsOfTree } from './i18n-lib.mjs';

const web = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(web, 'src');
const wide = process.argv.includes('--genis');
const args = process.argv.slice(2).filter((a) => a !== '--genis');

if (args[0] === '--dosya') {
  let total = 0;
  const txNames = wide ? txConstantsOfTree(src) : undefined;
  for (const p of args.slice(1)) {
    const abs = resolve(process.cwd(), p);
    const rel = relative(src, abs);
    const r = scanFile(rel, readFileSync(abs, 'utf8'), { wide, txNames });
    total += r.unwrapped.length;
    for (const u of r.unwrapped) console.log(`${rel}:${u.line}  ${u.text}`);
  }
  console.log(`\n${total} sarılmamış metin${wide ? ' (geniş kip)' : ''}.`);
  process.exit(total ? 1 : 0);
}

const all = scanTree(src, { wide });

if (args[0] === '--anahtarlar') {
  const keys = [...new Set(all.flatMap((r) => r.keys))].sort();
  writeFileSync(args[1], JSON.stringify(keys, null, 1));
  console.log(`${keys.length} anahtar yazıldı: ${args[1]}`);
  process.exit(0);
}

if (args[0] === '--kapsam') {
  const left = all.filter((r) => inScope(r.file) && r.unwrapped.length);
  for (const r of left) for (const u of r.unwrapped) console.log(`${r.file}:${u.line}  ${u.text}`);
  const n = left.reduce((s, r) => s + r.unwrapped.length, 0);
  console.log(`\nBirinci aşama kapsamında ${n} sarılmamış metin.`);
  process.exit(n ? 1 : 0);
}

const areas = new Map();
for (const r of all) {
  const a = areaOf(r.file);
  const v = areas.get(a) ?? { files: 0, unwrapped: 0, keys: 0 };
  v.files += 1;
  v.unwrapped += r.unwrapped.length;
  v.keys += r.keys.length;
  areas.set(a, v);
}
console.log('Alan | dosya | sarılmamış metin | sarılmış (t) ');
for (const [a, v] of [...areas].sort((x, y) => y[1].unwrapped - x[1].unwrapped)) {
  if (v.unwrapped || v.keys) console.log(`${a} | ${v.files} | ${v.unwrapped} | ${v.keys}`);
}
const total = all.reduce((s, r) => s + r.unwrapped.length, 0);
console.log(`\nToplam sarılmamış: ${total}${wide ? ' (geniş kip: Türkçe harfsiz metin ve t()\'siz tx sabitleri dahil)' : ''}`);

const keys = [...new Set(all.flatMap((r) => r.keys))];
const contextKeys = keys.filter((k) => splitContext(k).context);
if (contextKeys.length) console.log(`Bağlamlı anahtar (Metin|bağlam): ${contextKeys.length}`);
let conflicts = 0;
for (const l of LANGS) {
  const { merged: d, conflicts: c } = readLanguage(src, l);
  if (!d.size) { console.log(`${l}: sözlük parçası yok`); continue; }
  const missing = keys.filter((k) => !d.get(k)?.trim()).length;
  const badVars = keys.filter((k) => d.has(k) && placeholders(d.get(k)) !== placeholders(k)).length;
  conflicts += c.length;
  console.log(`${l}: ${partsOf(src, l).length} parça (${partsOf(src, l).join(', ')}), ${d.size} çeviri; kaynaktaki ${keys.length} anahtardan ${missing} eksik, ${badVars} yer tutucu uyumsuz, ${c.length} parçalar arası çelişki`);
  for (const x of c.slice(0, 10)) console.log(`   çelişki: "${x.key}" → ${x.parts.join(', ')}`);
}
if (existsSync(pendingDir(src))) {
  for (const f of readdirSync(pendingDir(src)).filter((n) => n.endsWith('.json')).sort()) {
    console.log(`çevrilecek/${f}: ${JSON.parse(readFileSync(join(pendingDir(src), f), 'utf8')).length} anahtar`);
  }
}
process.exitCode = conflicts ? 1 : 0;
