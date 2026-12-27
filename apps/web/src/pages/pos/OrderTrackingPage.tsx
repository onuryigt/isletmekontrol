import { Alert, Box, Button, LinearProgress, Paper, Stack, Typography } from '@mui/material';
import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { APP_HEADERS, API_BASE } from '../../config';

const labels = {
  RECEIVED: 'Siparişiniz alındı',
  PREPARING: 'Siparişiniz hazırlanıyor',
  READY: 'Siparişiniz hazır',
  ON_WAY: 'Siparişiniz yolda',
  COMPLETED: 'Siparişiniz tamamlandı',
  CANCELLED: 'Siparişiniz iptal edildi',
};
export type TrackingStatus = keyof typeof labels;
const finished = (status?: TrackingStatus) => status === 'CANCELLED' || status === 'COMPLETED';

export function OrderProgress({ status }: { status: TrackingStatus }) {
  const steps: TrackingStatus[] = ['RECEIVED', 'PREPARING', 'READY', 'ON_WAY', 'COMPLETED'];
  return <Stack spacing={2} role="status" aria-live="polite">
    <Typography variant="h4" component="p" fontWeight={700}>{labels[status]}</Typography>
    {status !== 'CANCELLED' && <Box aria-hidden="true" sx={{ display: 'flex', gap: 0.75 }}>
      {steps.map((step, index) => <Box key={step} sx={{ height: 6, borderRadius: 4, flex: 1,
        bgcolor: index <= steps.indexOf(status) ? 'primary.main' : 'action.disabledBackground' }} />)}
    </Box>}
  </Stack>;
}

function OrderStatus({ token }: { token: string }) {
  const [status, update] = useState<TrackingStatus>();
  const [invalid, invalidate] = useState(!/^[a-zA-Z0-9_-]{112}$/.test(token));
  const [failed, fail] = useState(false);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    if (invalid) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      if (!document.hidden) {
        const request = new AbortController();
        const cancel = () => request.abort();
        controller.signal.addEventListener('abort', cancel);
        const deadline = setTimeout(cancel, 12000);
        try {
          const res = await fetch(API_BASE + '/pos/qr/receipt-status', {
            method: 'POST', headers: { ...APP_HEADERS, 'Content-Type': 'application/json' }, credentials: 'omit', cache: 'no-store',
            body: JSON.stringify({ token }), signal: request.signal,
          });
          if (controller.signal.aborted) return;
          if (res.status === 404) { invalidate(true); return; }
          if (!res.ok) throw new Error();
          const data = await res.json();
          if (controller.signal.aborted) return;
          if (!Object.hasOwn(labels, data.status)) throw new Error();
          fail(false); update(data.status);
          if (finished(data.status)) return;
        } catch {
          if (controller.signal.aborted) return;
          fail(true);
        } finally {
          clearTimeout(deadline);
          controller.signal.removeEventListener('abort', cancel);
        }
      }
      timer = setTimeout(poll, 15000);
    }
    void poll();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [token, invalid, attempt]);

  if (invalid) return <Alert severity="warning">Takip bağlantısı geçersiz veya süresi dolmuş. Fişinizdeki QR kodu kontrol edin.</Alert>;
  return <>
    {status && <OrderProgress status={status} />}
    {!status && !failed && <LinearProgress aria-label="Sipariş durumu alınıyor" />}
    {failed ? <Alert severity="warning" action={<Button onClick={() => { fail(false); retry(n => n + 1); }}>Yenile</Button>}>Durum güncellenemedi. Bağlantınızı kontrol edin.</Alert>
      : !finished(status) && <Typography color="text.secondary">Bu sayfa 15 saniyede bir güncellenir.</Typography>}
  </>;
}

export function OrderTrackingPage() {
  const token = useLocation().hash.slice(1);
  return <Box component="main" sx={{ display: 'grid', placeItems: 'center', minHeight: 'var(--rp-screen-height, 100dvh)', p: 2 }}>
    <Paper variant="outlined" sx={{ width: '100%', maxWidth: 460, p: { xs: 3, sm: 4 } }}>
      <Stack spacing={3}>
        <Typography component="h1" variant="h6">Sipariş takibi</Typography>
        <OrderStatus key={token} token={token} />
      </Stack>
    </Paper>
  </Box>;
}
