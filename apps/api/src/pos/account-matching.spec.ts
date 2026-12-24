import { aging, matchBook, openDebts, ticketRows, wanted, type MatchEntry } from './account-matching';
import { chargeRows, productTotals } from './account-products';

const DAY = 86_400_000, T0 = Date.UTC(2027, 0, 1);
const row = (id: string, kind: string, amount: number, day: number, extra: Partial<MatchEntry> = {}): MatchEntry =>
  ({ id, kind, amount, ticketId: kind === 'CHARGE' ? 't-' + id : null, ticketNumber: null, paymentId: null, createdAt: new Date(T0 + day * DAY), matching: null, reversesId: null, ...extra });

describe('cari eşleşme defteri', () => {
  it('bakiye = −kalan + eşleşmemiş + avans; iade kendi borcundan düşer', () => {
    const entries = [row('a', 'CHARGE', -300, 0, { paymentId: 'p' }), row('b', 'CHARGE', -300, 1), row('r', 'ADJUST', 100, 2, { paymentId: 'p' }),
      row('eski', 'COLLECTION', 150, 3), row('yeni', 'COLLECTION', 250, 4, { matching: {} })];
    const book = matchBook(entries, [{ creditEntryId: 'yeni', chargeEntryId: 'b', amount: 200 }]);
    expect(book.debts.map((d) => [d.entryId, d.owed, d.remaining, d.covered])).toEqual([['a', 200, 200, 150], ['b', 300, 100, 0]]);
    expect(book.totals).toEqual({ remaining: 300, unmatched: 150, advance: 50 });
    expect(entries.reduce((s, e) => s + e.amount, 0)).toBe(-300 + 150 + 50);
    expect(openDebts(book).map((d) => d.amount)).toEqual([-100]);
  });

  it('kasadan geri verilen tahsilat ve karşılığı deftere girmez', () => {
    const book = matchBook([row('a', 'CHARGE', -300, 0), row('c', 'COLLECTION', 300, 1), row('i', 'COLLECTION', -300, 2, { reversesId: 'c' })], []);
    expect(book.totals).toEqual({ remaining: 300, unmatched: 0, advance: 0 });
    expect(book.debts).toHaveLength(1);
  });

  it('bir adisyonun iki cari ödemesi tek satırdır; seçim eskisinden başlar', () => {
    const book = matchBook([row('a', 'CHARGE', -100, 0, { ticketId: 't' }), row('b', 'CHARGE', -200, 1, { ticketId: 't' })], []);
    const rows = ticketRows(book, 30, new Date(T0 + 95 * DAY));
    expect(rows).toMatchObject([{ id: 't', amount: 300, remaining: 300, status: 'OPEN', overdue: true, overdueDays: 65 }]);
    expect(aging(rows)).toEqual({ notDue: 0, days30: 0, days60: 0, days90: 300, older: 0 });
    expect([...wanted(book, [{ id: 'T', amount: 150 }]).want]).toEqual([['a', 100], ['b', 50]]);
    expect(() => wanted(book, [{ id: 't', remaining: 200 }])).toThrow();
    expect(() => wanted(book, [{ id: 'yok' }])).toThrow();
  });
});

describe('carinin aldığı ürünler', () => {
  const line = (lineId: string, amount: number, quantity: number | null) => ({ lineId, name: lineId, menuItemId: null, amount, quantity });
  it('iade kendi kaleminden, sığmayanı ötekilerden düşer; toplam harcamanın netidir', () => {
    const c = { day: '2027-01-01', net: 500, rows: [line('x', 300, 3), line('y', 700, 7)], refunds: [{ amount: 500, lines: [{ lineId: 'x', amount: 500 }] }] };
    expect(chargeRows(c)).toEqual({ rows: [line('y', 500, 5)], unlisted: 0 });
    expect(chargeRows({ day: '', net: 90, rows: [], refunds: [] })).toEqual({ rows: [], unlisted: 90 });
  });
  it('aynı ürün toplanır, son alış ve son ad kalır; servis ücretinin miktarı yoktur', () => {
    const at = (day: string, name: string) => ({ day, net: 110, refunds: [], rows: [{ ...line('l', 100, 1), name, menuItemId: 'm' }, line('SERVICE', 10, null)] });
    expect(productTotals([at('2027-02-02', 'Yeni'), at('2027-01-01', 'Eski')])).toEqual([
      { kind: 'PRODUCT', menuItemId: 'm', name: 'Yeni', quantity: 2, amount: 200, lastPurchase: '2027-02-02' },
      { kind: 'SERVICE', menuItemId: null, name: null, quantity: null, amount: 20, lastPurchase: '2027-02-02' }]);
  });
});
