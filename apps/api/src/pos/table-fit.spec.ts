import { type FitTable, type FitTicket, tableFit } from './table-fit';

const tables = (...groups: [number, number, string?][]): FitTable[] => groups.flatMap(([n, seats, area = 'salon'], g) => Array.from({ length: n }, (_, i) => ({ id: `${g}-${i}`, area, seats })));
const day = (i: number) => new Date(Date.UTC(2026, 10, 2 + i)).toISOString().slice(0, 10);
/** Her gün her masada 19.00–21.00 arası bir grup; `guests(masa, gün)`. */
const evenings = (list: FitTable[], days: number, guests: (i: number, d: number) => number | null, until = 21 * 60): FitTicket[] =>
  Array.from({ length: days }, (_, d) => list.map((t, i) => ({ day: day(d), table: t.id, from: 19 * 60, to: until, guests: guests(i, d) }))).flat();

describe('masalar misafire uyuyor mu', () => {
  const ten = tables([10, 4]);

  it('dörtlü masalarda çift oturuyorsa kaç masanın bölüneceğini söyler', () => {
    // On masanın altısında iki, dördünde dört kişi.
    const r = tableFit(ten, evenings(ten, 10, (i) => (i < 6 ? 2 : 4)));
    expect(r).toMatchObject({ status: 'OK', fullDays: 10, fullMinutes: 120, peakHour: 19, guestPct: 100, emptySeatPct: 30 });
    expect(r.sizes).toEqual([{ seats: 4, tables: 10, avgGuests: 2.8, halfPct: 60, split: 3 }]);
  });

  it('öneri dolu günlerin dörtte üçünde tutmalı; gruplar büyükse bölünmez, ikişerlik masa bölünmez', () => {
    expect(tableFit(ten, evenings(ten, 8, (i, d) => (i < (d < 6 ? 4 : 8) ? 2 : 4))).sizes[0].split).toBe(2);
    expect(tableFit(ten, evenings(ten, 8, (i, d) => (i < (d < 3 ? 0 : 8) ? 2 : 4))).sizes[0].split).toBe(0);
    expect(tableFit(ten, evenings(ten, 8, (i) => 3 + (i % 2))).sizes[0].split).toBe(0);
    const mixed = tables([6, 2], [4, 6]);
    expect(tableFit(mixed, evenings(mixed, 8, (i) => (i < 6 ? 1 + (i % 2) : 3))).sizes).toMatchObject([{ seats: 2, tables: 6, split: 0 }, { seats: 6, tables: 4, halfPct: 100, split: 2 }]);
  });

  it('boş küçük masa varken büyük masaya oturan çift bölme gerekçesi olmaz', () => {
    const mixed = tables([4, 2], [16, 4]);
    const all = evenings(mixed, 10, (i) => (i < 8 ? 2 : 4));
    expect(tableFit(mixed, all).sizes[1].split).toBe(2);
    expect(tableFit(mixed, [...all.filter((t) => !['0-0', '0-1'].includes(t.table)), ...evenings(mixed, 1, () => 2).map((t) => ({ ...t, day: day(20) }))]).sizes[1].split).toBe(1);
  });

  it('masalar dolmuyorsa boş sandalye söylenmez', () => {
    const some = evenings(ten, 20, (i) => 2 + (i % 2)).filter((t) => Number(t.table.slice(2)) < 7);
    // Yedi masa kullanılıyor ama bir kez on masa da açıldı.
    const once = evenings(ten, 1, () => 2).map((t) => ({ ...t, day: day(30) }));
    expect(tableFit(ten, [...some, ...once])).toMatchObject({ status: 'NOT_FULL', fullDays: 1, sizes: [] });
    // Yirmi dakikalık doluluk gün sayılmaz.
    expect(tableFit(ten, evenings(ten, 20, (i) => 2 + (i % 2), 19 * 60 + 20))).toMatchObject({ status: 'NOT_FULL', fullDays: 0 });
  });

  it('yan yana konan masalar doludur: rezervasyonda yazılı olan ve kapıdan gelen kalabalık grup', () => {
    // On dörtlük masa; sekiz kişilik iki grup ikişer masaya yayılır, öteki masalarda ikişer üçer kişi.
    const big = (also: boolean) => evenings(ten, 10, (i) => (i < 2 ? 8 : 2 + (i % 2))).filter((t) => !['0-8', '0-9'].includes(t.table)).map((t) => (also && ['0-0', '0-1'].includes(t.table) ? { ...t, also: [t.table === '0-0' ? '0-8' : '0-9'] } : t));
    const seen = evenings(ten, 1, () => 2).map((t) => ({ ...t, day: day(30) }));
    for (const also of [true, false]) expect(tableFit(ten, [...big(also), ...seen])).toMatchObject({ status: 'OK', fullDays: 11 });
    // Rezervasyonla ayrılan masa planda hiç adisyon görmese de salondadır; boşaldığında dolu sayılmaz.
    expect(tableFit(ten, big(true))).toMatchObject({ status: 'OK', fullDays: 10, sizes: [{ tables: 10 }] });
    // İki kişilik masadaki üç kişi de sandalye ekler.
    const twos = tables([20, 2]);
    const three = [...evenings(twos, 10, (i) => (i < 10 ? 3 : 2)).filter((t) => Number(t.table.slice(2)) < 14), ...evenings(twos, 1, () => 2).map((t) => ({ ...t, day: day(30) }))];
    expect(tableFit(twos, three)).toMatchObject({ status: 'NOT_FULL', fullDays: 1 });
    // Beş kişi dörtlük masaya sandalye ekler, masa çekmez.
    const five = evenings(ten, 10, (i) => (i < 2 ? 5 : 2 + (i % 2))).filter((t) => !['0-8', '0-9'].includes(t.table));
    expect(tableFit(ten, [...five, ...seen])).toMatchObject({ status: 'NOT_FULL', fullDays: 1 });
  });

  it('yalnız öğlen açılan teras akşam dolan salonu boş göstermez', () => {
    const both = tables([10, 4], [6, 4, 'teras']);
    const all = evenings(both, 10, (i) => 2 + (i % 2)).map((t) => (t.table.startsWith('1-') ? { ...t, from: 12 * 60, to: 14 * 60 } : t));
    expect(tableFit(both, all)).toMatchObject({ status: 'OK', fullDays: 10, peakHour: 19 });
  });

  it('kapalı bahçe ve kullanılmayan masa boş sayılmaz', () => {
    const both = tables([10, 4], [10, 4, 'bahçe']);
    const winter = evenings(both, 10, (i) => 2 + (i % 2)).filter((t, i) => t.table.startsWith('0-') || i === 15);
    expect(tableFit(both, winter)).toMatchObject({ status: 'OK', fullDays: 10 });
    const bare = tables([10, 4], [5, 4]);
    expect(tableFit(bare, evenings(ten, 10, (i) => 2 + (i % 2)))).toMatchObject({ status: 'OK', sizes: [{ tables: 10 }] });
    // Bahçe açıkken salon dolu, bahçe yarı boşsa şube dolu değildir.
    const summer = evenings(both, 10, (i) => 2 + (i % 2)).filter((t) => t.table.startsWith('0-') || Number(t.table.slice(2)) < 5);
    const all = evenings(both, 1, (i) => 2 + (i % 2)).map((t) => ({ ...t, day: day(40) }));
    expect(tableFit(both, [...summer, ...all])).toMatchObject({ status: 'NOT_FULL', fullDays: 1 });
  });

  it('kişi sayısı girilmiyorsa, hep aynıysa ya da kayıt azsa nedeni yazar', () => {
    expect(tableFit(ten, evenings(ten, 10, (i) => (i < 5 ? null : 2 + (i % 2))))).toMatchObject({ status: 'NO_GUESTS', guestPct: 50 });
    expect(tableFit(ten, evenings(ten, 10, () => 1)).status).toBe('SAME_GUESTS');
    expect(tableFit(ten, evenings(ten, 3, (i) => 1 + (i % 3))).status).toBe('FEW_TICKETS');
    expect(tableFit(tables([4, 4]), []).status).toBe('FEW_TABLES');
  });

  it('kişi sayısı bilinmeyen masa çift sayılmaz; aynı masadaki adisyonlar toplanır; unutulan adisyon dolu tutmaz', () => {
    expect(tableFit(ten, evenings(ten, 10, (i) => (i < 2 ? null : i < 6 ? 2 : 4))).sizes[0].split).toBe(2);
    const twice = [...evenings(ten, 10, (i) => 2 + (i % 2)), ...evenings(ten, 10, () => 1)];
    expect(tableFit(ten, twice).sizes[0]).toMatchObject({ avgGuests: 3.5, split: 0 });
    const left = evenings(ten, 10, (i) => 2 + (i % 2)).map((t) => (Number(t.table.slice(2)) < 2 ? { ...t, from: 10 * 60 } : t));
    expect(tableFit(ten, left)).toMatchObject({ status: 'NOT_FULL' });
  });
});
