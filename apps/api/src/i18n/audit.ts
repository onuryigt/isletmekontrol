/**
 * Sunucu sözlüğü denetimi: sözlüğün kendi tutarlılığı ve kaynakta
 * çevrilmemiş kalan iletiler. Bekçi testi (`i18n.spec.ts`) ve
 * `scripts/i18n-sunucu.ts` aracı kullanır.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import * as ts from 'typescript';

import { loadParts, placeholders, TRANSLATED_LANGUAGES, type TranslatedLang } from './dictionary';

export const SRC_DIR = join(__dirname, '..');

// ---------------------------------------------------------------- sözlük

export interface DictionaryProblem {
  kind: 'eksik' | 'yer-tutucu' | 'çelişki' | 'boş' | 'parça';
  lang?: TranslatedLang;
  key?: string;
  detail: string;
}

export function dictionaryProblems(dir?: string): DictionaryProblem[] {
  const problems: DictionaryProblem[] = [];
  const perLang = new Map<TranslatedLang, Map<string, { value: string; part: string }>>();
  const partNames = new Map<TranslatedLang, string[]>();
  for (const lang of TRANSLATED_LANGUAGES) {
    const merged = new Map<string, { value: string; part: string }>();
    const parts = loadParts(lang, dir);
    partNames.set(lang, parts.map((p) => p.name));
    for (const part of parts) {
      for (const [key, value] of Object.entries(part.entries)) {
        if (typeof value !== 'string' || !value.trim()) {
          problems.push({ kind: 'boş', lang, key, detail: `${part.name}: boş çeviri` });
          continue;
        }
        const want = placeholders(key).sort().join(',');
        const got = placeholders(value).sort().join(',');
        if (want !== got) problems.push({ kind: 'yer-tutucu', lang, key, detail: `${part.name}: {${want}} ≠ {${got}}` });
        const prev = merged.get(key);
        if (prev && prev.value !== value) {
          problems.push({ kind: 'çelişki', lang, key, detail: `${prev.part}: "${prev.value}" ↔ ${part.name}: "${value}"` });
        } else if (!prev) merged.set(key, { value, part: part.name });
      }
    }
    perLang.set(lang, merged);
  }
  const all = new Set<string>();
  for (const m of perLang.values()) for (const k of m.keys()) all.add(k);
  for (const lang of TRANSLATED_LANGUAGES) {
    const m = perLang.get(lang)!;
    for (const k of all) if (!m.has(k)) problems.push({ kind: 'eksik', lang, key: k, detail: 'bu dilde çevirisi yok' });
  }
  const ref = (partNames.get('en') ?? []).join(',');
  for (const lang of TRANSLATED_LANGUAGES) {
    const names = (partNames.get(lang) ?? []).join(',');
    if (names !== ref) problems.push({ kind: 'parça', lang, detail: `parçalar farklı: [${names}] ≠ en [${ref}]` });
  }
  return problems;
}

// ---------------------------------------------------------------- kaynak

export interface SourceHit {
  file: string;
  line: number;
  text: string;
}

export interface SourceScan {
  /** Sözlükte aranacak anahtarlar (sabit ileti, `tmsg`/`t` şablonu). */
  keys: SourceHit[];
  /** `${}` içeren şablon dizgisiyle kurulan ileti: `tmsg` biçimine geçmeli. */
  untemplated: SourceHit[];
  /** Değişkenden gelen ileti (denetlenemez; sayı için). */
  dynamic: SourceHit[];
}

/** Hata kodu gibi görünen (çevrilmeyen) metin: `NOT_FOUND`, `E42`. */
export function looksLikeCode(text: string): boolean {
  return !/\p{Ll}/u.test(text) || /^[A-Z0-9_.:\-/]+$/.test(text);
}

function walk(dir: string, out: string[]) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (name === 'node_modules' || name === 'locales') continue;
    const st = statSync(p);
    if (st.isDirectory()) walk(p, out);
    else if (name.endsWith('.ts') && !name.endsWith('.spec.ts') && !name.endsWith('.d.ts')) out.push(p);
  }
}

export function sourceFiles(paths: string[]): string[] {
  const out: string[] = [];
  for (const p of paths) {
    const st = statSync(p);
    if (st.isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out.sort();
}

function literalText(node: ts.Node): string | null {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
  if (ts.isParenthesizedExpression(node)) return literalText(node.expression);
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const a = literalText(node.left);
    const b = literalText(node.right);
    return a !== null && b !== null ? a + b : null;
  }
  return null;
}

function calleeName(expr: ts.Expression): string | null {
  if (ts.isIdentifier(expr)) return expr.text;
  if (ts.isPropertyAccessExpression(expr)) return expr.name.text;
  return null;
}

export function scanFile(file: string, base = SRC_DIR): SourceScan {
  const src = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.ES2022, true);
  const res: SourceScan = { keys: [], untemplated: [], dynamic: [] };
  const rel = relative(base, file);
  const hit = (node: ts.Node, text: string): SourceHit => ({ file: rel, line: src.getLineAndCharacterOfPosition(node.getStart()).line + 1, text });

  const message = (node: ts.Expression) => {
    const lit = literalText(node);
    if (lit !== null) {
      if (!looksLikeCode(lit)) res.keys.push(hit(node, lit));
      return;
    }
    if (ts.isTemplateExpression(node)) {
      res.untemplated.push(hit(node, node.getText(src)));
      return;
    }
    if (ts.isCallExpression(node) && calleeName(node.expression) === 'tmsg') return; // ayrıca sayılır
    if (ts.isConditionalExpression(node)) {
      message(node.whenTrue);
      message(node.whenFalse);
      return;
    }
    if (ts.isObjectLiteralExpression(node)) {
      for (const p of node.properties) {
        if (ts.isPropertyAssignment(p) && p.name.getText(src) === 'message') message(p.initializer);
      }
      return;
    }
    res.dynamic.push(hit(node, node.getText(src).slice(0, 80)));
  };

  // Doğrulama süsleyicisindeki ileti: @IsIn([...], { message: '…' })
  const decoratorMessages = (node: ts.Node) => {
    if (ts.isPropertyAssignment(node) && node.name.getText(src) === 'message') {
      const lit = literalText(node.initializer);
      if (lit !== null && !looksLikeCode(lit)) res.keys.push(hit(node.initializer, lit));
      else if (ts.isTemplateExpression(node.initializer)) res.untemplated.push(hit(node.initializer, node.initializer.getText(src)));
    }
    ts.forEachChild(node, decoratorMessages);
  };

  const visit = (node: ts.Node) => {
    if (ts.isDecorator(node)) {
      decoratorMessages(node);
      return;
    }
    if (ts.isNewExpression(node)) {
      const name = calleeName(node.expression);
      if (name && /Exception$/.test(name) && node.arguments?.length) message(node.arguments[0]);
    }
    if (ts.isCallExpression(node)) {
      const name = calleeName(node.expression);
      if (name === 'tmsg' && node.arguments.length) {
        const lit = literalText(node.arguments[0]);
        if (lit !== null) res.keys.push(hit(node, lit));
        else if (ts.isTemplateExpression(node.arguments[0])) res.untemplated.push(hit(node, node.arguments[0].getText(src)));
      }
      // Sözlük çağrısı: t(dil, 'anahtar', değerler)
      if (name === 't' && node.arguments.length >= 2) {
        const lit = literalText(node.arguments[1]);
        if (lit !== null && !looksLikeCode(lit)) res.keys.push(hit(node, lit));
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(src);
  return res;
}

export function scanSources(paths: string[], base = SRC_DIR): SourceScan {
  const all: SourceScan = { keys: [], untemplated: [], dynamic: [] };
  for (const f of sourceFiles(paths)) {
    if (f.includes(`${join('src', 'i18n')}`) && !f.endsWith('msg.ts')) continue;
    const r = scanFile(f, base);
    all.keys.push(...r.keys);
    all.untemplated.push(...r.untemplated);
    all.dynamic.push(...r.dynamic);
  }
  return all;
}

/** Kaynaktaki anahtarlardan verilen dilde sözlükte bulunmayanlar. */
export function missingKeys(scan: SourceScan, lang: TranslatedLang, dir?: string): SourceHit[] {
  const have = new Set<string>();
  for (const p of loadParts(lang, dir)) for (const k of Object.keys(p.entries)) have.add(k);
  return scan.keys.filter((h) => !have.has(h.text));
}
