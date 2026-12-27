import { describe, expect, it } from 'vitest';
import type { Ticket } from '../../../../lib/pos';
import type { OutboxEntry } from '../outbox';
import { hubView } from './adapt';
import { payStale } from './server';

const base = { id: 'a', version: 1, status: 'OPEN', tableId: null, lines: [], total: 0, paidTotal: 0 } as unknown as Ticket;
const item = { type: 'ADD_ITEM', menuItemId: 'missing', quantity: 1 };
const pay = (amount: number, expectedRemaining?: number) => ({ type: 'PAY', amount, expectedRemaining });
const view = (...commands: object[]) => hubView(base, [item, ...commands].map((cmd, i) =>
  ({ kind: 'COMMAND', opId: String(i), cmd }) as OutboxEntry), () => undefined);

describe('eksik fiyatla kısmi ödeme', () => {
  it('ilk ödemeden sonra kalan doğrulanır, ana kasanın ürün fiyatı gibi yayınlanmaz', () => {
    const v = view(pay(3500, 7500));
    expect(v.ticket.net).toBeUndefined();
    expect(payStale(pay(7500, 7500), v)).toMatch(/kalan ₺40,00/);
    expect(payStale(pay(4000, 4000), v)).toBeNull();
    expect(payStale(pay(1), v)).toBeTruthy();
    expect(payStale(pay(4001, 4000), v)).toBeTruthy();
  });
  it('birden fazla kesintisiz ödemenin kalanını korur', () => {
    const v = view(pay(3500, 7500), pay(1000, 4000));
    expect(payStale(pay(3000, 3000), v)).toBeNull();
    expect(payStale(pay(4000, 4000), v)).toBeTruthy();
    expect(payStale(pay(7500, 7500), view(pay(7500, 7500)))).toBeTruthy();
  });
  it.each([
    [pay(3500, 7500), item],
    [pay(3500, 7500), pay(500, 7500)],
    [pay(3500, 7500), item, pay(500, 4000)],
    [pay(3500)], [pay(3500, 7500.1)], [pay(3500, Number.MAX_SAFE_INTEGER + 1)],
    [pay(3500, 3000)],
  ])('değişiklik veya tutarsız kayıtta para almaz %#', (...commands) => {
    expect(payStale(pay(4000, 4000), view(...commands))).toMatch(/Para almayın/);
  });
});
