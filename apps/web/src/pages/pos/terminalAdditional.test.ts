import { expect, it } from 'vitest';
import * as ts from 'typescript';
import { additionalLocales, additionalText } from './terminalAdditional';
import { translate } from './terminalWords';

// Türkçe metin şablon, çift tırnaklı metin ya da sabit olabilir.
function messages(files: Record<string, string>) {
  const labels = new Map<string, string>();
  for (const [file, code] of Object.entries(files)) {
    const source = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true);
    function visit(node: ts.Node) {
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) &&
        ['t', 'tr'].includes(node.expression.text) && node.arguments.length === 2) {
        const [tr, key] = node.arguments;
        if (ts.isStringLiteralLike(key)) labels.set(key.text, ts.isStringLiteralLike(tr) ? tr.text : tr.getText(source));
      }
      ts.forEachChild(node, visit);
    }
    visit(source);
  }
  return labels;
}

const signIn = messages(import.meta.glob<string>(['./PinScreen.tsx', './LanguagePicker.tsx', './PendingPinNotice.tsx', './ConnectionIndicator.tsx'], {
  eager: true, query: '?raw', import: 'default',
}));

it.each(additionalLocales)('PIN, bağlantı ve dil seçimi eksiksiz, değişkenler yerinde (%s)', language => {
  expect(signIn.size).toBeGreaterThan(40);
  expect(signIn.has('Select your name{time}')).toBe(true);
  for (const [key, tr] of signIn) {
    const label = translate(language, tr, key);
    expect(additionalText(language, key), key).toBe(label);
    expect(label.trim(), key).not.toBe('');
    expect(label.match(/\{\w+\}/g)?.sort(), key).toEqual(key.match(/\{\w+\}/g)?.sort());
  }
  expect(additionalText(language, 'Switch to ')).toMatch(/ $/);
  expect(additionalText(language, 'Offline access')).not.toBe(additionalText(language, 'No offline access'));
});

const paymentFiles = messages(import.meta.glob<string>(['./payment/*.tsx', './payment/*.ts', '!./payment/*.test.*', './OfflineLayer.tsx', './WasteDialog.tsx', './DiscountDialog.tsx', './DiscountDetails.tsx', './BulkLinesDialog.tsx'], {
  eager: true, query: '?raw', import: 'default',
}));

it.each(additionalLocales)('ödeme ekranındaki sabit eylemler ve uyarılar çevrildi (%s)', language => {
  const labels = paymentFiles;
  expect(labels.size).toBeGreaterThan(140);
  expect([...labels.keys()].filter(key => !additionalText(language, key)?.trim())).toEqual([]);
  for (const group of [['Reverse', 'Load'], ['Loading staff…', 'Could not load staff.', 'No eligible staff.'], ['Cash', 'Card'], ['Refund', 'Restore record', 'Check refund record'], ['Retry same refund', 'Retry same waste entry'], ['Change', 'Received']]) {
    const translated = group.map(key => additionalText(language, key));
    expect(translated).not.toContain(undefined);
    expect(new Set(translated).size).toBe(group.length);
  }
});

const drawerFiles = messages(import.meta.glob<string>(['./drawer/*.tsx', './drawer/*.ts', '!./drawer/*.test.*'], {
  eager: true, query: '?raw', import: 'default',
}));

it.each(additionalLocales)('kasa sayımı, gün sonu ve belirsiz işlem kararları ayrılır (%s)', language => {
  const labels = drawerFiles;
  expect(labels.size).toBeGreaterThan(130);
  for (const key of labels.keys()) {
    const label = additionalText(language, key);
    expect(label?.trim(), key).toBeTruthy();
    expect(label?.match(/\{\w+\}/g)?.sort(), key).toEqual(key.match(/\{\w+\}/g)?.sort());
    if (key.endsWith(' ')) expect(label, key).toMatch(/ $/);
  }
  for (const group of [
    ['Close register only', 'Finish business day', 'Reopen business day', 'Confirm reopening'],
    ['Save count', 'Finish day and issue Z', 'Save spot count'],
    ['Retry with the same details', 'Check result', 'Reviewed', 'Checked with a manager'],
    ['Report printing failed.', 'Report printed.', 'Print result unknown. Retry the same request.'],
    ['kept', 'refunded'],
  ]) {
    const actions = group.map(key => additionalText(language, key));
    expect(actions).not.toContain(undefined);
    expect(new Set(actions).size).toBe(group.length);
  }
});
