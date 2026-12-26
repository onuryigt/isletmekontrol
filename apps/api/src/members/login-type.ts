/**
 * Kişinin giriş biçimi. Kasa personelinin e-postası ve parolası yoktur: yalnız
 * bağlı olduğu hesabın kasasında PIN ile çalışır, panele ve telefona giremez.
 */
export type LoginType = 'PANEL' | 'TILL';

export function loginTypeOf(user: { tillAccountId: string | null }): LoginType {
  return user.tillAccountId ? 'TILL' : 'PANEL';
}

/**
 * Yanıtlardaki e-posta: kasa personelinde boş metin, hiçbir zaman null. Açık
 * tarayıcı sekmeleri ve kurulu uygulamalar bu alanı metin sayar.
 */
export function emailText(email: string | null | undefined): string {
  return email ?? '';
}

/** Yalnız panele girebilen kişiler: ekranı açamayacak kişiden okuma, onay ya da e-posta beklenmez. */
export const PANEL_USERS = { user: { tillAccountId: null } } as const;
