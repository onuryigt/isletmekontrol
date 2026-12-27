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
  it('tam sayfa sonrasında boş sayfayı da doğrular', async () => {
    const listTickets = vi.fn().mockResolvedValueOnce(page).mockResolvedValueOnce([]);
    expect(await readOpenTickets({ listTickets }, () => true)).toEqual(page);
    expect(listTickets).toHaveBeenLastCalledWith('OPEN', { q: '', sort: 'NEWEST', skip: 100 });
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
