import { describe, expect, it } from 'vitest';

import type { Ticket } from '../../../../lib/pos';
import type { OutboxEntry } from '../outbox';
import { fromHubTicket, hubView } from './adapt';
import { payStale } from './server';

/**
 * Kesintide ikinci kasa hesabı ana kasanın yayınından görür. Sunucudan son gelen
 * adisyonun indirimi, ikramı ve servis ücreti bu yayında kaybolmamalı; yoksa
 * müşteriden fazla ya da eksik para istenir.
 */
const line = (id: string, unit: number, quantity: number, net = unit * quantity) => ({
  id, menuItemId: null, kind: 'ITEM', name: id, code: null, categoryName: null, unitPrice: unit, quantity,
  total: unit * quantity, displayUnitPrice: unit, displayTotal: unit * quantity, netTotal: net,
  taxRateBp: 1000, addedByName: 'Görevli', note: null, configKey: null, children: [],
});
const ticket = (over: Partial<Ticket>) => ({
  id: 'a', number: 7, version: 3, status: 'OPEN', tableId: 'm1', tableName: 'Masa 1',
  lines: [line('Tost', 10_000, 1), line('Çay', 2_000, 2)], total: 14_000, paidTotal: 0, remaining: 14_000, ...over,
}) as unknown as Ticket;

const cases: [string, Ticket, number][] = [
  ['indirimsiz adisyon', ticket({}), 14_000],
  ['adisyon indirimi', ticket({ discountTotal: 1_400, total: 12_600, remaining: 12_600 } as Partial<Ticket>), 12_600],
  ['kalem indirimi', ticket({ lines: [line('Tost', 10_000, 1, 8_000), line('Çay', 2_000, 2)] as never, discountTotal: 2_000, total: 12_000, remaining: 12_000 } as Partial<Ticket>), 12_000],
  ['ikram', ticket({ lines: [line('Tost', 10_000, 1), line('Çay', 2_000, 2, 0)] as never, treatTotal: 4_000, total: 10_000, remaining: 10_000 } as Partial<Ticket>), 10_000],
  ['servis ücreti', ticket({ serviceChargeTotal: 1_400, total: 15_400, remaining: 15_400 } as Partial<Ticket>), 15_400],
  ['indirimli ve bir kısmı ödenmiş', ticket({ discountTotal: 1_400, total: 12_600, paidTotal: 5_000, remaining: 7_600 } as Partial<Ticket>), 7_600],
];

describe('ana kasa yayını · ödenecek tutar', () => {
  it.each(cases)('%s: ikinci kasa sunucudaki kalanı görür', (_, base, remaining) => {
    const seen = fromHubTicket(hubView(base, [], () => undefined).ticket);
    expect(seen.remaining).toBe(remaining);
    expect(seen.total).toBe(base.total);
  });

  it.each(cases)('%s: kalan kadar nakit kabul edilir, fazlası reddedilir', (_, base, remaining) => {
    const view = hubView(base, [], () => undefined);
    expect(payStale({ type: 'PAY', amount: remaining, expectedRemaining: remaining }, view)).toBeNull();
    expect(payStale({ type: 'PAY', amount: remaining + 1, expectedRemaining: remaining + 1 }, view)).not.toBeNull();
  });

  it('indirimli adisyonda kuyruktaki nakit, sunucudaki net tutardan düşer', () => {
    const [, base] = cases[1];
    const paid = { opId: 'op-1', kind: 'COMMAND', cmd: { type: 'PAY', amount: 5_000 } } as unknown as OutboxEntry;
    expect(fromHubTicket(hubView(base, [paid], () => undefined).ticket).remaining).toBe(7_600);
  });
});

it.each(['garson', null])('ana kasadan gelen gerçek sahip bilgisi korunur (%s)', ownerMembershipId => {
  const base = ticket({ ownerMembershipId, waiterMembershipId: 'eski' });
  const wire = JSON.parse(JSON.stringify(hubView(base, [], () => undefined).ticket));
  expect(fromHubTicket(wire).ownerMembershipId).toBe(ownerMembershipId);
});
