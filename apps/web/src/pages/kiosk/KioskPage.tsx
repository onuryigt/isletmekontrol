import FullscreenIcon from '@mui/icons-material/Fullscreen';
import RefreshIcon from '@mui/icons-material/Refresh';
import { Alert, Box, Button, CircularProgress, Stack, TextField, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { ApiError, createApi } from '../../api/client';
import type { KioskQr } from '../../api/types';
import { errorText } from '../../components/common';
import { BRAND } from '../../config';
import { fmtLongDay, timeOf } from '../../lib/format';
import { useSession } from '../../lib/session';

/** Kiosk cihaz anahtarı bu tarayıcıda saklanır; kişinin oturumundan ayrıdır. */
export const KIOSK_TOKEN_KEY = 'ik.kiosk';
/** Kioskun modu (41. aşama): giriş-çıkış ya da mola kodu. Cihazda kalır. */
export const KIOSK_MODE_KEY = 'ik.kiosk.mode';
export type KioskMode = 'shift' | 'break';

function readMode(): KioskMode {
  try {
    return localStorage.getItem(KIOSK_MODE_KEY) === 'break' ? 'break' : 'shift';
  } catch {
    return 'shift';
  }
}
function writeMode(m: KioskMode) {
  try {
    localStorage.setItem(KIOSK_MODE_KEY, m);
  } catch {
    /* gizli sekme: yalnızca bellekte */
  }
}

function readToken() {
  try {
    return localStorage.getItem(KIOSK_TOKEN_KEY);
  } catch {
    return null;
  }
}
function writeToken(v: string | null) {
  try {
    if (v) localStorage.setItem(KIOSK_TOKEN_KEY, v);
    else localStorage.removeItem(KIOSK_TOKEN_KEY);
  } catch {
    /* gizli sekme: yalnızca bellekte */
  }
}

interface PairResponse {
  deviceToken: string;
  kiosk: { id: string; name: string; branchName: string; businessName: string };
}

/**
 * Şubedeki tablet/ekran için tam ekran kiosk. Cihaz bir kez yönetici panelinden
 * alınan kodla eşleştirilir; sonra yalnızca her 20 saniyede değişen QR gösterilir.
 */
export function KioskPage() {
  const { fetchImpl } = useSession();
  const [token, setToken] = useState<string | null>(() => readToken());
  const tokenRef = useRef(token);
  tokenRef.current = token;
  const api = useMemo(() => createApi({ getToken: () => tokenRef.current, getAccountId: () => null, fetchImpl }), [fetchImpl]);

  const unpair = useCallback(() => {
    writeToken(null);
    setToken(null);
  }, []);

  if (!token) {
    return (
      <PairForm
        onPair={async (code) => {
          const res = await api.post<PairResponse>('/kiosk/pair', { code }, { account: false });
          writeToken(res.deviceToken);
          setToken(res.deviceToken);
        }}
      />
    );
  }
  return <QrScreen get={(mode) => api.get<KioskQr>(mode === 'break' ? '/kiosk/qr?mode=break' : '/kiosk/qr', { account: false })} onUnpaired={unpair} />;
}

function PairForm({ onPair }: { onPair(code: string): Promise<void> }) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await onPair(code.trim());
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  }
  return (
    <Box sx={{ minHeight: 'var(--rp-screen-height, 100dvh)', display: 'grid', placeItems: 'center', p: 3, bgcolor: 'background.default' }}>
      <Box component="form" onSubmit={submit} noValidate sx={{ width: '100%', maxWidth: 420 }}>
        <Typography variant="h4" component="h1" fontWeight={700} gutterBottom>
          Kiosk kurulumu
        </Typography>
        <Typography color="text.secondary" sx={{ mb: 3 }}>
          {BRAND} yönetim panelinde Giriş-çıkış › Kiosk ve QR bölümünden kiosk ekleyin ve verilen kodu buraya girin. Bu cihaz bundan sonra yalnızca o şubenin giriş QR'ını gösterir.
        </Typography>
        {!!error && (
          <Alert severity="error" sx={{ mb: 2 }}>
            {errorText(error)}
          </Alert>
        )}
        <Stack spacing={2}>
          <TextField
            label="Eşleştirme kodu"
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
            autoFocus
            autoComplete="off"
            placeholder="ABCD-2345"
            slotProps={{ htmlInput: { style: { fontFamily: 'monospace', fontSize: 24, letterSpacing: 3 }, maxLength: 20 } }}
          />
          <Button type="submit" variant="contained" size="large" disabled={busy || code.replace(/[^A-Za-z0-9]/g, '').length < 8}>
            Eşleştir
          </Button>
        </Stack>
      </Box>
    </Box>
  );
}

function useClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);
  return now;
}

function QrScreen({ get, onUnpaired }: { get(mode: KioskMode): Promise<KioskQr>; onUnpaired(): void }) {
  const [mode, setMode] = useState<KioskMode>(() => readMode());
  const [qr, setQr] = useState<KioskQr | null>(null);
  const [error, setError] = useState<unknown>(null);
  const now = useClock();
  const getRef = useRef(get);
  getRef.current = get;
  // Geri sayım: kodun yenileneceği an (cihaz saatiyle) ve kodun toplam ömrü.
  const [deadline, setDeadline] = useState<{ at: number; total: number } | null>(null);
  // Elle yenileme: değişince kod hemen yeniden istenir.
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    async function load() {
      try {
        const next = await getRef.current(mode);
        if (stopped) return;
        setQr(next);
        setError(null);
        // Sunucu saatine göre bir sonraki yenileme; cihaz saati yanlış olsa da doğru çalışır.
        const wait = new Date(next.refreshAt).getTime() - new Date(next.serverTime).getTime();
        const delay = Math.min(Math.max(wait + 300, 2_000), 30_000);
        setDeadline({ at: Date.now() + delay, total: delay });
        timer = setTimeout(() => void load(), delay);
      } catch (err) {
        if (stopped) return;
        if (err instanceof ApiError && err.status === 401) {
          onUnpaired();
          return;
        }
        setQr(null);
        setError(err);
        setDeadline(null);
        timer = setTimeout(() => void load(), err instanceof ApiError && err.status === 403 ? 60_000 : 10_000);
      }
    }
    void load();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  }, [onUnpaired, mode, reload]);

  const fullscreen = () => {
    void document.documentElement.requestFullscreen?.().catch(() => undefined);
  };
  const src = qr ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(qr.svg)}` : null;

  return (
    <Box sx={{ minHeight: 'var(--rp-screen-height, 100dvh)', bgcolor: 'background.paper', color: 'text.primary', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', p: 3, position: 'relative' }}>
      <Button size="small" startIcon={<FullscreenIcon />} onClick={fullscreen} sx={{ position: 'absolute', top: 12, right: 12 }}>
        Tam ekran
      </Button>
      {qr && (
        <Typography variant="h5" component="h1" fontWeight={700} textAlign="center">
          {qr.kiosk.businessName} · {qr.kiosk.branchName}
        </Typography>
      )}
      <Typography sx={{ fontSize: 56, fontWeight: 700, lineHeight: 1.2 }} aria-label="Saat">
        {timeOf(now)}
      </Typography>
      <Typography color="text.secondary" sx={{ mb: 2 }}>
        {fmtLongDay(now)}
      </Typography>
      <ToggleButtonGroup
        exclusive
        color="primary"
        value={mode}
        onChange={(_, v: KioskMode | null) => {
          if (!v || v === mode) return;
          writeMode(v);
          setQr(null);
          setMode(v);
        }}
        aria-label="Kiosk modu"
        sx={{ mb: 2 }}
      >
        <ToggleButton value="shift" sx={{ px: 3 }}>
          Giriş / Çıkış
        </ToggleButton>
        <ToggleButton value="break" sx={{ px: 3 }}>
          Mola başlat / bitir
        </ToggleButton>
      </ToggleButtonGroup>
      {src ? (
        <>
          <Box component="img" src={src} alt={mode === 'break' ? 'Mola QR kodu' : 'Giriş-çıkış QR kodu'} sx={{ width: 'min(62vmin, 520px)', height: 'min(62vmin, 520px)', imageRendering: 'pixelated' }} />
          <Typography variant="h6" sx={{ mt: 2 }} textAlign="center">
            {mode === 'break' ? 'Molayı başlatmak ya da bitirmek için telefonunuzla okutun' : 'Giriş ya da çıkış için telefonunuzla okutun'}
          </Typography>
          {qr?.code && (
            <Box sx={{ mt: 1.5, textAlign: 'center' }} role="group" aria-label="Sayısal kod">
              <Typography variant="body2" color="text.secondary">
                Kamera yoksa uygulamada bu kodu yazın
              </Typography>
              <Typography sx={{ fontFamily: 'monospace', fontSize: 44, fontWeight: 700, letterSpacing: 10, lineHeight: 1.2 }}>{qr.code}</Typography>
            </Box>
          )}
          <RefreshCountdown deadline={deadline} now={now} onRefresh={() => setReload((n) => n + 1)} />
        </>
      ) : error ? (
        <Alert severity="warning" sx={{ maxWidth: 480 }}>
          {errorText(error)} Bağlantı düzelince QR kendiliğinden görünür.
        </Alert>
      ) : (
        <Typography color="text.secondary">QR hazırlanıyor…</Typography>
      )}
    </Box>
  );
}

/**
 * Kodun yenilenmesine kalan süre: halka ve saniye. Ekran fotoğrafıyla
 * uzaktan giriş yapılmasın diye kod kısa ömürlüdür; "Yenile" hemen yeni kod ister.
 */
export function RefreshCountdown({ deadline, now, onRefresh }: { deadline: { at: number; total: number } | null; now: Date; onRefresh(): void }) {
  const left = deadline ? Math.max(0, Math.ceil((deadline.at - now.getTime()) / 1000)) : null;
  const pct = deadline && left !== null ? Math.min(100, (left * 1000 * 100) / deadline.total) : 0;
  return (
    <Stack direction="row" spacing={1.5} alignItems="center" sx={{ mt: 1 }}>
      {left !== null && (
        <Box sx={{ position: 'relative', display: 'inline-flex' }} aria-hidden>
          <CircularProgress variant="determinate" value={pct} size={40} thickness={4} />
          <Box sx={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', fontSize: 13, fontWeight: 700 }}>{left}</Box>
        </Box>
      )}
      <Typography variant="body2" color="text.secondary" role="timer" aria-live="off">
        {left !== null ? `${left} saniye sonra kod yenilenir` : 'Kod birazdan yenilenir'}
      </Typography>
      <Button size="small" startIcon={<RefreshIcon />} onClick={onRefresh}>
        Yenile
      </Button>
    </Stack>
  );
}
