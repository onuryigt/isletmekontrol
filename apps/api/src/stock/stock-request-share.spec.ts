import { type Claim, shareOut, shareStep } from './stock-request-share';

const c = (id: string, asked: number, stock = 0, perDay: number | null = null): Claim => ({ id, asked, stock, perDay });
const share = (free: number, claims: Claim[], step = 0.1) => Object.fromEntries(shareOut(free, claims, step));

describe('yetmeyen malın paylaşımı', () => {
  it('stoklar aynı gün biter: elinde çok olan az, az olan çok alır', () => {
    // 12 + 2 + 6 = 20 birim, günde 5: herkese 4 gün.
    expect(share(12, [c('a', 20, 2, 2), c('b', 20, 6, 3)])).toEqual({ a: 6, b: 6 });
  });

  it('elindeki yeten şubeye gönderilmez, istediğinden çoğu verilmez', () => {
    expect(share(10, [c('a', 3, 0, 5), c('b', 10, 1, 2), c('dolu', 10, 100, 1)])).toEqual({ a: 3, b: 7, dolu: 0 });
  });

  it('hepsine yetiyorsa istenen verilir', () => {
    expect(share(10, [c('a', 4), c('b', 6, 0, 1)])).toEqual({ a: 4, b: 6 });
  });

  it('hızı bilinmeyen istediği miktarın payını alır', () => {
    expect(share(10, [c('a', 10), c('b', 30)])).toEqual({ a: 2.5, b: 7.5 });
    expect(share(12, [c('yeni', 12), c('b', 12, 0, 1)])).toEqual({ yeni: 6, b: 6 });
  });

  it('adet bölünmez; artan, önce bitecek olana gider ve toplam eldekini aşmaz', () => {
    expect(share(10, [c('a', 9, 0, 3), c('b', 9, 0, 3), c('d', 9, 1, 3)], 1)).toEqual({ a: 4, b: 4, d: 2 });
    expect(share(7, [c('a', 7), c('b', 7)], 1)).toEqual({ a: 4, b: 3 });
  });

  it('koli katına yuvarlanır; kalan istek koliden küçükse tamamı verilir', () => {
    expect(share(30, [c('a', 24, 0, 1), c('b', 24, 0, 1)], 12)).toEqual({ a: 12, b: 12 });
    expect(share(18, [c('a', 6, 0, 1), c('b', 24, 0, 1)], 12)).toEqual({ a: 6, b: 12 });
  });

  it('mal kalmadıysa kimseye önerilmez', () => {
    expect(share(0, [c('a', 5, 0, 1)])).toEqual({ a: 0 });
    expect(share(-2, [c('a', 5)])).toEqual({ a: 0 });
  });

  it('adım: koli, tam adet ya da miktarın üç hanesi', () => {
    expect(shareStep(30, 12, true)).toBe(12);
    expect(shareStep(10, 12, true)).toBe(1);
    expect(shareStep(12, null, false)).toBeCloseTo(0.1);
    expect(shareStep(5000, null, false)).toBeCloseTo(10);
    expect(shareStep(0.5, null, false)).toBeCloseTo(0.001);
  });

  it('hızı bilinmeyende önceden onaylanan da paydan sayılır', () => {
    // 20 birimden a'ya 10 verildi, kalan 10'u bekliyor; b 20 istedi ve hiç almadı.
    expect(share(10, [c('a', 10, 10), c('b', 20)], 1)).toEqual({ a: 0, b: 10 });
    expect(share(15, [c('a', 10, 10), c('b', 20)], 1)).toEqual({ a: 3, b: 12 });
  });

  it('hızı bilinmeyen ile bilinen karışınca da önceden onaylanan paydan düşer', () => {
    // 20 birim, ikisi de 20 istedi: pay 10/10. Biri 10'unu alıp kalanı bekleyince öteki yine 10 alır.
    expect(share(20, [c('yeni', 20), c('b', 20, 0, 1)], 1)).toEqual({ yeni: 10, b: 10 });
    expect(share(10, [{ ...c('yeni', 10, 10), given: 10 }, c('b', 20, 0, 1)], 1)).toEqual({ yeni: 0, b: 10 });
    expect(share(10, [c('yeni', 20), { ...c('b', 10, 10, 1), given: 10 }], 1)).toEqual({ yeni: 10, b: 0 });
  });

  it('koli yalnız koliyle isteyene uygulanır; artan adet adetle isteyene gider', () => {
    const box = (x: Claim, step = 24): Claim => ({ ...x, step });
    expect(share(40, [box(c('koli', 24)), c('adet', 30)], 1)).toEqual({ koli: 24, adet: 16 });
    // Payı yarım koliden azsa koli bölünmez, mal ötekine gider.
    expect(share(30, [box(c('koli', 24)), c('adet', 60)], 1)).toEqual({ koli: 0, adet: 30 });
    // Yukarı yuvarlanan koliler eldekini aşmaz.
    expect(share(40, [box(c('a', 24)), box(c('b', 24)), c('adet', 5)], 1)).toEqual({ a: 24, b: 0, adet: 5 });
    // Koli isteği en yakın kata yuvarlanır, adetle isteyen doyar.
    expect(share(60, [box(c('koli', 60, 0, 1)), c('adet', 10, 90, 10)], 1)).toEqual({ koli: 48, adet: 10 });
    expect(share(59, [box(c('koli', 72, 30, 1)), c('adet', 5, 0, 1)], 1)).toEqual({ koli: 48, adet: 5 });
  });
});
