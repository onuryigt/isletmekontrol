/** Kesintide iki hesabın nakdini tek seferde alma: gerçek satış ekranı ve gerçek kalıcı kuyrukla. */
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest';

import { ApiError } from '../../../api/client';
import type { Ticket } from '../../../lib/pos';
import * as localPrint from '../offline/localPrint';
import { HubLink } from '../offline/hub/link';
import { createPosDb } from '../offline/idb';
import { type NewOutboxEntry, Outbox } from '../offline/outbox';
import { OfflineRuntime } from '../offline/runtime';
import { Snapshots } from '../offline/snapshots';
import { offlineServer, pkg, renderPos, terminal } from '../offlineTestKit';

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
function otherTable(o: Partial<Ticket> = {}, row: Record<string, unknown> = {}, opts: Parameters<typeof offlineServer>[0] & { autoClose?: boolean } = {}) {
  const { autoClose = true, ...kit } = opts;
  const srv = offlineServer({ replay: true, tables: true, ...kit });
  const line = { id: 'l-1', menuItemId: pkg.items[0].id, name: 'Çay', quantity: 4, unitPrice: 1500, total: 6000, note: null, taxRateBp: 1000, sent: true };
  const ticket = { id: 'tk-masa3', number: 12, status: 'OPEN', version: 3, orderType: 'DINE_IN', openedAt: new Date().toISOString(), openedByName: 'Ayşe Yılmaz', closedAt: null, closedByName: null,
    terminalName: 'Kasa 1', businessDate: '2026-12-13', total: 6000, remaining: 6000, taxTotal: 0, paidTotal: 0, changeGiven: 0, itemCount: 4, customerLabel: null, hasSale: false,
    tableId: 'tb-3', tableName: 'Masa 3', areaName: 'Salon', lines: [line], payments: [], ...o } as unknown as Ticket;
  srv.tickets.set(ticket.id, ticket);
  const send = srv.fetchImpl;
  srv.fetchImpl = async (input, init) => {
    const res = await send(input, init);
    if (!autoClose && String(input).endsWith('/pos/terminal') && res.ok) {
      const home = await res.json();
      home.settings.settings.autoCloseOnPaid = false;
      return Response.json(home);
    }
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
    // Çekmece ekrandaki hesapla bir kez açılır: öteki hesabın ödemesi dönüşte yeniden açmaz.
    expect(other).toMatchObject({ paymentMethodId: CASH, amount: 6000, expectedRemaining: 6000, tendered: 6000, localPrinted: ['DRAWER'] });
    expect(own.localPrinted ?? []).not.toContain('DRAWER');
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
    ['kişilere bölünmüş', { split: { mode: 'EQUAL', parts: [] } as unknown as Ticket['split'] }, {}, /Kişilere bölünmüş/],
    ['paket siparişi', { orderType: 'DELIVERY' as Ticket['orderType'] }, {}, /Paket siparişi/],
    ['plandan eski kopya', {}, { version: 9 }, /Tutarı bu cihazda kesin değil/],
  ] as const)('seçilemez: %s', async (_, ticket, row, reason) => {
    const srv = otherTable(ticket, row);
    renderPos(srv, { signedIn: true });
    const dialog = await openTogether(srv);
    expect(await within(dialog).findByRole('button', { name: reason })).toBeDisabled();
  });

  it.each([
    ['yanıtı kaybolan ödeme', 'lostOps'],
    ['yarım kalmış fiş', `paymentPrintReview:${terminal.id}`],
  ])('sonucu belirsiz hesaptan ikinci kez nakit alınmaz: %s', async (_, key) => {
    const srv = otherTable(), factory = new IDBFactory();
    renderPos(srv, { signedIn: true, factory });
    const row = { opId: 'op-eski', ticketId: 'tk-masa3', terminalId: terminal.id, membershipId: 'm-ayse', amount: 6000, card: false, ticket: 'Masa 3 · #12', label: '#12 · Nakit', at: new Date().toISOString() };
    const cash = await toCash(await openTogether(srv));
    // Hesap seçildikten sonra öteki sekmede belirsiz kaldı: onayda durur, listeye dönünce seçilemez.
    await createPosDb(factory).put('meta', [row], key);
    await userEvent.click(within(cash).getByRole('button', { name: /^Ödemeyi al/ }));
    expect(await screen.findByText(/Öteki hesap değişti/)).toBeInTheDocument();
    await userEvent.click(within(cash).getByRole('button', { name: /^(Vazgeç|Kapat)/ }));
    const dialog = await screen.findByRole('dialog', { name: 'İki hesabı birlikte al' });
    expect(await within(dialog).findByRole('button', { name: /Masa 3 · #12.*Ödemesi bekliyor ya da alınmış/ })).toBeDisabled();
    await createPosDb(factory).put('meta', [], key);
    srv.net.down = false;
    await wait(400);
    expect(pays(srv)).toEqual([]);
  });

  /** Fiş ve çekmece kasadan basılırken `during` olur. */
  const printing = (during: (reviews: { ticketId: string; amount: number }[]) => Promise<void> | void, factory: IDBFactory) =>
    vi.spyOn(localPrint, 'printLocally').mockImplementation(async (_op, _ticket, _staff, _payment, o) => {
      await o?.beforePayment?.();
      await during(await createPosDb(factory).get<{ ticketId: string; amount: number }[]>('meta', `paymentPrintReview:${terminal.id}`) ?? []);
      return { marks: [], error: null, kitchen: [], jobs: 1 } as never;
    });

  it('fiş basılırken bağlantı gelirse iki ödeme de yazılır; yarım kayıt iki hesabı da kendi tutarıyla taşır', async () => {
    const srv = otherTable(), factory = new IDBFactory();
    renderPos(srv, { signedIn: true, factory });
    const cash = await toCash(await openTogether(srv));
    let held: number[] = [];
    const print = printing(async reviews => {
      held = reviews.map(r => r.amount);
      srv.net.down = false;
      await waitFor(() => expect(screen.getByRole('button', { name: /^Bağlantı: /, hidden: true })).not.toHaveAccessibleName(/Çevrimdışı/), { timeout: 5000 });
    }, factory);
    await userEvent.click(within(cash).getByRole('button', { name: /^Ödemeyi al/ }));
    await waitFor(() => expect(pays(srv)).toHaveLength(2), { timeout: 6000 });
    expect(print).toHaveBeenCalledOnce();
    expect(held).toEqual([6000, 6000]);
    expect(screen.queryByText(/kaydedilmedi/)).not.toBeInTheDocument();
    await waitFor(() => expect([...srv.tickets.values()].map(t => t.status)).toEqual(['PAID', 'PAID']));
    expect(await createPosDb(factory).get('meta', `paymentPrintReview:${terminal.id}`)).toEqual([]);
  }, 15_000);

  it('fiş basıldıktan sonra öteki hesap değiştiyse ikisi de yazılmaz; yazı toplamı ve iki hesabı söyler', async () => {
    const srv = otherTable(), factory = new IDBFactory();
    renderPos(srv, { signedIn: true, factory });
    const cash = await toCash(await openTogether(srv));
    printing(() => { vi.spyOn(OfflineRuntime.prototype, 'togetherNow').mockReturnValue({ reason: 'PAYMENT' }); }, factory);
    await userEvent.click(within(cash).getByRole('button', { name: /^Ödemeyi al/ }));
    expect(await screen.findByText(/^₺120,00 \(.+ \+ Masa 3 · #12\) ödeme bu kasaya kaydedilmedi/)).toBeInTheDocument();
    expect(await createPosDb(factory).get<unknown[]>('meta', `paymentPrintReview:${terminal.id}`)).toHaveLength(2);
  });

  it('ödeme ekranı alınan nakdi bütün, öteki hesabı adıyla gösterir', async () => {
    const srv = otherTable();
    renderPos(srv, { signedIn: true });
    const cash = await toCash(await openTogether(srv));
    await userEvent.type(within(cash).getByLabelText('Alınan nakit'), '200');
    await userEvent.click(within(cash).getByRole('button', { name: /^Ödemeyi al/ }));
    const paid = await screen.findByRole('dialog', { name: 'Ödeme alındı' });
    expect(paid).toHaveTextContent(/\+ Masa 3 · #12 · ₺60,00/);
    expect(paid).toHaveTextContent(/Alınan ₺200,00/);
    expect(within(paid).getByLabelText('Verilecek para üstü')).toHaveTextContent('₺80,00');
  });

  it('sadakat müşterili hesapta müşteriye kapalı nakit yöntemi çıkmaz', async () => {
    const srv = otherTable({ customerLabel: 'Zeynep K.' }, { customerLabel: 'Zeynep K.' });
    srv.menu = { ...pkg, paymentMethods: pkg.paymentMethods.map(m => m.id === CASH ? { ...m, loyaltyAllowed: false } : m) };
    renderPos(srv, { signedIn: true });
    const dialog = await openTogether(srv);
    await userEvent.click(await within(dialog).findByRole('button', { name: /Masa 3 · #12.*₺60,00/ }));
    expect(within(dialog).getByText('Sadakat müşterili adisyonda bu yöntem kullanılamaz.')).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: /^Nakit/ })).not.toBeInTheDocument();
  });

  it('üyesi girilmesi gereken paket ürünü olan hesap seçilemez', async () => {
    const srv = otherTable();
    srv.menu = { ...pkg, items: pkg.items.map((i, n) => n ? i : { ...i, isPackage: true }) };
    renderPos(srv, { signedIn: true });
    expect(await within(await openTogether(srv)).findByRole('button', { name: /Önce hesabı açıp eksik bilgiyi girin/ })).toBeDisabled();
  });

  it('hesap kendiliğinden kapanmıyorsa öteki hesap, para üstü ve fiş uyarısı tek bildirimde kalır', async () => {
    const srv = otherTable({}, {}, { autoClose: false }), factory = new IDBFactory();
    renderPos(srv, { signedIn: true, factory });
    const cash = await toCash(await openTogether(srv));
    vi.spyOn(localPrint, 'printLocally').mockImplementation(async (_op, _ticket, _staff, _payment, o) => {
      await o?.beforePayment?.();
      return { marks: [], error: null, kitchen: [], jobs: 1, unsure: true } as never;
    });
    await userEvent.type(within(cash).getByLabelText('Alınan nakit'), '200');
    await userEvent.click(within(cash).getByRole('button', { name: /^Ödemeyi al/ }));
    expect(await screen.findByText(/Masa 3 · #12: ₺60,00 nakit de alındı\. Para üstü ₺80,00 Mutfak fişinin sonucu belirsiz/)).toBeInTheDocument();
  });

  it.each([[10_000, false], [5_000, true]])('nakit sınırı %i: hesap başına bakılır, iki hesabın toplamına değil', async (limit, warns) => {
    const srv = otherTable({}, {}, { ops: { cashLimit: { mode: 'WARN', limit } } });
    renderPos(srv, { signedIn: true });
    const cash = await toCash(await openTogether(srv));
    expect(!!within(cash).queryByText(/Sınır ₺/)).toBe(warns);
  });

  it('öteki hesapta kuyrukta bekleyen nakit de sınıra sayılır', async () => {
    const srv = otherTable({ total: 8000, remaining: 8000, lines: [{ id: 'l-1', menuItemId: pkg.items[0].id, name: 'Çay', quantity: 4, unitPrice: 2000, total: 8000, note: null, taxRateBp: 1000, sent: true }] as unknown as Ticket['lines'] }, {}, { ops: { cashLimit: { mode: 'WARN', limit: 7_000 } } });
    const list = vi.spyOn(Outbox.prototype, 'forTicket');
    renderPos(srv, { signedIn: true });
    const dialog = await openTogether(srv);
    const box = list.mock.contexts.at(-1) as Outbox;
    await userEvent.click(within(dialog).getByRole('button', { name: /^(Vazgeç|Kapat)/ }));
    await act(() => box.add({ opId: 'op-once', terminalId: terminal.id, ticketId: 'tk-masa3', kind: 'COMMAND', cmd: { type: 'PAY', paymentMethodId: CASH, mode: 'AMOUNT', amount: 2000, tendered: 2000, expectedRemaining: 8000 },
      membershipId: 'm-ayse', staffName: 'Ayşe Yılmaz', createdAt: new Date().toISOString(), offline: true }));
    await userEvent.click(screen.getByRole('button', { name: 'Böl' }));
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Kaç kişiye bölünsün?' })).getByRole('button', { name: 'Başka hesapla' }));
    const cash = await toCash(await screen.findByRole('dialog', { name: 'İki hesabı birlikte al' }));
    expect(within(cash).getByText(/Sınır ₺/)).toBeInTheDocument();
  });

  it('ekrandaki hesap sunucuda reddedilirse öteki hesabın alındığı ve para üstü yine söylenir', async () => {
    const srv = otherTable();
    renderPos(srv, { signedIn: true });
    const cash = await toCash(await openTogether(srv));
    const submit = OfflineRuntime.prototype.submit;
    vi.spyOn(OfflineRuntime.prototype, 'submit').mockImplementation(async function (this: OfflineRuntime, ...args) {
      const { stored } = await submit.apply(this, args);
      const outcome = Promise.reject(new ApiError(409, 'Adisyon kapanmış.', 'TICKET_CLOSED'));
      outcome.catch(() => undefined);
      return { stored, outcome };
    });
    await userEvent.type(within(cash).getByLabelText('Alınan nakit'), '200');
    await userEvent.click(within(cash).getByRole('button', { name: /^Ödemeyi al/ }));
    expect(await screen.findByText(/Masa 3 · #12: ₺60,00 nakit de alındı\. Para üstü ₺80,00/)).toBeInTheDocument();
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
