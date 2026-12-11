/**
 * Telefon bildirimleri (push).
 *
 * Giriş yapılıp hesap seçilince telefonun Expo push adresi alınır ve API'ye
 * kaydedilir (`POST /notifications/devices`). Çıkışta kayıt silinir.
 *
 * Push adresi almak için uygulamanın bir Expo (EAS) projesine bağlı olması
 * gerekir (`extra.eas.projectId`). Bu bağlantı mağaza hazırlığında yapılır
 * (docs/asama-6.md); o zamana kadar push kapalıdır, uygulama içi bildirim
 * listesi yine çalışır.
 */
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';

import type { Api } from '../api/client';
import { KEYS, readKey, writeKey } from './storage';

/** Uygulama açıkken gelen bildirim de üstte gösterilsin. */
export function configureForegroundNotifications() {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
    }),
  });
}

export function easProjectId(): string | null {
  const fromExtra = (Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined)?.eas?.projectId;
  return fromExtra ?? Constants.easConfig?.projectId ?? null;
}

export type PushTokenResult = { ok: true; token: string } | { ok: false; reason: 'simulator' | 'denied' | 'no-project' | 'error' };

/** İzin ister ve bu telefonun push adresini döndürür. */
export async function getPushToken(): Promise<PushTokenResult> {
  if (!Device.isDevice) return { ok: false, reason: 'simulator' };
  const projectId = easProjectId();
  if (!projectId) return { ok: false, reason: 'no-project' };
  try {
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync('default', {
        name: 'Bildirimler',
        importance: Notifications.AndroidImportance.DEFAULT,
      });
    }
    let { status } = await Notifications.getPermissionsAsync();
    if (status !== 'granted') status = (await Notifications.requestPermissionsAsync()).status;
    if (status !== 'granted') return { ok: false, reason: 'denied' };
    const { data } = await Notifications.getExpoPushTokenAsync({ projectId });
    return { ok: true, token: data };
  } catch {
    return { ok: false, reason: 'error' };
  }
}

async function readAccounts(): Promise<string[]> {
  try {
    const raw = await readKey(KEYS.pushAccounts);
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

/** Telefonu seçili hesapta bildirim almak üzere kaydeder. */
export async function registerPush(api: Api, accountId: string, get: () => Promise<PushTokenResult> = getPushToken): Promise<PushTokenResult> {
  const result = await get();
  if (!result.ok) return result;
  await api.post('/notifications/devices', { token: result.token, platform: Platform.OS === 'ios' ? 'IOS' : 'ANDROID' }, { accountId });
  const accounts = await readAccounts();
  if (!accounts.includes(accountId)) accounts.push(accountId);
  await Promise.all([writeKey(KEYS.pushAccounts, JSON.stringify(accounts)), writeKey(KEYS.pushToken, result.token)]);
  return result;
}

/** Çıkışta: telefonun kayıtlı olduğu bütün hesaplardan kaydı siler. */
export async function unregisterAllPush(api: Api): Promise<void> {
  const token = await readKey(KEYS.pushToken);
  const accounts = await readAccounts();
  if (token) {
    await Promise.all(
      accounts.map((accountId) => api.post('/notifications/devices/unregister', { token }, { accountId }).catch(() => undefined)),
    );
  }
  await Promise.all([writeKey(KEYS.pushAccounts, null), writeKey(KEYS.pushToken, null)]);
}

/** Bildirime dokununca açılacak ekran (personel uygulamasındaki yollar). */
export function routeForNotification(kind: string | undefined): '/izin' | '/gorevler' | '/vardiya' | '/bildirimler' {
  switch (kind) {
    case 'LEAVE_APPROVED':
    case 'LEAVE_REJECTED':
      return '/izin';
    case 'TASK_ASSIGNED':
      return '/gorevler';
    case 'SHIFT_ASSIGNED':
    case 'SHIFT_CHANGED':
    case 'SHIFT_CANCELLED':
      return '/vardiya';
    default:
      return '/bildirimler';
  }
}
