/** Kesintide iki hesabın nakdini tek seferde alma: gerçek satış ekranı ve gerçek kalıcı kuyrukla. */
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest';

import type { Ticket } from '../../../lib/pos';
import { HubLink } from '../offline/hub/link';
import { createPosDb } from '../offline/idb';
import { type NewOutboxEntry, Outbox } from '../offline/outbox';
import { Snapshots } from '../offline/snapshots';
import { offlineServer, pkg, renderPos } from '../offlineTestKit';

type Server = ReturnType<typeof offlineServer>;
const CASH = pkg.paymentMethods[0].id;
const wait = (ms: number) => act(() => new Promise<void>((r) => setTimeout(r, ms)));
let saved: MockInstance<Snapshots['saveOpenTickets']>;
beforeEach(() => { saved = vi.spyOn(Snapshots.prototype, 'saveOpenTickets'); });
const pays = (srv: Server) => srv.applied.filter((c) => c.type === 'PAY');

afterEach(() => {
  vi.restoreAllMocks();
  sessionStorage.clear();
  localStorage.clear();
});

/** Masa 3'te açık, mutfağa gitmiş bir hesap. */
function otherTable(o: Partial<Ticket> = {}, row: Record<string, unknown> = {}) {
  const srv = offlineServer({ replay: true, tables: true });
  const line = { id: 'l-1', menuItemId: pkg.items[0].id, name: 'Çay', quantity: 4, unitPrice: 1500, total: 6000, note: null, taxRateBp: 1000, sent: true };
  const ticket = { id: 'tk-masa3', number: 12, status: 'OPEN', version: 3, orderType: 'DINE_IN', openedAt: new Date().toISOString(), openedByName: 'Ayşe Yılmaz', closedAt: null, closedByName: null,
    terminalName: 'Kasa 1', businessDate: '2026-12-13', total: 6000, remaining: 6000, taxTotal: 0, paidTotal: 0, changeGiven: 0, itemCount: 4, customerLabel: null, hasSale: false,
    tableId: 'tb-3', tableName: 'Masa 3', areaName: 'Salon', lines: [line], payments: [], ...o } as unknown as Ticket;
  srv.tickets.set(ticket.id, ticket);
  const send = srv.fetchImpl;
  srv.fetchImpl = async (input, init) => {
    const res = await send(input, init);
    if (!String(input).endsWith('/pos/floor') || !res.ok) return res;
    const floor = await res.json();
    const now = srv.tickets.get(ticket.id)!;
    if (now.status === 'OPEN') Object.assign(floor.areas[0].tables[1], { state: 'OPEN', tickets: [{ id: now.id, number: now.number, version: now.version, tableId: 'tb-3', total: now.total, itemCount: now.itemCount, guestCount: null, customerName: null, customerLabel: null,
      waiterMembershipId: 'm-ayse', waiterName: 'Ayşe Yılmaz', openedAt: now.openedAt, openedByName: now.openedByName, lastOrderAt: null, billRequestedAt: null, payingAt: null, lock: null, ...row }] });
    return Response.json(floor);
  };
  return srv;
}

async function openTogether(srv: Server) {
  await screen.findByRole('button', { name: /^Çay, ₺/ });
  await waitFor(() => expect(saved.mock.calls.some(([rows]) => rows.some(t => t.id === 'tk-masa3'))).toBe(true), { timeout: 4000 });
  await wait(150);
  srv.net.down = true;
  await userEvent.click(screen.getByRole('button', { name: /^Tost, ₺/ }));
  await screen.findByRole('button', { name: /^Bağlantı: Çevrimdışı/ });
  const split = screen.getByRole('button', { name: 'Böl' });
  await waitFor(() => expect(split).toBeEnabled());
  await userEvent.click(split);
  await userEvent.click(within(await screen.findByRole('dialog', { name: 'Kaç kişiye bölünsün?' })).getByRole('button', { name: 'Başka hesapla' }));
  return screen.findByRole('dialog', { name: 'İki hesabı birlikte al' });
}

async function toCash(dialog: HTMLElement) {
  await userEvent.click(await within(dialog).findByRole('button', { name: /Masa 3 · #12.*₺60,00/ }));
  await userEvent.click(within(dialog).getByRole('button', { name: 'Nakit · ₺120,00' }));
  return screen.findByRole('dialog', { name: 'Nakit ile ödeme' });
}

describe('kesintide iki hesabı birlikte alma', () => {
  it('toplam ve para üstü bir kez hesaplanır; çift dokunuşta da her hesaba bir ödeme yazılır, dönüşte ikisi kapanır', async () => {
    const srv = otherTable();
    renderPos(srv, { signedIn: true });
    const cash = await toCash(await openTogether(srv));
    expect(within(cash).getByLabelText('Ödenecek tutar')).toHaveTextContent('₺120,00');
    await userEvent.type(within(cash).getByLabelText('Alınan nakit'), '200');
    const take = within(cash).getByRole('button', { name: /^Ödemeyi al/ });
    fireEvent.click(take);
    fireEvent.click(take);
    await screen.findByText(/Masa 3 · #12: ₺60,00 nakit de alındı/);
    srv.net.down = false;
    await waitFor(() => expect(pays(srv)).toHaveLength(2), { timeout: 5000 });
    const own = pays(srv).find(p => p.ticketId !== 'tk-masa3')!, other = pays(srv).find(p => p.ticketId === 'tk-masa3')!;
    expect(own).toMatchObject({ paymentMethodId: CASH, amount: 6000, expectedRemaining: 6000, tendered: 14000 });
    expect(other).toMatchObject({ paymentMethodId: CASH, amount: 6000, expectedRemaining: 6000, tendered: 6000 });
    await waitFor(() => expect([...srv.tickets.values()].map(t => t.status)).toEqual(['PAID', 'PAID']));
  });

  it('kısmen ödenmiş hesapta yalnız kalan istenir', async () => {
    const srv = otherTable({ paidTotal: 2000, remaining: 4000, payments: [{ id: 'p-1', paymentMethodId: CASH, methodName: 'Nakit', kind: 'CASH', amount: 2000, status: 'SUCCESS' }] as unknown as Ticket['payments'] });
    renderPos(srv, { signedIn: true });
    const dialog = await openTogether(srv);
    await userEvent.click(await within(dialog).findByRole('button', { name: /Masa 3 · #12.*₺40,00/ }));
    expect(within(dialog).getByRole('button', { name: 'Nakit · ₺100,00' })).toBeEnabled();
  });

  it('dönüşte biri takılırsa öteki yine işlenir', async () => {
    const srv = otherTable();
    renderPos(srv, { signedIn: true });
    const cash = await toCash(await openTogether(srv));
    await userEvent.click(within(cash).getByRole('button', { name: /^Ödemeyi al/ }));
    await screen.findByText(/nakit de alındı/);
    srv.close('tk-masa3');
    srv.net.down = false;
    await waitFor(() => expect(pays(srv)).toHaveLength(1), { timeout: 5000 });
    expect(pays(srv)[0].ticketId).not.toBe('tk-masa3');
  });

  it.each([
    ['mutfağa gitmemiş ürün', { lines: [{ id: 'l-1', menuItemId: pkg.items[0].id, name: 'Çay', quantity: 4, unitPrice: 1500, total: 6000, note: null, taxRateBp: 1000, sent: false }] as unknown as Ticket['lines'] }, {}, /Mutfağa gönderilmemiş ürün var/],
    ['başka kasada açık', {}, { lock: { membershipId: 'm-ali', name: 'Ali', terminalId: 't-2', terminalName: 'Kasa 2', since: null, expiresAt: new Date(Date.now() + 600_000).toISOString() } }, /Başka kasada açık/],
    ['plandan eski kopya', {}, { version: 9 }, /Tutarı bu cihazda kesin değil/],
  ] as const)('seçilemez: %s', async (_, ticket, row, reason) => {
    const srv = otherTable(ticket, row);
    renderPos(srv, { signedIn: true });
    const dialog = await openTogether(srv);
    expect(await within(dialog).findByRole('button', { name: reason })).toBeDisabled();
  });

  it('ana kasada öteki hesap ayrılamazsa hiçbir hesaba ödeme yazılmaz', async () => {
    const srv = otherTable();
    renderPos(srv, { signedIn: true });
    const cash = await toCash(await openTogether(srv));
    vi.spyOn(HubLink.prototype, 'role', 'get').mockReturnValue('hub');
    const hold = vi.spyOn(HubLink.prototype, 'holdPayment').mockResolvedValue(null);
    await userEvent.click(within(cash).getByRole('button', { name: /^Ödemeyi al/ }));
    expect(await screen.findByText(/Öteki hesap değişti/)).toBeInTheDocument();
    expect(hold).toHaveBeenCalledTimes(1);
    vi.restoreAllMocks();
    srv.net.down = false;
    await waitFor(() => expect([...srv.tickets.values()]).toHaveLength(2), { timeout: 5000 });
    await wait(200);
    expect(pays(srv)).toEqual([]);
  });
});

it('iki ödeme tek işlemde yazılır: birinin hesabında başka sekmenin ödemesi varsa ikisi de yazılmaz', async () => {
  const factory = new IDBFactory();
  const pay = (ticketId: string, opId: string) => ({ opId, terminalId: 't', ticketId, kind: 'COMMAND', cmd: { type: 'PAY', paymentMethodId: CASH, amount: 100 }, membershipId: 'm', staffName: 'A', createdAt: new Date().toISOString(), offline: true }) as unknown as NewOutboxEntry;
  const one = new Outbox(createPosDb(factory)), two = new Outbox(createPosDb(factory));
  await one.reload();
  await two.reload();
  await two.add(pay('b', 'op-0'));
  await expect(one.addTogether([pay('a', 'op-1'), pay('b', 'op-2')])).rejects.toMatchObject({ code: 'POS_PAY_CHANGED' });
  await one.reload();
  expect(one.entries().map(e => e.opId)).toEqual(['op-0']);
  await one.addTogether([pay('a', 'op-1'), pay('b', 'op-2')]);
  await two.reload();
  expect(two.entries().map(e => e.opId)).toEqual(['op-0', 'op-1', 'op-2']);
});
