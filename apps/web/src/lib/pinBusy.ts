import { ApiError } from '../api/client';
import { t } from '../i18n';

/** PIN sırası doluysa (409 POS_PIN_BUSY) hiçbir şey yazılmamıştır: aynı istek "Tekrar dene" ile yeniden gönderilir. */
export function retryIfBusy(error: unknown, retry: () => void): (() => void) | undefined {
  return error instanceof ApiError && error.code === 'POS_PIN_BUSY' ? retry : undefined;
}

/** Yetkisi artan kişinin, başkasının verdiği PIN'i kalkar. */
export const pinRemovedText = (name: string) => t("{kisi} adlı kişinin satış ekranı PIN'i kaldırıldı. Yeni PIN'ini Hesabım sayfasından kendisi belirlemeli.", { kisi: name });
