import { held, idleOf } from './stock-idle';

const f = (over: object = {}) => ({ quantity: 100, used: 60, tracked: true, everUsed: true, heldDays: 60, arrived: 0, heldUsed: 60, ...over });

describe('rafta bekleyen mal', () => {
  it('90 günden uzun yetecek malın 60 günlükten fazlası söylenir', () => {
    expect(idleOf(f({ quantity: 91 }))).toEqual({ kind: 'SLOW', perDay: 1, lasts: 91, excess: 31 });
    expect(idleOf(f({ quantity: 90 }))).toBeNull();
  });

  it('dönemde çıkmayan malın tamamı söylenir; eskiden çıkıp çıkmadığı ayrılır', () => {
    expect(idleOf(f({ used: 0 }))).toEqual({ kind: 'STOPPED', perDay: 0, lasts: null, excess: 100 });
    expect(idleOf(f({ used: 0, everUsed: false }))).toMatchObject({ kind: 'NEVER', excess: 100 });
    // İptaller dönemdeki çıkışı aşarsa kullanım yoktur.
    expect(idleOf(f({ used: -3 }))).toMatchObject({ kind: 'STOPPED', perDay: 0 });
  });

  it('yeni gelen ve eldeki sıfır ya da eksi olan söylenmez', () => {
    expect(idleOf(f({ used: 0, tracked: false }))).toBeNull();
    expect(idleOf(f({ quantity: 0 }))).toBeNull();
    expect(idleOf(f({ quantity: -5, used: 0 }))).toBeNull();
  });

  it('hız malın rafta bulunduğu günlere bölünür; çok az duran malda söylenmez', () => {
    // 20 gündür var, 100 kg çıktı: günde 5, 150 kg 30 gün yeter.
    expect(idleOf(f({ quantity: 150, used: 100, heldUsed: 100, heldDays: 20 }))).toBeNull();
    expect(idleOf(f({ quantity: 1000, used: 100, heldUsed: 100, heldDays: 20 }))).toMatchObject({ perDay: 5, lasts: 200, excess: 700 });
    expect(idleOf(f({ quantity: 1000, used: 50, heldUsed: 50, heldDays: 10 }))).toBeNull();
  });

  it('dönemde gelen mal beklemiş sayılmaz', () => {
    expect(idleOf(f({ quantity: 20, used: 0, arrived: 20 }))).toBeNull();
    expect(idleOf(f({ quantity: 50, used: 0, arrived: 20 }))).toMatchObject({ kind: 'STOPPED', excess: 30 });
  });

  it('bulunduğu günler bugünden geriye sayılır', () => {
    const day = (net: number, arrived = 0, used = 0) => ({ net, arrived, used });
    expect(held(30, undefined)).toEqual({ heldDays: 60, heldUsed: 0, arrived: 0 });
    // 9 gün önce 80 geldi, 50 çıktı; ondan önce hiç yoktu.
    expect(held(30, new Map([[9, day(80, 80)], [2, day(-50, 0, 50)]]))).toEqual({ heldDays: 10, heldUsed: 50, arrived: 80 });
    // Arada biten mal: 30. günde bitti, 5. günde yeniden geldi.
    expect(held(10, new Map([[30, day(-40, 0, 40)], [5, day(10, 10)]]))).toEqual({ heldDays: 6, heldUsed: 0, arrived: 10 });
    // Elde çok varken gelen mal başlangıç değildir.
    expect(held(50, new Map([[20, day(-10, 0, 10)], [5, day(20, 20)]]))).toEqual({ heldDays: 60, heldUsed: 10, arrived: 20 });
  });

  /** `start` ile başlayıp her gün `use` çıkan, `buy(gün)` kadar gelen malın son günkü sonucu. */
  const run = (start: number, daysOn: number, use: (d: number) => number, buy: (d: number) => number) => {
    let q = start;
    let used = 0;
    const days = new Map<number, { net: number; arrived: number; used: number }>();
    for (let d = 1; d <= daysOn; d += 1) {
      const u = Math.min(q + buy(d), use(d));
      q += buy(d) - u;
      if (daysOn - d < 60) {
        days.set(daysOn - d, { net: buy(d) - u, arrived: buy(d), used: u });
        used += u;
      }
    }
    return idleOf({ quantity: q, used, tracked: true, everUsed: true, ...held(q, days) });
  };

  it('dibi kalmış mevsimlik malın üstüne yenisi gelince ilk haftalarda yanlış söylenmez', () => {
    for (const left of [0.3, 7]) for (let n = 1; n <= 40; n += 1) expect(run(left, 200 + n, (d) => (d > 200 ? 0.5 : 0), (d) => (d === 201 ? 20 : 0))).toBeNull();
    // Gerçekten çok alındıysa iki hafta sonra söylenir.
    expect(run(0.3, 220, (d) => (d > 200 ? 0.5 : 0), (d) => (d === 201 ? 200 : 0))).toMatchObject({ kind: 'SLOW', perDay: 0.5 });
  });

  it('her hafta gelen malın biriken fazlası yine bulunur', () => {
    expect(run(60, 200, () => 1, (d) => (d % 7 === 0 ? 10 : 0))).toMatchObject({ kind: 'SLOW', perDay: 1 });
  });
});
