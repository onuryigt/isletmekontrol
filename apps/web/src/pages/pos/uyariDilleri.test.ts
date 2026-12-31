import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

import { translate } from './terminalWords';

/** Sözlükte bir dil eksik kalırsa kasiyer para uyarısını İngilizce görür: her cümle on dilde de bulunmalı. */
it('kasadaki her cümlenin on dilde de karşılığı var', () => {
  const read = (name: string) => readFileSync(`src/pages/pos/${name}.ts`, 'utf8');
  const keys = [...new Set(['terminalWords', 'terminalDaily', 'terminalAdditional'].flatMap((f) => [...read(f).matchAll(/^ {2}("(?:[^"\\]|\\.)*"): \[/gm)].map((m) => JSON.parse(m[1]) as string)))];
  const sentences = keys.filter((k) => /[.!?]$/.test(k) && k.split(' ').length > 2);
  expect(sentences.length).toBeGreaterThan(500);
  for (const lang of ['de', 'fr', 'ar', 'es', 'nl', 'ru', 'uz', 'pl', 'ro', 'sr'] as const) {
    expect({ lang, missing: sentences.filter((k) => ['@', k].includes(translate(lang, '@', k))) }).toEqual({ lang, missing: [] });
  }
});
