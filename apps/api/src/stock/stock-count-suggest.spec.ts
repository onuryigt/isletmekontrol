import { type CountCandidate, LIMIT, pickCounts } from './stock-count-suggest';

const NOW = new Date('2026-12-31T10:00:00Z');
const ago = (days: number) => new Date(NOW.getTime() - days * 86_400_000);
const c = (productId: string, over: Partial<CountCandidate> = {}): CountCandidate => ({ productId, stock: 5, used: 10, unitCost: 100, past: [], ...over });
const names = (list: CountCandidate[]) => pickCounts(list, NOW).items.map((i) => i.productId);

describe('sayım önerisi', () => {
  it('geçmiş yoksa çok çıkan tutar önce gelir ve toplamın çoğunu kapsayınca liste kesilir', () => {
    const r = pickCounts([c('a', { used: 5 }), c('b', { used: 80 }), c('d', { used: 10 }), c('e', { used: 5 })], NOW);
    expect(r.items.map((i) => i.productId)).toEqual(['b']);
    expect(r).toMatchObject({ share: 80, items: [{ usedValue: 8000, days: null, negative: false }] });
    expect(names(Array.from({ length: 30 }, (_, i) => c(`p${i}`)))).toHaveLength(LIMIT);
  });

  it('eksideki stok hep başta; yeni sayılmış olsa ve fiyatı bilinmese de', () => {
    expect(names([c('a', { used: 80 }), c('b', { stock: -2, unitCost: null, used: 0, past: [{ at: ago(1), diff: 0, used: null }] })])).toEqual(['b', 'a']);
  });

  it('yakında sayılan, çıkışı olmayan ve fiyatı bilinmeyen önerilmez', () => {
    expect(names([c('a', { past: [{ at: ago(3), diff: 0, used: null }] }), c('b', { used: 0 }), c('d', { unitCost: null })])).toEqual([]);
    expect(names([c('a', { past: [{ at: ago(7), diff: 0, used: null }] })])).toEqual(['a']);
    expect(pickCounts([], NOW)).toEqual({ items: [], share: null });
  });

  it('sayımlarda çok fark veren malzeme, daha çok çıkan ama hep tutan malzemenin önüne geçer', () => {
    const past = (diff: number) => [10, 20, 30].map((d, i) => ({ at: ago(d), diff, used: i < 2 ? 100 : null }));
    expect(names([c('tutar', { used: 200, past: past(-1) }), c('kayip', { used: 50, past: past(-20) })])[0]).toBe('kayip');
    // Tek aralık kendi oranı için yetmez: deponun oranı kullanılır.
    const one = (diff: number) => past(diff).slice(1);
    expect(names([c('tutar', { used: 200, past: one(-1) }), c('kayip', { used: 50, past: one(-20) })])[0]).toBe('tutar');
  });
});
