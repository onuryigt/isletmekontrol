import { stationName } from './branch-copy.service';

describe('kopyalanan istasyonun adı', () => {
  const none = new Set<string>();
  it('şubenin adını alır, kopyanın kopyasında ek birikmez', () => {
    expect(stationName('Bar', 'Merkez', 'Moda', none)).toBe('Bar (Moda)');
    expect(stationName('Bar (Moda)', 'Moda', 'Bostancı', none)).toBe('Bar (Bostancı)');
  });
  it('ad doluysa numara alır; en çok 40 harftir', () => {
    expect(stationName('Bar', 'Merkez', 'Moda', new Set(['bar (moda)', 'bar (moda 2)']))).toBe('Bar (Moda 3)');
    const long = stationName('Soğuk içecek ve tatlı hazırlama istasyonu', 'Merkez', 'Uzun adlı bir alışveriş merkezi şubesi', none);
    expect(long.length).toBeLessThanOrEqual(40);
    expect(long).toBe('Soğuk içecek ve tat (Uzun adlı bir alış)');
  });
  it('kısalan ad emojiyi ortasından kesmez', () => {
    const cut = stationName('Bar', 'Merkez', 'Kadıköy Moda Yeni🍕', none);
    expect(cut).toBe('Bar (Kadıköy Moda Yeni)');
  });
});
