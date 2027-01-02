import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';

import { ApiError, type Api } from '../../../api/client';
import { ConfirmDialog } from '../../../components/common';
import { t } from '../../../i18n';
import { answerLost, assertOnline, createSafePost, SAVE_TIMEOUT_MS } from '../../../lib/safePost';
import { useSession } from '../../../lib/session';

type StockPath = '/stock/entries' | '/stock/wastes' | '/stock/transfers';

// Çevrimdışıyken askıya alınan bir hareket, bağlantı dönünce kullanıcıdan habersiz yazılmasın.
export function useStockSave<V, R>(write: (api: Api, values: V) => Promise<R>, invalidate: string[]) {
  const { api, accountId, isCurrentSession } = useSession();
  const client = useQueryClient();
  return useMutation({
    networkMode: 'always', retry: false, gcTime: 0,
    mutationFn: (values: V) => {
      if (!isCurrentSession()) throw new Error(t('Oturumunuz sona erdi. Lütfen yeniden giriş yapın.'));
      assertOnline();
      return write(api, values);
    },
    onSuccess: () => {
      if (!isCurrentSession()) return;
      for (const key of invalidate) void client.invalidateQueries({ queryKey: [key, accountId] });
    },
  });
}

function unknownOpenOrderField(error: unknown): boolean {
  if (!(error instanceof ApiError) || error.status !== 400) return false;
  const raw = (error.details as { message?: unknown } | undefined)?.message;
  return [raw].flat().some((m) => typeof m === 'string' && /confirmOpenOrder should not exist/.test(m));
}

export function useStockCreate(onClose: () => void, path: StockPath, invalidate: string[]) {
  const { api, accountId, user, isCurrentSession } = useSession();
  const qc = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  /** Gönderilen isteğin kimliği: yarım kalan taslakla saklanır, yenilenen sayfa aynı isteği sürdürür. */
  const [requestId, setRequestId] = useState<string | null>(null);
  const draft = useMemo(() => createSafePost({ timeoutMs: SAVE_TIMEOUT_MS, onHold: setRequestId }), [accountId, user?.id, path]);

  async function create<T>(body: Record<string, unknown>) {
    const { force, confirmPriceDeviation, confirmOpenOrder, ...fields } = body;
    try {
      try {
        return await draft.post<T>(api, path, body, fields);
      } catch (error) {
        // Açık siparişi sormayı bilmeyen eski sunucu alanı geri çevirir; doğrulamada takılan istek yazılmaz.
        if (confirmOpenOrder === undefined || !unknownOpenOrderField(error)) throw error;
        const { confirmOpenOrder: _, ...known } = body;
        return await draft.post<T>(api, path, known, fields);
      }
    } catch (error) {
      if (isCurrentSession() && (answerLost(error) || (error instanceof ApiError && error.code === 'REQUEST_ID_REUSED'))) {
        for (const key of invalidate) void qc.invalidateQueries({ queryKey: [key, accountId] });
      }
      throw error;
    }
  }

  return {
    create,
    request: {
      id: requestId,
      resume: (id: string) => {
        draft.resume(path, id);
        setRequestId(id);
      },
    },
    close: () => draft.uncertain() ? setConfirming(true) : onClose(),
    confirmation: (
      <ConfirmDialog open={confirming} title={t('Sunucudan yanıt alınamadı.')}
        text={t('Kayıt yapılmış olabilir. Aynı bilgilerle yeniden kaydedin; ikinci kayıt açılmaz. Vazgeçerseniz önce listeyi kontrol edin.')}
        confirmLabel={t('Kapat')} onClose={() => setConfirming(false)} onConfirm={onClose} />
    ),
  };
}
