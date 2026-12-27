import { useQueryClient } from '@tanstack/react-query';
import { useRef } from 'react';

import { ApiError } from '../../../api/client';
import { useSession } from '../../../lib/session';

type Body = Record<string, unknown>;

/**
 * Her yeni kayıt penceresi tek taslaktır. Yanıt kaybolursa veya bir uyarı
 * onaylanırsa aynı işlemi yeniden gönder. Pencere kapanınca kimliği bırak.
 * Fotoğraflar ayrı istekle yüklendiği için stok hareketinin parçası değildir.
 */
export function useStockCreate(path: '/stock/entries' | '/stock/wastes' | '/stock/transfers', invalidate: string[]) {
  const { api, accountId } = useSession();
  const qc = useQueryClient();
  const draft = useRef<{ content: string; id: string } | null>(null);

  return async function create<T>(body: Body) {
    const { force, confirmPriceDeviation, ...fields } = body;
    const content = JSON.stringify([accountId, path, fields]);
    if (draft.current?.content !== content) draft.current = { content, id: crypto.randomUUID() };
    const request = draft.current;
    try {
      return await api.post<T>(path, { ...body, clientRequestId: request.id });
    } catch (error) {
      if (error instanceof ApiError && error.code === 'REQUEST_ID_REUSED') {
        // Otomatik yeniden gönderme yok. Önce güncel listeyi getir ve hatayı göster.
        await Promise.all(invalidate.map(key => qc.invalidateQueries({ queryKey: [key, accountId] })));
        if (draft.current === request) draft.current = null;
      }
      throw error;
    }
  };
}
