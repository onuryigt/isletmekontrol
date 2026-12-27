import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it, vi } from 'vitest';
import type { Ticket } from '../../lib/pos';
import { createPosDb } from './offline/idb';
import { Snapshots } from './offline/snapshots';
import { readOpenTickets } from './openTickets';

const page: Ticket[] = Array.from({ length: 100 }, (_, i): Ticket => ({
  id: String(i), number: i + 1, status: 'OPEN', version: 1, lines: [], payments: [],
  orderType: 'DINE_IN', openedAt: '2026-01-01T12:00:00Z', openedByName: 'Deneme',
  closedAt: null, closedByName: null, terminalName: null, businessDate: null, total: 0,
  taxTotal: 0, paidTotal: 0, changeGiven: 0, itemCount: 0, customerLabel: null, hasSale: false,
}));

describe('kesinti kopyası', () => {
  it('tam yüz hesap varsa son hesap yeniden doğrulanır ve iki kez eklenmez', async () => {
    const listTickets = vi.fn().mockResolvedValueOnce(page).mockResolvedValueOnce([page[99]]);
    expect(await readOpenTickets({ listTickets }, () => true)).toEqual(page);
    expect(listTickets).toHaveBeenLastCalledWith('OPEN', { q: '', sort: 'NEWEST', skip: 99 });
  });

  it('ikinci sayfada ağ hatası olursa ilk yüzü tam liste saymaz', async () => {
    const listTickets = vi.fn().mockResolvedValueOnce(page).mockRejectedValueOnce(new TypeError('kesildi'));
    await expect(readOpenTickets({ listTickets }, () => true)).rejects.toThrow('kesildi');
  });

  it('ekran kapanırsa başka sayfa istemez ve geç gelen yanıtı bırakır', async () => {
    let active = true;
    const listTickets = vi.fn(async () => { active = false; return page; });
    expect(await readOpenTickets({ listTickets }, () => active)).toBeNull();
    expect(listTickets).toHaveBeenCalledTimes(1);
  });

  it('sunucu aynı sayfayı tekrarlıyorsa sonsuz döngüye girmez', async () => {
    const listTickets = vi.fn().mockResolvedValue(page);
    expect(await readOpenTickets({ listTickets }, () => true)).toBeNull();
    expect(listTickets).toHaveBeenCalledTimes(4);
  });

  it('çekmece yalnız ilk yüzü yükleyince 101. hesabı silmez, devirden sonra geri getirmez', async () => {
    const db = new IDBFactory();
    const snapshots = new Snapshots(createPosDb(db));
    const last = { ...page[0], id: 'last' };
    await snapshots.saveOpenTickets([...page, last]);
    const before = await snapshots.openVersions();
    await snapshots.saveOpenTickets(page, undefined, before, false);
    expect(await new Snapshots(createPosDb(db)).ticket(last.id)).toEqual(last);
    await snapshots.removeTicket(last.id);
    await snapshots.saveOpenTickets([...page, last], undefined, before);
    expect(await snapshots.ticket(last.id)).toBeNull();
  });
});

it.each([1, 8])('iki sayfa arasında ilk %i hesap kapanırsa ödenmiş olanları bırakır ve sonraki hesabı atlamaz', async count => {
  const list = [...page, ...page.map(t => ({ ...t, id: 'b-' + t.id }))];
  let first = true;
  const listTickets = vi.fn(async (_view: string, options?: { skip: number }) => {
    const start = options?.skip ?? 0;
    const result = list.slice(start, start + 100);
    if (first) {
      first = false;
      list.splice(0, count);
    }
    return result;
  });
  const result = await readOpenTickets({ listTickets }, () => true);
  expect(result?.map(t => t.id)).toEqual(list.map(t => t.id));
});

it('sınırdaki hesabın tutarı değiştiyse güncel sürümle baştan okur', async () => {
  const revised = { ...page[99], version: 2, total: 1500 };
  const updated = [...page.slice(0, 99), revised];
  const listTickets = vi.fn().mockResolvedValueOnce(page).mockResolvedValueOnce([revised])
    .mockResolvedValueOnce(updated).mockResolvedValueOnce([revised]);
  expect(await readOpenTickets({ listTickets }, () => true)).toEqual(updated);
});

it('iki denemede de sayfa kayarsa eksik listeyi geçerli kabul etmez', async () => {
  const listTickets = vi.fn().mockResolvedValueOnce(page).mockResolvedValueOnce([])
    .mockResolvedValueOnce(page).mockResolvedValueOnce([]);
  expect(await readOpenTickets({ listTickets }, () => true)).toBeNull();
  expect(listTickets).toHaveBeenCalledTimes(4);
});

it.each([['ali', true], ['ayşe', false]] as const)(
  'geciken liste diğer sekmenin güncel tutarını geri almaz ve devirden sonra yalnız yetkiliye gösterir (%s)',
  async (ownerMembershipId, visible) => {
    const db = new IDBFactory();
    const reader = new Snapshots(createPosDb(db));
    const writer = new Snapshots(createPosDb(db));
    const old = { ...page[0], total: 9000, ownerMembershipId: 'ali' };
    const latest = { ...old, version: 2, total: 27000, ownerMembershipId };
    await reader.saveTicket(old);
    const before = await reader.openVersions();
    await writer.saveTicket(latest);
    const accepted = await reader.saveOpenTickets([old], 'ali', before);
    expect(await reader.ticket(old.id)).toEqual(latest);
    expect(accepted).toEqual(visible ? [latest] : []);
  },
);

it('sipariş geldikçe ilk sayfa kayarsa eski masaları atlamadan ve tekrarsız okur', async () => {
  const ticket = (n: number): Ticket => ({
    ...page[0], id: String(n).padStart(4, '0'), openedAt: new Date(Math.floor(n / 2) * 1000).toISOString(),
  });
  const list = Array.from({ length: 205 }, (_, i) => ticket(i));
  const ordered = (oldest: boolean) => [...list].sort((a, b) =>
    (oldest ? 1 : -1) * (Date.parse(a.openedAt) - Date.parse(b.openedAt)) || a.id.localeCompare(b.id));
  const listTickets = vi.fn(async (_view: string, options?: { skip: number; sort: string }) => {
    const offset = options?.skip ?? 0;
    const result = ordered(options?.sort === 'OLDEST').slice(offset, offset + 100);
    list.push(ticket(list.length));
    return result;
  });
  const result = await readOpenTickets({ listTickets }, () => true);
  list.pop(); // Son yanıt hazırlandıktan sonra gelen kayıt bu okumaya dahil değil.
  expect(result?.length).toBe(list.length);
  expect(result?.map(row => row.id)).toEqual(ordered(false).map(row => row.id));
  expect(listTickets.mock.calls.length).toBeLessThanOrEqual(5);
});

it('eski hesaptan başlayan ikinci denemede bir masa kapanırsa eksik kopyayı yazdırmaz', async () => {
  const listTickets = vi.fn()
    .mockResolvedValueOnce(page)
    .mockResolvedValueOnce([page[98], page[99]])
    .mockResolvedValueOnce([...page].reverse())
    .mockResolvedValueOnce([]);
  expect(await readOpenTickets({ listTickets }, () => true)).toBeNull();
  expect(listTickets).toHaveBeenNthCalledWith(3, 'OPEN', { q: '', sort: 'OLDEST', skip: 0 });
  expect(listTickets).toHaveBeenNthCalledWith(4, 'OPEN', { q: '', sort: 'OLDEST', skip: 99 });
  expect(listTickets).toHaveBeenCalledTimes(4);
});
