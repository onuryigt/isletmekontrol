// Panel dili denetimi (son tur, s-dil). TypeScript sözdizim ağacıyla:
//  - anahtarlar: t('…') / tx('…') çağrılarındaki sabit metinler,
//  - sarılmamış metin: arayüzde görünen Türkçe metin (JSX metni, metin
//    öznitelikleri, Türkçe harf içeren dizgiler) t()/tx() dışında kalmışsa.
// Hem `scripts/i18n-denetim.mjs` betiği hem `src/i18n/i18n.test.ts` kullanır.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import ts from 'typescript';

export const LANGS = ['en', 'de', 'fr', 'es', 'ru', 'ar'];

/** Birinci aşamanın kapsamı: bu dosyalarda sarılmamış metin kalmamalı. */
export const PHASE1_SCOPE = [
  'components/',
  'i18n/',
  'pages/auth/',
  'pages/panel/PanelLayout.tsx',
  'pages/panel/PanelNav.tsx',
  'lib/navDescriptions.ts',
  'lib/shellIndex.ts',
];

/** Panelden ayrı dil altyapısı olan ya da çevrilmeyen yerler: sayımda ayrı tutulur. */
const SKIP_DIRS = ['pages/pos/', 'pages/site/', 'pages/kiosk/', 'pages/platform/', 'i18n/locales/', 'test/', 'design/'];

/**
 * Menü verisi dosyaları: modül düzeyindeki metin (menü adı, alt başlık,
 * açıklama) çizimde çevrilir; anahtarları menüden çalışma anında toplanır
 * (`src/i18n/i18n.test.ts`). Bu dosyalarda modül düzeyi sarılmamış sayılmaz.
 */
export const DATA_FILES = ['pages/panel/PanelLayout.tsx', 'lib/navDescriptions.ts', 'lib/modules.ts', 'pages/panel/pos/posNav.tsx'];

const TR_CHARS = /[çğıöşüÇĞİÖŞÜâÂ]/;
const TEXT_ATTRS = new Set(['label', 'title', 'placeholder', 'helperText', 'aria-label', 'alt', 'tooltip', 'emptyText', 'description', 'subheader', 'primary', 'secondary', 'message', 'confirmLabel', 'cancelLabel', 'heading', 'hint', 'caption', 'text']);
// Görünmeyen değerler: stil, adres, sınıf, kimlik, test ve veri öznitelikleri.
const NON_TEXT_ATTRS = /^(keywords|sx|className|to|href|src|id|key|name|type|variant|color|size|component|role|data-.*|aria-(controls|labelledby|describedby|haspopup|current|expanded)|autoComplete|inputMode|pattern|method|rel|target|edge|anchor|placement|align|direction|justifyContent|alignItems|value|defaultValue|mode|icon|htmlFor|form|lang|dir|severity|orientation|fontWeight|position|loading)$/;

export function listSources(root) {
  const out = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) { if (name !== 'node_modules') walk(p); continue; }
      if (!/\.(ts|tsx)$/.test(name) || /\.(test|spec)\.tsx?$/.test(name) || name.endsWith('.d.ts')) continue;
      out.push(relative(root, p).split(sep).join('/'));
    }
  };
  walk(root);
  return out.sort();
}

const isWrapCall = (n) => ts.isCallExpression(n) && ((ts.isIdentifier(n.expression) && (n.expression.text === 't' || n.expression.text === 'tx' || n.expression.text === 'translate'))
  || (ts.isPropertyAccessExpression(n.expression) && (n.expression.name.text === 't')));

function inFunction(node) {
  for (let p = node.parent; p; p = p.parent) {
    if (ts.isFunctionLike(p)) return true;
    if (ts.isSourceFile(p)) return false;
  }
  return false;
}

/** `NAV_KEYWORDS` gibi görünmeyen arama sözcüğü tabloları. */
const IGNORED_CONSTS = new Set(['NAV_KEYWORDS']);
function inIgnoredBlock(node) {
  for (let p = node.parent; p; p = p.parent) {
    if (ts.isVariableDeclaration(p) && ts.isIdentifier(p.name) && IGNORED_CONSTS.has(p.name.text)) return true;
    if (ts.isSourceFile(p)) return false;
  }
  return false;
}

function insideWrap(node) {
  for (let p = node.parent; p; p = p.parent) {
    if (isWrapCall(p)) return true;
    if (ts.isSourceFile(p)) return false;
  }
  return false;
}

function attrName(node) {
  for (let p = node.parent; p; p = p.parent) {
    if (ts.isJsxAttribute(p)) return p.name.getText();
    if (ts.isPropertyAssignment(p)) return 'prop:' + (p.name.getText().replace(/['"]/g, ''));
    if (ts.isJsxElement(p) || ts.isJsxSelfClosingElement(p) || ts.isFunctionLike(p) || ts.isSourceFile(p)) return null;
  }
  return null;
}

function ignored(src, node) {
  const line = src.getLineAndCharacterOfPosition(node.getStart(src)).line;
  const lines = src.text.split('\n');
  return /i18n-ignore/.test(lines[line] ?? '') || /i18n-ignore-next-line/.test(lines[line - 1] ?? '');
}

/** Bir dizgi kullanıcıya görünen metin mi? Kaba ama tutarlı kural. */
function looksVisible(text, attr) {
  const s = text.trim();
  if (!s || !/\p{L}/u.test(s)) return false;
  if (/^(https?:|\/|\.\/|#|@|[a-z]+:\/\/)/.test(s)) return false;
  if (attr && NON_TEXT_ATTRS.test(attr.replace(/^prop:/, ''))) return false;
  if (TR_CHARS.test(s)) return true;
  if (attr && TEXT_ATTRS.has(attr.replace(/^prop:/, ''))) return /\s/.test(s) || /^[A-ZÇĞİÖŞÜ][a-zçğıöşü]+$/.test(s);
  return false;
}

/**
 * Bir dosyayı tarar: anahtarlar ve sarılmamış metinler.
 * @returns {{ keys: string[], unwrapped: { line: number, text: string }[], dynamic: number }}
 */
export function scanFile(path, text) {
  const src = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, path.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const keys = [];
  const unwrapped = [];
  let dynamic = 0;
  const moduleLevel = [];
  const dataFile = DATA_FILES.includes(path);
  const flag = (node, s) => {
    if (ignored(src, node) || inIgnoredBlock(node)) return;
    if (dataFile && !inFunction(node)) return;
    unwrapped.push({ line: src.getLineAndCharacterOfPosition(node.getStart(src)).line + 1, text: s.trim().replace(/\s+/g, ' ').slice(0, 90) });
  };
  const visit = (node) => {
    if (isWrapCall(node)) {
      const callee = ts.isIdentifier(node.expression) ? node.expression.text : '';
      if (callee === 't' && !inFunction(node)) moduleLevel.push(src.getLineAndCharacterOfPosition(node.getStart(src)).line + 1);
      const a = node.arguments[0];
      if (a && (ts.isStringLiteral(a) || ts.isNoSubstitutionTemplateLiteral(a))) keys.push(a.text);
      else if (a) dynamic += 1;
    }
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return;
    if (ts.isJsxText(node)) {
      const s = node.text;
      if (/\p{L}/u.test(s) && !insideWrap(node)) flag(node, s);
    } else if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      const p = node.parent;
      const isKey = (ts.isPropertyAssignment(p) && p.name === node) || ts.isLiteralTypeNode(p) || ts.isElementAccessExpression(p)
        || (ts.isBinaryExpression(p) && /^(===|!==|==|!=)$/.test(p.operatorToken.getText()))
        || ts.isCaseClause(p) || (ts.isCallExpression(p) && ts.isPropertyAccessExpression(p.expression) && /^(get|set|has|includes|startsWith|endsWith|getItem|setItem|removeItem|querySelector|addEventListener|removeEventListener|toLocaleUpperCase|toLocaleLowerCase|toLocaleString|toLocaleDateString|toLocaleTimeString|localeCompare|split|join|replace|test|match|padStart|padEnd)$/.test(p.expression.name.text));
      if (!isKey && !insideWrap(node) && looksVisible(node.text, attrName(node))) flag(node, node.text);
    } else if (ts.isTemplateExpression(node)) {
      const parts = [node.head.text, ...node.templateSpans.map((s) => s.literal.text)].join('…');
      if (!insideWrap(node) && looksVisible(parts, attrName(node))) flag(node, parts);
      // İçteki ifadelere yine in.
    }
    ts.forEachChild(node, visit);
  };
  visit(src);
  return { keys, unwrapped, dynamic, moduleLevel };
}

export const inScope = (file, scope = PHASE1_SCOPE) => scope.some((s) => (s.endsWith('/') ? file.startsWith(s) : file === s));
export const skipped = (file) => SKIP_DIRS.some((d) => file.startsWith(d));

/** Sayfa alanı: pages/panel/<alan>/…, components, lib … */
export function areaOf(file) {
  const m = file.match(/^pages\/panel\/([^/]+)\//);
  if (m) return 'panel/' + m[1];
  if (file.startsWith('pages/panel/')) return 'panel (kök dosyalar)';
  const n = file.match(/^pages\/([^/]+)\//);
  if (n) return n[1];
  return file.split('/')[0];
}

export function scanTree(root) {
  const files = listSources(root);
  const result = [];
  for (const f of files) {
    if (skipped(f)) continue;
    const r = scanFile(f, readFileSync(join(root, f), 'utf8'));
    result.push({ file: f, ...r });
  }
  return result;
}

/** Dil dosyasındaki anahtar → çeviri eşlemini okur (TS nesne sabiti). */
export function readDictionary(path) {
  const text = readFileSync(path, 'utf8');
  const src = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const dict = new Map();
  const visit = (node) => {
    if (ts.isPropertyAssignment(node) && (ts.isStringLiteral(node.name) || ts.isIdentifier(node.name) || ts.isNoSubstitutionTemplateLiteral(node.name))
      && (ts.isStringLiteral(node.initializer) || ts.isNoSubstitutionTemplateLiteral(node.initializer))) {
      dict.set(node.name.text, node.initializer.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(src);
  return dict;
}

export const placeholders = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');

/**
 * Sözlük parçaları: `src/i18n/locales/<dil>/<alan>.ts`. Her alan ekibi kendi
 * parçasına yazar; çalışma anında seçilen dilin bütün parçaları birleşir.
 * Çevrilecek (henüz çevirisi yazılmamış) anahtarlar `src/i18n/cevrilecek/<alan>.json`.
 */
export const localesDir = (src) => join(src, 'i18n', 'locales');
export const pendingDir = (src) => join(src, 'i18n', 'cevrilecek');

/** Bir dilin parça adları (dosya adı, uzantısız), sıralı. */
export function partsOf(src, lang) {
  const dir = join(localesDir(src), lang);
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => /^[a-z0-9-]+\.ts$/.test(f)).map((f) => f.replace(/\.ts$/, '')).sort();
}

/**
 * Bir dilin bütün parçalarını okur ve birleştirir.
 * @returns {{ merged: Map<string,string>, parts: Map<string, Map<string,string>>, conflicts: { key: string, parts: string[] }[] }}
 * `conflicts`: aynı anahtar iki parçada farklı çevrilmiş.
 */
export function readLanguage(src, lang) {
  const parts = new Map();
  for (const name of partsOf(src, lang)) parts.set(name, readDictionary(join(localesDir(src), lang, `${name}.ts`)));
  const merged = new Map();
  const owner = new Map();
  const conflicts = new Map();
  for (const [name, dict] of parts) {
    for (const [k, v] of dict) {
      if (merged.has(k) && merged.get(k) !== v) {
        const c = conflicts.get(k) ?? new Set([owner.get(k)]);
        c.add(name);
        conflicts.set(k, c);
        continue;
      }
      if (!merged.has(k)) { merged.set(k, v); owner.set(k, name); }
    }
  }
  return { merged, parts, conflicts: [...conflicts].map(([key, ps]) => ({ key, parts: [...ps] })) };
}

/** Çevrilecekler listesi (yoksa boş). */
export function readPending(src, area) {
  const f = join(pendingDir(src), `${area}.json`);
  return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : [];
}

/** Sözlük parçasını TS dosyası olarak yazar (anahtarlar sıralı, tek tırnaklı). */
export function renderPart(lang, area, dict) {
  const q = (s) => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n')}'`;
  const keys = [...dict.keys()].sort((a, b) => a.localeCompare(b, 'tr'));
  const body = keys.map((k) => `  ${q(k)}: ${q(dict.get(k))},`).join('\n');
  return `// Panel dili: ${lang} sözlüğü, "${area}" parçası. Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/06-dil-ikinci-asama.md. Elle düzenlenebilir; \`node scripts/i18n-parca.mjs\` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
${body}
};

export default dict;
`;
}
