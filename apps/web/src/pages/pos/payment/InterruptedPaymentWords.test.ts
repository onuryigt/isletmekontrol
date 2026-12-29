import { additionalLocales, additionalText, isAdditionalLocale } from '../terminalAdditional';
import { expect, it } from 'vitest';
import { POS_LANGUAGES } from '../../../lib/posFloor';
import { translate } from '../terminalWords';
import source from './InterruptedPayment.tsx?raw';

const labels = new Map([...source.matchAll(/\bt\('([^']+)',\s*'([^']+)'\)/g)].map(m => [m[2], m[1]]));

it.each([...POS_LANGUAGES, ...additionalLocales])('yarım kalan ödemede eksik uyarı veya aynı görünen zıt karar yok (%s)', language => {
  const label = (key: string) => translate(language, labels.get(key)!, key);
  const required = ['Already charged, record payment', 'Not collected, close attempt', 'Report terminal reversal'];
  for (const key of required) expect(labels.has(key), key).toBe(true);
  expect(new Set(required.map(label)).size).toBe(required.length);
  const missing = [...labels].filter(([key, tr]) => !label(key)?.trim() || (language !== 'tr' && label(key) === tr));
  if (isAdditionalLocale(language)) expect([...labels.keys()].filter(key => !additionalText(language, key))).toEqual([]);
  expect(missing.map(([key]) => key)).toEqual([]);
});
