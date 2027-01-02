/**
 * Yanıtı hiç gelmeyen kayıt pencereyi kilitli bırakmasın. Kaydederken kapanmayan pencereler
 * isteğin bitmesini bekler; bu yüzden panelden giden her yazma isteğinin bir sonu vardır.
 * Dosya yükleme (`api.upload`) ve kendi süresini veren istek (`signal`) bunun dışındadır.
 */
import { ApiError, type Api, type RequestInitExtra } from '../api/client';
import { t } from '../i18n';

export const WRITE_TIMEOUT_MS = 60_000;
/** Çok kaydı birden işleyen ya da yapay zekâya soran istekler dakikalar sürebilir. */
export const SLOW_WRITE_TIMEOUT_MS = 5 * 60_000;
const SLOW = /^\/(ai|pos\/onboarding)\/|import|bulk|batch|generate|backfill|recalculate|accrue|copy|apply|from-|convert|refresh|reread|e-belge|email/i;

export const writeTimeout = (path: string) => (SLOW.test(path) ? SLOW_WRITE_TIMEOUT_MS : WRITE_TIMEOUT_MS);

async function timed<T>(path: string, init: RequestInitExtra | undefined, send: (init: RequestInitExtra) => Promise<T>): Promise<T> {
  if (init?.signal) return send(init);
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new ApiError(0, t('Sunucu zamanında yanıt vermedi. İşlem yapılmış olabilir; yeniden denemeden önce listeyi kontrol edin.'), 'TIMEOUT'));
      controller.abort();
    }, writeTimeout(path));
  });
  try {
    return await Promise.race([send({ ...init, signal: controller.signal }), expired]);
  } finally {
    clearTimeout(timer);
  }
}

export function withWriteTimeout(api: Api): Api {
  return {
    ...api,
    post: (path, body, init) => timed(path, init, (i) => api.post(path, body, i)),
    put: (path, body, init) => timed(path, init, (i) => api.put(path, body, i)),
    patch: (path, body, init) => timed(path, init, (i) => api.patch(path, body, i)),
    delete: (path, body, init) => timed(path, init, (i) => api.delete(path, body, i)),
  };
}
