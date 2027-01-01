import { type CutFact, excessBranches, excessCuts } from './cutting-shortfall';

const day = (n: number) => `2026-12-${String(n).padStart(2, '0')}`;
let no = 0;
const cut = (waste: number, over: Partial<CutFact> = {}): CutFact => ({ id: `c${(no += 1)}`, branchId: 'b1', productId: 'kuzu', day: day(10), input: 10_000, waste, pieces: { but: 0.6, kemik: 0.4 - waste }, cost: 400_000, ...over });
const usual = (over: Partial<CutFact> = {}) => [0.08, 0.07, 0.09, 0.08, 0.1, 0.08].map((w) => cut(w, over));

describe('parçalamada olağandan çok fire', () => {
  it('fazla giden miktarı, tutarı ve en çok eksik çıkan parçayı bulur', () => {
    const bad = cut(0.18, { pieces: { but: 0.52, kemik: 0.3 } });
    const [x, ...rest] = excessCuts([...usual(), bad], day(1));
    expect(rest).toEqual([]);
    expect(x).toMatchObject({ id: bad.id, amount: 40_000, piece: { productId: 'but' } });
    expect([x.usual, x.extra, x.piece!.missing].map((n) => Math.round(n * 100) / 100)).toEqual([0.08, 1000, 800]);
    expect(excessCuts([...usual(), cut(0.18, { cost: null })], day(1))[0].amount).toBeNull();
  });

  it('az kayıt, küçük fark, oynak ürün, başka parçalar ve eski kayıt söylenmez', () => {
    expect(excessCuts([...usual().slice(0, 4), cut(0.3)], day(1))).toEqual([]);
    expect(excessCuts([...usual(), cut(0.105)], day(1))).toEqual([]);
    expect(excessCuts([0.02, 0.2, 0.08, 0.15, 0.05, 0.12, 0.22].map((w) => cut(w)), day(1))).toEqual([]);
    expect(excessCuts([...usual(), cut(0.4, { pieces: { but: 0.6 } })], day(1))).toEqual([]); // kemik yazılmamış
    expect(excessCuts([...usual(), cut(0.3, { branchId: 'b2' })], day(1))).toEqual([]);
    expect(excessCuts([...usual(), cut(0.3, { day: '2026-11-20' })], day(1))).toEqual([]);
  });

  it('sürekli çok fire veren şubeyi öteki şubelerle kıyaslar', () => {
    const worse = [0.14, 0.15, 0.13, 0.14, 0.16, 0.14].map((w) => cut(w, { branchId: 'b2' }));
    const all = [...usual(), ...usual({ branchId: 'b3' }), ...worse];
    expect(excessCuts(all, day(1))).toEqual([]); // kendi alışkanlığına göre olağan
    const [x, ...rest] = excessBranches(all, day(1));
    expect(rest).toEqual([]);
    expect(x).toMatchObject({ branchId: 'b2', productId: 'kuzu', cuttings: 6, amount: 152_000 });
    expect([x.waste, x.others, x.extra].map((n) => Math.round(n * 100) / 100)).toEqual([0.14, 0.08, 3800]);
  });

  it('rastlantıya düşebilecek şube farkı söylenmez', () => {
    const mixed = [0.07, 0.08, 0.12, 0.12, 0.11, 0.07].map((w) => cut(w, { branchId: 'b2' }));
    expect(excessBranches([...usual(), ...usual({ branchId: 'b3' }), ...mixed], day(1))).toEqual([]);
    expect(excessBranches(usual(), day(1))).toEqual([]);
  });

  it('alışılmış kayıtlarda boş uyarı seyrektir', () => {
    // Firesi %8 çevresinde 2 puan oynayan ürün; sözde rastgele, tekrar edilebilir.
    let seed = 7;
    const rnd = () => (seed = (seed * 16_807) % 2_147_483_647) / 2_147_483_647;
    const normal = () => Math.sqrt(-2 * Math.log(rnd())) * Math.cos(2 * Math.PI * rnd());
    let cuts = 0;
    let branches = 0;
    for (let i = 0; i < 200; i += 1) {
      const all = ['b1', 'b2', 'b3'].flatMap((branchId) => Array.from({ length: 24 }, () => cut(Math.max(0, 0.08 + 0.02 * normal()), { branchId })));
      cuts += excessCuts(all, day(1)).length;
      branches += excessBranches(all, day(1)).length;
    }
    expect(cuts / (200 * 72)).toBeLessThan(0.01);
    expect(branches / 200).toBeLessThan(0.02);
  });
});
