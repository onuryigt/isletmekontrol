/**
 * Yanıtı hiç gelmeyen kayıt pencereyi kilitli bırakmasın. Kaydederken kapanmayan pencereler
 * isteğin bitmesini bekler; bu yüzden oturumun `api`'siyle giden her yazma isteğinin bir sonu vardır
 * (`session.tsx`). Kendi süresini veren istek (`signal`) ve kasanın kendi istemcisi bunun dışındadır.
 */
import { ApiError, type Api, type RequestInitExtra } from '../api/client';
import { t } from '../i18n';

export const WRITE_TIMEOUT_MS = 60_000;
/** Çok kaydı birden işleyen ya da yapay zekâya soran istekler dakikalar sürebilir. */
export const SLOW_WRITE_TIMEOUT_MS = 5 * 60_000;
const SLOW = /^\/(ai|pos\/onboarding)\/|import|bulk|batch|generate|backfill|recalculate|accrue|copy|apply|from-|convert|refresh|reread|e-belge|mail|sync|scan|(orders\/[^/]+|shift-list)\/send/i;

export const writeTimeout = (path: string) => (SLOW.test(path) ? SLOW_WRITE_TIMEOUT_MS : WRITE_TIMEOUT_MS);

/** Okuma da biter: kilitli pencere kayıttan sonra listeyi bekliyor olabilir, takılan okuma bir daha yenilenmez. */
export const READ_TIMEOUT_MS = 2 * 60_000;

/** İstek iptal edilmez, yalnız beklenmesi biter: sunucu kaydı yazmış ya da yazıyor olabilir. */
async function timed<T>(limit: number, init: RequestInitExtra | undefined, sent: Promise<T>, read = false): Promise<T> {
  if (init?.signal) return sent;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new ApiError(0, read ? t('Sunucu zamanında yanıt vermedi. İnternet bağlantınızı kontrol edip yeniden deneyin.') : t('Sunucu zamanında yanıt vermedi. İşlem yapılmış olabilir; yeniden denemeden önce listeyi kontrol edin.'), 'TIMEOUT')),
      limit,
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
    get: (path, init) => timed(/^\/ai\//.test(path) ? SLOW_WRITE_TIMEOUT_MS : READ_TIMEOUT_MS, init, init === undefined ? api.get(path) : api.get(path, init), true),
    // Dosya yavaş bağlantıda dakikalarca gidebilir.
    upload: (path, ...rest) => timed(SLOW_WRITE_TIMEOUT_MS, rest[1], api.upload(path, ...rest)),
    post: (path, ...rest) => timed(writeTimeout(path), rest[1], api.post(path, ...rest)),
    put: (path, ...rest) => timed(writeTimeout(path), rest[1], api.put(path, ...rest)),
    patch: (path, ...rest) => timed(writeTimeout(path), rest[1], api.patch(path, ...rest)),
    delete: (path, ...rest) => timed(writeTimeout(path), rest[1], api.delete(path, ...rest)),
  };
}
