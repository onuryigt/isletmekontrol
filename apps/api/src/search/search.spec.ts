import { digitsOf, normalizeQuery, rankHits } from './search';

describe('kayıt araması', () => {
  it('sorguyu temizler ve en az iki karakter ister', () => {
    expect(normalizeQuery('  a ')).toBeNull();
    expect(normalizeQuery(undefined)).toBeNull();
    expect(normalizeQuery('  Ay   şe ')).toBe('Ay şe');
    expect(normalizeQuery('x'.repeat(100))).toHaveLength(60);
  });

  it('telefon için rakamlar', () => {
    expect(digitsOf('0532 111')).toBe('0532111');
    expect(digitsOf('ab12')).toBeNull();
  });

  it('başlığı sorguyla başlayanı öne alır', () => {
    const h = (title: string) => ({ type: 'person' as const, id: title, title, subtitle: null, link: '' });
    expect(rankHits([h('Zeynep Ali'), h('Ali Veli'), h('Kalinka'), h('ali')], 'ali').map((x) => x.title)).toEqual(['ali', 'Ali Veli', 'Zeynep Ali', 'Kalinka']);
  });
});
