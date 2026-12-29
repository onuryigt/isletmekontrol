/** Yönetici, personelin bağlı telefonundaki uygulama sürümünü görür (docs/sozlesme/yonetici-oturum-yonetimi.md). */
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: '1.4.2' } } }));

import { createApi } from '../src/api/client';
import { fakeFetch } from '../test/helpers';

it('her istek kurulu uygulamanın sürümünü taşır', async () => {
  const f = fakeFetch({ 'GET /me': { ok: true } });
  const api = createApi({ getToken: () => null, getAccountId: () => null, fetchImpl: f.impl, baseUrl: 'http://x' });
  await api.get('/me');
  expect(f.calls[0].headers['X-App-Version']).toBe('1.4.2');
  expect(api.imageSource('/a').headers).toEqual({ 'X-App-Version': '1.4.2' });
});
