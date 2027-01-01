import { addDays } from '../common/clock';
import { categoryRatio, type DaySale, latestRise, priceEffect, priceSteps, type PriceStep } from './price-effect';

const RISE = '2026-11-15';
const until = '2026-12-31';
const day = (n: number) => addDays(RISE, n);
const step = (n: number, oldPrice: number, newPrice: number): PriceStep => ({ day: day(n), oldPrice, newPrice });
/** `perDay` kadar satış; fiyat kuruş, KDV %10. */
const sell = (from: number, to: number, perDay: number, price: number, into = new Map<string, DaySale>()) => {
  for (let n = from; n <= to; n += 1) into.set(day(n), { quantity: perDay, lines: perDay, amount: perDay * price, net: Math.round((perDay * price) / 1.1) });
  return into;
};
const count = (from: number, to: number, n: number, into = new Map<string, number>()) => {
  for (let i = from; i <= to; i += 1) into.set(day(i), n);
  return into;
};
const none = new Set<string>();
const rise = [step(0, 10_000, 12_000)];
const effect = (sold: Map<string, DaySale>, tickets: Map<string, number>, cost: number | null = 4_000, steps = rise) => {
  const r = latestRise(steps, sold, tickets, none, until);
  return r && priceEffect([{ ...r, category: 1 }], cost);
};

describe('fiyatı artan ürünün satışı', () => {
  const steady = count(-40, 46, 100);

  it('adet düşmediyse zam tutmuştur; düştüyse kâr söyler', () => {
    expect(effect(sell(1, 46, 20, 12_000, sell(-40, 0, 20, 10_000)), steady)).toMatchObject({ verdict: 'HELD', change: 0, perDay: 20 });
    // 20 adette (9.091 - 4.000) yerine 16 adette (10.909 - 4.000): kâr artar.
    expect(effect(sell(1, 46, 16, 12_000, sell(-40, 0, 20, 10_000)), steady)).toMatchObject({ verdict: 'BETTER', change: -20, expectedPerDay: 20, basis: 'PROFIT' });
    const worse = effect(sell(1, 46, 10, 12_000, sell(-40, 0, 20, 10_000)), steady)!;
    expect(worse).toMatchObject({ verdict: 'WORSE', change: -50 });
    expect(worse.monthly).toBe(Math.round(((109_091 - 40_000) - (181_818 - 80_000)) * 30));
  });

  it('maliyet bilinmiyorsa ciroya bakar', () => {
    expect(effect(sell(1, 46, 16, 12_000, sell(-40, 0, 20, 10_000)), steady, null)).toMatchObject({ verdict: 'WORSE', basis: 'REVENUE', monthly: -8_000 * 30 });
  });

  it('bütün şubenin işi azaldıysa düşüş zamma yazılmaz', () => {
    const quiet = count(1, 46, 50, count(-40, 0, 100));
    expect(effect(sell(1, 46, 10, 12_000, sell(-40, 0, 20, 10_000)), quiet)).toMatchObject({ verdict: 'HELD', change: 0, expectedPerDay: 10 });
  });

  it('az satan üründe rastlantı düşüş sayılmaz; yirmi satırdan az satan yazılmaz', () => {
    expect(effect(sell(1, 46, 1, 12_000, sell(-40, 0, 1, 10_000)), steady)).toMatchObject({ verdict: 'HELD' });
    const rare = sell(-14, -5, 1, 10_000);
    expect(effect(sell(1, 46, 1, 12_000, rare), steady)).toBeNull();
  });

  it('iki yanda en az on dört gün gerekir; kapalı ve tükenen gün sayılmaz; araya giren fiyat pencereyi keser', () => {
    const sold = sell(1, 46, 20, 12_000, sell(-40, 0, 20, 10_000));
    expect(latestRise(rise, sold, steady, none, day(13))).toBeNull();
    expect(latestRise(rise, sold, steady, none, day(14))).toMatchObject({ before: { days: 28 }, after: { days: 14 } });
    expect(latestRise(rise, sold, steady, new Set([day(1), day(2), day(-1)]), day(23))).toMatchObject({ before: { days: 25 }, after: { days: 18 } });
    const closed = new Map(steady);
    closed.delete(day(3));
    expect(latestRise(rise, sold, closed, none, day(23))!.after.days).toBe(20);
    // Hafta sonu çok satan ürün eksik haftada düşmüş görünmesin.
    expect(latestRise(rise, sold, steady, none, day(18))!.after.days).toBe(14);
    expect(latestRise([step(-15, 9_000, 10_000), ...rise], sold, steady, none, until)!.before.days).toBe(14);
    expect(latestRise([step(-10, 9_000, 10_000), ...rise], sold, steady, none, until)).toBeNull();
  });

  it('zamdan sonra indirimle eski fiyattan satılan ve yeni açılan ürün yazılmaz', () => {
    expect(effect(sell(1, 46, 20, 10_000, sell(-40, 0, 20, 10_000)), steady)).toBeNull();
    expect(effect(sell(1, 46, 20, 12_000, sell(-5, 0, 20, 10_000)), steady)).toBeNull();
  });

  it('geri alınan zam ve üstüne yenisi gelen zam söylenmez', () => {
    const sold = sell(1, 46, 10, 12_000, sell(-40, 0, 20, 10_000));
    expect(latestRise(rise, sold, steady, none, until)).not.toBeNull();
    expect(latestRise([...rise, step(21, 12_000, 10_000)], sold, steady, none, until)).toBeNull();
    expect(latestRise([...rise, step(40, 12_000, 13_000)], sold, steady, none, until)).toBeNull();
  });

  it('kategorinin tamamı düştüyse zamma yazılmaz; yükselişi sayılmaz; kıyas yoksa kesin değildir', () => {
    const r = latestRise(rise, sell(1, 46, 10, 12_000, sell(-40, 0, 20, 10_000)), steady, none, until)!;
    const other = (after: number, skip = none) => ({ sold: sell(1, 46, after, 5_000, sell(-40, 0, 30, 5_000)), skip });
    expect(categoryRatio(r.spans, [other(15)], steady, none)).toBe(0.5);
    expect(categoryRatio(r.spans, [], steady, none)).toBeNull();
    expect(priceEffect([{ ...r, category: 0.5 }], 4_000)).toMatchObject({ verdict: 'HELD', change: 0, expectedPerDay: 10, category: -50, excused: true });
    expect(priceEffect([{ ...r, category: 1.5 }], 4_000)).toMatchObject({ verdict: 'WORSE', change: -50, category: 50 });
    expect(priceEffect([{ ...r, category: null }], 4_000)).toMatchObject({ verdict: 'WORSE', category: null });
    // Öteki ürünün satışa kapalı günü düşüş değildir.
    const shut = [3, 4, 5].map(day);
    const gone = other(30, new Set(shut));
    for (const d of shut) gone.sold.delete(d);
    expect(categoryRatio(r.spans, [gone], steady, none)).toBe(1);
  });

  it('kategori yalnız yaşanmış düşüşü açıklar: satışı düşmeyen ürünün kâr farkı şişmez', () => {
    const r = latestRise(rise, sell(1, 46, 20, 12_000, sell(-40, 0, 20, 10_000)), steady, none, until)!;
    const alone = priceEffect([{ ...r, category: 1 }], 4_000);
    expect(priceEffect([{ ...r, category: 0.6 }], 4_000)).toEqual({ ...alone, category: -40 });
    const partly = latestRise(rise, sell(1, 46, 18, 12_000, sell(-40, 0, 20, 10_000)), steady, none, until)!;
    expect(priceEffect([{ ...partly, category: 0.6 }], 4_000)).toMatchObject({ verdict: 'HELD', change: 0, expectedPerDay: 18, excused: true });
  });

  it('günde sekizden az satan kategoriyle kıyaslamaz', () => {
    const r = latestRise(rise, sell(1, 46, 10, 12_000, sell(-40, 0, 20, 10_000)), steady, none, until)!;
    const other = (n: number) => ({ sold: sell(-40, 46, n, 5_000), skip: none });
    expect(categoryRatio(r.spans, [other(7)], steady, none)).toBeNull();
    expect(categoryRatio(r.spans, [other(4), other(4)], steady, none)).toBe(1);
  });

  it('zamdan sonra hafta sonları tükenen ürün, hafta sonu çok sattığı için düşmüş görünmez', () => {
    const weekend = (n: number) => [0, 6].includes(new Date(day(n)).getUTCDay());
    const sold = new Map<string, DaySale>();
    const gone = new Set<string>();
    for (let n = -40; n <= 46; n += 1) {
      if (n > 0 && weekend(n)) gone.add(day(n));
      else sell(n, n, weekend(n) ? 50 : 20, n > 0 ? 12_000 : 10_000, sold);
    }
    const r = latestRise(rise, sold, steady, gone, until)!;
    expect(r).toMatchObject({ before: { days: 20 }, after: { days: 20 } });
    expect(priceEffect([{ ...r, category: 1 }], 4_000)).toMatchObject({ verdict: 'HELD', change: 0 });
  });

  it('adisyon sayısındaki değişimi ayrıca söyler', () => {
    expect(effect(sell(1, 46, 15, 12_000, sell(-40, 0, 20, 10_000)), count(1, 46, 75, count(-40, 0, 100)))).toMatchObject({ verdict: 'HELD', tickets: -25 });
  });

  it('aynı günün değişiklikleri tek adımdır, geri alınan düşer', () => {
    expect(priceSteps([step(0, 100, 150), step(0, 150, 120), step(3, 120, 130), step(3, 130, 120)])).toEqual([step(0, 100, 120)]);
  });
});
