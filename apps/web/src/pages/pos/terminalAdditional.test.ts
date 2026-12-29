import { expect, it } from 'vitest';
import pin from './PinScreen.tsx?raw';
import picker from './LanguagePicker.tsx?raw';
import { additionalLocales, additionalText } from './terminalAdditional';
import { translate } from './terminalWords';

it.each(additionalLocales)('PIN ve dil seçimi eksiksiz, değişkenler yerinde (%s)', language => {
  const labels = [...(pin + picker).matchAll(/\bt\('([^']+)',\s*'([^']+)'\)/g)];
  expect(labels.length).toBeGreaterThan(40);
  for (const [, tr, key] of labels) {
    const label = translate(language, tr, key);
    expect(additionalText(language, key), key).toBe(label);
    expect(label.trim(), key).not.toBe('');
    expect(label.match(/\{\w+\}/g)?.sort(), key).toEqual(key.match(/\{\w+\}/g)?.sort());
  }
  expect(additionalText(language, 'Switch to ')).toMatch(/ $/);
  expect(additionalText(language, 'Offline access')).not.toBe(additionalText(language, 'No offline access'));
});

const paymentFiles = import.meta.glob<string>(['./payment/*.tsx', './payment/*.ts', '!./payment/*.test.*', './OfflineLayer.tsx', './WasteDialog.tsx'], {
  eager: true, query: '?raw', import: 'default',
});

it.each(additionalLocales)('ödeme ekranındaki sabit eylemler ve uyarılar çevrildi (%s)', language => {
  const labels = new Set(Object.values(paymentFiles).flatMap(code =>
    [...code.matchAll(/\b(?:t|tr)\('[^']+',\s*'([^']+)'\)/g)].map(m => m[1])));
  expect(labels.size).toBeGreaterThan(140);
  expect([...labels].filter(key => !additionalText(language, key)?.trim())).toEqual([]);
  for (const group of [['Reverse', 'Load'], ['Cash', 'Card'], ['Refund', 'Restore record', 'Check refund record'], ['Retry same refund', 'Retry same waste entry'], ['Change', 'Received']]) {
    const translated = group.map(key => additionalText(language, key));
    expect(translated).not.toContain(undefined);
    expect(new Set(translated).size).toBe(group.length);
  }
});
