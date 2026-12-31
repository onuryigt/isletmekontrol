import { lostVisit } from './lost-members';

const every = (step: number, count: number, last: string) => Array.from({ length: count }, (_, i) => new Date(Date.parse(last) - (count - 1 - i) * step * 86_400_000).toISOString().slice(0, 10));
const TODAY = '2026-12-31';

describe('gelmeyi bırakan üye', () => {
  it('kendi sıklığının üç katı gelmeyince sayılır', () => {
    expect(lostVisit(every(7, 6, '2026-12-09'), null, TODAY)).toEqual({ usual: 7, away: 22, span: 42 });
    expect(lostVisit(every(7, 6, '2026-12-10'), null, TODAY)).toBeNull();
    // Ayda bir gelen, bir buçuk ay gelmedi diye kaybedilmiş sayılmaz.
    expect(lostVisit(every(30, 5, '2026-11-15'), null, TODAY)).toBeNull();
    expect(lostVisit(every(30, 5, '2026-09-20'), null, TODAY)).toMatchObject({ usual: 30, away: 102 });
  });
  it('her gün gelen iki hafta dolmadan sayılmaz', () => {
    expect(lostVisit(every(1, 10, '2026-12-17'), null, TODAY)).toBeNull();
    expect(lostVisit(every(1, 10, '2026-12-16'), null, TODAY)).toMatchObject({ usual: 1, away: 15 });
  });
  it('dört ayrı günden az gelen düzenli sayılmaz; tek uzun ara sıklığı bozmaz', () => {
    expect(lostVisit(every(7, 3, '2026-10-01'), null, TODAY)).toBeNull();
    expect(lostVisit(['2026-07-01', '2026-10-01', '2026-10-08', '2026-10-15', '2026-10-22'], null, TODAY)).toMatchObject({ usual: 7 });
  });
  it('başka şubeye ya da dönemden sonra gelen kaybedilmemiştir', () => {
    expect(lostVisit(every(7, 6, '2026-11-01'), '2026-12-28', TODAY)).toBeNull();
    expect(lostVisit(every(7, 6, '2026-11-01'), '2027-01-05', TODAY)).toBeNull();
    expect(lostVisit(every(7, 6, '2026-11-01'), '2026-10-01', TODAY)).toMatchObject({ away: 60 });
  });
});
