import { HourDay, openMinutes, spreadSale, weakHours } from './weak-hours';

const hours = (v: Record<number, number> = {}) => Array.from({ length: 24 }, (_, h) => v[h] ?? 0);
const range = (from: number, to: number, v: number) => Object.fromEntries(Array.from({ length: to - from }, (_, i) => [from + i, v]));
/** 9–22 açık; 9–11 zayıf, sonrası dolu. Her saat iki kişi, kişi saati 100. */
const day = (weekday: number, sales: Record<number, number>, people = 2): HourDay => {
  const on = range(8, 23, 60 * people);
  return { weekday, sales: hours(sales), open: hours(sales).map((v) => (v ? 60 : 0)), cost: hours(range(8, 23, 100 * people)), minutes: hours(on), paidMinutes: hours(on) };
};
const weeks = (n: number, f: (i: number) => HourDay) => Array.from({ length: n }, (_, i) => f(i));
const busy = range(11, 22, 1000);

describe('masrafını çıkarmayan saatler', () => {
  it('açılıştaki zayıf saatleri, eksik kalan parayı ve satışın kaç kişiye yettiğini söyler', () => {
    expect(weakHours(weeks(8, () => day(2, { ...range(9, 11, 250), ...busy })), 0.6)).toEqual([
      { kind: 'START', weekdays: [2], from: 9, to: 11, sales: 500, kept: 300, cost: 400, weeklyGap: 100, people: 2, affordable: 1, lostDays: 8, days: 8 },
    ]);
  });
  it('satıştan kalan yetiyorsa, üç hafta varsa ya da çoğu gün yetiyorsa bir şey söylemez', () => {
    expect(weakHours(weeks(8, () => day(2, { ...range(9, 11, 250), ...busy })), 1)).toEqual([]);
    expect(weakHours(weeks(3, () => day(2, { ...range(9, 11, 50), ...busy })), 0.6)).toEqual([]);
    expect(weakHours(weeks(8, (i) => day(2, { ...range(9, 11, i < 5 ? 1 : 400), ...busy })), 0.6)).toEqual([]);
  });
  it('hazırlık, temizlik ve servis arası saatlerini değerlendirmez', () => {
    expect(weakHours(weeks(8, () => day(2, busy)), 0.6)).toEqual([]);
    // Haftaların yarısından azında açık kalan saat ve birkaç dakikalık geç ödeme.
    expect(weakHours(weeks(8, (i) => day(2, i < 3 ? { ...busy, 22: 50 } : busy)), 0.6)).toEqual([]);
    expect(weakHours(weeks(8, () => { const d = day(2, { ...busy, 22: 50 }); d.open[22] = 5; return d; }), 0.6)).toEqual([]);
    expect(weakHours(weeks(8, () => day(2, { ...range(11, 15, 1000), ...range(18, 22, 1000) })), 0.6)).toEqual([]);
  });
  it('açık dakikayı adisyondan ve sık satıştan bulur', () => {
    const at = (h: number, m: number, long = 0) => ({ opened: long ? h * 60 + m - long : null, sold: h * 60 + m });
    // 22:10–23:03 oturan tek masa ve ertesi günün başında ödenen hesap saati açmaz.
    expect(openMinutes([at(23, 3, 53)]).slice(22)).toEqual([50, 3]);
    expect(openMinutes([{ opened: -50, sold: 5 }])[0]).toBe(0);
    // Anında ödenen satışların arası bir saati geçmiyorsa şube açıktır; üç saatlik servis arası açık değildir.
    expect(openMinutes([at(9, 10), at(10, 5), at(10, 50), at(14, 0)]).slice(9, 15)).toEqual([50, 50, 0, 0, 0, 0]);
  });
  it('bir saat kayan günleri ortak saatte toplar, kapanışı ve gün ortasını ayırır', () => {
    const mon = weeks(4, () => day(1, { ...range(9, 20, 1000), ...range(20, 23, 50) }));
    const tue = weeks(4, () => day(2, { ...range(9, 21, 1000), ...range(21, 23, 50) }));
    const wed = weeks(4, () => day(3, { ...range(9, 14, 1000), ...range(14, 17, 50), ...range(17, 23, 1000) }));
    const thu = weeks(4, () => day(4, { ...range(9, 14, 1000), 14: 50, ...range(15, 23, 1000) }));
    expect(weakHours([...mon, ...tue, ...wed, ...thu], 0.5).map(({ kind, weekdays, from, to }) => ({ kind, weekdays, from, to }))).toEqual([
      { kind: 'END', weekdays: [1, 2], from: 21, to: 23 },
      { kind: 'MIDDLE', weekdays: [3], from: 14, to: 17 },
    ]);
  });
  it('bütün gün çıkarmıyorsa tek satır olur; ücreti bilinmeyen kişi yeten kişi sayısını bozmaz', () => {
    const d = weeks(4, () => ({ ...day(1, range(9, 21, 150)), paidMinutes: hours(range(8, 23, 60)), cost: hours(range(8, 23, 100)) }));
    expect(weakHours(d, 0.5)).toMatchObject([{ kind: 'ALL', from: 9, to: 21, people: 2, affordable: 0, cost: 1200, kept: 900 }]);
  });
  it('satışı adisyonun açık kaldığı saatlere böler; açık unutulan ödeme saatindedir', () => {
    const h = hours();
    spreadSale(h, 1000, 9 * 60 + 30, 11 * 60 + 30);
    spreadSale(h, 100, 60, 15 * 60);
    spreadSale(h, 10, null, 16 * 60 + 5);
    expect(h.slice(9, 17)).toEqual([250, 500, 250, 0, 0, 0, 100, 10]);
  });
});
