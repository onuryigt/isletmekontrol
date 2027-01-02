/** Kaydederken kilitlenen her pencerenin isteği bir gün biter: süre sınırı oturumun `api`'sindedir. */
import { act, waitFor } from '@testing-library/react';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';

import { makeQueryClient, REFRESH_LIMIT_MS } from '../App';
import type { Api } from '../api/client';
import { ownerAccess, signedInRoutes } from '../test/fakeApi';
import { renderApp } from '../test/render';
import { READ_TIMEOUT_MS, SLOW_WRITE_TIMEOUT_MS, WRITE_TIMEOUT_MS } from './writeTimeout';

const seen = vi.hoisted(() => ({ api: undefined as unknown }));
vi.mock('../components/NumberPasteGuard', async () => {
  const { useSession } = await import('./session');
  return { NumberPasteGuard: () => { seen.api = useSession().api; return null; } };
});

afterEach(() => vi.useRealTimers());

it('oturumun bütün istekleri süreyle sınırlıdır', async () => {
  const hang = () => new Promise<never>(() => undefined);
  renderApp('/panel', { token: 't', accountId: 'acc-1', routes: { ...signedInRoutes(ownerAccess()), 'POST /x': hang, 'PUT /x': hang, 'PATCH /x': hang, 'DELETE /x': hang, 'GET /x': hang, 'POST /dosya': hang } });
  await waitFor(() => expect(seen.api).toBeTruthy());
  const api = seen.api as Api;
  vi.useFakeTimers();
  const ended: string[] = [];
  const note = (name: string) => (e: { code?: string }) => { ended.push(`${name} ${e.code}`); };
  void api.post('/x').catch(note('post'));
  void api.put('/x', {}).catch(note('put'));
  void api.patch('/x', {}).catch(note('patch'));
  void api.delete('/x').catch(note('delete'));
  void api.get('/x').catch(note('okuma'));
  void api.upload('/dosya', new FormData()).catch(note('dosya'));
  await act(() => vi.advanceTimersByTimeAsync(WRITE_TIMEOUT_MS));
  expect(ended).toEqual(['post TIMEOUT', 'put TIMEOUT', 'patch TIMEOUT', 'delete TIMEOUT']);
  await act(() => vi.advanceTimersByTimeAsync(READ_TIMEOUT_MS - WRITE_TIMEOUT_MS));
  expect(ended.at(-1)).toBe('okuma TIMEOUT');
  await act(() => vi.advanceTimersByTimeAsync(SLOW_WRITE_TIMEOUT_MS));
  expect(ended).toContain('dosya TIMEOUT');
});

it('kayıttan sonra yenilenen liste yanıt vermezse bekleme biter; bağlantı yokken kayıt bekletilmez', async () => {
  const qc = makeQueryClient();
  expect(qc.getDefaultOptions().mutations?.networkMode).toBe('always');
  vi.useFakeTimers();
  let calls = 0;
  void qc.prefetchQuery({ queryKey: ['liste'], queryFn: () => (++calls > 1 ? new Promise(() => undefined) : []) });
  await vi.advanceTimersByTimeAsync(1);
  let done = false;
  void qc.invalidateQueries({ queryKey: ['liste'], refetchType: 'all' }).then(() => { done = true; });
  await vi.advanceTimersByTimeAsync(REFRESH_LIMIT_MS - 1);
  expect([calls, done]).toEqual([2, false]);
  await vi.advanceTimersByTimeAsync(1);
  expect(done).toBe(true);
});

/** Kendi istemcisini ya da çıplak `fetch` kullanan pencere bu sınırın dışında kalır. */
it('panel, platform ve personel sayfaları yalnız oturumun api\'siyle yazar', () => {
  // Yüzlerce megabaytlık kurulum dosyası; pencere kilitlemez, kendi satırında ilerler.
  const allowed = ['DownloadsAdminPage.tsx'];
  const root = join(process.cwd(), 'src');
  const files = ['components', 'pages/panel', 'pages/platform', 'pages/privacy', 'pages/staff'].flatMap((dir) =>
    readdirSync(join(root, dir), { recursive: true, encoding: 'utf8' }).filter((f) => /\.tsx?$/.test(f) && !/\.test\./.test(f)).map((f) => join(root, dir, f)));
  const outside = files.filter((f) => !allowed.some((a) => f.endsWith(a)) && /\bcreateApi\(|(?<![\w.])fetch\(/.test(readFileSync(f, 'utf8')));
  expect(files.length).toBeGreaterThan(300);
  expect(outside).toEqual([]);
});
