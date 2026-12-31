import * as ts from 'typescript';
import { expect, it } from 'vitest';
import { SHARED_ENGLISH } from './sharedEnglish';
import { turkishText } from './terminalLanguage';

const sources = import.meta.glob<string>(['./**/*.tsx', './delivery/types.ts', './approvals.ts', './droppedNotes.ts', '../../lib/taxId.ts', '!./**/*.test.tsx'], { eager: true, query: '?raw', import: 'default' });
/** Terminalde `useSharedText` ile yazan dosyalar ve etiketlerini aldıkları yerler. */
const files = Object.entries(sources).filter(([file, code]) => !file.startsWith('./') || ['./delivery/types.ts', './approvals.ts', './droppedNotes.ts'].includes(file) || /\buseSharedText\(\)/.test(code));

it('iki yerde de çizilen bileşenlerin her metninin terminal için İngilizcesi vardır', () => {
  const missing: string[] = [];
  for (const [file, code] of files) {
    const visit = (node: ts.Node): void => {
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && ['t', 'tx'].includes(node.expression.text)) {
        const [text, second] = node.arguments;
        const check = (value: ts.Node): void => {
          if (ts.isConditionalExpression(value)) { check(value.whenTrue); check(value.whenFalse); }
          else if (ts.isStringLiteralLike(value) && !Object.hasOwn(SHARED_ENGLISH, value.text)) missing.push(`${file}: ${value.text}`);
        };
        if (text && (!second || ts.isObjectLiteralExpression(second))) check(text);
      }
      ts.forEachChild(node, visit);
    };
    visit(ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX));
  }
  expect(files.length).toBeGreaterThan(10);
  expect(missing).toEqual([]);
});

it('yer tutucular iki dilde aynıdır', () => {
  const slots = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort().join();
  for (const [tr, en] of Object.entries(SHARED_ENGLISH)) expect(slots(en), tr).toBe(slots(tr));
  expect(turkishText('İptal|durum')).toBe('İptal');
});
