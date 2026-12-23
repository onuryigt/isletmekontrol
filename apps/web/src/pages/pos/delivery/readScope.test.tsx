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
