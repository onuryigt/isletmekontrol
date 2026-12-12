/**
 * Oturum bilgileri telefonun güvenli deposunda (iOS Keychain, Android
 * Keystore) tutulur; düz dosyaya yazılmaz.
 */
import * as SecureStore from 'expo-secure-store';

export const KEYS = {
  token: 'ik.token',
  account: 'ik.account',
  /** Bu telefonun push adresinin kayıtlı olduğu hesaplar (çıkışta silinsin diye). */
  pushAccounts: 'ik.push.accounts',
  pushToken: 'ik.push.token',
} as const;

/** Kişiye ilk girişteki "telefonunu doğrula" ekranı bu telefonda gösterildi mi. */
export function phonePromptKey(userId: string) {
  return `ik.phone-prompt.${userId.replace(/[^A-Za-z0-9._-]/g, '')}`;
}

export async function readKey(key: string): Promise<string | null> {
  try {
    return await SecureStore.getItemAsync(key);
  } catch {
    return null;
  }
}

export async function writeKey(key: string, value: string | null): Promise<void> {
  try {
    if (value === null) await SecureStore.deleteItemAsync(key);
    else await SecureStore.setItemAsync(key, value);
  } catch {
    // Depo kullanılamıyorsa oturum yalnızca bellekte kalır.
  }
}
