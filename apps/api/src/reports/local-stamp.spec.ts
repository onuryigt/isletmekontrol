import { localDay, localStamp, stampDates } from './local-stamp';

/** Aynı an her şubede kendi duvar saatiyle yazılır; Excel bu biçimi tarih olarak tanır. */
describe('dosyaya yazılan saat', () => {
  const at = new Date('2026-12-27T21:30:05Z');

  it('UTC değil, verilen saat dilimindeki gün ve saattir', () => {
    expect(localStamp(at, 'Europe/Istanbul')).toBe('2026-12-28 00:30');
    expect(localStamp(at, 'Europe/Berlin')).toBe('2026-12-27 22:30');
    expect(localStamp(at, 'Europe/Istanbul', true)).toBe('2026-12-28 00:30:05');
    expect(localDay(at, 'Europe/Istanbul')).toBe('2026-12-28');
  });

  it('satırın yalnız tarih alanlarını, satırın kendi saat diliminde çevirir', () => {
    const rows = [{ branch: 'a', at, name: 'x', empty: null }, { branch: 'b', at, name: 'y', empty: null }];
    expect(stampDates(rows, (r) => (r.branch === 'a' ? 'Europe/Istanbul' : 'Europe/Berlin'))).toEqual([
      { branch: 'a', at: '2026-12-28 00:30', name: 'x', empty: null },
      { branch: 'b', at: '2026-12-27 22:30', name: 'y', empty: null },
    ]);
  });
});
