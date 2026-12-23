import { ApiError } from '../../api/client';
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { SalePackage } from '../../lib/pos';
import { confirmLegacyMenu, reviewLegacyMenu, POS_PACKAGE_KEY, readCachedPackage, writeCachedPackage } from '../../lib/posTerminal';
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

it('masa ve hızlı satış aynı sürümde bile birbirinin fiyatını kullanmaz', async () => {
  const quick = menu('same');
  const table = menu('same');
  quick.items[0].price = 1000;
  table.items[0].price = 2500;
  writeCachedPackage(quick, 'TAKEAWAY');
  writeCachedPackage(table, 'DINE_IN');
  expect(readCachedPackage('kasa', 'TAKEAWAY')?.items[0].price).toBe(1000);
  const offline = async () => { throw new TypeError('offline'); };
  const { result, rerender } = renderHook((channel: 'DINE_IN' | 'TAKEAWAY') =>
    useSalePackage(offline, 'kasa', vi.fn(), channel), { initialProps: 'DINE_IN' as 'DINE_IN' | 'TAKEAWAY' });
  await waitFor(() => expect(result.current.error).toBeTruthy());
  expect(result.current.pkg?.items[0].price).toBe(2500);
  rerender('TAKEAWAY');
  await waitFor(() => expect(result.current.pkg?.items[0].price).toBe(1000));
  rerender('DINE_IN');
  await waitFor(() => expect(result.current.pkg?.items[0].price).toBe(2500));
});

it('masa için çevrimdışı fiyat yoksa hızlı satış paketini sunmaz', async () => {
  writeCachedPackage(menu('quick'));
  const { result } = renderHook(() => useSalePackage(async () => { throw new TypeError('offline'); }, 'kasa', vi.fn(), 'DINE_IN'));
  await waitFor(() => expect(result.current.error).toBeTruthy());
  expect(result.current.pkg).toBeNull();
});

it('eski sürümden kalan belirsiz fiyatı hiçbir satış türüne atamaz', () => {
  localStorage.setItem(POS_PACKAGE_KEY, JSON.stringify(menu('old')));
  expect(readCachedPackage('kasa', 'DINE_IN')).toBeNull();
  expect(readCachedPackage('kasa', 'TAKEAWAY')).toBeNull();
  writeCachedPackage(menu('new'), 'DINE_IN');
  expect(localStorage.getItem(POS_PACKAGE_KEY)).toBeNull();
  expect(readCachedPackage('kasa', 'DINE_IN')?.version).toBe('new');
  expect(readCachedPackage('kasa', 'TAKEAWAY')).toBeNull();
});

it('masa yanıtı geç gelirse o sırada açılan hızlı satışa yazılmaz', async () => {
  let complete!: (pkg: SalePackage) => void;
  const pending = new Promise<SalePackage>(resolve => { complete = resolve; });
  const { result, rerender } = renderHook((channel: 'DINE_IN' | 'TAKEAWAY') =>
    useSalePackage(() => channel === 'DINE_IN' ? pending : Promise.resolve(menu('quick')), 'kasa', vi.fn(), channel),
    { initialProps: 'DINE_IN' as 'DINE_IN' | 'TAKEAWAY' });
  rerender('TAKEAWAY');
  await waitFor(() => expect(result.current.pkg?.version).toBe('quick'));
  await act(async () => { complete(menu('table')); });
  expect(result.current.pkg?.version).toBe('quick');
  expect(readCachedPackage('kasa', 'TAKEAWAY')?.version).toBe('quick');
  expect(readCachedPackage('kasa', 'DINE_IN')).toBeNull();
});

it('eski fiyatı yalnız aynı kasada ve onaylanan türde tutar, yeni fiyatla kaldırır', () => {
  const old = menu('old');
  localStorage.setItem(POS_PACKAGE_KEY, JSON.stringify(old));
  expect(reviewLegacyMenu('başka', 'TAKEAWAY')).toBeNull();
  expect(confirmLegacyMenu(menu('changed'), 'DINE_IN')).toBe(false);
  expect(confirmLegacyMenu(old, 'DINE_IN')).toBe(true);
  expect(reviewLegacyMenu('kasa', 'TAKEAWAY')).toBeNull();
  expect(confirmLegacyMenu(old, 'TAKEAWAY')).toBe(false);
  expect(readCachedPackage('kasa', 'DINE_IN')).toBeNull();
  writeCachedPackage(menu('new'), 'TAKEAWAY');
  expect(reviewLegacyMenu('kasa', 'DINE_IN')?.channel).toBe('DINE_IN');
  writeCachedPackage(menu('new'), 'DINE_IN');
  expect(reviewLegacyMenu('kasa', 'DINE_IN')).toBeNull();
  expect(confirmLegacyMenu(old, 'DINE_IN')).toBe(false);
});

it('ön yükleme diğer türün incelemesini engellemez, eşleme silinince kayıt kalmaz', () => {
  localStorage.setItem(POS_PACKAGE_KEY, JSON.stringify(menu('old')));
  writeCachedPackage(menu('new'), 'DINE_IN');
  expect(reviewLegacyMenu('kasa', 'TAKEAWAY')?.channel).toBeNull();
  expect(confirmLegacyMenu(menu('old'), 'TAKEAWAY')).toBe(true);
  writeCachedPackage(null);
  expect(reviewLegacyMenu('kasa', 'TAKEAWAY')).toBeNull();
});

it('bozuk veya negatif kayıtlı fiyatları göstermez', () => {
  const old = menu('old');
  old.items[0].price = -1;
  for (const raw of ['{', JSON.stringify(old)]) {
    localStorage.setItem(POS_PACKAGE_KEY, raw);
    expect(reviewLegacyMenu('kasa', 'DINE_IN')).toBeNull();
  }
});
