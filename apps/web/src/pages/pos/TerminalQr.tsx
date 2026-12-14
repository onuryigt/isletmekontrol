import { Alert, Box, Button, LinearProgress, Stack, Typography } from '@mui/material';
import { useLocation } from 'react-router-dom';
import { useEffect, useRef, useState } from 'react';
import { errorText } from '../../components/common';
import type { StaffSession } from '../../lib/pos';
import { useSession } from '../../lib/session';
import { useClock, useOnline } from './hooks';
import type { LoginQr, PosApi } from './posApi';
import { useLanguage } from './terminalLanguage';

export function TerminalQr({ api, onSession }: { api: PosApi; onSession(s: StaffSession): void }) {
  const image = useRef<HTMLImageElement>(null);
  const [qr, setQr] = useState<LoginQr>();
  const now = useClock();
  const online = useOnline();
  const { t } = useLanguage();
  useEffect(() => {
    if (!online) return;
    let active = true;
    let code: LoginQr | undefined;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      let delay = 1200;
      try {
        if (!code || Date.parse(code.expiresAt) <= Date.now()) {
          code = await api.qr();
          if (active) setQr(code);
        } else {
          const answer = await api.consume(code.token);
          if ('sessionToken' in answer) {
            if (active) onSession(answer);
            return;
          }
        }
      } catch {
        code = undefined;
        if (active) setQr(undefined);
        delay = 5000;
      }
      if (active) timer = setTimeout(poll, delay);
    }
    void poll();
    return () => { active = false; clearTimeout(timer); };
  }, [api, online, onSession]);
  if (!online || !qr) return null;
  const left = Math.max(0, Date.parse(qr.expiresAt) - now.getTime());
  return <Stack alignItems="center" spacing={1} sx={{ p: 1 }}>
    <Button onClick={() => image.current?.scrollIntoView({ block: 'center' })}>
      {t('Telefonla giriş', 'Sign in by phone')}
    </Button>
    {left > 0 && <Box component="img" ref={image} width={176} height={176} src={'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(qr.svg)} alt="Terminal QR" />}
    <LinearProgress aria-label="QR süresi" sx={{ width: 176 }} variant="determinate" value={Math.min(100, left / 300)} />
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
