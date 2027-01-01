import { type Closed, closedTimes, lostSales, type OutEvent, type SaleAt } from './lost-sales';

/** 2026-12-07 pazartesi, 1970'ten beri gün. */
const MON = Date.parse('2026-12-07T00:00:00Z') / 86_400_000;
const at = (day: number, hour: number) => day * 1440 + hour * 60;
const now = at(MON, 20);
const range = { from: at(MON - 27, 0), now };
/** 84 gün, her saat başı 10-19 arası bir adet, 100 kuruş. */
const steady = (skip: (day: number, hour: number) => boolean = () => false): SaleAt[] =>
  Array.from({ length: 84 }, (_, i) => MON - 83 + i).flatMap((day) => Array.from({ length: 10 }, (_, h) => h + 10).filter((h) => !skip(day, h)).map((h) => ({ at: at(day, h), quantity: 1, amount: 100 })));
const allDays = new Set(Array.from({ length: 84 }, (_, i) => MON - 83 + i));
const closed = (day: number, from: number, to: number, counted = true): Closed => ({ start: at(day, from), end: at(day, to), counted, prep: true });
const event = (day: number, hour: number, out: boolean, over: Partial<OutEvent> = {}): OutEvent => ({ at: at(day, hour), out, remaining: null, reason: null, ...over });

describe('tükendiği için kaçan satış', () => {
  it('kapalı saatlerde haftanın aynı günündeki olağan satış kaçmıştır; kapalıyken satılan düşülür', () => {
    const out = (day: number, hour: number) => day === MON - 3 && hour >= 15;
    expect(lostSales([closed(MON - 3, 15, 24)], steady(out), allDays, range)).toEqual({ days: 1, quantity: 5, amount: 500, usualStart: null, prep: true });
    expect(lostSales([closed(MON - 3, 15, 24)], steady((d, h) => out(d, h) && h !== 16), allDays, range).quantity).toBe(4);
    // Gece kapalı kalması satış kaçırmaz.
    expect(lostSales([closed(MON - 3, 20, 24)], steady(), allDays, range)).toMatchObject({ days: 0, quantity: 0 });
  });

  it('hafta sonu çok satan ürün hafta içiyle kıyaslanmaz; her cumartesi tükeniyorsa pazar örnek alınır', () => {
    const sat = (day: number) => (MON - day) % 7 === 2;
    const sun = (day: number) => (MON - day) % 7 === 1;
    const sales = steady((d, h) => sat(d) && h >= 15).map((s) => (sun(Math.floor(s.at / 1440)) ? { ...s, quantity: 3, amount: 300 } : s));
    const outs = [...allDays].filter(sat).map((d) => closed(d, 15, 24));
    expect(lostSales(outs, sales, allDays, range)).toEqual({ days: 4, quantity: 60, amount: 6000, usualStart: 900, prep: true });
  });

  it('yeterli örnek yoksa, şube kapalıysa ve ürün yeniyse sayılmaz', () => {
    const everyday = [...allDays].map((d) => closed(d, 15, 24));
    expect(lostSales(everyday, steady((_, h) => h >= 15), allDays, range).quantity).toBe(0);
    expect(lostSales([closed(MON - 3, 15, 24)], steady(), new Set([...allDays].filter((d) => d !== MON - 3)), range).quantity).toBe(0);
    expect(lostSales([closed(MON - 1, 15, 24)], steady((d, h) => d < MON - 2 || (d === MON - 1 && h >= 15)), allDays, range).quantity).toBe(0);
    expect(lostSales([closed(MON, 10, 20)], [], allDays, range)).toMatchObject({ quantity: 0, amount: 0 });
  });

  it('uzun süre kapalı ürünün yalnız ilk yedi günü, özetten önce kapananın yalnız özete düşen günleri sayılır', () => {
    const since = (from: number) => lostSales([{ start: at(from, 0), end: now, counted: true, prep: true }], steady((d) => d >= from), allDays, range);
    expect(since(MON - 20)).toMatchObject({ days: 7, quantity: 70 });
    expect(since(MON - 30)).toMatchObject({ days: 4, quantity: 40 });
  });

  it('tek büyük sipariş olağan satışı şişirmez; cihaz arızasında hazırlık önerilmez', () => {
    const party = steady((d, h) => d === MON - 3 && h >= 15).map((s) => (s.at === at(MON - 10, 16) ? { ...s, quantity: 80, amount: 8000 } : s));
    expect(lostSales([closed(MON - 3, 15, 24)], party, allDays, range).quantity).toBe(5);
    expect(lostSales([{ ...closed(MON - 3, 15, 24), prep: false }], party, allDays, range).prep).toBe(false);
  });

  it('gece yarısını geçen kapanış, iş gününe göre verildiğinde tek gecedir', () => {
    // İş günü 06:00'da döner: 22:00 iş gününün 16. saati, 02:00 20. saatidir.
    const night = steady((d, h) => d === MON - 3 && h >= 16);
    expect(lostSales([closed(MON - 3, 16, 20)], night, allDays, range)).toMatchObject({ days: 1, quantity: 4 });
  });

  it('kapanış saati düzensizse genel saat söylenmez', () => {
    const hours = [11, 14, 18];
    const outs = hours.map((h, i) => closed(MON - 3 - i, h, 24));
    expect(lostSales(outs, steady((d, h) => outs.some((c) => c.start <= at(d, h) && c.end > at(d, h))), allDays, range)).toMatchObject({ days: 3, usualStart: null });
  });
});

describe('kapalı kalınan aralıklar', () => {
  const times = (events: OutEvent[], sales: SaleAt[] = [], still = false) => closedTimes(events, sales, range, still).map((c) => [c.start, c.end, c.counted]);

  it('işaret ve açılış eşlenir; yeniden işaretleme başlangıcı değiştirmez; süren işaret şimdiye kadardır', () => {
    expect(times([event(MON - 2, 15, true), event(MON - 2, 16, true, { reason: 'NOT_DELIVERED' }), event(MON - 1, 8, false), event(MON, 18, true)], [], true)).toEqual([[at(MON - 2, 15), at(MON - 1, 8), true], [at(MON, 18), now, true]]);
  });

  it('bilerek kapatılan sayılmaz; açılışı bilinmeyen ve kapanışı bilinmeyen kayıt satış kaçmış saymaz', () => {
    expect(times([event(MON - 2, 15, true, { reason: 'CLOSED_PERMANENTLY' }), event(MON - 1, 8, false)])).toEqual([[at(MON - 2, 15), at(MON - 1, 8), false]]);
    expect(times([event(MON - 1, 8, false)])).toEqual([[range.from, at(MON - 1, 8), false]]);
    expect(times([event(MON - 1, 8, true)])).toEqual([]);
  });

  it('kalan adet sayacında ürün o kadar satılınca kapanmıştır', () => {
    const sales = [12, 13, 14, 15].map((h) => ({ at: at(MON - 1, h), quantity: 2, amount: 100 }));
    const counter = event(MON - 1, 12, true, { remaining: 5 });
    expect(times([counter, event(MON - 1, 20, false)], sales)).toEqual([[at(MON - 1, 14) + 1, at(MON - 1, 20), true]]);
    expect(times([{ ...counter, remaining: 50 }, event(MON - 1, 20, false)], sales)).toEqual([]);
    expect(times([event(MON - 1, 10, true), counter, event(MON - 1, 20, false)], sales)).toEqual([[at(MON - 1, 10), at(MON - 1, 12), true], [at(MON - 1, 14) + 1, at(MON - 1, 20), true]]);
  });

  it('gün sonu biten ürünün işaretini kaldırır, kalanı olan sayacı kaldırmaz; açık işaret yokken etkisizdir', () => {
    const end = (day: number) => event(day, 23, false, { dayEnd: true });
    expect(times([end(MON - 9), event(MON - 8, 18, true), end(MON - 8), end(MON - 7), event(MON - 1, 18, true), end(MON - 1)])).toEqual([[at(MON - 8, 18), at(MON - 8, 23), true], [at(MON - 1, 18), at(MON - 1, 23), true]]);
    expect(times([end(MON - 9)])).toEqual([]);
    const sales = [12, 13, 36, 37].map((h) => ({ at: at(MON - 3, h), quantity: 2, amount: 100 }));
    expect(times([event(MON - 3, 11, true, { remaining: 7 }), end(MON - 3), end(MON - 2)], sales)).toEqual([[at(MON - 2, 13) + 1, at(MON - 2, 23), true]]);
  });
});
