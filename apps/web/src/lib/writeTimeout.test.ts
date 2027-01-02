import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { createApi } from '../api/client';
import { createSafePost } from './safePost';
import { SLOW_WRITE_TIMEOUT_MS, WRITE_TIMEOUT_MS, withWriteTimeout } from './writeTimeout';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

const silent = () => {
  const fetchImpl = (() => new Promise(() => undefined)) as typeof fetch;
  return withWriteTimeout(createApi({ getToken: () => 't', getAccountId: () => 'a', fetchImpl }));
};

it('yanıtı gelmeyen kayıt süre dolunca biter; toplu işlem daha uzun beklenir', async () => {
  const api = silent();
  const done: string[] = [];
  const note = (name: string) => (e: { code?: string }) => { done.push(`${name} ${e.code}`); };
  void api.patch('/branches/1', {}).catch(note('şube'));
  void api.post('/approvals/bulk', {}).catch(note('toplu'));
  // Sunucuda iki dakikaya kadar sürebilen işler kısa süreye düşmez.
  for (const path of ['/pos-hub/sources/1/sync', '/pos-hub/sources/1/rescan', '/purchasing/orders/1/send', '/shift-list/send'])
    void api.post(path, {}).catch(note(path));
  void api.get('/branches').catch(note('okuma'));
  void api.post('/tasks', {}, { signal: new AbortController().signal }).catch(note('kendi süresi'));
  await vi.advanceTimersByTimeAsync(WRITE_TIMEOUT_MS - 1);
  expect(done).toEqual([]);
  await vi.advanceTimersByTimeAsync(1);
  expect(done).toEqual(['şube TIMEOUT']);
  await vi.advanceTimersByTimeAsync(SLOW_WRITE_TIMEOUT_MS);
  expect(done).toEqual(['şube TIMEOUT', 'okuma TIMEOUT', 'toplu TIMEOUT', '/pos-hub/sources/1/sync TIMEOUT',
    '/pos-hub/sources/1/rescan TIMEOUT', '/purchasing/orders/1/send TIMEOUT', '/shift-list/send TIMEOUT']);
});

it('yanıtı yolda kaybolan kayıtta "yapılmış olabilir" yazar; okuma niteliğindeki istekte ve tekrarı korunan kayıtta yazmaz', async () => {
  vi.useRealTimers();
  const api = withWriteTimeout(createApi({ getToken: () => 't', getAccountId: () => 'a', fetchImpl: () => Promise.reject(new TypeError('Failed to fetch')) }));
  const text = (sent: Promise<unknown>) => sent.then(() => '', (e: Error) => e.message);
  expect(await text(api.post('/tasks', {}))).toMatch(/ulaşılamadı.*İşlem yapılmış olabilir/);
  expect(await text(api.post('/stock/recipes/preview', {}))).not.toMatch(/olabilir/);
  expect(await text(api.get('/tasks'))).not.toMatch(/olabilir/);
  const guarded = await text(createSafePost().post(api, '/tasks', {}));
  expect(guarded).toMatch(/ulaşılamadı.*ikinci kayıt açılmaz/);
  expect(guarded).not.toMatch(/İşlem yapılmış olabilir/);
});
