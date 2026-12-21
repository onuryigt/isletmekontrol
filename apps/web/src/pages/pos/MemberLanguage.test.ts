import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { LANGS, placeholders, readLanguage, scanFile } from '../../../scripts/i18n-lib.mjs';

// Panel tarayıcısı POS klasörünü atlar. Üyeye özel yüzeyi ayrıca doğrula.
it('üye uygulamasında altı dilde metin ve değişkenler eksiksiz', () => {
  const dir = dirname(fileURLToPath(import.meta.url));
  const files = ['MemberAppPage.tsx', 'MemberAppLocation.tsx', 'MemberAppExtras.tsx', 'MemberLanguage.tsx'];
  const scans = files.map((f) => scanFile(f, readFileSync(join(dir, f), 'utf8'), { wide: true }));
  expect(scans.flatMap((s) => s.unwrapped)).toEqual([]);
  const keys = [...new Set(scans.flatMap((s) => s.keys))];
  expect(keys).toContain('Kartım');
  for (const language of LANGS) {
    const { merged } = readLanguage(join(dir, '../..'), language);
    expect(keys.filter((k) => !merged.get(k) || placeholders(k) !== placeholders(merged.get(k)!)), language).toEqual([]);
  }
});
