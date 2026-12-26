import { readdirSync } from 'node:fs';
import { join } from 'node:path';

const { dagit } = require('../../test/dagitici.js') as { dagit: (yollar: string[], bolum: number) => { toplam: number; yollar: string[] }[] };

describe('CI test dağıtımı', () => {
  const dosyalar = readdirSync(join(__dirname, '../../test')).filter((f) => f.endsWith('.e2e-spec.ts'));

  it('her dosya tek bir bölümde koşar, hiçbiri atlanmaz', () => {
    for (const bolum of [1, 6, 8]) expect(dagit(dosyalar, bolum).flatMap((b) => b.yollar).sort()).toEqual([...dosyalar].sort());
  });

  it('dosyaların okunma sırası bölümleri değiştirmez', () => {
    expect(dagit([...dosyalar].reverse(), 8)).toEqual(dagit(dosyalar, 8));
  });

  it('uzun süren dosyalar aynı bölüme yığılmaz', () => {
    const toplamlar = dagit(dosyalar, 8).map((b) => b.toplam);
    expect(Math.max(...toplamlar)).toBeLessThan(1.35 * Math.min(...toplamlar));
  });
});
