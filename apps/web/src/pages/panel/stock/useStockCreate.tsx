import { useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';

import { ApiError } from '../../../api/client';
import { ConfirmDialog } from '../../../components/common';
import { t } from '../../../i18n';
import { answerLost, createSafePost } from '../../../lib/safePost';
import { useSession } from '../../../lib/session';

type StockPath = '/stock/entries' | '/stock/wastes' | '/stock/transfers';

export function useStockCreate(onClose: () => void, path: StockPath, invalidate: string[]) {
  const { api, accountId, user, isCurrentSession } = useSession();
  const qc = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const draft = useMemo(() => createSafePost({ timeoutMs: 45_000 }), [accountId, user?.id, path]);

  async function create<T>(body: Record<string, unknown>) {
    if (!isCurrentSession()) throw new Error(t('Oturumunuz sona erdi. Lütfen yeniden giriş yapın.'));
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
