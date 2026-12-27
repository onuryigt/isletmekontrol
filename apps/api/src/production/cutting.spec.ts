import { dec, ZERO } from '../stock/stock';
import { allocateCost, comparable, type Cut, cuttingLotNo, cuttingProblem, percent, wasteOf } from './cutting';

const cut = (measured: number | null, shareBp: number | null = null): Cut => ({ measured: measured === null ? null : dec(measured), shareBp });
const sum = (list: { toString(): string }[]) => list.reduce((n: ReturnType<typeof dec>, x) => n.add(dec(x.toString())), ZERO).toString();

describe('parçalama hesapları', () => {
  it('fire çıkmayan kısımdır; ölçülemeyen parça varsa bilinmez', () => {
    expect(wasteOf(dec(100), [cut(60), cut(32.5)])!.toString()).toBe('7.5');
    expect(wasteOf(dec(100), [cut(60), cut(40)])!.toString()).toBe('0');
    expect(wasteOf(dec(100), [cut(60), cut(null, 100)])).toBeNull();
    // Birim çevriminin yuvarlaması eksi fire göstermez.
    expect(wasteOf(dec(1), [cut(1.0001)])!.toString()).toBe('0');
  });

  it('pay verilmezse maliyet ağırlığa göre bölünür ve kuruşu kuruşuna tutar', () => {
    expect(allocateCost(dec(90_000), [cut(60), cut(30)]).map(Number)).toEqual([60_000, 30_000]);
    const thirds = allocateCost(dec(100), [cut(1), cut(1), cut(1)]);
    expect(sum(thirds)).toBe('100');
  });

  it('elle verilen pay ağırlığın önüne geçer; 0 paylı parça sonda olsa da maliyet almaz', () => {
    const parts = allocateCost(dec(1000.01), [cut(1, 3_333), cut(50, 6_667), cut(49, 0)]);
    expect(Number(parts[2])).toBe(0);
    expect(sum(parts)).toBe('1000.01');
  });

  it('eksik pay, yanlış toplam, ölçülemeyen parça ve girenden ağır çıktı reddedilir', () => {
    expect(cuttingProblem(dec(10), [cut(5), cut(5)])).toBeNull();
    expect(cuttingProblem(dec(10), [cut(5, 10_000), cut(5)])).toBe('SHARES_PARTIAL');
    expect(cuttingProblem(dec(10), [cut(5, 5_000), cut(5, 4_999)])).toBe('SHARES_TOTAL');
    expect(cuttingProblem(dec(10), [cut(5), cut(null)])).toBe('SHARES_NEEDED');
    expect(cuttingProblem(dec(10), [cut(5, 9_000), cut(null, 1_000)])).toBeNull();
    expect(cuttingProblem(dec(10), [cut(8), cut(2.1)])).toBe('OUTPUT_EXCEEDS_INPUT');
    expect(cuttingProblem(dec(10), [cut(10.1, 9_000), cut(null, 1_000)])).toBe('OUTPUT_EXCEEDS_INPUT');
  });

  it('adet kıyaslanmaz: bir tavuktan iki but çıkar', () => {
    expect([comparable('WEIGHT', 'WEIGHT'), comparable('PIECE', 'PIECE'), comparable('PIECE', 'WEIGHT')]).toEqual([true, false, false]);
  });

  it('yüzde ve parti numarası', () => {
    expect(percent(dec(1), dec(3))).toBe(33.33);
    expect(percent(dec(1), ZERO)).toBeNull();
    expect(cuttingLotNo(new Date('2026-12-27T00:00:00Z'), 4)).toBe('P20261227-4');
  });
});
