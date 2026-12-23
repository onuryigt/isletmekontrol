import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';

import { ApiError } from '../../api/client';
import { PERSON_INVALIDATE } from '../../lib/personnel';

// Kayıt değişmişse eski form ikinci kez gönderilmez. Belirsiz sonuçta da kart tekrar okunur.
export function usePersonConflict(error: unknown) {
  const qc = useQueryClient();
  const conflict = error instanceof ApiError && error.code === 'MEMBER_CHANGED';
  useEffect(() => {
    if (!error || (!conflict && error instanceof ApiError && error.status >= 400 && error.status < 500 && error.status !== 408)) return;
    for (const key of [...PERSON_INVALIDATE, 'branch-staff', 'departure-check']) {
      void qc.invalidateQueries({ queryKey: [key] });
    }
  }, [error, conflict, qc]);
  return conflict;
}
