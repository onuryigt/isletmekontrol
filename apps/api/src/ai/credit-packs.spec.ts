import { CREDIT_PACKS, daysCovered, findPack, packTotals, recommendPack } from './credit-packs';

describe('kredi paketleri', () => {
  it('KDV ayrı hesaplanır, kredi paket + hediyedir', () => {
    expect(packTotals(findPack('M')!, 20)).toEqual({ netKurus: 90_000, taxKurus: 18_000, totalKurus: 108_000, totalCredits: 2_200 });
    expect(findPack('X')).toBeUndefined();
  });
  it('yetme süresi yalnız ücretsiz krediyi aşan kullanımla hesaplanır', () => {
    expect(daysCovered(500, 400, 500)).toBeNull();
    expect(daysCovered(500, 800, 500)).toBe(50);
  });
  it('öneri bir aylık taşmayı karşılayan en küçük paket; hiçbiri yetmezse en büyük', () => {
    expect(recommendPack(400, 500)).toBeNull();
    expect(recommendPack(900, 500)).toBe('S');
    expect(recommendPack(2_000, 500)).toBe('M');
    expect(recommendPack(50_000, 500)).toBe(CREDIT_PACKS.at(-1)!.key);
  });
});
