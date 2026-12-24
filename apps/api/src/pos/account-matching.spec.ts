import type { Tx } from '../db/prisma.service';
import { aging, link, matchBook, openDebts, ticketRows, wanted, type MatchEntry } from './account-matching';
import { chargeRows, productTotals, refundShares } from './account-products';

const DAY = 86_400_000, T0 = Date.UTC(2027, 0, 1);
const row = (id: string, kind: string, amount: number, day: number, extra: Partial<MatchEntry> = {}): MatchEntry =>
  ({ id, kind, amount, ticketId: kind === 'CHARGE' ? 't-' + id : null, ticketNumber: null, paymentId: null, createdAt: new Date(T0 + day * DAY), legacy: true, reversesId: null, ...extra });

describe('cari eşleşme defteri', () => {
  it('bakiye = −kalan + eşleşmemiş + avans; iade kendi borcundan düşer', () => {
    const entries = [row('a', 'CHARGE', -300, 0, { paymentId: 'p' }), row('b', 'CHARGE', -300, 1), row('r', 'ADJUST', 100, 2, { paymentId: 'p' }),
      row('eski', 'COLLECTION', 150, 3), row('yeni', 'COLLECTION', 250, 4, { legacy: false })];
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

describe('alacakların borçlara dağılımı', () => {
  it('biten alacağa dönmez; bir alacak birkaç borca, bir borç birkaç alacağa sırayla bölünür', async () => {
    const entries = [row('a', 'CHARGE', -300, 0), row('b', 'CHARGE', -300, 1), row('c', 'CHARGE', -300, 2),
      ...[100, 250, 400].map((amount, i) => row('t' + i, 'COLLECTION', amount, 3 + i, { legacy: false }))];
    const book = matchBook(entries, [{ creditEntryId: 't0', chargeEntryId: 'a', amount: 100 }]);
    const saved: unknown[][] = [];
    const tx = { posAccountAllocation: { createMany: async ({ data }: { data: { creditEntryId: string; chargeEntryId: string; amount: number }[] }) => { saved.push(...data.map((d) => [d.creditEntryId, d.chargeEntryId, d.amount])); } } } as unknown as Tx;
    await link(tx, { accountId: 'h', businessId: 'i', partyId: 'p', byName: 'x' }, book.credits, book.debts, new Map([['a', 200], ['b', 120], ['c', 300]]));
    expect(saved).toEqual([['t1', 'a', 200], ['t1', 'b', 50], ['t2', 'b', 70], ['t2', 'c', 300]]);
    expect(book.credits.map((c) => c.free)).toEqual([0, 0, 30]);
    expect(book.debts.map((d) => d.remaining)).toEqual([0, 180, 0]);
  });
});

describe('carinin aldığı ürünler', () => {
  const line = (lineId: string, amount: number, quantity: number | null) => ({ lineId, name: lineId, menuItemId: null, amount, quantity });
  it('iade kendi kaleminden, sığmayanı ötekilerden düşer; toplam harcamanın netidir', () => {
    const c = { day: '2027-01-01', net: 500, rows: [line('x', 300, 3), line('y', 700, 7)], refunds: [{ amount: 500, lines: [{ lineId: 'x', amount: 500 }] }] };
    expect(chargeRows(c)).toEqual({ rows: [line('y', 500, 5)], unlisted: 0 });
    expect(chargeRows({ day: '', net: 90, rows: [], refunds: [] })).toEqual({ rows: [], unlisted: 90 });
  });
  it('servisli iade kendi kaleminden ve servisten düşer; puanla dönen pay kalemin ağırlığına girmez', () => {
    const back = (lineId: string, amount: number, service: number, points = 0, servicePoints = 0) => ({ lineId, name: lineId, quantity: 1, amount, service, points, servicePoints, productKey: lineId, taxRateBp: 1000 });
    const lines = refundShares({ lines: [back('x', 300, 30)], payments: [{ kind: 'ACCOUNT', amount: 330 }] });
    expect(chargeRows({ day: '', net: 330, rows: [line('x', 300, 3), line('y', 300, 3), line('SERVICE', 60, null)], refunds: [{ amount: 330, lines }] }))
      .toEqual({ rows: [line('y', 300, 3), line('SERVICE', 30, null)], unlisted: 0 });
    // İki kalem birlikte iade: x'in 200'ü ve servisin 20'si puandı; cariye 100 + 300 + 40 döner.
    expect(refundShares({ lines: [back('x', 300, 30, 200, 20), back('y', 300, 30)], payments: [{ kind: 'LOYALTY', amount: 220 }, { kind: 'ACCOUNT', amount: 440 }] }))
      .toEqual([{ lineId: 'x', amount: 100 }, { lineId: 'y', amount: 300 }, { lineId: 'SERVICE', amount: 40 }]);
  });
  it('aynı ürün toplanır, son alış ve son ad kalır; servis ücretinin miktarı yoktur', () => {
    const at = (day: string, name: string) => ({ day, net: 110, refunds: [], rows: [{ ...line('l', 100, 1), name, menuItemId: 'm' }, line('SERVICE', 10, null)] });
    expect(productTotals([at('2027-02-02', 'Yeni'), at('2027-01-01', 'Eski')])).toEqual([
      { kind: 'PRODUCT', menuItemId: 'm', name: 'Yeni', quantity: 2, amount: 200, lastPurchase: '2027-02-02' },
      { kind: 'SERVICE', menuItemId: null, name: null, quantity: null, amount: 20, lastPurchase: '2027-02-02' }]);
  });
});
