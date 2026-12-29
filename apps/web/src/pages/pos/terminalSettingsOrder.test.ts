import { act, renderHook } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { useTerminalSettings, type LiveHub } from './floorHooks';
import type { PosApi } from './posApi';

const save = vi.hoisted(() => vi.fn());
vi.mock('./offline/OfflineContext', () => {
  const rt = { snapshots: { save } };
  return { useOfflineOptional: () => ({ rt }) };
});

beforeEach(() => { save.mockClear(); });

function setup() {
  let finish!: () => void;
  const old = new Promise(resolve => { finish = () => resolve({ version: 'old', settings: { areaIds: [] } }); });
  const latest = { version: 'latest', settings: { areaIds: ['salon'] } };
  const settings = vi.fn().mockReturnValueOnce(old).mockResolvedValue(latest);
  const api = { settings } as unknown as PosApi;
  let emit!: Parameters<LiveHub['subscribe']>[0];
  const live: LiveHub = { status: 'live', subscribe(fn) { emit = fn; return () => {}; } };
  const hook = renderHook(() => useTerminalSettings(api, undefined, live, vi.fn(), true));
  return { ...hook, emit, finish, latest };
}

it.each(['settings', 'reconnected'])('%s sonrası geciken ilk yanıt salon kısıtını ekranda ve kesinti kaydında kaldırmaz', async type => {
  const { result, emit, finish, latest } = setup();
  await act(async () => emit({ type }));
  expect(result.current).toEqual(latest);
  await act(async () => finish());
  expect(result.current).toEqual(latest);
  expect(save).toHaveBeenCalledTimes(1);
  expect(save).toHaveBeenCalledWith('settings', latest);
});

it('kapanan kasanın bekleyen ayar yanıtı kesinti kaydına yazılmaz', async () => {
  const { unmount, finish } = setup();
  unmount();
  await act(async () => finish());
  expect(save).not.toHaveBeenCalled();
});
