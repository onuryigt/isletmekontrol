import { expect, it } from 'vitest';
import { createPosApi } from './posApi';

it('kasa ve paket menüleri bölüm ve tür fiyatını birlikte bildirir, kanal bunları değiştiremez', async () => {
  const requests: URL[] = [];
  const api = createPosApi({
    getDeviceToken: () => null,
    getSessionToken: () => null,
    fetchImpl: async input => {
      requests.push(new URL(String(input), 'http://test.local'));
      return Response.json({});
    },
  });
  const channel = 'Şube + 1&areaPrices=0';
  await api.menu();
  await api.delivery.menu(channel);
  await api.menu();
  expect(requests.map(url => url.searchParams.get('channel'))).toEqual([null, channel, null]);
  for (const url of requests) {
    expect(url.pathname).toMatch(/\/pos\/menu\/terminal$/);
    expect(url.searchParams.getAll('areaPrices')).toEqual(['1']);
    expect(url.searchParams.getAll('typePrices')).toEqual(['1']);
  }
});
