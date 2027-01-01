import { type CourierTrip, limitAdvice } from './courier-limit';

const MIN = 60_000, AT = +new Date('2027-03-03T16:00:00Z');
let day = 0;
/** Yeni günde bir tur: her paketin yolda kaldığı dakika. */
const tour = (...roads: number[]): CourierTrip[] => { const left = AT + day++ * 86_400_000; return roads.map((m, i) => ({ shiftId: 's', left: new Date(left + i * MIN), done: new Date(left + i * MIN + m * MIN) })); };
const many = (n: number, ...roads: number[]) => Array.from({ length: n }, () => tour(...roads)).flat();

describe('kurye paket sınırı önerisi', () => {
  it('yolun belirgin uzadığı paket sayısının bir eksiğini önerir', () => {
    const r = limitAdvice([...many(20, 12), ...many(20, 10, 15), ...many(15, 10, 14, 18), ...many(15, 20, 40, 45, 50)]);
    expect(r).toMatchObject({ tours: 70, skipped: 0, usual: 12, long: 22, advice: { limit: 3, tours: 15, long: 15, otherTours: 55, otherLong: 0 } });
    expect(r.sizes).toEqual([{ size: 1, tours: 20, minutes: 12, long: 0 }, { size: 2, tours: 20, minutes: 13, long: 0 }, { size: 3, tours: 15, minutes: 14, long: 0 }, { size: 4, tours: 15, minutes: 43, long: 15 }]);
  });

  it('kalabalık turlar çoğunluktayken de olağan süre az paketli turdan gelir', () => {
    expect(limitAdvice([...many(12, 10), ...many(40, 40, 50, 60)])).toMatchObject({ usual: 10, long: 20, advice: { limit: 2, tours: 40, long: 40 } });
  });

  it('fark yoksa ya da çok paketli tur azsa önermez', () => {
    expect(limitAdvice([...many(30, 12), ...many(30, 12, 15, 18)]).advice).toBeNull();
    expect(limitAdvice([...many(30, 12), ...many(6, 30, 40, 50)]).advice).toBeNull();
  });

  it('kalabalık turda tek paketin gecikmesi turu uzun yapmaz', () => {
    expect(limitAdvice([...many(30, 12), ...many(30, 12, 24)])).toMatchObject({ sizes: [{ long: 0 }, { long: 0 }], advice: null });
  });

  it('yol yoğun saatte herkese uzunsa paket sayısı suçlanmaz; aynı saatte de uzuyorsa önerilir', () => {
    const later = (h: number, trips: CourierTrip[]) => trips.map((x) => ({ ...x, left: new Date(+x.left + h * 60 * MIN), done: new Date(+x.done! + h * 60 * MIN) }));
    expect(limitAdvice([...many(30, 12), ...later(2, [...many(6, 30), ...many(20, 28, 32)])]).advice).toBeNull();
    expect(limitAdvice([...many(30, 12), ...later(2, [...many(6, 14), ...many(20, 28, 32)])]).advice).toMatchObject({ limit: 1 });
  });

  it('on dakikadan sonra ya da ilk teslimden sonra çıkan paket başka turdur', () => {
    const t = (left: number, done: number, shiftId = 's') => ({ shiftId, left: new Date(AT + left * MIN), done: new Date(AT + done * MIN) });
    expect(limitAdvice([t(0, 20), t(5, 25), t(12, 40)]).sizes.map((x) => [x.size, x.tours])).toEqual([[1, 1], [2, 1]]);
    expect(limitAdvice([t(0, 3), t(5, 25)]).sizes.map((x) => [x.size, x.tours])).toEqual([[1, 2]]);
    expect(limitAdvice([t(0, 20), t(1, 25, 'b')]).sizes.map((x) => [x.size, x.tours])).toEqual([[1, 2]]);
  });

  it('teslimi toplu basılan tur ölçülmez; yeniden çıkan paket turu büyütür ama süresi sayılmaz', () => {
    expect(limitAdvice(tour(30, 29, 28))).toMatchObject({ tours: 0, skipped: 1, sizes: [], usual: null });
    const [a, b] = tour(20, 30);
    expect(limitAdvice([a, { ...b, done: null }])).toMatchObject({ tours: 1, sizes: [{ size: 2, tours: 1, minutes: 20 }] });
  });

  it('beş ve üstü tek satırdır', () => {
    expect(limitAdvice([...tour(10, 20, 30, 40, 50), ...tour(10, 20, 30, 40, 50, 60)]).sizes.map((x) => [x.size, x.tours])).toEqual([[5, 2]]);
  });
});
