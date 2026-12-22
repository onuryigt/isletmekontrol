import { Alert, Button, LinearProgress, Stack, Typography } from '@mui/material';
import { type QueryClient, useQueryClient } from '@tanstack/react-query';
import { useLayoutEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';

import { ErrorAlert } from '../../components/common';
import { t } from '../../i18n';
import { useSession } from '../../lib/session';

// Yalnız açık panelde, yalnız dosya adı ve hedefi. Dosya ya da oturum
// anahtarı bildirimle taşınmaz ve tarayıcı deposuna yazılmaz.
type Notice = { name: string; path: string; href?: string; invalidate: string[] };
const receivers = new WeakMap<QueryClient, (notice: Notice) => void>();
const financialWarnings = new WeakMap<QueryClient, (type: 'unknown' | 'rejected') => void>();

export function reportRejectedRecord(client: QueryClient) {
  financialWarnings.get(client)?.('rejected');
}

export function reportUnconfirmedRecord(client: QueryClient) {
  financialWarnings.get(client)?.('unknown');
}

export function reportMissingDocument(client: QueryClient, notice: Notice) {
  receivers.get(client)?.(notice);
}

export async function duringTransfer<T>(send: () => Promise<T>) {
  const warn = (event: BeforeUnloadEvent) => {
    event.preventDefault();
    event.returnValue = '';
  };
  window.addEventListener('beforeunload', warn);
  try { return await send(); }
  finally { window.removeEventListener('beforeunload', warn); }
}

function MissingDocument({ notice, dismiss }: { notice: Notice; dismiss(): void }) {
  const client = useQueryClient();
  const { api, isCurrentSession } = useSession();
  const sending = useRef(false);
  const picker = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  async function attach(file: File) {
    if (sending.current || !isCurrentSession()) return;
    sending.current = true;
    setBusy(true);
    setError(null);
    try {
      const data = new FormData();
      data.append('file', file);
      await duringTransfer(() => api.upload(notice.path, data));
      if (!isCurrentSession()) return;
      for (const key of notice.invalidate) void client.invalidateQueries({ queryKey: [key] });
      dismiss();
    } catch (e) {
      if (isCurrentSession()) setError(e);
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  return (
    <Alert severity="warning" sx={{ mb: 1.5 }} onClose={busy ? undefined : dismiss}>
      <Stack spacing={0.75}>
        <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>{t('Kayıt tamamlandı ama dosya yüklenemedi.')} <bdi>{notice.name}</bdi></Typography>
        {busy && <LinearProgress aria-label={t('Yükleniyor…')} />}
        <ErrorAlert error={error} />
        <Stack direction="row" spacing={1}>
          <Button disabled={busy} variant="outlined" size="small" onClick={() => picker.current?.click()}>
            {t('Dosya seç')}
          </Button>
          <input ref={picker} hidden type="file" accept="image/png,image/jpeg,image/webp,application/pdf" disabled={busy}
            onChange={e => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) void attach(file);
            }} />
          {notice.href && <Button component={Link} to={notice.href} size="small">{t('Belgeyi aç')}</Button>}
        </Stack>
      </Stack>
    </Alert>
  );
}

export function DocumentNotices() {
  const client = useQueryClient();
  const [notices, setNotices] = useState<Notice[]>([]);
  const [uncertain, setUncertain] = useState(false);
  const [rejected, setRejected] = useState(false);
  useLayoutEffect(() => {
    receivers.set(client, n => setNotices(prev => [...prev.filter(p => p.path !== n.path), n]));
    financialWarnings.set(client, type => type === 'rejected' ? setRejected(true) : setUncertain(true));
    return () => { receivers.delete(client); financialWarnings.delete(client); };
  }, [client]);
  return <>
    {rejected && <Alert severity="error" onClose={() => setRejected(false)}>
      {t('Sayfadan ayrılırken gönderdiğiniz işlem kaydedilmedi.')}
    </Alert>}
    {uncertain && <Alert severity="warning" onClose={() => setUncertain(false)}>
      {t('Kayıt doğrulanamadı')} · {t('Yeni kayıt açmadan önce işlemi yaptığınız hesaptaki listeyi kontrol edin.')}
    </Alert>}
    {notices.map(n => <MissingDocument key={n.path} notice={n}
      dismiss={() => setNotices(prev => prev.filter(item => item !== n))} />)}
  </>;
}
