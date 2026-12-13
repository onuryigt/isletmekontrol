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

/** Bildirimin bağlı olduğu kaydın kimliği: yalnızca düz kimlik biçimindeyse kullanılır. */
function safeId(id: string | null | undefined): string | null {
  return id && /^[A-Za-z0-9-]{1,64}$/.test(id) ? id : null;
}

/**
 * Bildirime dokununca açılacak ekran.
 *
 * Personel bildirimleri kendi ekranlarını açar. Yönetici bildirimleri
 * (izin talebi, vardiya talebi, açık vardiya başvurusu, tamamlanan görev, satış hedefi) yönetici ekranlarını açar;
 * `entityId` varsa ilgili izin talebi ya da şube doğrudan seçili gelir.
 * Ekranın kendisi rol iznini ayrıca denetler.
 */
export function routeForNotification(kind: string | undefined, entityId?: string | null): string {
  const id = safeId(entityId);
  switch (kind) {
    case 'LEAVE_APPROVED':
    case 'LEAVE_REJECTED':
      return '/izin';
    case 'TASK_ASSIGNED':
    // Acil görev, yönetici değerlendirmesi ve gecikme hatırlatması (43. aşama).
    case 'TASK_URGENT':
    case 'TASK_REVIEWED':
    case 'TASK_OVERDUE':
      return '/gorevler';
    // Belge onayı: kişinin kendi belgesi açılır. Yöneticiye giden soru, itiraz
    // ve gecikme özeti web panelinde yanıtlanır; bildirim listesinde kalır.
    case 'DOCACK_NEW':
    case 'DOCACK_INFO':
    case 'DOCACK_REMINDER':
    case 'DOCACK_OVERDUE':
    case 'DOCACK_ANSWERED':
      return id ? `/belge?id=${encodeURIComponent(id)}` : '/belgelerim';
    // Duyurular (42. aşama): duyuru ve okuma hatırlatması duyuruyu açar.
    case 'ANNOUNCEMENT':
    case 'ANNOUNCEMENT_REMINDER':
      return id ? `/duyuru?id=${encodeURIComponent(id)}` : '/duyurular';
    // Kendiliğinden giden hatırlatmalar (42. aşama).
    case 'REMIND_SHIFT_TOMORROW':
      return '/vardiya';
    case 'REMIND_SHIFT_SOON':
    case 'REMIND_NOT_STARTED':
    case 'REMIND_CLOCK_OUT':
      return '/giris-cikis';
    case 'REMIND_TASK_DUE':
    case 'REMIND_TASK_OVERDUE':
      return '/gorevler';
    case 'SHIFT_ASSIGNED':
    case 'SHIFT_CHANGED':
    case 'SHIFT_CANCELLED':
      return '/vardiya';
    case 'SHIFT_REQUEST_OFFERED':
    case 'SHIFT_REQUEST_DECLINED':
    case 'SHIFT_REQUEST_APPROVED':
    case 'SHIFT_REQUEST_REJECTED':
    case 'SHIFT_REQUEST_EXPIRED':
      return id ? `/vardiya?talep=${encodeURIComponent(id)}` : '/vardiya';
    case 'SHIFT_REQUEST_PENDING':
    case 'SHIFT_REQUEST_EXPIRED_MANAGER':
      return id ? `/vardiya-talepleri?id=${encodeURIComponent(id)}` : '/vardiya-talepleri';
    case 'SHIFT_OPEN_POSTED':
    case 'SHIFT_OPEN_NOT_SELECTED':
    case 'SHIFT_OPEN_CANCELLED':
      return id ? `/acik-vardiyalar?id=${encodeURIComponent(id)}` : '/acik-vardiyalar';
    case 'SHIFT_OPEN_SELECTED':
      // entityId yeni yazılan vardiyanın kimliği: Vardiyam'da görünür.
      return '/vardiya';
    case 'SHIFT_OPEN_APPLIED':
      return id ? `/acik-vardiya-onay?id=${encodeURIComponent(id)}` : '/acik-vardiya-onay';
    case 'LEAVE_REQUESTED':
      return id ? `/izin-onay?id=${encodeURIComponent(id)}` : '/izin-onay';
    case 'TASK_COMPLETED':
      return '/ekip-gorevleri?durum=DONE';
    // Geciken görevler ve akşam özeti (42. aşama): ekip görevleri açılır.
    case 'TASK_OVERDUE_TEAM':
    case 'TASK_DIGEST':
      return '/ekip-gorevleri';
    case 'SALES_SUSPICIOUS':
      // Şüpheli işlem (37. aşama): fiş ayrıntısı ve inceleme web panelinde
      // (Fişler). Uygulamada karşılığı yok; `entityId` fiş ya da şube olabilir,
      // bu yüzden satış ekranına şube diye yazılmaz. Bildirimin kendisi ne
      // olduğunu söyler: bildirim listesi açılır.
      return '/bildirimler';
    case 'SALES_TARGET_MISSED':
    case 'SALES_BEHIND_TARGET':
    case 'SALES_NO_ACTIVITY':
      return id ? `/satis?sube=${encodeURIComponent(id)}` : '/satis';
    // Telefonda yönetici ekranları (53. aşama): onay bekleyenler birleşik
    // onay kutusunun ilgili sekmesini, ekip giriş-çıkış uyarıları canlı
    // durumu açar; unutulan çıkış düzeltme ekranına gider.
    case 'ATTENDANCE_CORRECTION_REQUESTED':
      return '/onaylar?sekme=corrections';
    case 'OVERTIME_DECLARED':
      return '/onaylar?sekme=overtime';
    case 'OPREQ_CREATED':
      return '/onaylar?sekme=operational';
    case 'ATTENDANCE_LATE_ARRIVAL_TEAM':
    case 'ATTENDANCE_NOT_STARTED_TEAM':
    case 'ATTENDANCE_BREAK_EXCEEDED_TEAM':
    case 'ATTENDANCE_BREAK_FORGOTTEN_TEAM':
      return '/durum';
    case 'ATTENDANCE_CLOCKOUT_FORGOTTEN_TEAM':
      return '/duzeltme';
    case 'WEEKLY_SUMMARY_READY':
      return '/haftalik-ozet';
    default:
      return '/bildirimler';
  }
}
