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
const SLOW = /^\/(ai|pos\/onboarding)\/|import|bulk|batch|generate|backfill|recalculate|accrue|copy|apply|from-|convert|refresh|reread|e-belge|mail|sync|scan|orders\/[^/]+\/send/i;

export const writeTimeout = (path: string) => (SLOW.test(path) ? SLOW_WRITE_TIMEOUT_MS : WRITE_TIMEOUT_MS);

/** İstek iptal edilmez, yalnız beklenmesi biter: sunucu kaydı yazmış ya da yazıyor olabilir. */
async function timed<T>(path: string, init: RequestInitExtra | undefined, sent: Promise<T>): Promise<T> {
  if (init?.signal) return sent;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new ApiError(0, t('Sunucu zamanında yanıt vermedi. İşlem yapılmış olabilir; yeniden denemeden önce listeyi kontrol edin.'), 'TIMEOUT')),
      writeTimeout(path),
    );
  });
  try {
    return await Promise.race([sent, expired]);
  } finally {
    clearTimeout(timer);
  }
}

export function withWriteTimeout(api: Api): Api {
  return {
    ...api,
    post: (path, ...rest) => timed(path, rest[1], api.post(path, ...rest)),
    put: (path, ...rest) => timed(path, rest[1], api.put(path, ...rest)),
    patch: (path, ...rest) => timed(path, rest[1], api.patch(path, ...rest)),
    delete: (path, ...rest) => timed(path, rest[1], api.delete(path, ...rest)),
  };
}
