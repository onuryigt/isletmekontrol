import { onlineManager, useMutation, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';

import { ApiError, type Api } from '../../../api/client';
import { ConfirmDialog } from '../../../components/common';
import { t } from '../../../i18n';
import { answerLost, createSafePost } from '../../../lib/safePost';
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
      if (!onlineManager.isOnline()) throw new ApiError(0, t('Sunucuya ulaşılamadı. İnternet bağlantınızı kontrol edin.'));
      return write(api, values);
    },
    onSuccess: () => {
      if (!isCurrentSession()) return;
      for (const key of invalidate) void client.invalidateQueries({ queryKey: [key, accountId] });
    },
  });
}

export function useStockCreate(onClose: () => void, path: StockPath, invalidate: string[]) {
  const { api, accountId, user, isCurrentSession } = useSession();
  const qc = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const draft = useMemo(() => createSafePost({ timeoutMs: 45_000 }), [accountId, user?.id, path]);

  async function create<T>(body: Record<string, unknown>) {
    const { force, confirmPriceDeviation, ...fields } = body;
    try {
      return await draft.post<T>(api, path, body, fields);
    } catch (error) {
      if (isCurrentSession() && (answerLost(error) || (error instanceof ApiError && error.code === 'REQUEST_ID_REUSED'))) {
        for (const key of invalidate) void qc.invalidateQueries({ queryKey: [key, accountId] });
      }
      throw error;
    }
  }

  return {
    create,
    close: () => draft.uncertain() ? setConfirming(true) : onClose(),
    confirmation: (
      <ConfirmDialog open={confirming} title={t('Sunucudan yanıt alınamadı.')}
        text={t('Kayıt yapılmış olabilir. Aynı bilgilerle yeniden kaydedin; ikinci kayıt açılmaz. Vazgeçerseniz önce listeyi kontrol edin.')}
        confirmLabel={t('Kapat')} onClose={() => setConfirming(false)} onConfirm={onClose} />
    ),
  };
}
