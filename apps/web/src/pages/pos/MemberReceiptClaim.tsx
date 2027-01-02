/** Dijital fişteki "Puanımı al" düğmesiyle gelen müşteri: fişin puanı girişten sonra kendiliğinden karta yazılır. */
import { Alert, Button } from '@mui/material';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';

import { ApiError } from '../../api/client';
import { t } from '../../i18n';
import { fmtMoney } from '../../lib/format';
import { useSession } from '../../lib/session';

/** Fişin kodu yalnız sayfa geçiş bilgisinde taşınır: adreste görünmez, telefonda saklanmaz. */
export function useClaimedReceipt(): string | null {
  const receipt = (useLocation().state as { receipt?: unknown } | null)?.receipt;
  return typeof receipt === 'string' ? receipt : null;
}

export function ReceiptClaim({ session, receipt, type }: { session: string; receipt: string; type: string }) {
  const { api } = useSession();
  const qc = useQueryClient();
  const claim = useMutation({
    mutationFn: () => api.post<{ points: number }>('/mobile-app/receipt-claim', { token: receipt }, { account: false, headers: { 'x-member-session': session } }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['uye-me'] }),
  });
  const { mutate } = claim;
  const asked = useRef(false);
  useEffect(() => {
    if (asked.current) return;
    asked.current = true;
    mutate();
  }, [mutate]);
  if (claim.data) return <Alert severity="success" role="status">{type === 'STAMP' ? t('Fişinizden {n} damga kazandınız.', { n: claim.data.points }) : t('Fişinizden {tutar} puan kazandınız.', { tutar: fmtMoney(claim.data.points) })}</Alert>;
  if (!claim.error) return <Alert severity="info" role="status">{t('Fişinizin puanı yazılıyor…')}</Alert>;
  // Sunucunun kesin yanıtı yinelemekle değişmez; bağlantı kopmuşsa aynı fiş güvenle yeniden istenir.
  const status = claim.error instanceof ApiError ? claim.error.status : 0;
  const final = status >= 400 && status < 500 && status !== 408 && status !== 429;
  return <Alert severity="warning" action={final ? undefined : <Button color="inherit" onClick={() => mutate()}>{t('Yeniden dene')}</Button>}>
    {claim.error.message}
  </Alert>;
}
