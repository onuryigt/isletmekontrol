import { held, idleOf } from './stock-idle';

const f = (over: object = {}) => ({ quantity: 100, used: 60, tracked: true, everUsed: true, heldDays: 60, arrived: 0, ...over });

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
    expect(idleOf(f({ quantity: 150, used: 100, heldDays: 20 }))).toBeNull();
    expect(idleOf(f({ quantity: 1000, used: 100, heldDays: 20 }))).toMatchObject({ perDay: 5, lasts: 200, excess: 700 });
    expect(idleOf(f({ quantity: 1000, used: 50, heldDays: 10 }))).toBeNull();
  });

  it('dönemde gelen mal beklemiş sayılmaz', () => {
    expect(idleOf(f({ quantity: 20, used: 0, arrived: 20 }))).toBeNull();
    expect(idleOf(f({ quantity: 50, used: 0, arrived: 20 }))).toMatchObject({ kind: 'STOPPED', excess: 30 });
  });

  it('bulunduğu günler bugünden geriye sayılır', () => {
    expect(held(30, undefined)).toEqual({ heldDays: 60, arrived: 0 });
    // 9 gün önce 80 geldi, 50 çıktı; ondan önce hiç yoktu.
    expect(held(30, new Map([[9, { net: 80, arrived: 80 }], [2, { net: -50, arrived: 0 }]]))).toEqual({ heldDays: 10, arrived: 80 });
    // Arada biten mal: 30. günde bitti, 5. günde yeniden geldi.
    expect(held(10, new Map([[30, { net: -40, arrived: 0 }], [5, { net: 10, arrived: 10 }]]))).toEqual({ heldDays: 36, arrived: 10 });
  });
});
