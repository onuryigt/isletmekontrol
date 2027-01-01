import { addDays } from '../common/clock';
import { type ItemBranch, newItem, type Sold } from './new-item';

const START = '2026-11-15';
const day = (n: number) => addDays(START, n);
const sell = (from: number, to: number, perDay: number, into: Sold = new Map()) => {
  for (let n = from; n <= to; n += 1) if (perDay) into.set(day(n), { quantity: perDay, lines: perDay, amount: perDay * 10_000, net: perDay * 9_000 });
  return into;
};
const count = (from: number, to: number, n: number, into = new Map<string, number>()) => {
  for (let i = from; i <= to; i += 1) into.set(day(i), n);
  return into;
};
const others = (...perDay: number[]) => new Map(perDay.map((n, i) => [`o${i}`, { sold: sell(-40, 60, n), skip: new Set<string>() }]));
const branch = (over: Partial<ItemBranch> = {}): ItemBranch => ({ sold: sell(0, 60, 20), tickets: count(-40, 60, 100), skip: new Set(), others: others(10, 20, 30), until: day(45), ...over });
const ask = (...b: Partial<ItemBranch>[]) => newItem(b.map(branch), day(-60));

describe('yeni ürün tuttu mu', () => {
  it('kategorisindeki yeri: ortancayı geçen tutmuş, yarısına ulaşamayan az satıyor', () => {
    expect(ask({})).toEqual({ start: START, verdict: 'GOOD', perDay: 20, firstPerDay: 20, sameShopsPerDay: 20, change: 0, monthly: 20 * 10_000 * 30, rank: 2, of: 4, taken: false, tickets: 0 });
    expect(ask({ sold: sell(0, 60, 9) })).toMatchObject({ verdict: 'SLOW', rank: 4 });
    expect(ask({ sold: sell(0, 60, 12) })).toMatchObject({ verdict: 'OK', rank: 3 });
    expect(ask({ sold: sell(0, 60, 1), others: others(10, 20) })).toMatchObject({ verdict: 'OK', rank: null });
  });

  it('ilk ilgi söndüyse söyler; şubenin işi azaldıysa ürüne yazmaz; az satırda rastlantı saymaz', () => {
    expect(ask({ sold: sell(14, 60, 10, sell(0, 13, 30)) })).toMatchObject({ verdict: 'FADING', change: -67, firstPerDay: 30, perDay: 10 });
    expect(ask({ sold: sell(14, 60, 10, sell(0, 13, 20)), tickets: count(14, 60, 50, count(-40, 13, 100)) })).toMatchObject({ change: 0 });
    expect(ask({ sold: sell(14, 60, 1, sell(0, 13, 2)) })!.verdict).not.toBe('FADING');
  });

  it('kategorinin tamamı düştüyse ilgi azalmış sayılmaz; ondan da çok düştüyse sayılır', () => {
    const ramazan = new Map([20, 20, 20].map((n, i) => [`o${i}`, { sold: sell(30, 60, n / 2, sell(-40, 29, n)), skip: new Set<string>() }]));
    expect(ask({ sold: sell(30, 60, 10, sell(0, 29, 20)), others: ramazan })).toMatchObject({ verdict: 'GOOD', change: 0, firstPerDay: 20, perDay: 10 });
    expect(ask({ sold: sell(30, 60, 4, sell(0, 29, 20)), others: ramazan })).toMatchObject({ verdict: 'FADING', change: -60 });
  });

  it('adisyon sayısı arttığı için adedi düşmeyen ürünün payı düştüyse artışı da verir', () => {
    const busy = new Map([10, 20, 30].map((n, i) => [`o${i}`, { sold: sell(14, 60, n * 1.7, sell(-40, 13, n)), skip: new Set<string>() }]));
    expect(ask({ others: busy, sold: sell(14, 60, 21, sell(0, 13, 20)), tickets: count(14, 60, 170, count(-40, 13, 100)) })).toMatchObject({ verdict: 'FADING', tickets: 70, firstPerDay: 20, sameShopsPerDay: 21 });
  });

  it('satışı aynı kategoriden geldiyse söyler', () => {
    const shrunk = new Map([40, 40, 40].map((n, i) => [`o${i}`, { sold: sell(0, 60, n - 5, sell(-40, -1, n)), skip: new Set<string>() }]));
    expect(ask({ others: shrunk })).toMatchObject({ taken: true });
    // Düşüş yeni ürünün satışının yarısını bulmuyor.
    expect(ask({ others: shrunk, sold: sell(0, 60, 40) })).toMatchObject({ taken: false });
    // Dört haftadan sonra başlayan düşüş mevsimdir; öteki ürünün kapalı günleri de ondan alınmış satış değildir.
    const later = new Map([40, 40, 40].map((n, i) => [`o${i}`, { sold: sell(28, 60, n - 20, sell(-40, 27, n)), skip: new Set<string>() }]));
    expect(ask({ others: later })).toMatchObject({ taken: false });
    const shut = Array.from({ length: 10 }, (_, i) => day(i + 2));
    const closed = (skip: Set<string>) => new Map([40, 40, 40].map((n, i) => { const sold = sell(-40, 60, n); for (const d of shut) sold.delete(d); return [`o${i}`, { sold, skip }]; }));
    expect(ask({ others: closed(new Set()) })).toMatchObject({ taken: true });
    expect(ask({ others: closed(new Set(shut)) })).toMatchObject({ taken: false });
  });

  it('önce bir şubede denenen ürünün iki sayısı aynı şubelerdendir', () => {
    expect(ask({ sold: sell(14, 60, 10, sell(0, 13, 20)) }, { sold: sell(30, 60, 20) })).toMatchObject({ verdict: 'FADING', perDay: 30, firstPerDay: 20, sameShopsPerDay: 10 });
  });

  it('iki haftadan yeni, eski ya da yeni açılan şubenin ürünü yazılmaz; dört haftadan yenide ilk dönem söylenmez', () => {
    expect(ask({ until: day(12) })).toBeNull();
    expect(ask({ until: day(13) })).toMatchObject({ firstPerDay: null, change: null, perDay: 20 });
    expect(ask({ until: day(26) })).toMatchObject({ change: null });
    expect(ask({ until: day(27) })).toMatchObject({ change: 0 });
    expect(newItem([branch()], day(1))).toBeNull();
    expect(ask({ tickets: count(-27, 60, 100) })).toBeNull();
    expect(ask({ sold: new Map() })).toBeNull();
  });

  it('tükendiği gün sayılmaz; şubeler toplanır, yeni açılan şube katılmaz', () => {
    const gone = [40, 41, 42, 43].map(day);
    const sold = sell(0, 60, 20);
    for (const d of gone) sold.delete(d);
    expect(ask({ sold, skip: new Set(gone) })).toMatchObject({ perDay: 20, change: 0 });
    expect(ask({}, { sold: sell(5, 60, 10) }, { tickets: count(-10, 60, 100) })).toMatchObject({ start: START, perDay: 30 });
  });
});
