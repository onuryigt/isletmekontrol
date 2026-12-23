import { Alert, Button, FormControlLabel, Stack, Switch, Typography } from '@mui/material';
import { useEffect, useState } from 'react';
import { t, tx } from '../../i18n';

const topics = [
  { kind: 'POS_DRAWER_OPEN', label: tx('Kasa açılışı') },
  { kind: 'POS_DELIVERY', label: tx('Paket servis') },
  { kind: 'SALES_SUSPICIOUS', label: tx('Şüpheli işlem') },
];

/** Bu cihazda açık yönetici ekranının uyarıları. Karar talepleri her zaman görünür. */
export function ApprovalNotices({ accountId, userId }: { accountId: string; userId: string }) {
  const key = 'pos-uyari/' + accountId + '/' + userId;
  const [open, setOpen] = useState(false);
  const [notice, setNotice] = useState('');
  const [muted, setMuted] = useState(() => {
    try { return (localStorage.getItem(key) ?? '').split(',').filter(Boolean); }
    catch { return []; }
  });
  useEffect(() => {
    const handle = ({ data }: MessageEvent) => {
      if (data?.accountId !== accountId || data.userId !== userId || muted.includes(data.kind)) return;
      const topic = topics.find(x => x.kind === data.kind);
      if (topic) setNotice(topic.label);
    };
    navigator.serviceWorker?.addEventListener('message', handle);
    return () => navigator.serviceWorker?.removeEventListener('message', handle);
  }, [accountId, userId, muted]);

  return <>
    <Button size="small" aria-expanded={open} onClick={() => setOpen(!open)}>{t('Bildirim tercihleri')}</Button>
    {open && <Stack>
      <Typography variant="body2">{t('Bu cihazda onay ekranı açıkken gelen uyarıları göster')}</Typography>
      {topics.map(({ kind, label }) => <FormControlLabel key={kind} label={t(label)}
        control={<Switch checked={!muted.includes(kind)} onChange={(_, on) => {
          const value = on ? muted.filter(k => k !== kind) : [...muted, kind];
          setMuted(value);
          try { localStorage.setItem(key, value.join(',')); } catch { /* Oturum boyunca geçerli. */ }
        }} />} />)}
    </Stack>}
    {notice && <Alert severity="info" onClose={() => setNotice('')}>{t('{konu} bildirimi geldi.', { konu: t(notice) })}</Alert>}
  </>;
}
