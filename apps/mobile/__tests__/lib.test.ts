import * as Location from 'expo-location';
import * as Notifications from 'expo-notifications';

import { createApi } from '../src/api/client';
import { resolveApiBase } from '../src/config';
import { getPosition } from '../src/lib/location';
import { getPushToken, registerPush, routeForNotification, unregisterAllPush } from '../src/lib/push';
import { groupByDay } from '../src/screens/ShiftsScreen';
import { greeting, visibleCards } from '../src/screens/HomeScreen';
import { leaveRange, shiftDay } from '../src/screens/LeaveScreen';
import { access, fakeFetch } from '../test/helpers';

describe('API adresi', () => {
  it('ortam değişkeni app.json ayarından önce gelir, sondaki / atılır', () => {
    expect(resolveApiBase('https://api.ornek.com/', 'http://x')).toBe('https://api.ornek.com');
    expect(resolveApiBase(undefined, 'http://192.168.1.20:3000')).toBe('http://192.168.1.20:3000');
    expect(resolveApiBase(undefined, undefined)).toBe('http://localhost:3000');
  });
});

describe('API istemcisi', () => {
  it('jeton ve hesap başlıklarını gönderir, hesap başlığını istenince atlar', async () => {
    const f = fakeFetch({ 'GET /me': { ok: 1 }, 'POST /x': {} });
    const api = createApi({ getToken: () => 'tok', getAccountId: () => 'acc-1', fetchImpl: f.impl, baseUrl: 'http://api' });
    await api.get('/me', { account: false });
    await api.post('/x', { a: 1 }, { accountId: 'acc-2' });
    expect(f.calls[0].headers.Authorization).toBe('Bearer tok');
    expect(f.calls[0].headers['X-Account-Id']).toBeUndefined();
    expect(f.calls[1].headers['X-Account-Id']).toBe('acc-2');
    expect(f.calls[1].body).toEqual({ a: 1 });
  });

  it('sunucu hatasını Türkçe mesaja çevirir, 401 olunca oturumu kapatır', async () => {
    const onUnauthorized = jest.fn();
    const f = fakeFetch({
      'POST /bad': () => ({ status: 400, body: { message: ['email must be an email'] } }),
      'GET /gone': () => ({ status: 401, body: { message: 'Unauthorized' } }),
    });
    const api = createApi({ getToken: () => 'tok', getAccountId: () => null, onUnauthorized, fetchImpl: f.impl, baseUrl: 'http://api' });
    await expect(api.post('/bad', {})).rejects.toThrow('E-posta geçerli bir e-posta adresi olmalı.');
    await expect(api.get('/gone')).rejects.toThrow('Oturumunuz sona erdi');
    expect(onUnauthorized).toHaveBeenCalled();
  });

  it('ağ yoksa anlaşılır bir mesaj verir', async () => {
    const api = createApi({ getToken: () => null, getAccountId: () => null, fetchImpl: (async () => { throw new Error('x'); }) as unknown as typeof fetch, baseUrl: 'http://api' });
    await expect(api.get('/me')).rejects.toThrow('Sunucuya ulaşılamadı');
  });
});

describe('konum', () => {
  it('izin verilmezse "denied" döner', async () => {
    (Location.requestForegroundPermissionsAsync as jest.Mock).mockResolvedValueOnce({ status: 'denied' });
    await expect(getPosition()).resolves.toEqual({ ok: false, reason: 'denied' });
  });

  it('konumu ve doğruluğu döner', async () => {
    (Location.getCurrentPositionAsync as jest.Mock).mockResolvedValueOnce({ coords: { latitude: 41.1, longitude: 29.2, accuracy: 12.6 } });
    await expect(getPosition()).resolves.toEqual({ ok: true, position: { latitude: 41.1, longitude: 29.2, accuracyM: 13 } });
  });

  it('zaman aşımında "unavailable" döner', async () => {
    (Location.getCurrentPositionAsync as jest.Mock).mockReturnValueOnce(new Promise(() => {}));
    await expect(getPosition(10)).resolves.toEqual({ ok: false, reason: 'unavailable' });
  });
});

describe('telefon bildirimi', () => {
  it('EAS projesi bağlanmadan push adresi istenmez', async () => {
    await expect(getPushToken()).resolves.toEqual({ ok: false, reason: 'no-project' });
    expect(Notifications.getExpoPushTokenAsync).not.toHaveBeenCalled();
  });

  it('kaydı hesap başlığıyla gönderir, çıkışta her hesaptan siler', async () => {
    const f = fakeFetch({ 'POST /notifications/devices': {}, 'POST /notifications/devices/unregister': { removed: 1 } });
    const api = createApi({ getToken: () => 'tok', getAccountId: () => null, fetchImpl: f.impl, baseUrl: 'http://api' });
    const get = async () => ({ ok: true as const, token: 'ExponentPushToken[abcdefghijkl]' });
    await registerPush(api, 'acc-1', get);
    await registerPush(api, 'acc-2', get);
    expect(f.calls.map((c) => [c.path, c.headers['X-Account-Id']])).toEqual([
      ['/notifications/devices', 'acc-1'],
      ['/notifications/devices', 'acc-2'],
    ]);
    expect(f.calls[0].body).toEqual({ token: 'ExponentPushToken[abcdefghijkl]', platform: 'IOS' });

    await unregisterAllPush(api);
    const un = f.calls.filter((c) => c.path === '/notifications/devices/unregister');
    expect(un.map((c) => c.headers['X-Account-Id']).sort()).toEqual(['acc-1', 'acc-2']);
    f.calls.length = 0;
    await unregisterAllPush(api);
    expect(f.calls).toHaveLength(0);
  });

  it('izin verilmezse sunucuya kayıt gitmez', async () => {
    const f = fakeFetch({});
    const api = createApi({ getToken: () => 'tok', getAccountId: () => null, fetchImpl: f.impl, baseUrl: 'http://api' });
    const r = await registerPush(api, 'acc-1', async () => ({ ok: false, reason: 'denied' }));
    expect(r).toEqual({ ok: false, reason: 'denied' });
    expect(f.calls).toHaveLength(0);
  });

  it('duyuru ve kendiliğinden giden hatırlatmalar doğru ekranı açar (42. aşama)', () => {
    expect(routeForNotification('ANNOUNCEMENT', 'aaaaaaaa-0000-4000-8000-000000000001')).toBe('/duyuru?id=aaaaaaaa-0000-4000-8000-000000000001');
    expect(routeForNotification('ANNOUNCEMENT_REMINDER', '../kötü')).toBe('/duyurular');
    expect(routeForNotification('REMIND_SHIFT_TOMORROW')).toBe('/vardiya');
    expect(routeForNotification('REMIND_NOT_STARTED')).toBe('/giris-cikis');
    expect(routeForNotification('REMIND_TASK_DUE')).toBe('/gorevler');
    expect(routeForNotification('TASK_DIGEST')).toBe('/ekip-gorevleri');
  });

  it('bildirim türüne göre doğru ekranı açar', () => {
    expect(routeForNotification('LEAVE_APPROVED')).toBe('/izin');
    expect(routeForNotification('TASK_ASSIGNED')).toBe('/gorevler');
    expect(routeForNotification('SHIFT_CHANGED')).toBe('/vardiya');
    expect(routeForNotification('BILINMEYEN')).toBe('/bildirimler');
    expect(routeForNotification(undefined)).toBe('/bildirimler');
  });
});

describe('ekran yardımcıları', () => {
  it('ana ekran kartları role göre görünür', () => {
    expect(visibleCards(access({ ATTENDANCE_SELF: 'OWN', LEAVE_REQUEST: 'OWN' }) as never).map((c) => c.key)).toEqual(['attendance', 'leave']);
    expect(visibleCards(undefined)).toEqual([]);
  });

  it('günün saatine göre selamlar', () => {
    expect(greeting(new Date(2026, 0, 1, 9))).toBe('Günaydın');
    expect(greeting(new Date(2026, 0, 1, 14))).toBe('İyi günler');
    expect(greeting(new Date(2026, 0, 1, 21))).toBe('İyi akşamlar');
    expect(greeting(new Date(2026, 0, 1, 2))).toBe('İyi geceler');
  });

  it('izin günlerini kaydırır ve aralığı yazar', () => {
    expect(shiftDay('2026-02-28', 1)).toBe('2026-03-01');
    expect(shiftDay('2026-01-01', -1)).toBe('2025-12-31');
    expect(leaveRange({ startDate: '2026-03-02', endDate: '2026-03-02', days: 1 })).toMatch(/\(1 gün\)$/);
    expect(leaveRange({ startDate: '2026-03-02', endDate: '2026-03-04', days: 3 })).toMatch(/\(3 gün\)$/);
  });

  it('vardiyaları güne göre gruplar', () => {
    const s = (id: string, startsAt: string) => ({ id, startsAt, endsAt: startsAt, branchId: 'b', branchName: 'B', membershipId: 'm', personName: 'P', note: null });
    const groups = groupByDay([s('1', new Date(2026, 2, 2, 9).toISOString()), s('2', new Date(2026, 2, 2, 17).toISOString()), s('3', new Date(2026, 2, 3, 9).toISOString())]);
    expect(groups.map(([d, l]) => [d, l.map((x) => x.id)])).toEqual([
      ['2026-03-02', ['1', '2']],
      ['2026-03-03', ['3']],
    ]);
  });
});
