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
