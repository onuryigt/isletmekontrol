import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { createApi } from '../api/client';
import { SLOW_WRITE_TIMEOUT_MS, WRITE_TIMEOUT_MS, withWriteTimeout } from './writeTimeout';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

const silent = () => {
  const signals: (AbortSignal | null | undefined)[] = [];
  const fetchImpl = ((_: string, init: RequestInit) => { signals.push(init.signal); return new Promise(() => undefined); }) as typeof fetch;
  return { api: withWriteTimeout(createApi({ getToken: () => 't', getAccountId: () => 'a', fetchImpl })), signals };
};

it('yanıtı gelmeyen kayıt süre dolunca biter ve istek bırakılır; toplu işlem daha uzun beklenir', async () => {
  const { api, signals } = silent();
  const done: string[] = [];
  const note = (name: string) => (e: { code?: string }) => { done.push(`${name} ${e.code}`); };
  void api.patch('/branches/1', {}).catch(note('şube'));
  void api.post('/approvals/bulk', {}).catch(note('toplu'));
  void api.get('/branches').catch(note('okuma'));
  void api.post('/tasks', {}, { signal: new AbortController().signal }).catch(note('kendi süresi'));
  await vi.advanceTimersByTimeAsync(WRITE_TIMEOUT_MS - 1);
  expect(done).toEqual([]);
  await vi.advanceTimersByTimeAsync(1);
  expect(done).toEqual(['şube TIMEOUT']);
  expect(signals[0]?.aborted).toBe(true);
  await vi.advanceTimersByTimeAsync(SLOW_WRITE_TIMEOUT_MS);
  expect(done).toEqual(['şube TIMEOUT', 'toplu TIMEOUT']);
});
