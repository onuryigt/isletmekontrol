/** İkinci kasanın kendi kuyruğu ile ana kasanın yayını birleşince görünen tutar sunucununki olmalıdır. */
import { expect, it } from 'vitest';

import { applyOptimistic } from '../../ticketModel';
import { fromHubTicket, hubView } from './adapt';
import type { HubTicket } from './protocol';
import { groups, items, type Op, opId, pending, queue, type Row, rulesOf, serverPrice, serverTicket, wire } from './sunucuModeli';

const at = '2026-12-21T15:30:00.000Z';
const cay = (qty: number): Row[] => [{ id: 'L0', item: 'cay', unit: 2_000, qty, tax: 1000, at, sent: false }];
const ekle = (quantity: number, menuItemId = 'cay') => ({ type: 'ADD_ITEM', menuItemId, quantity });
const adet = (lineId: string, quantity: number) => ({ type: 'SET_QUANTITY', lineId, quantity });
const T0 = `tmp-${opId(0)}`;

it.each<[string, Row[], ['ana' | 'ikinci', object][]]>([
  ['ikinci açar, ana 2 ekler', [], [['ikinci', ekle(1)], ['ana', ekle(2)]]],
  ['ikinci 3 açar, ana 1 adede indirir', [], [['ikinci', ekle(3)], ['ana', adet(T0, 1)]]],
  ['ikinci açar, ana siler', [], [['ikinci', ekle(1)], ['ana', { type: 'REMOVE_LINE', lineId: T0 }]]],
  ['ikinci 1 adede indirir, ana sonra 2 ekler', cay(3), [['ikinci', adet('L0', 1)], ['ana', ekle(2)]]],
  ['ikinci ekler, kısmi öder, başka ürün ekler, kalemi siler', cay(2), [['ikinci', ekle(1)],
    ['ikinci', { type: 'PAY', paymentMethodId: 'nakit', mode: 'AMOUNT', amount: 1_000, expectedRemaining: 6_000 }], ['ikinci', ekle(1, 'tost')], ['ikinci', { type: 'REMOVE_LINE', lineId: 'L0' }]]],
])('%s', (_ad, rows, isler) => {
  const rules = rulesOf([]);
  const ops = isler.map(([, cmd]) => ({ at, cmd })) as Op[];
  const hub = hubView(serverTicket(rows), queue(ops), () => undefined, { items, groups, pricing: rules });
  const kendi = new Set(isler.flatMap(([k], i) => (k === 'ikinci' ? [opId(i)] : [])));
  const ikinci = applyOptimistic(fromHubTicket(wire<HubTicket>(hub.ticket), kendi), pending(ops).filter((p) => kendi.has(p.opId)), items, groups, rules)!;
  const sunucu = serverPrice(rows, {}, [], ops).price.total;
  expect({ ana: hub.ticket.net, ikinci: ikinci.total }).toEqual({ ana: sunucu, ikinci: sunucu });
});

