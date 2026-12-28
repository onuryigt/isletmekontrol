import { hubRemaining } from './offline/hub/paymentBalance';
import type { Ticket } from '../../lib/pos';
import { applyOptimistic, type PendingOp } from './ticketModel';
import { fromHubTicket, hubView } from './offline/hub/adapt';
import type { OutboxEntry } from './offline/outbox';

import { expect, it } from 'vitest';
import type { SalePackage } from '../../lib/pos';
import { ITEM_CAY, ITEM_TOST, pkg } from './offlineTestKit';
import { ticketPrices } from './ticketPrices';

const menu: SalePackage = {
  ...pkg,
  optionGroups: [{
    id: 'boy', name: 'Boy', prompt: null, kind: 'PORTION', minSelect: 1, maxSelect: 1, allowRepeat: false,
    options: [{ id: 'kucuk', name: 'Küçük', priceDelta: -100, isDefault: true }],
  }],
  areaPrices: [{ name: 'Teras', areaIds: ['a'], prices: [
    { target: 'item:' + ITEM_CAY, price: 2000 }, { target: 'option:kucuk', price: -300 },
  ] }],
  typePrices: [{ name: 'Üye', orderTypes: ['Üye'], prices: [
    { target: 'item:' + ITEM_TOST, price: 0 }, { target: 'option:kucuk', price: 0 },
  ] }],
};

it('tür fiyatı yalnız listedeki hedefi ezer, sıfır ve eksi fark korunur', () => {
  const terrace = ticketPrices(menu, 'a');
  const member = ticketPrices(menu, 'a', 'Üye');
  expect(terrace.optionGroups[0].options[0].priceDelta).toBe(-300);
  expect(member.optionGroups[0].options[0].priceDelta).toBe(0);
  expect(member.items.find(i => i.id === ITEM_CAY)?.price).toBe(2000);
  expect(member.items.find(i => i.id === ITEM_TOST)?.price).toBe(0);
  expect(menu.optionGroups[0].options[0].priceDelta).toBe(-100);
  expect(ticketPrices(menu, 'b')).toBe(menu);
  expect(ticketPrices(pkg, 'a', 'Üye')).toBe(pkg);
});

it('kesintide tür değişikliği yalnız sonraki ürünü fiyatlandırır ve diğer kasaya ulaşır', () => {
  const items = new Map(menu.items.map(i => [i.id, i]));
  const groups = new Map(menu.optionGroups.map(g => [g.id, g]));
  const base = { id: 't', version: 1, status: 'OPEN', lines: [], payments: [], paid: 0, total: 0, orderType: 'TAKEAWAY' } as unknown as Ticket;
  const ops: PendingOp[] = [
    { opId: 'ilk', cmd: { type: 'ADD_ITEM', menuItemId: ITEM_TOST } },
    { opId: 'tur', cmd: { type: 'SET_INFO', typeName: 'Üye' } },
    { opId: 'ikinci', cmd: { type: 'ADD_ITEM', menuItemId: ITEM_TOST } },
  ];
  const catalog = { menu };
  const guest = hubView({ ...base, orderTypeExempt: true }, [], () => undefined, { items, groups, catalog });
  expect(fromHubTicket(guest.ticket).orderTypeExempt).toBe(true);
  const view = applyOptimistic(base, ops, items, groups, null, catalog)!;
  expect(view.lines.map(l => l.unitPrice)).toEqual([6000, 0]);
  expect(view.total).toBe(6000);
  const entries = ops.map(op => ({ ...op, kind: 'COMMAND', ticketId: 't' })) as OutboxEntry[];
  const remote = fromHubTicket(hubView(base, entries, () => undefined, { items, groups, catalog }).ticket);
  expect(remote.typeName).toBe('Üye');
  expect(remote.lines.map(l => l.unitPrice)).toEqual([6000, 0]);
  expect(remote.total).toBe(6000);
  const reset = applyOptimistic(base, [...ops,
    { opId: 'reset', cmd: { type: 'SET_INFO', typeName: null } },
    { opId: 'son', cmd: { type: 'ADD_ITEM', menuItemId: ITEM_TOST } },
  ], items, groups, null, catalog)!;
  expect(reset.total).toBe(12000);
  expect(reset.typeName).toBeNull();
});

it('ana kasa masa bölümünü bilmiyorsa varsayılan tutarla tahsilat açmaz', () => {
  const items = new Map(menu.items.map(i => [i.id, i]));
  const groups = new Map(menu.optionGroups.map(g => [g.id, g]));
  const base = { id: 't', version: 1, status: 'OPEN', lines: [], payments: [], paid: 0, total: 0,
    tableId: 'masa', orderType: 'DINE_IN' } as unknown as Ticket;
  const entries = [{ opId: 'cay', kind: 'COMMAND', ticketId: 't',
    cmd: { type: 'ADD_ITEM', menuItemId: ITEM_CAY } }] as OutboxEntry[];
  const result = (areaId?: string) => hubView(base, entries, () => undefined, { items, groups, catalog: { menu, areaId } });
  expect(result().ticket.priceIncomplete).toBe(true);
  expect(hubRemaining(result().ticket)).toBeNull();
  expect(result('a').ticket.net).toBe(2000);
  expect(hubRemaining(result('a').ticket)).toBe(2000);
});

it('eski ana kasa türü bildirmemişse standart tür ile karıştırılmaz', () => {
  const ticket = { id: 't', version: 1, status: 'OPEN', lines: [], payments: [], paid: 0, total: 0, orderType: 'TAKEAWAY' } as unknown as Ticket;
  const current = hubView(ticket, [], () => undefined).ticket;
  expect(current.typeName).toBeNull();
  const old = { ...current };
  delete old.typeName;
  expect(fromHubTicket(old).typeName).toBeUndefined();
  expect(fromHubTicket(old).hubTypeUnknown).toBe(true);
  expect(fromHubTicket(current).hubTypeUnknown).not.toBe(true);
});
