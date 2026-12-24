import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const apps = path.resolve(process.cwd(), '..');
const word = (app: string, lang: string, file: string, key: string) => {
  const source = readFileSync(path.join(apps, app, 'src/i18n/locales', lang, file + '.ts'), 'utf8');
  const found = source.match(new RegExp(`^\\s*(['"])${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\1: (['"])(.*)\\2,$`, 'm'));
  if (!found) throw new Error(`${app}/${lang}/${file}: ${key}`);
  return found[3];
};

describe('Kasa ve kapanış sözcükleri', () => {
  it.each(['en', 'de', 'fr', 'es', 'ru', 'ar'])('%s: Ödenmez notu düğmenin adını, tahsilat satırı panelde ve e-postada aynı adı kullanır', lang => {
    const label = word('web', lang, 'lib', 'Ödenmez');
    expect(word('api', lang, 'pos-kok', 'Ödenmez')).toBe(label);
    expect(word('web', lang, 'pos-panel', 'Ödenmez kayıtları üstteki ödeme tutarına dahildir. Net dökümde yer almaz.')).toContain(label);
    const row = 'Günler arası adisyon tahsilatı';
    expect(word('api', lang, 'finans', row)).toBe(word('web', lang, 'finans', row));
  });
});
