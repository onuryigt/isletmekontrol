import { Alert, Box, Button, LinearProgress, Paper, Stack, Typography } from '@mui/material';
import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { APP_HEADERS, API_BASE } from '../../config';
import { DigitalReceipt, parseReceipt } from './DigitalReceipt';
import { deviceLanguage, say } from './delivery/guestSay';
import { guestWords } from './delivery/guestWords';

const labels = {
  RECEIVED: 'Siparişiniz alındı',
  PREPARING: 'Siparişiniz hazırlanıyor',
  READY: 'Siparişiniz hazır',
  ON_WAY: 'Siparişiniz yolda',
  COMPLETED: 'Siparişiniz tamamlandı',
  CANCELLED: 'Siparişiniz iptal edildi',
} as const;
export type TrackingStatus = keyof typeof labels;
const finished = (status?: TrackingStatus) => status === 'CANCELLED' || status === 'COMPLETED';

export function OrderProgress({ status, lang = 'tr', readyIn }: { status: TrackingStatus; lang?: string; /** Hazır olmaya kalan dakika. */ readyIn?: number }) {
  const steps: TrackingStatus[] = ['RECEIVED', 'PREPARING', 'READY', 'ON_WAY', 'COMPLETED'];
  return <Stack spacing={2} role="status" aria-live="polite">
    <Typography variant="h4" component="p" fontWeight={700}>{say(lang, labels[status])}</Typography>
    {!!readyIn && <Typography>{say(lang, 'Yaklaşık {n} dakikaya hazır olur.', { n: readyIn })}</Typography>}
    {status !== 'CANCELLED' && <Box aria-hidden="true" sx={{ display: 'flex', gap: 0.75 }}>
      {steps.map((step, index) => <Box key={step} sx={{ height: 6, borderRadius: 4, flex: 1,
        bgcolor: index <= steps.indexOf(status) ? 'primary.main' : 'action.disabledBackground' }} />)}
    </Box>}
  </Stack>;
}

function OrderStatus({ token, lang, trackingOnly = false }: { token: string; lang: string; trackingOnly?: boolean }) {
  const navigate = useNavigate();
  const mode = useRef<'unknown' | 'receipt' | 'tracking'>(trackingOnly ? 'tracking' : 'unknown');
  const [receipt, show] = useState<ReturnType<typeof parseReceipt>>();
  const [track, toggle] = useState(false);
  const [status, update] = useState<TrackingStatus>();
  const [readyIn, setReadyIn] = useState<number>();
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
          const post = (path: string) => fetch(API_BASE + path, {
            method: 'POST', headers: { ...APP_HEADERS, 'Content-Type': 'application/json' }, credentials: 'omit', cache: 'no-store',
            body: JSON.stringify({ token }), signal: request.signal,
          });
          if (mode.current !== 'tracking') {
            const response = await post('/pos/qr/receipt');
            request.signal.throwIfAborted();
            if (response.status === 404 && mode.current === 'unknown') {
              mode.current = 'tracking';
            } else {
              if (response.status === 404) { invalidate(true); return; }
              if (!response.ok) throw new Error();
              const bill = parseReceipt(await response.json(), lang);
              request.signal.throwIfAborted();
              mode.current = 'receipt';
              fail(false); show(bill);
              if (bill.status === 'PAID') return;
            }
          }
          if (mode.current === 'tracking') {
            const res = await post('/pos/qr/receipt-status');
            request.signal.throwIfAborted();
            if (res.status === 404) { invalidate(true); return; }
            if (!res.ok) throw new Error();
            const data = await res.json();
            request.signal.throwIfAborted();
            if (!Object.hasOwn(labels, data.status)) throw new Error();
            fail(false); update(data.status); setReadyIn(typeof data.readyIn === 'number' ? data.readyIn : undefined);
            if (finished(data.status)) return;
          }
        } catch {
          if (controller.signal.aborted) return;
          show(undefined); fail(true);
        } finally {
          clearTimeout(deadline);
          controller.signal.removeEventListener('abort', cancel);
        }
      }
      timer = setTimeout(poll, 15000);
    }
    void poll();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [token, invalid, attempt, lang]);

  if (invalid) return <Alert severity="warning">{say(lang, 'Takip bağlantısı geçersiz veya süresi dolmuş. Fişinizdeki QR kodu kontrol edin.')}</Alert>;
  if (receipt) return <>
    <DigitalReceipt lang={lang} bill={receipt} onClaim={(appToken) => void navigate('/uye#' + appToken, { state: { receipt: token } })} refresh={() => { show(undefined); retry(n => n + 1); }} />
    <Stack sx={{ displayPrint: 'none' }} spacing={1}>
      <Button aria-expanded={track} onClick={() => toggle(!track)}>{say(lang, track ? 'Takibi gizle' : 'Sipariş takibi')}</Button>
      {track && <OrderStatus token={token} lang={lang} trackingOnly />}
    </Stack>
  </>;
  return <>
    {status && !trackingOnly && <Typography component="h1" variant="h6">{say(lang, 'Sipariş takibi')}</Typography>}
    {status && <OrderProgress status={status} lang={lang} readyIn={failed ? undefined : readyIn} />}
    {!status && !failed && <LinearProgress aria-label={say(lang, 'Sipariş durumu alınıyor')} />}
    {failed ? <Alert severity="warning" action={<Button onClick={() => { fail(false); retry(n => n + 1); }}>{guestWords(lang).refresh}</Button>}>{say(lang, 'Durum güncellenemedi. Bağlantınızı kontrol edin.')}</Alert>
      : !finished(status) && <Typography color="text.secondary">{say(lang, 'Bu sayfa 15 saniyede bir güncellenir.')}</Typography>}
  </>;
}

export function OrderTrackingPage() {
  const token = useLocation().hash.slice(1);
  const [lang] = useState(() => deviceLanguage());
  return <Box component="main" lang={lang} dir={lang === 'ar' ? 'rtl' : 'ltr'} sx={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', '@media print': { display: 'block', minHeight: 0, p: 0 }, placeItems: 'center', minHeight: 'var(--rp-screen-height, 100dvh)', p: 2 }}>
    <Paper variant="outlined" sx={{ minWidth: 0, width: '100%', maxWidth: 460, overflowWrap: 'anywhere', '@media print': {
        border: 0, p: 0, maxWidth: 'none', bgcolor: 'common.white', color: 'common.black',
        '& .MuiTypography-root': { color: 'inherit' },
        '& .MuiDivider-root': { borderColor: 'grey.600' },
      }, p: { xs: 3, sm: 4 } }}>
      <Stack spacing={3}>
        <OrderStatus key={token} token={token} lang={lang} />
      </Stack>
    </Paper>
  </Box>;
}
