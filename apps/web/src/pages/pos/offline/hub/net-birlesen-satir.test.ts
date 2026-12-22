import { expect, it } from 'vitest';

import { items, type Op, rulesOf, type Row, serverPrice, serverTicket, tills } from './sunucuModeli';

const AT = '2026-12-21T15:30:00.000Z';
const satir: Row = { id: 'L0', item: 'cay', unit: items.get('cay')!.price, qty: 3, tax: 1000, at: AT, sent: false };
/** Sunucuda gönderilmemiş 3 çay; ikinci kasa 2 çay daha ekler (aynı kalem olur), sonra kalemi azaltır ya da siler. */
it.each([
  ['1 adede indirir', { type: 'SET_QUANTITY', lineId: 'L0', quantity: 1 }, 2_000],
  ['tümden siler', { type: 'REMOVE_LINE', lineId: 'L0' }, 0],
] as const)('ikinci kasa eklediği çayla birleşen kalemi %s: ana kasayla aynı tutarı görür', (_ad, cmd, tutar) => {
  const ops: Op[] = [{ at: AT, cmd: { type: 'ADD_ITEM', menuItemId: 'cay', quantity: 2 } }, { at: AT, cmd: cmd as Op['cmd'] }];
  expect(serverPrice([satir], {}, [], ops).price.total).toBe(tutar);
  const t = tills(serverTicket([satir]), ops, rulesOf([]));
  expect(t.hub.ticket.net).toBe(tutar);
  expect(t.secondOwn.total).toBe(tutar);
});
