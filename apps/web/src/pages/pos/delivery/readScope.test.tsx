import { act, renderHook, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { useRead } from './shared';
import type { Client } from './types';

const client = (get: () => Promise<unknown>) => ({ get: vi.fn(get), post: vi.fn() }) as Client;

it('şube değişince eski şubenin nakdi yeni yanıtı beklerken ve okuma hatasında gizlenir', async () => {
  const first = client(async () => 15050);
  const next = client(async () => { throw new Error('Kesinti'); });
  const view = renderHook((api: Client) => useRead<number>(api, '/orders'), { initialProps: first });
  await waitFor(() => expect(view.result.current.data).toBe(15050));
  view.rerender(next);
  expect(view.result.current.data).toBeUndefined();
  await waitFor(() => expect(view.result.current.error).toBeTruthy());
  expect(view.result.current.data).toBeUndefined();
});

it('önceki hesabın geç tamamlanan işlemi yeni hesabın listesini yenileyemez', async () => {
  const first = client(async () => 'ilk');
  const second = client(async () => 'ikinci');
  const view = renderHook((api: Client) => useRead<string>(api, '/orders'), { initialProps: first });
  await waitFor(() => expect(view.result.current.data).toBe('ilk'));
  const old = view.result.current;
  view.rerender(second);
  await waitFor(() => expect(view.result.current.data).toBe('ikinci'));
  await act(async () => { await old.refresh(); });
  expect(view.result.current.data).toBe('ikinci');
  expect(first.get).toHaveBeenCalledTimes(1);
});

it('eski süzgecin geç kalan yenilemesi yeni dönemin raporunu geçersiz kılamaz', async () => {
  const api = { get: vi.fn(async (path: string) => path), post: vi.fn() } as unknown as Client;
  const view = renderHook((path: string) => useRead<string>(api, path), { initialProps: '/report?day=1' });
  await waitFor(() => expect(view.result.current.data).toBe('/report?day=1'));
  const old = view.result.current;
  view.rerender('/report?day=2');
  await waitFor(() => expect(view.result.current.data).toBe('/report?day=2'));
  await act(async () => { await old.refresh(); });
  expect(view.result.current.data).toBe('/report?day=2');
  expect(api.get).toHaveBeenCalledTimes(2);
});

it('geç gelen eski yanıt veya hata yeni okunan listenin yerine geçmez', async () => {
  const slow: { resolve: (v: string) => void; reject: (e: Error) => void }[] = [];
  const api = client(() => new Promise((resolve, reject) => { slow.push({ resolve, reject }); }));
  const view = renderHook(() => useRead<string>(api, '/orders'));
  await waitFor(() => expect(slow).toHaveLength(1));
  let last!: Promise<string | undefined>;
  act(() => { void view.result.current.readLatest(); last = view.result.current.readLatest(); });
  await act(async () => { slow[2].resolve('yeni'); await last; });
  expect(view.result.current.data).toBe('yeni');
  await act(async () => { slow[0].resolve('eski'); slow[1].reject(new Error('Kesinti')); });
  expect(view.result.current.data).toBe('yeni');
  expect(view.result.current.error).toBe('');
});

it('eski kapsamın süren okuması ve hatası yeni kapsama yazmaz, eski hata kalmaz', async () => {
  let reject!: (e: Error) => void;
  const first = client(() => new Promise((_, no) => { reject = no; }));
  const second = client(() => new Promise(() => {}));
  const view = renderHook((api: Client) => useRead<string>(api, '/orders'), { initialProps: first });
  await waitFor(() => expect(first.get).toHaveBeenCalled());
  const old = view.result.current;
  act(() => old.setError('Eski uyarı'));
  expect(view.result.current.error).toBe('Eski uyarı');
  view.rerender(second);
  expect(view.result.current.error).toBe('');
  await act(async () => { old.setError('Geç uyarı'); reject(new Error('Kesinti')); });
  expect(view.result.current.error).toBe('');
});

it('10 saniyelik yenileme süren okumayı düşürmez, yanıt gelince yeniden başlar', async () => {
  vi.useFakeTimers();
  try {
    const slow: ((v: string) => void)[] = [];
    const api = client(() => new Promise(resolve => { slow.push(resolve as (v: string) => void); }));
    const view = renderHook(() => useRead<string>(api, '/orders', 10000));
    await act(async () => { slow[0]('ilk'); });
    await act(async () => { vi.advanceTimersByTime(9000); });
    let last!: Promise<string | undefined>;
    act(() => { last = view.result.current.readLatest(); });
    await act(async () => { vi.advanceTimersByTime(2000); });
    expect(api.get).toHaveBeenCalledTimes(2);
    await act(async () => { slow[1]('onay'); });
    expect(await last).toBe('onay');
    await act(async () => { vi.advanceTimersByTime(10000); });
    expect(api.get).toHaveBeenCalledTimes(3);
  } finally { vi.useRealTimers(); }
});

it('hiç yanıt gelmeyen okuma yenilemeyi sonsuza kadar durdurmaz', async () => {
  vi.useFakeTimers();
  try {
    const slow: ((v: string) => void)[] = [];
    const api = client(() => new Promise(resolve => { slow.push(resolve as (v: string) => void); }));
    const view = renderHook(() => useRead<string>(api, '/orders', 10000));
    await act(async () => { vi.advanceTimersByTime(20000); });
    expect(api.get).toHaveBeenCalledTimes(1);
    await act(async () => { vi.advanceTimersByTime(10000); });
    expect(api.get).toHaveBeenCalledTimes(2);
    await act(async () => { slow[1]('yeni'); });
    expect(view.result.current.data).toBe('yeni');
  } finally { vi.useRealTimers(); }
});

it('araya giren yenileme süren okumanın yerine kendi yanıtını verir', async () => {
  const slow: { resolve: (v: string) => void; reject: (e: Error) => void }[] = [];
  const api = client(() => new Promise((resolve, reject) => { slow.push({ resolve, reject }); }));
  const view = renderHook(() => useRead<string>(api, '/orders'));
  await waitFor(() => expect(slow).toHaveLength(1));
  let first!: Promise<string | undefined>;
  act(() => { first = view.result.current.readLatest(); void view.result.current.refresh(); });
  await act(async () => { slow[1].resolve('eski'); slow[2].resolve('yeni'); });
  expect(await first).toBe('yeni');
  // Ekran kapanınca süren okuma asılı kalmaz ve sonuç vermez.
  let late!: Promise<string | undefined>;
  act(() => { late = view.result.current.readLatest(); });
  view.unmount();
  slow[3].resolve('geç');
  expect(await late).toBeUndefined();
});
