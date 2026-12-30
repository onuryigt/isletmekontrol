/**
 * Panelde ve personel sayfalarında değişkenle birleşen yazılar da çevrilsin: `${n} gecikti` gibi
 * bir şablon, dil değişince Türkçe kalır. Genel denetim (`scripts/i18n-lib.mjs`) Türkçe harf
 * içermeyen sözcüğü yalnız doğrudan çizildiği yerde yakalar; burası dizi, dönüş değeri ve işlev
 * argümanındaki şablonlara da bakar. Metin değilse satıra `// i18n-ignore: neden` yazılır.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { expect, it } from 'vitest';

const ROOT = join(__dirname, '..');
const files = (dir: string): string[] => readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(`${dir}/${e.name}`) : /\.tsx?$/.test(e.name) && !e.name.includes('.test.') ? [`${dir}/${e.name}`] : []));

const WRAP = /^(t|translate|tx)$/;
// Stil, adres, seçici ve komut şablonları metin değildir.
const CODE = /[=/;&[\]{]|px|%|var\(|rgba?\(|calc|minmax|gradient|translate\(|rotate|solid|^#\0 |Bearer |--/;
// Her dilde aynı yazılan birim ve kısaltmalar.
const NEUTRAL = /(?<!\p{L})(KB|MB|GB|kcal|QR|TL|kg|ms)(?!\p{L})/gu;
const CODE_ATTR = /^(d|key|id|to|href|viewBox|transform|points|className|htmlFor|aria-(labelledby|describedby|controls))$/;

export function looseTemplates(path: string, source: string): string[] {
  const sf = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, path.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const lines = source.split('\n');
  const out: string[] = [];
  const skipped = (n: ts.Node) => {
    for (let p = n.parent; p && !ts.isFunctionLike(p); p = p.parent) {
      if (ts.isCallExpression(p) && WRAP.test(p.expression.getText(sf))) return true;
      if (ts.isJsxAttribute(p)) return CODE_ATTR.test(p.name.getText(sf));
      if (ts.isPropertyAssignment(p) && /^(sx|border\w*|transition|boxShadow|background\w*|grid\w*|font\w*|animation)$/.test(p.name.getText(sf))) return true;
    }
    return false;
  };
  const visit = (n: ts.Node) => {
    if (ts.isTemplateExpression(n)) {
      const text = [n.head.text, ...n.templateSpans.map((s) => s.literal.text)].join('\0').replace(NEUTRAL, '');
      const line = sf.getLineAndCharacterOfPosition(n.getStart(sf)).line;
      const phrase = /\0[^\0]*\s\(?\p{L}{2,}|(^|\s)\p{L}{2,}[^\0\p{L}]*\s\(?\0/u.test(text);
      if (phrase && !CODE.test(text) && !lines[line]!.includes('i18n-ignore') && !skipped(n)) out.push(`${path}:${line + 1} ${text.replaceAll('\0', '{}')}`);
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

it('değişkenle birleşen yazılar çeviriden geçer', () => {
  expect(['pages/panel', 'pages/staff', 'components'].flatMap(files).flatMap((f) => looseTemplates(f, readFileSync(join(ROOT, f), 'utf8')))).toEqual([]);
});

it('denetim sarılmamış şablonu bulur, sarılmışı geçer', () => {
  expect(looseTemplates('a.ts', 'const a = [`${n} gecikti`];')).toEqual(['a.ts:1 {} gecikti']);
  expect(looseTemplates('a.ts', 'parts.push(`gelen ${n}`);')).toEqual(['a.ts:1 gelen {}']);
  expect(looseTemplates('a.ts', "const a = t('{n} gecikti', { n: `${n}` });")).toEqual([]);
});
