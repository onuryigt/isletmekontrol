import { expect, it } from 'vitest';
import type { SaleItem, TicketCommand } from '../../lib/pos';
import { fromHubTicket } from './offline/hub/adapt';
import { branchClock, closedItem, outsideHours } from './saleHours';

const night = { from: '22:00', to: '02:00', days: [7] };
const zone = 'Europe/Istanbul';
it.each([
  ['2026-12-27T18:59Z', true], ['2026-12-27T19:00Z', false],
  ['2026-12-27T22:59Z', false], ['2026-12-27T23:00Z', true],
  ['2026-12-28T19:00Z', true],
] as const)('şube saatiyle pazar gecesi %s', (at, closed) => {
  expect(outsideHours(night, branchClock(zone, new Date(at)))).toBe(closed);
});

it('gündüz bitiş dakikası satışa kapalıdır', () => {
  const w = { from: '07:00', to: '11:00' };
  expect(outsideHours(w, branchClock(zone, new Date('2026-12-28T07:59Z')))).toBe(false);
  expect(outsideHours(w, branchClock(zone, new Date('2026-12-28T08:00Z')))).toBe(true);
});

const noon = new Date('2026-12-28T09:00Z');
it('gün kısıtı, eşit saat, eski menü ve geçersiz saat dilimi', () => {
  const clock = branchClock(zone, noon);
  expect(outsideHours({ days: [1] }, clock)).toBe(false);
  expect(outsideHours({ from: '08:00', to: '08:00', days: [2] }, clock)).toBe(true);
  expect(outsideHours(null, null)).toBe(false);
  expect(outsideHours(night, branchClock('bad/time', noon))).toBe(true);
});

const item: SaleItem = { id: 'tea', name: 'Çay', categoryId: null, code: null, barcode: null,
  price: 1000, taxRateBp: 1000, color: null, sortOrder: 0, kind: 'ITEM', groupIds: [], slots: [], saleWindow: night };
const set: SaleItem = { ...item, id: 'set', kind: 'SET', saleWindow: null, slots: [
  { id: 'drink', name: 'İçecek', prompt: null, minSelect: 1, maxSelect: 1, alternativeGroup: null,
    allowRepeat: false, components: [{ menuItemId: 'tea', name: 'Çay', isDefault: true, priceDelta: 0, listPrice: 1000, taxRateBp: 1000, groupIds: [] }] },
] };
const items = new Map([item, set].map(i => [i.id, i]));
const picks = [{ slotId: 'drink', menuItemId: 'tea' }];
const check = (cmd: TicketCommand, id = 'tea', children: string[] = []) =>
  closedItem(cmd, items, new Map(), { menuItemId: id, quantity: 2, children: children.map(menuItemId => ({ menuItemId })) }, zone, noon);

it('doğrudan satış, menü varsayılanı ve birimlere ayrı seçimde kapalı ürünü yakalar', () => {
  expect(check({ type: 'ADD_ITEM', menuItemId: 'tea' })).toBe(item);
  expect(check({ type: 'ADD_ITEM', menuItemId: 'set' })).toBe(item);
  expect(check({ type: 'ADD_ITEM', menuItemId: 'set', units: [{ components: [] }, { components: picks }] })).toBe(item);
});

it('yeni bileşen ve miktar artışını engeller, mevcut satırı azaltmaya veya not yazmaya izin verir', () => {
  const change = { type: 'SET_QUANTITY', lineId: 'line', quantity: 3 } as const;
  expect(check(change)).toBe(item);
  expect(check(change, 'set', ['tea'])).toBe(item);
  expect(check({ ...change, quantity: 1 })).toBeUndefined();
  const update = { type: 'UPDATE_LINE', lineId: 'line', components: picks, note: 'Şekersiz' } as const;
  expect(check(update, 'set')).toBe(item);
  expect(check(update, 'set', ['tea'])).toBeUndefined();
});

it('ana kasa bileşen kimliklerini aktarmadıysa saat dışındaki seçeneği adetle çoğaltmaz', () => {
  const shared = fromHubTicket({
    id: 't', tableId: null, label: '1', version: 1, total: 2000, lockedBy: null,
    lines: [{ id: 'l', menuItemId: 'set', name: 'Menü', options: ['Çay'], quantity: 2, note: null, total: 2000 }],
  });
  const line = shared.lines[0];
  expect(line.children).toEqual([]);
  const increase = { type: 'SET_QUANTITY', lineId: 'l', quantity: 3 } as const;
  expect(closedItem(increase, items, new Map(), line, zone, noon)).toBe('UNKNOWN_COMPONENT');
  expect(closedItem({ ...increase, quantity: 1 }, items, new Map(), line, zone, noon)).toBeUndefined();
  expect(closedItem(increase, items, new Map(), line, zone, new Date('2026-12-27T20:00Z'))).toBeUndefined();
});
