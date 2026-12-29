import { ApiError } from '../../api/client';
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useFloor, type LiveHub } from './floorHooks';
import type { PosApi } from './posApi';

const runtime = vi.hoisted(() => ({
  offline: false,
  terminalId: 'desk',
  snapshots: { cachedAccess: vi.fn(async () => 'own'), save: vi.fn(), load: vi.fn() },
}));
vi.mock('./offline/OfflineContext', () => ({ useOfflineOptional: () => ({ rt: runtime }) }));

const floor = { serverNow: '2026-12-22T21:00:00Z', settingsVersion: '1', areas: [], quickTickets: [] };
const live: LiveHub = { status: 'live', subscribe: () => () => {} };
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); runtime.offline = false; vi.clearAllMocks(); });

it('akış açıkken kapalı gün yenilenir ve gün açılınca ek yoklama biter', async () => {
  const get = vi.fn().mockResolvedValueOnce({ ...floor, dayClosed: true }).mockResolvedValue(floor);
  const api = { floor: get } as unknown as PosApi;
  const { result } = renderHook(() => useFloor(api, live, vi.fn()));
  await act(() => vi.advanceTimersByTimeAsync(0));
  await act(() => vi.advanceTimersByTimeAsync(44_999));
  expect(result.current.floor?.dayClosed).toBe(true);
  expect(get).toHaveBeenCalledTimes(1);
  await act(() => vi.advanceTimersByTimeAsync(1));
  expect(result.current.floor).toEqual(floor);
  await act(() => vi.advanceTimersByTimeAsync(90_000));
  expect(get).toHaveBeenCalledTimes(2);
});

it('eski günün çevrimdışı kaydından masa planını alır, kapanışı taşımaz', async () => {
  runtime.offline = true;
  runtime.snapshots.load.mockResolvedValueOnce({ ...floor, dayClosed: true });
  const api = { floor: vi.fn() } as unknown as PosApi;
  const { result } = renderHook(() => useFloor(api, live, vi.fn()));
  await act(() => vi.advanceTimersByTimeAsync(0));
  expect(result.current.floor).toEqual(floor);
  expect(result.current.floor?.dayClosed).toBeUndefined();
  expect(api.floor).not.toHaveBeenCalled();
});

it('kapalı gün için canlı akış kesildiğinde ikinci yoklama kurmaz, ekran kapanınca durur', async () => {
  const get = vi.fn().mockResolvedValue({ ...floor, dayClosed: true });
  const api = { floor: get } as unknown as PosApi;
  const polling: LiveHub = { ...live, status: 'polling' };
  const { unmount } = renderHook(() => useFloor(api, polling, vi.fn()));
  await act(() => vi.advanceTimersByTimeAsync(0));
  await act(() => vi.advanceTimersByTimeAsync(45_000));
  expect(get).toHaveBeenCalledTimes(10);
  unmount();
  await act(() => vi.advanceTimersByTimeAsync(45_000));
  expect(get).toHaveBeenCalledTimes(10);
});

it('tek ağ hatası canlı kapanışı silmez ve sonraki yoklama yeni günü açar', async () => {
  runtime.snapshots.load.mockResolvedValueOnce(floor);
  const get = vi.fn().mockResolvedValueOnce({ ...floor, dayClosed: true })
    .mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValue(floor);
  const api = { floor: get } as unknown as PosApi;
  const { result } = renderHook(() => useFloor(api, live, vi.fn()));
  await act(() => vi.advanceTimersByTimeAsync(0));
  await act(() => vi.advanceTimersByTimeAsync(45_000));
  expect(result.current.floor?.dayClosed).toBe(true);
  await act(() => vi.advanceTimersByTimeAsync(45_000));
  expect(get).toHaveBeenCalledTimes(3);
  expect(result.current.floor).toEqual(floor);
  await act(() => vi.advanceTimersByTimeAsync(45_000));
  expect(get).toHaveBeenCalledTimes(3);
});

it('iş günü değişirken çevrimdışı kalırsa son kapanış kesin sayılmaz, ilk taze yanıtta uyarı kalkar', async () => {
  const get = vi.fn().mockResolvedValueOnce({ ...floor, dayClosed: true }).mockResolvedValueOnce(floor);
  const api = { floor: get } as unknown as PosApi;
  runtime.snapshots.load.mockResolvedValue({ ...floor, dayClosed: true });
  const { result } = renderHook(() => useFloor(api, live, vi.fn()));
  await act(() => vi.advanceTimersByTimeAsync(0));
  expect(result.current.dayStatusStale).toBe(false);
  runtime.offline = true;
  await act(() => vi.advanceTimersByTimeAsync(90_000));
  expect(result.current.floor?.dayClosed).toBe(true);
  expect(result.current.dayStatusStale).toBe(true);
  expect(get).toHaveBeenCalledTimes(1);
  runtime.offline = false;
  await act(() => vi.advanceTimersByTimeAsync(45_000));
  expect(result.current.floor).toEqual(floor);
  expect(result.current.dayStatusStale).toBe(false);
  expect(get).toHaveBeenCalledTimes(2);
});

it.each(['birinci', 'ikinci', 'eski'])('kesintide kayıt kişiye göre gösterilir (%s)', async person => {
  const ticket = { id: 't', waiterMembershipId: 'birinci', customerName: 'Örnek', customerLabel: 'Özel', total: 12000, itemCount: 1 };
  const full = { ...floor, areas: [{ tables: [{ tickets: [ticket] }] }], quickTickets: [{ ...ticket, id: 'q' }] };
  const api = { floor: vi.fn().mockResolvedValue(full) } as unknown as PosApi;
  const first = renderHook(() => useFloor(api, live, vi.fn(), true, 'birinci'));
  await act(() => vi.advanceTimersByTimeAsync(0));
  first.unmount();
  runtime.offline = true;
  runtime.snapshots.load.mockResolvedValueOnce(person === 'eski' ? full : runtime.snapshots.save.mock.calls[0][1]);
  const next = renderHook(() => useFloor(api, live, vi.fn(), true, person));
  await act(() => vi.advanceTimersByTimeAsync(0));
  const view = next.result.current.floor!;
  if (person === 'birinci') {
    expect(view.areas[0].tables[0].tickets[0]).toMatchObject(ticket);
    expect(view.quickTickets).toHaveLength(1);
  } else {
    expect(view.areas[0].tables[0].tickets[0]).toMatchObject({ id: 't', hidden: true, total: 0, itemCount: 0, customerName: null, customerLabel: null });
    expect(view.quickTickets).toHaveLength(0);
  }
  next.unmount();
});

it.each(['all', 'own'])('kesintide görevli değişince kendi ve ortak hesabını açar (%s)', async access => {
  runtime.offline = true;
  runtime.snapshots.cachedAccess.mockResolvedValueOnce(access);
  const rows = ['ali', 'ayse', null].map((ownerMembershipId, i) => ({
    id: String(i), ownerMembershipId, waiterMembershipId: null, total: 2400, customerName: 'Konuk',
  }));
  runtime.snapshots.load.mockResolvedValueOnce({ ...floor, cachedFor: 'ayse',
    areas: [{ tables: [{ tickets: rows }] }], quickTickets: rows });
  const api = { floor: vi.fn() } as unknown as PosApi;
  const { result } = renderHook(() => useFloor(api, live, vi.fn(), true, 'ali'));
  await act(() => vi.advanceTimersByTimeAsync(0));
  const view = result.current.floor!;
  expect(view.areas[0].tables[0].tickets.map(t => t.total)).toEqual([2400, access === 'all' ? 2400 : 0, 2400]);
  expect(view.quickTickets.map(t => t.id)).toEqual(access === 'all' ? ['0', '1', '2'] : ['0', '2']);
});

it.each(['own', 'expired', 'denied'])('açık kalan salonda kesinti izni daralınca son canlı hesapları yeniden süzer (%s)', async access => {
  const rows = ['ali', 'ayse'].map(ownerMembershipId => ({
    id: ownerMembershipId, ownerMembershipId, customerName: 'Konuk', total: 2400, itemCount: 1,
  }));
  const full = { ...floor, dayClosed: true, areas: [{ tables: [{ tickets: rows }] }], quickTickets: rows };
  const get = vi.fn().mockResolvedValue(full);
  const api = { floor: get } as unknown as PosApi;
  const { result } = renderHook(() => useFloor(api, live, vi.fn(), true, 'ali'));
  await act(() => vi.advanceTimersByTimeAsync(0));
  expect(result.current.floor?.quickTickets).toHaveLength(2);
  runtime.snapshots.load.mockResolvedValue(access === 'denied' ? null : { ...full, dayClosed: false });
  runtime.snapshots.cachedAccess.mockResolvedValueOnce(access);
  runtime.offline = true;
  await act(async () => { await result.current.refresh(); });
  const view = result.current.floor!;
  expect(view.quickTickets.map(t => t.id)).toEqual(access === 'denied' ? [] : ['ali']);
  expect(view.areas[0].tables[0].tickets[1]).toMatchObject({ hidden: true, customerName: null, total: 0, itemCount: 0 });
  expect(view.dayClosed).toBe(true);
  expect(result.current.cached).toBe(true);
  runtime.offline = false;
  await act(async () => { await result.current.refresh(); });
  expect(result.current.floor?.quickTickets).toHaveLength(2);
  expect(result.current.cached).toBeFalsy();
});

it('kesintide diskten açılan plan sonraki yoklamada kapanan hesabı düşürür', async () => {
  runtime.offline = true;
  const quickTickets = [{ id: 'ortak', ownerMembershipId: null, total: 1000 }];
  runtime.snapshots.load.mockResolvedValueOnce({ ...floor, quickTickets }).mockResolvedValueOnce(floor);
  const api = { floor: vi.fn() } as unknown as PosApi;
  const { result } = renderHook(() => useFloor(api, live, vi.fn(), true, 'ali'));
  await act(() => vi.advanceTimersByTimeAsync(0));
  expect(result.current.floor?.quickTickets).toHaveLength(1);
  await act(async () => { await result.current.refresh(); });
  expect(result.current.floor?.quickTickets).toHaveLength(0);
});

it('erişim reddinden sonra bağlantı kopsa da aynı görevliye eski plan dönmez', async () => {
  const get = vi.fn().mockResolvedValueOnce(floor)
    .mockRejectedValueOnce(new ApiError(403, 'Yetki yok', 'POS_NOT_ALLOWED'))
    .mockRejectedValueOnce(new TypeError('Çevrimdışı')).mockResolvedValue(floor);
  runtime.snapshots.load.mockResolvedValue(floor);
  const api = { floor: get } as unknown as PosApi;
  const { result } = renderHook(() => useFloor(api, live, vi.fn(), true, 'ali'));
  await act(() => vi.advanceTimersByTimeAsync(0));
  expect(result.current.floor).toEqual(floor);
  await act(async () => { await result.current.refresh(); });
  expect(result.current.floor).toBeNull();
  await act(async () => { await result.current.refresh(); });
  expect(result.current.floor).toBeNull();
  expect(runtime.snapshots.load).not.toHaveBeenCalled();
  await act(async () => { await result.current.refresh(); });
  expect(result.current.floor).toEqual(floor);
});

it.each(['disk', 'bellek'])('kesinti yeni bölüm ayarından önceki geniş planı geri getirmez (%s)', async source => {
  const before = { ...floor, startAreaId: 'salon', areas: [{ id: 'salon', tables: [] }, { id: 'teras', tables: [] }] };
  runtime.offline = source === 'disk';
  runtime.snapshots.load.mockResolvedValue(before);
  const get = vi.fn().mockResolvedValue(before);
  const api = { floor: get } as unknown as PosApi;
  const { result, rerender } = renderHook(({ ids }) => useFloor(api, live, vi.fn(), true, 'ali',
    { areaIds: ids, startAreaId: 'teras', version: '2' }), { initialProps: { ids: ['teras'] } });
  await act(() => vi.advanceTimersByTimeAsync(0));
  if (source === 'bellek') {
    runtime.offline = true;
    rerender({ ids: ['teras'] });
  }
  expect(result.current.floor?.areas.map(a => a.id)).toEqual(['teras']);
  expect(result.current.floor?.startAreaId).toBe('teras');
  rerender({ ids: ['bahce'] });
  expect(result.current.floor?.areas).toEqual([]);
  expect(before.areas).toHaveLength(2);
  runtime.offline = false;
  rerender({ ids: ['bahce'] });
  expect(result.current.floor?.areas).toEqual([]);
  get.mockResolvedValueOnce({ ...floor, settingsVersion: '2', areas: [{ id: 'bahce', tables: [] }] });
  await act(async () => { await result.current.refresh(); });
  expect(result.current.floor?.areas.map(a => a.id)).toEqual(['bahce']);
});

it('aynı ayardaki son plan tüm seçimler arşivlendiğinde sunucunun döndürdüğü bölümleri korur', async () => {
  runtime.offline = true;
  const current = { ...floor, areas: [{ id: 'salon', tables: [] }] };
  runtime.snapshots.load.mockResolvedValueOnce(current);
  const api = { floor: vi.fn() } as unknown as PosApi;
  const { result } = renderHook(() => useFloor(api, live, vi.fn(), true, 'ali',
    { areaIds: ['arsiv'], startAreaId: '', version: '1' }));
  await act(() => vi.advanceTimersByTimeAsync(0));
  expect(result.current.floor?.areas).toEqual(current.areas);
});

it.each(['kesintide', 'bağlantı dönünce'])('kesintiden önce istenen plan %s gelirse yeni bölüm seçimini genişletmez', async when => {
  const before = { ...floor, areas: [{ id: 'salon', tables: [] }, { id: 'teras', tables: [] }] };
  runtime.snapshots.load.mockResolvedValueOnce(before);
  let finish!: () => void;
  const delayed = new Promise(resolve => { finish = () => resolve(before); });
  const get = vi.fn().mockResolvedValueOnce(before).mockReturnValueOnce(delayed);
  const api = { floor: get } as unknown as PosApi;
  const { result, rerender } = renderHook(() => useFloor(api, live, vi.fn(), true, 'ali',
    { areaIds: ['teras'], startAreaId: 'teras', version: '2' }));
  await act(() => vi.advanceTimersByTimeAsync(0));
  act(() => { void result.current.refresh(); });
  runtime.offline = true;
  rerender();
  expect(result.current.floor?.areas.map(a => a.id)).toEqual(['teras']);
  if (when === 'kesintide') await act(async () => finish());
  runtime.offline = false;
  rerender();
  if (when === 'bağlantı dönünce') await act(async () => finish());
  expect(result.current.floor?.areas.map(a => a.id)).toEqual(['teras']);
  expect(runtime.snapshots.save).toHaveBeenCalledTimes(1);
  expect(result.current.dayStatusStale).toBe(true);
  expect(result.current.cached).toBe(true);
  get.mockResolvedValueOnce({ ...before, settingsVersion: '2', areas: [before.areas[1]] });
  await act(async () => { await result.current.refresh(); });
  expect(result.current.floor?.areas.map(a => a.id)).toEqual(['teras']);
  expect(result.current.dayStatusStale).toBe(false);
  expect(result.current.cached).toBe(false);
});

it.each(['own', 'denied', 'all'])('kısa kesintiden sonra yeni plan gelene kadar kayıtlı yetki geçerlidir (%s)', async access => {
  const rows = ['ali', 'ayse'].map(ownerMembershipId => ({
    id: ownerMembershipId, ownerMembershipId, customerName: 'Konuk', total: 2400, itemCount: 1,
  }));
  const full = { ...floor, areas: [{ id: 'teras', tables: [{ tickets: rows }] }, { id: 'salon', tables: [] }], quickTickets: rows };
  const api = { floor: vi.fn().mockResolvedValue(full) } as unknown as PosApi;
  const { result, rerender } = renderHook(() => useFloor(api, live, vi.fn(), true, 'ali',
    { areaIds: ['teras'], startAreaId: 'teras', version: '2' }));
  await act(() => vi.advanceTimersByTimeAsync(0));
  expect(result.current.floor?.quickTickets).toHaveLength(2);
  runtime.snapshots.cachedAccess.mockResolvedValueOnce(access);
  runtime.offline = true;
  rerender();
  runtime.offline = false;
  rerender();
  await act(() => vi.advanceTimersByTimeAsync(0));
  expect(api.floor).toHaveBeenCalledTimes(1);
  expect(result.current.floor?.areas.map(a => a.id)).toEqual(['teras']);
  expect(result.current.floor?.quickTickets.map(t => t.id)).toEqual(access === 'all' ? ['ali', 'ayse'] : access === 'own' ? ['ali'] : []);
  if (access !== 'all') expect(result.current.floor?.areas[0].tables[0].tickets[1]).toMatchObject({ hidden: true, total: 0, customerName: null });
  expect(result.current.cached).toBe(true);
  await act(() => vi.advanceTimersByTimeAsync(120));
  expect(api.floor).toHaveBeenCalledTimes(2);
  expect(result.current.cached).toBe(false);
  expect(result.current.floor?.quickTickets).toHaveLength(2);
});

it('art arda kesintide önceki geniş izin sonradan dönse de en son kısıt kalır', async () => {
  const rows = ['ali', 'ayse'].map(ownerMembershipId => ({ id: ownerMembershipId, ownerMembershipId }));
  const api = { floor: vi.fn().mockResolvedValue({ ...floor, quickTickets: rows }) } as unknown as PosApi;
  const { result, rerender } = renderHook(() => useFloor(api, live, vi.fn(), true, 'ali'));
  await act(() => vi.advanceTimersByTimeAsync(0));
  let finish!: () => void;
  runtime.snapshots.cachedAccess.mockReturnValueOnce(new Promise<string>(resolve => { finish = () => resolve('all'); }))
    .mockResolvedValueOnce('own');
  runtime.offline = true;
  rerender();
  expect(result.current.floor?.quickTickets).toHaveLength(0);
  runtime.offline = false;
  rerender();
  runtime.offline = true;
  rerender();
  await act(() => vi.advanceTimersByTimeAsync(0));
  expect(result.current.floor?.quickTickets.map(t => t.id)).toEqual(['ali']);
  await act(async () => finish());
  expect(result.current.floor?.quickTickets.map(t => t.id)).toEqual(['ali']);
});
