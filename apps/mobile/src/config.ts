import Constants from 'expo-constants';

/** Ürün adı henüz kesinleşmedi; tek yerden değişsin diye burada (web ile aynı). */
export const BRAND = 'İşletme Kontrol';

const extra = (Constants.expoConfig?.extra ?? {}) as { apiUrl?: string };

/**
 * API kökü. Öncelik: EXPO_PUBLIC_API_URL ortam değişkeni, sonra app.json
 * içindeki `extra.apiUrl`. Telefon, bilgisayardaki API'ye `localhost` ile
 * ulaşamaz; geliştirirken bilgisayarın ağ adresini verin (ör.
 * http://192.168.1.20:3000).
 */
export function resolveApiBase(envUrl: string | undefined = process.env.EXPO_PUBLIC_API_URL, configUrl: string | undefined = extra.apiUrl): string {
  const url = (envUrl || configUrl || 'http://localhost:3000').trim();
  return url.replace(/\/+$/, '');
}

export const API_BASE = resolveApiBase();

/** Kurulu uygulamanın sürümü; yönetici, personelin bağlı cihazlarında görür. */
export const APP_VERSION = Constants.expoConfig?.version;
