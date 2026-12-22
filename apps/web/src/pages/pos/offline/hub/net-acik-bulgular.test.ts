import { describe, expect, it } from 'vitest';
import { lineTotal } from '../../../../../../api/src/pos/money';
import { priceTicket } from '../../../../../../api/src/pos/pricing';
import type { SaleItem, Ticket, TicketCommand } from '../../../../lib/pos';
import { applyOptimistic } from '../../ticketModel';
import type { OutboxEntry } from '../outbox';
import { fromHubTicket, hubView } from './adapt';
import { payStale } from './server';
const op = '00000000-0000-4000-8000-000000000001';
const q = (cmd: TicketCommand) => [{ opId: op, kind: 'COMMAND', cmd }] as unknown as OutboxEntry[];
const pend = (cmd: TicketCommand) => [{ opId: op, cmd, queued: true, outbox: true }];
const L = (id: string, unit: number, qty: number, o: object = {}) => { const t = lineTotal(unit, qty); return { id, menuItemId: id, kind: 'ITEM', name: id, unitPrice: unit, quantity: qty, total: t, displayUnitPrice: Math.round(t / qty), displayTotal: t, netTotal: t, taxRateBp: 1000, note: null, children: [], ...o }; };
const T = (lines: ReturnType<typeof L>[], o: object = {}) => { const total = lines.reduce((a, l) => a + l.displayTotal, 0); return { id: 'a', number: 7, version: 3, status: 'OPEN', tableId: 'm1', payments: [], lines, total, paidTotal: 0, remaining: total, ...o } as unknown as Ticket; };
const item = (id: string, price: number) => ({ id, name: id, price, taxRateBp: 1000, kind: 'ITEM', groupIds: [], slots: [] }) as unknown as SaleItem;
describe('iki kasa neti: açık bulgular', () => {
  it('1a kişi sayısı: ana kasa', () => {
    const base = T([L('T', 10_000, 1)], { total: 11_000, remaining: 11_000, guestCount: 2, serviceChargeTotal: 1_000, serviceCharge: { type: 'PER_GUEST', value: 500, amount: 1_000, guestCountMissing: false } });
    const want = priceTicket([{ id: 'T', parentLineId: null, unitPrice: 10_000, quantity: 1, taxRateBp: 1000 }], { serviceChargeType: 'PER_GUEST', serviceChargeValue: 500, guestCount: 4 }).total;
    expect(want).toBe(12_000);
    const v = hubView(base, q({ type: 'SET_INFO', guestCount: 4 } as TicketCommand), () => undefined);
    expect.soft(v.ticket.net).toBe(want);
    expect.soft(payStale({ amount: 11_000, expectedRemaining: 11_000 }, v)).not.toBeNull();
    expect.soft(applyOptimistic(base, pend({ type: 'SET_INFO', guestCount: 4 } as TicketCommand), new Map())!.total).toBe(want);
  });
  it('2 menü sahibi kasa indirimsiz', () => {
    const base = T([L('T', 10_000, 1)]);
    const cmd = { type: 'ADD_ITEM', menuItemId: 'x', quantity: 1 } as TicketCommand;
    const v = hubView(base, q(cmd), () => undefined);
    expect(payStale({ amount: 12_500, expectedRemaining: 12_500 }, v)).toBeNull();
    const mine = applyOptimistic(fromHubTicket(v.ticket, new Set([op])), pend(cmd), new Map([['x', item('x', 2_500)]]))!;
    expect.soft(mine.total).toBe(12_500);
    expect.soft(mine.localPriceIssue).toBeUndefined();
  });
  it('3 tartılı', () => {
    const base = T([L('K', 9_999, 0.333)]);
    const cmd = { type: 'SET_QUANTITY', lineId: 'K', quantity: 1 } as TicketCommand;
    expect.soft(hubView(base, q(cmd), () => undefined).ticket.net).toBe(9_999);
    expect.soft(applyOptimistic(base, pend(cmd), new Map())!.total).toBe(9_999);
    const b2 = T([L('K', 29_990, 0.333)]);
    expect.soft(hubView(b2, q({ ...cmd, quantity: 0.5 } as TicketCommand), () => undefined).ticket.net).toBe(lineTotal(29_990, 0.5));
    const b3 = T([L('K', 29_990, 0.035)]);
    expect.soft(hubView(b3, q({ ...cmd, quantity: 1.25 } as TicketCommand), () => undefined).ticket.net).toBe(lineTotal(29_990, 1.25));
  });
  it('4 ana kasanın kendi ekranı bilmediği ürünü atlar', () => {
    const base = T([L('T', 10_000, 1)], { total: 9_000, remaining: 9_000, discountTotal: 1_000, discount: { type: 'PERCENT', value: 1000, maxAmount: null, amount: 1_000 } });
    const cmd = { type: 'ADD_ITEM', menuItemId: 'x', quantity: 1 } as TicketCommand;
    const v = applyOptimistic(base, pend(cmd), new Map())!;
    expect.soft(v.total).not.toBe(9_000);
    expect.soft(v.localPriceIssue).toBe('INCOMPLETE');
  });
  it('5 seçim değişikliği, indirimsiz, kendi menüsü', () => {
    const g = { id: 'g', name: 'Ek', kind: 'OPTION', min: 0, max: 1, options: [{ id: 'o', name: 'Kaşar', priceDelta: 500 }] };
    const it2 = { ...item('T', 10_000), groupIds: ['g'] } as SaleItem;
    const cmd = { type: 'UPDATE_LINE', lineId: 'T', options: [{ groupId: 'g', optionId: 'o', quantity: 1 }] } as unknown as TicketCommand;
    const v = hubView(T([L('T', 10_000, 1)]), q(cmd), () => undefined);
    expect(payStale({ amount: 10_500, expectedRemaining: 10_500 }, v)).toBeNull();
    const mine = applyOptimistic(fromHubTicket(v.ticket, new Set([op])), pend(cmd), new Map([['T', it2]]), new Map([['g', g as never]]))!;
    expect.soft(mine.total).toBe(10_500);
    expect.soft(mine.localPriceIssue).toBeUndefined();
  });
});
