import { type WasteDayRow, wasteWeekdays } from './waste-weekdays';

// 2026-11-30 Pazartesi; pencere 30 Kasım – 27 Aralık.
const day = (week: number, weekday: number) => new Date(Date.UTC(2026, 10, 30 + week * 7 + weekday - 1)).toISOString().slice(0, 10);
const row = (week: number, weekday: number, quantity: number, more: Partial<WasteDayRow> = {}): WasteDayRow => ({ productId: 'ekmek', branchId: 'moda', reasonId: 'skt', day: day(week, weekday), quantity, cost: quantity * 1000, ...more });
const keys: Record<string, string | null> = { skt: 'EXPIRED', kirik: 'BROKEN', ozel: null };
const run = (rows: WasteDayRow[]) => wasteWeekdays(rows, (id) => keys[id]);

describe('her hafta aynı gün atılan ürün', () => {
  it('dört haftanın en az üçünde aynı gün atılanı bulur; ortanca ve en az miktarı verir', () => {
    const { items } = run([row(0, 1, 3), row(1, 1, 5), row(3, 1, 4), row(0, 2, 9), row(1, 2, 9)]);
    expect(items).toEqual([{ productId: 'ekmek', branchId: 'moda', reasonId: 'skt', surplus: true, weeklyCost: 3000, days: [{ weekday: 1, hits: 3, usual: 4, least: 3, reasonId: 'skt', surplus: true }] }]);
  });

  it('aynı günün birden çok kaydı tek gün sayılır, miktarı toplanır', () => {
    expect(run([row(0, 1, 1), row(0, 1, 2), row(0, 1, 3)]).items).toEqual([]);
    expect(run([row(0, 7, 1), row(0, 7, 2), row(1, 7, 3), row(2, 7, 3)]).items[0].days).toEqual([{ weekday: 7, hits: 3, usual: 3, least: 3, reasonId: 'skt', surplus: true }]);
  });

  it('dağınık zayi haftanın günlerine düşmez', () => {
    expect(run([row(0, 1, 1), row(1, 3, 1), row(2, 5, 1), row(3, 6, 1)]).items).toEqual([]);
  });

  it('şubeler karışmaz; fiyatı eksik kayıtta maliyet uydurulmaz ve sona düşer', () => {
    const three = (more: Partial<WasteDayRow>) => [0, 1, 2].map((w) => row(w, 5, 2, more));
    const { items } = run([...three({ branchId: 'a', cost: null }), ...three({ branchId: 'b' }), row(0, 6, 2, { branchId: 'a' }), row(1, 6, 2, { branchId: 'b' }), row(2, 6, 2, { branchId: 'a' })]);
    expect(items.map((i) => [i.branchId, i.weeklyCost])).toEqual([['b', 1500], ['a', null]]);
  });

  it('nedeni miktara göre seçer; kırılma ve işletmenin kendi nedeni fazlalık sayılmaz', () => {
    const { items } = run([row(0, 1, 5, { reasonId: 'kirik' }), row(1, 1, 5, { reasonId: 'kirik' }), row(2, 1, 1)]);
    expect(items[0]).toMatchObject({ reasonId: 'kirik', surplus: false });
    expect(run([0, 1, 2].map((w) => row(w, 1, 1, { reasonId: 'ozel' }))).items[0].surplus).toBe(false);
  });

  it('neden güne göre ayrılır: kırılan gün azaltma önerisi almaz', () => {
    const { items } = run([0, 1, 2].flatMap((w) => [row(w, 1, 6), row(w, 2, 2, { reasonId: 'kirik' })]));
    expect(items[0]).toMatchObject({ reasonId: 'skt', surplus: true });
    expect(items[0].days.map((d) => [d.weekday, d.reasonId, d.surplus])).toEqual([[1, 'skt', true], [2, 'kirik', false]]);
  });

  it('en çok 20 satır verir, kalanı sayar', () => {
    const rows = Array.from({ length: 23 }, (_, i) => [0, 1, 2].map((w) => row(w, 1, i + 1, { productId: `p${i}` }))).flat();
    const r = run(rows);
    expect([r.items.length, r.more, r.items[0].productId]).toEqual([20, 3, 'p22']);
  });
});
