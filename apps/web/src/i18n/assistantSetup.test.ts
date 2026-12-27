import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { LANGS, localesDir, placeholders, readDictionary } from '../../scripts/i18n-lib.mjs';

const src = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (lang: string): Map<string, string> => readDictionary(join(localesDir(src), lang, 'assistant-setup.ts'));

describe('asistan ve kurulum sözlüğü', () => {
  // Kaynak taraması yalnız kullanılan anahtarları ve birleşik sözlüğü denetler; burada dosyanın kendisi sınanır.
  it('altı dilde aynı anahtarları, dolu metinle ve aynı yer tutucularla içerir', () => {
    expect([...LANGS].sort()).toEqual(['ar', 'de', 'en', 'es', 'fr', 'ru']);
    const all = [...new Set(LANGS.flatMap((lang: string) => [...read(lang).keys()]))];
    expect(all.length).toBeGreaterThan(0);
    const problems = LANGS.flatMap((lang: string) => {
      const dict = read(lang);
      return all.filter((key) => !dict.get(key)?.trim() || placeholders(dict.get(key)!) !== placeholders(key)).map((key) => lang + ': ' + key);
    });
    expect(problems).toEqual([]);
  });
});
