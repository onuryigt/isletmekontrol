/** Dijital fişteki "Puanımı al" düğmesiyle gelen müşteri: fişin puanı girişten sonra kendiliğinden karta yazılır. */
import { Alert, Button } from '@mui/material';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';

import { ApiError } from '../../api/client';
import { t } from '../../i18n';
import { fmtMoney } from '../../lib/format';
import { useSession } from '../../lib/session';

/**
 * Fişin kodu yalnız sayfa geçiş bilgisinde taşınır: adreste görünmez, telefonda saklanmaz. Kesin yanıttan sonra
 * oradan silinir: sayfa yenilenince yeniden istenmez. Yazı, üye çıkış yapana kadar ekranda kalır.
 */
export function useClaimedReceipt() {
  const location = useLocation(), navigate = useNavigate();
  const [receipt, setReceipt] = useState(() => {
    const kept = (location.state as { receipt?: unknown } | null)?.receipt;
    return typeof kept === 'string' ? kept : null;
  });
  const settled = useRef(false), open = useRef(true);
  useEffect(() => { open.current = true; return () => { open.current = false; }; }, []);
  return {
    receipt,
    settle() {
      settled.current = true;
      // Yanıt gelmeden geri dönen müşteri bu sayfaya geri çekilmez.
      if (open.current) void navigate({ pathname: location.pathname, search: location.search, hash: location.hash }, { replace: true, state: null });
    },
    /** Üye çıktı: yanıtı alınmış fiş sonraki girişte denenmez; oturumu düşen üyenin fişi kalır. */
    signedOut() { if (settled.current) setReceipt(null); },
  };
}

/** Sunucunun kesin yanıtı yinelemekle değişmez; bağlantı koptuysa ya da oturum düştüyse aynı fiş güvenle yeniden istenir. */
const statusOf = (error: unknown) => (error instanceof ApiError ? error.status : 0);
const isFinal = (status: number) => status >= 400 && status < 500 && status !== 408 && status !== 429;

export function ReceiptClaim({ session, receipt, type, onSettled }: { session: string; receipt: string; type: string; onSettled(): void }) {
  const { api } = useSession();
  const qc = useQueryClient();
  const claim = useMutation({
    mutationFn: () => api.post<{ points: number }>('/mobile-app/receipt-claim', { token: receipt }, { account: false, headers: { 'x-member-session': session } }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['uye-me'] }); onSettled(); },
    onError: (e) => { const s = statusOf(e); if (isFinal(s) && s !== 401) onSettled(); },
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
  return <Alert severity="warning" action={isFinal(statusOf(claim.error)) ? undefined : <Button color="inherit" onClick={() => mutate()}>{t('Yeniden dene')}</Button>}>
    {claim.error.message}
  </Alert>;
}
