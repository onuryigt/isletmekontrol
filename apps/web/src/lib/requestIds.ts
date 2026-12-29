/**
 * Para ve puan isteklerinde tekrar kimliği (docs/sozlesme/musteri-odeme-tekrar.md).
 * Yanıtı kaybolan istek aynı içerikle yinelenince aynı kimlikle gider; sunucu ikincisini
 * yapmaz, ilk sonucu döndürür. İçerik değişirse yeni kimlik üretilir. Kayıt sayfa
 * kapanana kadar durur: pencere ya da sekme değişse de aynı istek tanınır.
 */
import { ApiError } from '../api/client';
import { newOpId } from '../pages/pos/posApi';
import { answerLost } from './safePost';

const held = new Map<string, string>();

/** Sonuç belli değil: ağ ya da sunucu hatası, ya da ödeme kuruluşu henüz yanıt vermedi. */
export const resultUnknown = (err: unknown): boolean => answerLost(err) || (err instanceof ApiError && err.code === 'PAYMENT_PENDING');

/** Sunucu yeni işlem yapmadı, önceki isteğin sonucunu döndürdü: ekran bunu yeni işlem gibi bildirmez. */
export const wasRepeat = (result: unknown): boolean => (result as { duplicate?: boolean } | null | undefined)?.duplicate === true;

/** Bu içeriğin sonucu belirsiz bir isteği duruyor mu. */
export const requestHeld = (content: readonly unknown[]): boolean => held.has(JSON.stringify(content));

/** `accepts` yoksa (eski sunucu) kimlik gönderilmez. */
export async function withRequestId<T>(accepts: boolean | undefined, content: readonly unknown[], call: (extra: { clientRequestId?: string }) => Promise<T>): Promise<T> {
  if (!accepts) return call({});
  const key = JSON.stringify(content);
  const id = held.get(key) ?? newOpId();
  held.set(key, id);
  try {
    const result = await call({ clientRequestId: id });
    held.delete(key);
    return result;
  } catch (err) {
    if (!resultUnknown(err)) held.delete(key);
    throw err;
  }
}
