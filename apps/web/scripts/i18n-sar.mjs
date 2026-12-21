#!/usr/bin/env node
// Panel dili: sarılmamış Türkçe metni otomatik sarar (son tur, s-dil).
//   node scripts/i18n-sar.mjs <dosya> [<dosya>…]      dosyaları yerinde değiştirir
//   node scripts/i18n-sar.mjs --kuru <dosya> …        yalnız ne yapacağını yazar
// Kural: işlev içindeki metin `t('…')`, modül düzeyindeki (sabit listeler)
// `tx('…')` olur; tx yalnız işaretler, çizildiği yerde ayrıca t() gerekir.
// Şablon dizgi `t('… {ad} …', { ad: ifade })` olur. JSX metni `{t('…')}` olur.
// Denetim betiğinin yakaladığı her yeri sarar; sonra tsc ve testlerle bakın.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

import { scanFile } from './i18n-lib.mjs';

const web = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const src = resolve(web, 'src');
const args = process.argv.slice(2);
const dry = args[0] === '--kuru';
const files = dry ? args.slice(1) : args;

const quote = (s) => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n')}'`;

function insideFunction(node) {
  for (let p = node.parent; p; p = p.parent) {
    if (ts.isFunctionLike(p) && !ts.isSourceFile(p)) return true;
    if (ts.isSourceFile(p)) return false;
  }
  return false;
}

function varName(expr, used) {
  let base = 'v';
  if (ts.isIdentifier(expr)) base = expr.text;
  else if (ts.isPropertyAccessExpression(expr)) base = expr.name.text;
  else if (ts.isCallExpression(expr)) {
    const c = expr.expression;
    base = ts.isIdentifier(c) ? c.text : ts.isPropertyAccessExpression(c) ? c.name.text : 'v';
  } else if (ts.isElementAccessExpression(expr) && ts.isIdentifier(expr.expression)) base = expr.expression.text;
  base = base.replace(/[^A-Za-z0-9_]/g, '') || 'v';
  let name = base;
  for (let i = 2; used.has(name); i += 1) name = base + i;
  used.add(name);
  return name;
}

function rewrite(path, text, T = 't') {
  const rel = relative(src, path).split(sep).join('/');
  const flagged = scanFile(rel, text).unwrapped;
  if (!flagged.length) return { text, n: 0, usedT: false, usedTx: false };
  const lines = new Set(flagged.map((u) => u.line));
  const sf = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, path.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const edits = [];
  let usedT = false;
  let usedTx = false;
  const flaggedTexts = new Map();
  for (const u of flagged) flaggedTexts.set(u.line + '|' + u.text, true);
  const isFlagged = (node, s) => {
    const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
    return lines.has(line) && flaggedTexts.has(line + '|' + s.trim().replace(/\s+/g, ' ').slice(0, 90));
  };
  const visit = (node) => {
    if (ts.isJsxText(node)) {
      const raw = node.text;
      if (isFlagged(node, raw)) {
        const lead = raw.match(/^\s*/)[0];
        const trail = raw.match(/\s*$/)[0];
        const body = raw.trim().replace(/\s+/g, ' ');
        const keepLead = lead.includes('\n') ? lead : lead ? ' ' : '';
        const keepTrail = trail.includes('\n') ? trail : trail ? ' ' : '';
        // JSX'te kenardaki tek boşluk görünür; {' '} ile koru.
        const pre = lead && !lead.includes('\n') ? "{' '}" : keepLead;
        const post = trail && !trail.includes('\n') ? "{' '}" : keepTrail;
        edits.push([node.getStart(sf, false) - (node.getStart(sf, false) - node.pos), node.end, `${pre}{${T}(${quote(body)})}${post}`]);
        usedT = true;
      }
      return;
    }
    if ((ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) && isFlagged(node, node.text)) {
      const fn = insideFunction(node) ? T : 'tx';
      if (fn === T) usedT = true; else usedTx = true;
      const call = `${fn}(${quote(node.text)})`;
      edits.push([node.getStart(sf), node.end, ts.isJsxAttribute(node.parent) ? `{${call}}` : call]);
      return;
    }
    if (ts.isTemplateExpression(node)) {
      const parts = [node.head.text, ...node.templateSpans.map((s) => s.literal.text)].join('…');
      if (isFlagged(node, parts) && insideFunction(node)) {
        const used = new Set();
        let key = node.head.text;
        const vars = [];
        for (const span of node.templateSpans) {
          const name = varName(span.expression, used);
          key += `{${name}}` + span.literal.text;
          vars.push(name === span.expression.getText(sf) ? name : `${name}: ${span.expression.getText(sf)}`);
        }
        usedT = true;
        const call = `${T}(${quote(key)}, { ${vars.join(', ')} })`;
        edits.push([node.getStart(sf), node.end, ts.isJsxAttribute(node.parent) ? `{${call}}` : call]);
        return;
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  edits.sort((a, b) => b[0] - a[0]);
  let out = text;
  for (const [s, e, r] of edits) out = out.slice(0, s) + r + out.slice(e);
  return { text: out, n: edits.length, usedT, usedTx };
}

function addImport(path, text, names) {
  let spec = relative(dirname(path), resolve(src, 'i18n')).split(sep).join('/');
  if (!spec.startsWith('.')) spec = './' + spec;
  const re = new RegExp(`import \\{([^}]*)\\} from '${spec.replace(/\./g, '\\.')}';`);
  const m = text.match(re);
  if (m) {
    const have = m[1].split(',').map((s) => s.trim()).filter(Boolean);
    const all = [...new Set([...have, ...names])].sort((a, b) => a.localeCompare(b));
    return text.replace(re, `import { ${all.join(', ')} } from '${spec}';`);
  }
  // Son içe aktarmanın ardına ekle.
  const sf = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
  const imports = sf.statements.filter(ts.isImportDeclaration);
  const at = imports.length ? imports[imports.length - 1].end : 0;
  return at ? text.slice(0, at) + `\nimport { ${names.sort().join(', ')} } from '${spec}';` + text.slice(at) : `import { ${names.sort().join(', ')} } from '${spec}';\n` + text;
}

let total = 0;
for (const f of files) {
  const path = resolve(process.cwd(), f);
  const before = readFileSync(path, 'utf8');
  // Dosyada başka bir `t` adı varsa (ör. map((t) => …)) çeviri işlevi `translate` adıyla gelir.
  const clash = /\(\s*t\s*[,):]|[,(]\s*t\s*\)|\bconst t\b|\blet t\b|\bt\s*=>|\{\s*t\s*[,}]/.test(before);
  const T = clash ? 'translate' : 't';
  const r = rewrite(path, before, T);
  if (!r.n) continue;
  const names = [...(r.usedT ? [clash ? 't as translate' : 't'] : []), ...(r.usedTx ? ['tx'] : [])];
  const out = addImport(path, r.text, names);
  total += r.n;
  console.log(`${f}: ${r.n} yer`);
  if (!dry) writeFileSync(path, out);
}
console.log(`Toplam ${total} yer${dry ? ' (kuru)' : ''}.`);
