/**
 * İlk model hata verince sıradaki dener.
 *
 *  - Hesabın sırası varsa yalnız o sıradaki modeller denenir; sıra yoksa ilk
 *    modelden pahalı bir modele geçilmez. Kişi modeli kendisi seçtiyse geçiş yok.
 *  - Anahtar reddi, modelin isteği reddetmesi ve desteklenmeyen belge türü
 *    başka modelle düzelmez; hemen kişiye söylenir.
 *  - Her denemenin kredisi ayrı ayrılır, hata alanınki geri bırakılır; kredi
 *    yalnız yanıt veren modelden düşer.
 */
import { HttpException } from '@nestjs/common';

import type { AiModel } from './provider';

const MAX_TRIES = 3;
/** Bu süre geçtiyse yeni deneme başlatılmaz; kişi zaten bekledi. */
const TRY_WINDOW_MS = 60_000;
const NEXT_MODEL = /^AI_(?:PROVIDER|OWN_KEY)_(?:MODEL_NOT_FOUND|RATE_LIMITED|PROVIDER_ERROR|UNREACHABLE|EMPTY_RESPONSE|CONTEXT_LIMIT)$/;
/** Sıradaki modele kredi, kişi sınırı ya da harcama tavanı yetmedi. */
const NOT_COVERED = ['AI_CREDITS_EXHAUSTED', 'AI_USER_LIMIT', 'AI_OWN_KEY_CAP'];

const codeOf = (e: unknown) => (e instanceof HttpException ? String((e.getResponse() as { code?: unknown } | null)?.code ?? '') : '');

/** Denenecek modeller, sırayla. `ordered` ilk modelden başlar, `listed` hesabın kendi sırasıdır. */
export function modelChain(ordered: AiModel[], listed: string[]): AiModel[] {
  const [first, ...rest] = ordered;
  if (!first) return [];
  return [first, ...rest.filter((m) => (listed.length ? listed.includes(m.key) : m.creditMultiplier <= first.creditMultiplier))].slice(0, MAX_TRIES);
}

/** `unreadable`: yanıt geldi ama kullanılamadı (okunamayan fatura); bunun için en çok bir kez daha denenir. */
export async function tryInOrder<M, T>(models: readonly M[], attempt: (model: M) => Promise<T>, unreadable: (e: unknown) => boolean = () => false): Promise<T> {
  const began = performance.now();
  let last: unknown;
  let reread = false;
  for (const [i, model] of models.entries()) {
    try {
      return await attempt(model);
    } catch (e) {
      if (i > 0 && NOT_COVERED.includes(codeOf(e))) throw last;
      const again: boolean = unreadable(e) && !reread;
      if (!(again || NEXT_MODEL.test(codeOf(e))) || i === models.length - 1 || performance.now() - began > TRY_WINDOW_MS) throw e;
      reread ||= again;
      last = e;
    }
  }
  throw new Error('Denenecek model yok.');
}
