import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

import { translate } from './terminalWords';

const LANGS = ['de', 'fr', 'ar', 'es', 'nl', 'ru', 'uz', 'pl', 'ro', 'sr'] as const;
const read = (name: string) => readFileSync(`src/pages/pos/${name}.ts`, 'utf8');
const keys = [...new Set(['terminalWords', 'terminalDaily', 'terminalAdditional'].flatMap((f) => [...read(f).matchAll(/^ {2}("(?:[^"\\]|\\.)*"): \[/gm)].map((m) => JSON.parse(m[1]) as string)))];

/** Sözlükte bir dil eksik kalırsa kasiyer para uyarısını İngilizce görür: her cümle on dilde de bulunmalı. */
it('kasadaki her cümlenin on dilde de karşılığı var', () => {
  const sentences = keys.filter((k) => /[.!?]$/.test(k) && k.split(' ').length > 2);
  expect(sentences.length).toBeGreaterThan(500);
  for (const lang of LANGS) {
    expect({ lang, missing: sentences.filter((k) => ['@', k].includes(translate(lang, '@', k))) }).toEqual({ lang, missing: [] });
  }
});

it('uyarıda adı geçen düğme, o dildeki düğmenin üstünde yazanla aynıdır', () => {
  const wrong = keys.flatMap((k) => [...k.matchAll(/[“"]([^”"]+)[”"]/g)].filter(([, name]) => keys.includes(name)).flatMap(([, name]) =>
    LANGS.filter((lang) => !translate(lang, k, k).toLowerCase().includes(translate(lang, name, name).toLowerCase())).map((lang) => `${lang}: ${name} (${translate(lang, name, name)}) → ${translate(lang, k, k)}`)));
  expect(wrong).toEqual([]);
});

it('kuryenin adrese varması ile siparişin teslimi hiçbir dilde karışmaz', () => {
  for (const lang of LANGS) expect(translate(lang, 'Ulaştı', 'Arrived')).not.toBe(translate(lang, 'Teslim edildi', 'Delivered'));
  expect(translate('ru', 'Ulaştı', 'Arrived')).toBe('Прибыл на адрес');
  expect(translate('ru', 'Teslim edildi', 'Delivered')).toBe('Доставлено');
});
