import { idleOf } from './stock-idle';

const f = (over: object = {}) => ({ quantity: 100, used: 60, tracked: true, everUsed: true, ...over });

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
});
