import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { foldTr, trContains } from './tr-search';

describe('Türkçe arama', () => {
  it('büyük-küçük harfi ve Türkçe harfin sade yazılışını ayırmaz', () => {
    for (const s of ['Işık', 'IŞIK', 'ışIK', 'isik', 'ISIK', ' işik ', 'IŞIK'.normalize('NFD')]) expect(foldTr(s)).toBe('isik');
    expect(foldTr('ÇİĞ  Köfte')).toBe('cig kofte');
    expect(foldTr('Kâğıt')).toBe('kâgit');
  });

  it('iki yazılışı olmayan metin tek koşuldur; % _ \\ yazıldığı gibi aranır', () => {
    expect(trContains('name', 'BAL')).toEqual({ AND: [{ name: { contains: 'bal', mode: 'insensitive' } }] });
    expect(trContains('name', '%50_a\\')).toEqual({ AND: [{ name: { contains: '\\%50\\_a\\\\', mode: 'insensitive' } }] });
  });

  it('kalıp sayısı harf sayısıyla doğru orantılı büyür', () => {
    const forms = (term: string) => JSON.stringify(trContains('name', term)).split('"contains"').length - 1;
    expect(forms('ışık')).toBe(15); // ön süzgeç + 2 + 4 + 8
    expect(forms('çığ köfte soslu üçgen')).toBeLessThanOrEqual(90);
    expect(forms('ş'.repeat(60))).toBe(1 + 2 * 30 + 52 * 2);
  });

  it('metin araması yalnız bu yardımcıyla yazılır', () => {
    const root = join(__dirname, '..');
    const own = (readdirSync(root, { recursive: true }) as string[])
      .filter((f) => f.endsWith('.ts') && !f.endsWith('.spec.ts') && !f.endsWith('tr-search.ts'))
      .filter((f) => /contains:[^{}]*mode: 'insensitive'|\bILIKE\b/.test(readFileSync(join(root, f), 'utf8')));
    expect(own).toEqual([]);
  });
});
