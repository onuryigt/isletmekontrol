/**
 * Kayıt formlarında isteğin tekrarı (docs/istek-tekrari.md). Taslak başına bir
 * istek kimliği tutulur: yanıtı kaybolan kayıt yeniden gönderilince sunucu
 * ikincisini yazmaz, ilkini `duplicate: true` ile döndürür.
 */
import { onlineManager } from '@tanstack/react-query';
import { useMemo, useRef } from 'react';

import { ApiError, type Api } from '../api/client';
import { t } from '../i18n';
import { newOpId } from '../pages/pos/posApi';

interface Draft {
  id: string;
  path: string;
  content: string;
  /** Kayıt yazılmış olabilir ya da yazıldı: içerik değişse de kimlik değişmez. */
  held: boolean;
  /** Son yanıt kayboldu. */
  uncertain: boolean;
}

export interface SafePostOptions {
  /** Süre dolduğunda yanıt kayıp sayılır, aynı kimlikle yeniden denenir. */
  timeoutMs?: number;
  /** Pencere tek kayıt içindir: kayıttan sonra dosya yüklenemezse yeniden kaydetmek aynı kaydı bulur. */
  keepAfterSuccess?: boolean;
  /** Sayfa kapansa da sürecek taslak için: istek gitmeden kimlik, kesin rette `null` bildirilir. */
  onHold?: (id: string | null) => void;
}

/** İsteğin yazılıp yazılmadığı bilinmiyor: ağ hatası, sunucu hatası ya da yarım kalan yanıt. */
export const answerLost = (err: unknown): boolean => !(err instanceof ApiError) || err.status === 0 || err.status === 408 || err.status >= 500;

/** İstek hiç çıkmadıysa kayıt da yazılmamıştır; `answerLost` sayılmaz. */
export const neverSent = (err: unknown): boolean => err instanceof ApiError && err.code === 'OFFLINE';
export function assertOnline() {
  if (!onlineManager.isOnline()) throw new ApiError(0, t('Sunucuya ulaşılamadı. İnternet bağlantınızı kontrol edin.'), 'OFFLINE');
}

/** Sunucuya ulaşılamıyor: sıradaki kayıtların da yanıtı gelmez, satır satır gönderen pencere burada durur. */
export const linkLost = (err: unknown): boolean => err instanceof ApiError && err.status === 0;
/** Duran pencerede sıradakilerin yanında yazar. */
export const notSentText = () => t('Bağlantı koptuğu için gönderilmedi.');

/** Kayıt yazıldıktan sonraki adım (dosya yükleme) başarısız olursa hata bunu taşır. */
export async function afterSave<T>(step: Promise<T>): Promise<T> {
  try {
    return await step;
  } catch (err) {
    throw Object.assign(err instanceof Error ? err : new Error(String(err)), { recordSaved: true });
  }
}

/** Hata görünse de sunucuda kayıt olabilir: ekrandaki liste yenilenir, kişi yazılan kaydı görür. */
export const mayHaveSaved = (err: unknown): boolean => answerLost(err) || (err as { recordSaved?: boolean }).recordSaved === true;

/** Sunucu eski: `clientRequestId` alanını tanımıyor. Doğrulamada takılan istek hiçbir şey yazmaz. */
function unknownField(err: ApiError): boolean {
  const raw = (err.details as { message?: unknown } | undefined)?.message;
  return err.status === 400 && [raw].flat().some((m) => typeof m === 'string' && /clientRequestId should not exist/.test(m));
}

export function createSafePost({ keepAfterSuccess = false, onHold, timeoutMs }: SafePostOptions = {}) {
  let draft: Draft | null = null;
  let pending: { api: Pick<Api, 'post'>; path: string; content: string; result: Promise<unknown> } | null = null;

  async function send<T>(api: Pick<Api, 'post'>, path: string, body: object, content: string): Promise<T> {
    if (!draft || draft.path !== path || (!draft.held && draft.content !== content)) {
      draft = { id: newOpId(), path, content, held: false, uncertain: false };
    }
    const sent = draft;
    sent.content = content;
    onHold?.(sent.id);
    const controller = timeoutMs && typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : undefined;
    try {
      const payload = { ...body, clientRequestId: sent.id };
      const saved = controller ? await api.post<T>(path, payload, { signal: controller.signal }) : await api.post<T>(path, payload);
      // Bu uçların tümü kayıt nesnesi döner. Boş yanıt yazılmadığını kanıtlamaz.
      if (!saved || typeof saved !== 'object' || Array.isArray(saved)) throw new ApiError(0, t('Sunucudan yanıt alınamadı.'));
      sent.uncertain = false;
      sent.held = keepAfterSuccess;
      if (!keepAfterSuccess && draft === sent) draft = null;
      return saved;
    } catch (err) {
      if (answerLost(err)) {
        sent.held = true;
        sent.uncertain = true;
        const base = err instanceof ApiError ? err : new ApiError(0, t('Sunucudan yanıt alınamadı.'));
        throw new ApiError(base.status, `${(base.details as { base?: string } | undefined)?.base ?? base.message} ${t('Kayıt yapılmış olabilir. Aynı bilgilerle yeniden kaydedin; ikinci kayıt açılmaz. Vazgeçerseniz önce listeyi kontrol edin.')}`, base.code, base.details);
      }
      const known = err as ApiError;
      if (!sent.held || known.code === 'REQUEST_ID_REUSED') onHold?.(null);
      if (known.code === 'REQUEST_ID_REUSED') {
        if (draft === sent) draft = null;
        throw new ApiError(known.status, t('Bu formun ilk hali daha önce kaydedilmiş; değişiklikler kaydedilmedi. Listeyi kontrol edin. Yeniden kaydederseniz ayrı bir kayıt açılır.'), known.code, known.details);
      }
      if (unknownField(known)) {
        throw new ApiError(known.status, t('Kayıt yapılmadı: sistem güncelleniyor. Biraz sonra yeniden deneyin.'), known.code, known.details);
      }
      // Yetki ve doğrulama hatası ilk isteğin yazılmadığını kanıtlamaz: belirsiz taslağın kimliği korunur.
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    /** Son yanıt kayboldu mu: ekrandaki bakiye ilk isteğin sonucu olabilir, istemci sınırı uygulanmaz. */
    uncertain: () => !!draft?.uncertain,

    /** Aynı taslak başka sekmede açılmadan önce iki sekmenin de kullanacağı kimliği ayır. */
    reserve(path: string): string {
      if (!draft || draft.path !== path) {
        draft = { id: newOpId(), path, content: '', held: true, uncertain: false };
      }
      return draft.id;
    },

    /** Önceki sayfada sonucu öğrenilemeyen istek aynı kimlikle sürer. */
    resume(path: string, id: string) {
      draft = { id, path, content: '', held: true, uncertain: true };
    },

    // Onay alanları sunucuya gider fakat stok hareketinin kimliğini değiştirmez.
    async post<T>(api: Pick<Api, 'post'>, path: string, body: object, identity: object = body): Promise<T> {
      const content = JSON.stringify(identity);
      if (pending) {
        if (pending.api === api && pending.path === path && pending.content === content) return pending.result as Promise<T>;
        throw new ApiError(409, t('Önceki kayıt sürüyor. Sonucunu bekleyin.'), 'REQUEST_PENDING');
      }
      const result = send<T>(api, path, body, content);
      pending = { api, path, content, result };
      try {
        return await result;
      } finally {
        pending = null;
      }
    },
  };
}

export type SafePost = ReturnType<typeof createSafePost>;

/** Takılan bağlantıda kaydeden pencere kilitli kalmasın: bu süreden sonra yanıt kayıp sayılır. */
export const SAVE_TIMEOUT_MS = 45_000;

/** Formun ömrü boyunca aynı taslak. */
export function useSafePost(options: SafePostOptions = {}): SafePost {
  const keepAfterSuccess = !!options.keepAfterSuccess;
  const { timeoutMs = SAVE_TIMEOUT_MS } = options;
  const hold = useRef(options.onHold);
  hold.current = options.onHold;
  return useMemo(() => createSafePost({ keepAfterSuccess, timeoutMs, onHold: (id) => hold.current?.(id) }), [keepAfterSuccess, timeoutMs]);
}
