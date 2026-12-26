import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { autoPromo } from './fiyatOrnekleri';
import { items, type Op, type Row, rulesOf, serverPrice, serverTicket, tills } from './sunucuModeli';
const NOW = '2026-12-21T15:30:00.000Z';
beforeEach(() => void vi.useFakeTimers({ now: new Date(NOW), toFake: ['Date'] }));
afterEach(() => void vi.useRealTimers());
const add = (m: string, at = NOW): Op => ({ cmd: { type: 'ADD_ITEM', menuItemId: m, quantity: 1 }, at });
const row = (id: string, item: string): Row => ({ id, item, unit: items.get(item)!.price, qty: 1, tax: items.get(item)!.taxRateBp, at: NOW, sent: true });
const show = (t: any) => JSON.stringify({ total: t.own.total, rem: t.own.remaining, issue: t.own.localPriceIssue, promo: t.own.promoTotal, hubNet: t.hub.ticket.net, hubInc: t.hub.ticket.priceIncomplete });
for (const offline of [undefined, true]) {
  const R = (d: any[]) => ({ ...rulesOf(d), offline });
  it('bulgu2 ' + offline, () => {
    const p = autoPromo({ id: 'yeni', scope: 'LINE', itemIds: ['tost'], effectType: 'AMOUNT', effectValue: 2000 });
    const other = autoPromo({ id: 'eski', itemIds: ['sarap'] });
    const base = serverTicket([row('T', 'tost')], {}, [p, other]);
    console.log('B2', offline, 'base', base.total, 'sunucu', serverPrice([row('T', 'tost')], {}, [p, other], [add('cay')]).price.total,
      'baska kural var', show(tills(base, [add('cay')], R([other]))), 'liste bos', show(tills(base, [add('cay')], R([]))));
  });
  it('bulgu3 ' + offline, () => {
    const p = autoPromo({ scope: 'TICKET' });
    const base = serverTicket([row('T', 'tost')], {}, [p]);
    const paid = { ...base, paidTotal: 1000, remaining: base.remaining! - 1000 } as typeof base;
    console.log('B3', offline, 'odenmis, islem yok', show(tills(paid, [], R([p]))), 'odenmis+cay', show(tills(paid, [add('cay')], R([p]))));
    const pay: Op = { cmd: { type: 'PAY', paymentMethodId: 'n', amount: 1000, expectedRemaining: 9000, mode: 'AMOUNT' } as never, at: NOW };
    console.log('B3 kuyruk', offline, show(tills(base, [pay, add('cay')], R([p]))), 'yalniz odeme', show(tills(base, [pay], R([p]))));
  });
  it('bulgu5 ' + offline, () => {
    const at = '2026-12-21T14:55:00.000Z';
    const p = autoPromo({ scope: 'TICKET', dailyStart: '17:00', dailyEnd: '18:00' });
    vi.setSystemTime(new Date(at));
    const base = { ...serverTicket([row('T', 'tost')], {}, [p]), promotionsAt: at };
    const want = serverPrice([row('T', 'tost')], {}, [p], [add('cay', at)]).price.total;
    const before = show(tills(base, [add('cay', at)], R([p])));
    vi.setSystemTime(new Date('2026-12-21T15:05:00.000Z'));
    console.log('B5', offline, 'sunucu', want, '17:55', before, '18:05', show(tills(base, [add('cay', at)], R([p]))));
  });
}
it('x', () => expect(1).toBe(1));
