import { ApiError } from '../../api/client';
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { SalePackage } from '../../lib/pos';
import { readCachedPackage, writeCachedPackage } from '../../lib/posTerminal';
import { useSalePackage } from './hooks';

function menu(version: string, terminal = 'kasa') {
  return { version, terminal: { id: terminal }, categories: [],
    items: [{ id: 'tea', name: 'Çay', price: version === 'old' ? 1000 : 2000, ...(version !== 'old' && { allergens: ['MILK'], calories: 0 }) }] } as unknown as SalePackage;
}
afterEach(() => writeCachedPackage(null));

it('geç gelen ilk yanıt yeni fiyatı ve alerjenleri kasadan ve çevrimdışı kopyadan silmez', async () => {
  let complete!: (value: SalePackage) => void;
  const pending = new Promise<SalePackage>(resolve => { complete = resolve; });
  const load = vi.fn().mockReturnValueOnce(pending).mockResolvedValue(menu('new'));
  const screen = renderHook(() => useSalePackage(load, 'kasa', vi.fn()));
  await act(() => screen.result.current.refresh());
  await act(async () => { complete(menu('old')); });
  expect(screen.result.current.pkg?.items[0]).toMatchObject({ price: 2000, allergens: ['MILK'], calories: 0 });
  expect(readCachedPackage('kasa')?.version).toBe('new');
  screen.unmount();
  const offline = renderHook(() => useSalePackage(async () => { throw new TypeError('offline'); }, 'kasa', vi.fn()));
  await waitFor(() => expect(offline.result.current.error).toBeTruthy());
  expect(offline.result.current.pkg?.items[0]).toMatchObject({ price: 2000, allergens: ['MILK'], calories: 0 });
});

it('terminal değişince öncekine ait ürünler ekranda kalmaz ve eşit sürüm yeni kasayı engellemez', async () => {
  writeCachedPackage(menu('same', 'a'));
  const { result, rerender } = renderHook((id: string) => useSalePackage(async () => menu('same', id), id, vi.fn()), { initialProps: 'a' });
  expect(result.current.pkg?.terminal.id).toBe('a');
  rerender('b');
  expect(result.current.pkg?.terminal.id).not.toBe('a');
  await waitFor(() => expect(result.current.pkg?.terminal.id).toBe('b'));
  expect(readCachedPackage('b')?.version).toBe('same');
});

it('farklı terminalden dönen menüyü satışa ve çevrimdışı kopyaya almaz', async () => {
  const onError = vi.fn();
  const { result } = renderHook(() => useSalePackage(async () => menu('new', 'b'), 'a', onError));
  await waitFor(() => expect(onError).toHaveBeenCalledTimes(1));
  expect(result.current.pkg).toBeNull();
  expect(readCachedPackage()).toBeNull();
});

it('geç gelen eski hata güncel menüyü hata durumuna düşürmez', async () => {
  let reject!: (error: Error) => void;
  const stale = new Promise<SalePackage>((_, fail) => { reject = fail; });
  const load = vi.fn().mockReturnValueOnce(stale).mockResolvedValue(menu('new'));
  const onError = vi.fn();
  const { result } = renderHook(() => useSalePackage(load, 'kasa', onError));
  await act(() => result.current.refresh());
  await act(async () => { reject(new TypeError('offline')); });
  expect(result.current.error).toBeNull();
  expect(result.current.pkg?.version).toBe('new');
  expect(onError).not.toHaveBeenCalled();
});

it('geç gelen oturum sonlandırma yanıtını güvenlik denetimine iletir', async () => {
  let reject!: (error: Error) => void;
  const stale = new Promise<SalePackage>((_, fail) => { reject = fail; });
  const load = vi.fn().mockReturnValueOnce(stale).mockResolvedValue(menu('new'));
  const onError = vi.fn();
  const { result } = renderHook(() => useSalePackage(load, 'kasa', onError));
  await act(() => result.current.refresh());
  const error = new ApiError(401, 'Oturum kapandı', 'POS_SESSION_REQUIRED');
  await act(async () => { reject(error); });
  expect(onError).toHaveBeenCalledWith(error);
});
