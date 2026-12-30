/**
 * Hesapta kaydedilen son yazmanın sırası. Bir okuma başlamadan önce alınan iz ile şimdiki iz aynıysa, o okuma
 * başladığından beri bu süreçte hesaba yazılan bir şey yoktur; sonucu yeni isteğe de verilebilir.
 */
import { currentRequestMeta } from './request-context';

let everyone = 0;
const accounts = new Map<string, number>();

/** İşlem kaydedilince, istemci yanıtını görmeden çağrılır. GET isteği ve salt okunur görüntüleme iz bırakmaz. */
export function noteWrite(accountId: string | undefined) {
  const { method, readOnly } = currentRequestMeta();
  if (method === 'GET' || method === 'HEAD' || readOnly) return;
  if (accountId) accounts.set(accountId, (accounts.get(accountId) ?? 0) + 1);
  else everyone++;
}

export const writeMark = (accountId: string) => `${everyone}:${accounts.get(accountId) ?? 0}`;
