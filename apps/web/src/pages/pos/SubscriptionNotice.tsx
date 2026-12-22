import { registerLink } from '../../lib/roofLinks';
import { Alert, Button } from '@mui/material';
import { useEffect, useState } from 'react';
import type { PosApi } from './posApi';
import { useLanguage } from './terminalLanguage';

export function SubscriptionNotice({ api, online, onFatal }: { api: PosApi; online: boolean; onFatal(e: unknown): boolean }) {
  const [data, setData] = useState<Awaited<ReturnType<PosApi['subscription']>>>();
  const { t } = useLanguage();
  useEffect(() => {
    if (!online) return;
    let active = true;
    let busy = false;
    const refresh = async () => {
      if (busy) return;
      busy = true;
      try {
        const result = await api.subscription();
        if (active) setData(result);
      } catch (e) {
        if (active) { setData(undefined); onFatal(e); }
      } finally { busy = false; }
    };
    void refresh();
    const timer = setInterval(refresh, 600_000);
    return () => { active = false; clearInterval(timer); };
  }, [api, online, onFatal]);

  if (!online || !data?.visible || (!data.due && !data.missing)) return null;
  const p = data.payment;
  return <Alert role="status" severity="warning" sx={{ position: 'fixed', bottom: 76, right: 12, maxWidth: '92vw', zIndex: 1200 }}
    onClose={() => setData(undefined)}>
    {data.due && <div>{t('Ödenmemiş abonelik faturası', 'Unpaid subscription')}
      {p && ' · ' + p.periodStart.slice(0, 10) + ' → ' + p.periodEnd.slice(0, 10) + ' · ' + (p.totalKurus / 100).toLocaleString('tr-TR', { minimumFractionDigits: 2 }) + ' ' + p.currency}</div>}
    {data.missing && <div>{t('Fatura bilgileri eksik.', 'Billing details missing.')}</div>}
    <Button href={registerLink('billing')} target="_blank" rel="noopener">{t('Aboneliği aç', 'View subscription')}</Button>
  </Alert>;
}
