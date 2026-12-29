import { act, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ApiError } from '../../api/client';
import type { LiveHub } from './floorHooks';
import type { PosApi } from './posApi';
import { OfflineRuntime } from './offline/runtime';
import type { PriceRules } from './automaticPricing';
import { OPS_TTL, Snapshots } from './offline/snapshots';
import { useTerminalOps } from './opsHooks';

const offline = vi.hoisted(() => vi.fn());
vi.mock('./offline/OfflineContext', () => ({ useOfflineOptional: offline }));
afterEach(() => { vi.useRealTimers(); offline.mockReset(); });

function terminal() {
  const snapshots = new Snapshots({ get: async () => null, put: async () => {} } as unknown as ConstructorParameters<typeof Snapshots>[0]);
  const rt = { snapshots, terminalId: 'terminal', offline: false, policy: { maxMinutes: 60 },
    notePricing: vi.fn(), restorePricing: vi.fn() };
  offline.mockReturnValue({ rt });
  return rt;
}

it.each([[], ['card']].map(closed => ({ closed })))('aynı oturum 26 saat kesikken yalnız kapalı yöntemler kalır: $closed', async ({ closed }) => {
  vi.useFakeTimers();
  const rt = terminal();
  const ops = vi.fn().mockResolvedValueOnce({ can: { approve: true }, restrictedPaymentMethodIds: closed })
    .mockRejectedValue(new ApiError(0, 'Kesinti'));
  const api = { ops } as unknown as PosApi;
  const live = { subscribe: () => () => {} } as unknown as LiveHub;
  const { result } = renderHook(() => useTerminalOps(api, live, () => false, 'personel'));
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  expect(result.current.ops?.can.approve).toBe(true);
  rt.offline = true;
  await act(async () => { await vi.advanceTimersByTimeAsync(OPS_TTL + 2 * 3600_000); });
  expect(result.current.ops).toBeNull();
  expect(result.current.paymentRestrictions).toEqual(closed);
  expect(ops).toHaveBeenCalledTimes(2);
});

it('yanıt gecikirken bilinen kısıtı korur, açık ret sonraki geçici hatayla kalkmaz', async () => {
  terminal();
  const ops = vi.fn().mockResolvedValueOnce({ can: {}, restrictedPaymentMethodIds: ['kart'] });
  const api = { ops } as unknown as PosApi;
  const live = { subscribe: () => () => {} } as unknown as LiveHub;
  const { result } = renderHook(() => useTerminalOps(api, live, () => false, 'personel'));
  await act(async () => {});
  let reject!: (error: ApiError) => void;
  ops.mockReturnValueOnce(new Promise((_, fail) => { reject = fail; }));
  await act(async () => { void result.current.refresh(); });
  expect(result.current.paymentRestrictions).toEqual(['kart']);
  await act(async () => { reject(new ApiError(403, 'Yetki yok')); });
  expect(result.current.paymentRestrictions).toBeNull();
  ops.mockRejectedValueOnce(new ApiError(429, 'Bekleyin'));
  await act(async () => { await result.current.refresh(); });
  expect(result.current.paymentRestrictions).toBeNull();
});

it.each([
  { code: 'NOT_FOUND', expected: null },
  { code: undefined, expected: [] },
])('404 ($code) sonrası kesintide son erişim kararı korunur, güncel yanıtla değişir', async ({ code, expected }) => {
  terminal();
  const ops = vi.fn().mockResolvedValueOnce({ can: {}, restrictedPaymentMethodIds: ['kart'] })
    .mockRejectedValueOnce(new ApiError(404, 'Bulunamadı', code))
    .mockRejectedValueOnce(new ApiError(0, 'Kesinti'))
    .mockResolvedValueOnce({ can: {}, restrictedPaymentMethodIds: ['nakit'] });
  const api = { ops } as unknown as PosApi;
  const live = { subscribe: () => () => {} } as unknown as LiveHub;
  const { result } = renderHook(() => useTerminalOps(api, live, () => false, 'personel'));
  await act(async () => {});
  expect(result.current.paymentRestrictions).toEqual(['kart']);
  await act(async () => { await result.current.refresh(); });
  expect(result.current.paymentRestrictions).toEqual(expected);
  await act(async () => { await result.current.refresh(); });
  expect(result.current.paymentRestrictions).toEqual(expected);
  expect(result.current.ops).toBeNull();
  await act(async () => { await result.current.refresh(); });
  expect(result.current.paymentRestrictions).toEqual(['nakit']);
});

it.each(['kısıt', 'ret'] as const)('geç okunan eski izin sunucunun kararını ezmez (%s)', async mode => {
  const rt = terminal();
  let finish!: (closed: string[]) => void;
  const disk = new Promise<string[]>(resolve => { finish = resolve; });
  const read = vi.spyOn(rt.snapshots, 'paymentRestrictions').mockReturnValue(disk);
  const ops = mode === 'ret' ? vi.fn().mockRejectedValue(new ApiError(403, 'Yetki yok'))
    : vi.fn().mockResolvedValue({ can: {}, restrictedPaymentMethodIds: ['kart'] });
  const api = { ops } as unknown as PosApi;
  const live = { subscribe: () => () => {} } as unknown as LiveHub;
  const { result } = renderHook(() => useTerminalOps(api, live, () => false, 'personel'));
  await act(async () => {});
  expect(read).toHaveBeenCalledWith('terminal', 'personel');
  const expected = mode === 'ret' ? null : ['kart'];
  expect(result.current.paymentRestrictions).toEqual(expected);
  await act(async () => { finish([]); await disk; });
  expect(result.current.paymentRestrictions).toEqual(expected);
});

it('menü birimi değişince fiyat kurallarının ilk alınma süresi uzamaz', async () => {
  vi.useFakeTimers();
  const rt = terminal();
  const ops = vi.fn().mockResolvedValue({ policy: {}, can: {} });
  const api = { ops } as unknown as PosApi;
  const live = { subscribe: () => () => {} } as unknown as LiveHub;
  const { rerender } = renderHook((code) => useTerminalOps(api, live, () => false, 'personel', true, code), { initialProps: 'EUR' });
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  const first = rt.notePricing.mock.calls.at(-1)?.[0];
  expect(first?.currency).toBe('EUR');
  await act(async () => { await vi.advanceTimersByTimeAsync(10000); });
  rerender('USD');
  expect(rt.notePricing.mock.calls.at(-1)?.[0]).toMatchObject({ currency: 'USD', fetchedAt: first.fetchedAt });
  expect(ops).toHaveBeenCalledTimes(1);
});

it.each([undefined, 'USD'])('kesintide eski fiyat kaydının birimi eksikse terminalden tamamlanır (%s)', async currency => {
  const rt = new OfflineRuntime({ apiBase: '/api', idbFactory: null, fetchImpl: vi.fn(), getDeviceToken: () => 'ipt', getSessionToken: () => null });
  await rt.outbox.ready;
  rt.setTerminal('terminal', { businessId: 'isletme', accountId: 'hesap' });
  const fetchedAt = Date.now() - 2000;
  const cached = { currency, policy: {}, fetchedAt, expiresAt: fetchedAt + 60000 } as PriceRules;
  rt.conn.setBrowserOnline(false);
  const key = 'pricing:["hesap","isletme","terminal"]';
  await rt.snapshots.save(key, cached);
  await rt.snapshots.save('pricing:["hesap","isletme","baska"]', { ...cached, currency: 'TRY' });
  offline.mockReturnValue({ rt });
  const api = { ops: vi.fn().mockRejectedValue(new ApiError(0, 'Kesinti')) } as unknown as PosApi;
  const live = { subscribe: () => () => {} } as unknown as LiveHub;
  const ui = renderHook(() => useTerminalOps(api, live, () => false, 'personel', true, 'EUR'));
  try {
    await act(async () => {});
    expect(rt.pricing).toMatchObject({ offline: true, currency: currency ?? 'EUR', fetchedAt, expiresAt: cached.expiresAt });
    expect(rt.snapshots.peek(key)?.currency).toBe(currency);
  } finally {
    ui.unmount();
    rt.stop();
  }
});
