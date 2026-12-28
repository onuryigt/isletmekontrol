import { expect, it } from 'vitest';
import type { Ticket, TicketCommand } from '../../lib/pos';
import { applyOptimistic } from './ticketModel';
import { fromHubTicket, hubView } from './offline/hub/adapt';
import { parseCommandRequest } from './offline/hub/protocol';
import { cmdEntry, req } from './offline/hub/testkit';
import type { OutboxEntry } from './offline/outbox';
import { serverTicket, rulesOf, tills } from './offline/hub/sunucuModeli';
import { lineMapFor } from './offline/sync';

const customItem = { name: 'Doğum günü pastası', price: 11001, taxRateBp: 1000 };
const cmd = { type: 'ADD_ITEM', customItem, quantity: 2, note: '  Mumlu  ' } as const satisfies TicketCommand;
const base = { id: 't', number: 4, status: 'OPEN', version: 1, lines: [], payments: [], total: 0, remaining: 0 } as unknown as Ticket;
const row = { menuItemId: null, name: customItem.name, unitPrice: 11001, quantity: 2, taxRateBp: 1000, total: 22002, note: 'Mumlu' };

it('menü dışı kalemler ayrı kalır, miktarı değişince yalnız o satır güncellenir', () => {
  const a = cmdEntry('t', cmd);
  const b = cmdEntry('t', cmd);
  const view = applyOptimistic(null, [{ opId: a.opId, cmd }, { opId: b.opId, cmd },
    { opId: 'edit', cmd: { type: 'SET_QUANTITY', lineId: 'tmp-' + a.opId, quantity: 3 } }], new Map());
  expect(view?.lines).toMatchObject([{ ...row, quantity: 3, total: 33003 }, row]);
  expect(view?.total).toBe(55005);
});

it.each([false, true])('ana kasaya ürün, fiyat ve KDV aktarılır (menü var: %s)', hasMenu => {
  const e = cmdEntry('t', cmd);
  expect(parseCommandRequest(req(e)).ok).toBe(true);
  const menu = hasMenu ? { items: new Map(), groups: new Map() } : undefined;
  const h = hubView(base, [e as unknown as OutboxEntry], () => undefined, menu).ticket;
  expect(h.lines).toMatchObject([row]);
  expect(fromHubTicket(h).lines).toMatchObject([row]);
  expect(h.total).toBe(22002);
});

it.each([{ price: 0 }, { price: 1.5 }, { price: 50000001 }, { name: '  ' }, { name: 'a\nb' },
  { taxRateBp: -1 }, { taxRateBp: 10001 }, { extra: 1 }])('geçersiz özel kalem aktarılmaz %j', invalid => {
  expect(parseCommandRequest(req(cmdEntry('t', { ...cmd, customItem: { ...customItem, ...invalid } }))).ok).toBe(false);
});

it('katalog ve özel kalem aynı istekte kabul edilmez', () => {
  expect(parseCommandRequest(req(cmdEntry('t', { ...cmd, menuItemId: 'a' }))).ok).toBe(false);
});

it('eski sunucuda kimliği bilinmeyen özel kalemi başka ürüne bağlamaz', () => {
  const next = { ...base, version: 2, lines: [{ ...row, id: 'other', menuItemId: 'menu' }] } as Ticket;
  expect(lineMapFor(base, next, cmd, 'a', undefined, false)).toEqual({});
});

it('iki kasa aynı adisyonda menü dışı pasta ve birleşen çayları aynı hesaplar', () => {
  const at = '2026-12-21T15:30:00.000Z';
  const t = tills(serverTicket([{ id: 'L0', item: 'cay', unit: 2000, qty: 3, tax: 1000, at, sent: false }]), [
    { at, cmd },
    { at, cmd: { type: 'ADD_ITEM', menuItemId: 'cay', quantity: 2 } },
    { at, cmd: { type: 'SET_QUANTITY', lineId: 'L0', quantity: 1 } },
  ], rulesOf([]));
  expect(t.own.total).toBe(24002);
  expect(t.hub.ticket.net).toBe(24002);
  expect(t.second.total).toBe(24002);
  expect(t.secondOwn.total).toBe(24002);
});
