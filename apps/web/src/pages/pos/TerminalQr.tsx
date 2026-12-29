import QrCodeIcon from '@mui/icons-material/QrCode';
import { Alert, Box, Button, Dialog, LinearProgress, Stack, Typography } from '@mui/material';
import { useLocation } from 'react-router-dom';
import { useEffect, useRef, useState } from 'react';
import { errorText } from '../../components/common';
import type { StaffSession } from '../../lib/pos';
import { useSession } from '../../lib/session';
import { useClock, useOnline } from './hooks';
import type { LoginQr, PosApi } from './posApi';
import { useLanguage } from './terminalLanguage';

export function TerminalQr({ api, onSession, qrOnly = false }: { api: PosApi; qrOnly?: boolean; onSession(s: StaffSession): void }) {
  const [open, setOpen] = useState(false);
  const online = useOnline();
  const { t } = useLanguage();
  useEffect(() => { if (!online) setOpen(false); }, [online]);
  if (!online) return null;
  const label = qrOnly ? t('QR kodu göster', 'Show QR code') : t('Telefonla giriş', 'Sign in by phone');
  return <>
    <Button variant={qrOnly ? "contained" : "text"} startIcon={<QrCodeIcon />} sx={{ minHeight: 48 }} onClick={() => setOpen(true)}>{label}</Button>
    {open && <Dialog open slotProps={{ paper: { 'aria-label': label } }} onClose={() => setOpen(false)}>
      <PhoneCode api={api} onSession={onSession} close={() => setOpen(false)} />
    </Dialog>}
  </>;
}

function PhoneCode({ api, onSession, close }: { api: PosApi; onSession(s: StaffSession): void; close(): void }) {
  const [qr, setQr] = useState<LoginQr>();
  const [failed, setFailed] = useState(false);
  const callbacks = useRef({ onSession, close });
  callbacks.current = { onSession, close };
  const now = useClock();
  const { t } = useLanguage();
  useEffect(() => {
    let active = true;
    let code: LoginQr | undefined;
    let timer: ReturnType<typeof setTimeout>;
    const until = Date.now() + 60000;
    function cancel() {
      active = false;
      clearTimeout(timer);
      callbacks.current.close();
    }
    function hidden() { if (document.hidden) cancel(); }
    const valid = () => active && !document.hidden && navigator.onLine !== false && Date.now() < until;
    async function poll() {
      if (!valid()) return;
      try {
        if (!code || Date.parse(code.expiresAt) <= Date.now()) {
          code = await api.qr();
          if (valid()) setQr(code);
        } else {
          const answer = await api.consume(code.token);
          if ('sessionToken' in answer) {
            if (valid()) {
              cancel();
              callbacks.current.onSession(answer);
            }
            return;
          }
        }
        if (valid()) timer = setTimeout(poll, 1200);
      } catch {
        if (valid()) { setQr(undefined); setFailed(true); }
      }
    }
    const timeout = setTimeout(cancel, 60000);
    document.addEventListener('visibilitychange', hidden);
    window.addEventListener('offline', cancel);
    if (document.hidden) cancel();
    else void poll();
    return () => {
      active = false;
      clearTimeout(timer);
      clearTimeout(timeout);
      document.removeEventListener('visibilitychange', hidden);
      window.removeEventListener('offline', cancel);
    };
  }, [api]);
  const left = qr ? Math.max(0, Date.parse(qr.expiresAt) - now.getTime()) : 0;
  return <Stack alignItems="center" spacing={2} sx={{ p: 3 }}>
    <Typography component="h2" variant="h6">{t('Telefonla giriş', 'Sign in by phone')}</Typography>
    {failed ? <Alert severity="warning">{t('Bağlantı hatası', 'Connection error')}</Alert> : <>
      {qr && left > 0 && <Box component="img" sx={{ bgcolor: 'white', p: 1 }} width={192} height={192} src={'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(qr.svg)} alt="Terminal QR" />}
      <LinearProgress aria-label="QR" sx={{ width: 192 }} variant={left ? 'determinate' : 'indeterminate'} value={Math.min(100, left / 300)} />
    </>}
    <Button sx={{ minHeight: 48 }} onClick={close}>{t('Vazgeç', 'Cancel')}</Button>
  </Stack>;
}

export function ConfirmTerminalPage() {
  const { api } = useSession();
  const location = useLocation();
  const [result, setResult] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  if (result) return <Alert severity="success">{result}</Alert>;
  return <Stack spacing={2}>
    <Typography variant="h5" component="h1">Satış terminaline giriş</Typography>
    <Typography>Yalnızca önünüzdeki terminalden okuttuğunuz kodu onaylayın. Bu terminalde adınıza satış yapılabilecek.</Typography>
    {error && <Alert severity="error">{error}</Alert>}
    <Button disabled={busy} variant="contained" onClick={() => {
      setBusy(true);
      api.post<{ terminal: string; branch: string }>('/pos/terminal/qr/confirm', { token: location.hash.slice(1) })
        .then(r => setResult('Bu terminale giriş yapıldı · ' + r.branch + ' · ' + r.terminal), e => setError(errorText(e))).finally(() => setBusy(false));
    }}>Girişi onayla</Button>
  </Stack>;
}
