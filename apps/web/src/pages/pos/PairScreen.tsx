import { registerLink, registerSite } from '../../lib/roofLinks';
/** Panelin sekiz karakterli koduyla veya cihazın altı haneli koduyla eşleme. */
import { touchKeyboardDevice } from './keyboardPolicy';
import PointOfSaleIcon from '@mui/icons-material/PointOfSale';
import { Alert, Box, Button, Stack, TextField, Typography } from '@mui/material';
import { type FormEvent, useEffect, useRef, useState } from 'react';

import type { PosApi } from './posApi';
import { errorText } from '../../components/common';
import { useDs } from '../../design/ds';
import { FONT_DISPLAY } from '../../design/tokens';

/** Yazılanı "ABCD-EFGH" biçimine getirir (harf/rakam dışını atar, en çok 8 karakter). */
export function formatPairingInput(raw: string): string {
  const clean = raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
  return clean.length > 4 ? `${clean.slice(0, 4)}-${clean.slice(4)}` : clean;
}

type DeviceApi = Pick<PosApi, 'deviceCode' | 'deviceTarget'>;
type ActivationApi = Pick<PosApi, 'pair' | 'startActivation' | 'activationStatus'>;
type PairProps =
  | { api?: DeviceApi; onPair(code: string, fromDevice?: boolean): Promise<void> }
  | { api: ActivationApi | (ActivationApi & DeviceApi & Pick<PosApi, 'devicePair'>); onPaired(token: string): void };
type PairRequest = Awaited<ReturnType<PosApi['deviceCode']>>
  | (Awaited<ReturnType<PosApi['startActivation']>> & { code: string });

export function PairScreen(props: PairProps) {
  const api = props.api;
  const onPaired = useRef('onPaired' in props ? props.onPaired : undefined);
  onPaired.current = 'onPaired' in props ? props.onPaired : undefined;
  const [request, setRequest] = useState<PairRequest>();
  const [seconds, setSeconds] = useState(0);
  const ds = useDs();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [target, setTarget] = useState<Awaited<ReturnType<PosApi['deviceTarget']>>>();
  const ready = code.replace('-', '').length === 8;

  async function device() {
    if (!api || !('deviceCode' in api) || busy) return;
    setBusy(true);
    setError(null);
    try {
      if (!request) {
        setTarget(undefined);
        setRequest(await api.deviceCode());
      } else if ('proof' in request) {
        if (!target) setTarget(await api.deviceTarget(request.proof));
        else if ('onPair' in props) await props.onPair(request.proof, true);
        else if ('devicePair' in props.api) props.onPaired((await props.api.devicePair(request.proof)).deviceToken);
      }
    } catch (err) { setError(err); }
    finally { setBusy(false); }
  }

  async function start() {
    if (!('onPaired' in props) || busy || request) return;
    setBusy(true);
    setError(null);
    try {
      const value = crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000;
      const code = String(value).padStart(6, '0');
      const result = await props.api.startActivation(code);
      setSeconds(300);
      setRequest({ ...result, code });
    } catch (e) { setError(e); }
    finally { setBusy(false); }
  }

  useEffect(() => {
    if (!request) return;
    let active = true;
    let checking = false;
    const deadline = Date.parse(request.expiresAt);
    const expire = () => {
      active = false;
      setRequest(undefined);
      setTarget(undefined);
      setError(new Error('proof' in request ? 'Cihaz kodunun süresi doldu. Yeni kod alın.' : 'Aktivasyon kodunun süresi doldu. Yeni kod üretin.'));
    };
    const timeout = setTimeout(expire, Math.max(0, deadline - Date.now()));
    if (!api || !('activationStatus' in api) || !('deviceToken' in request)) return () => clearTimeout(timeout);
    const timer = setInterval(async () => {
      if (!active) return;
      const left = Math.ceil((deadline - Date.now()) / 1000);
      if (left <= 0) return expire();
      setSeconds(left);
      if (checking || left % 3) return;
      checking = true;
      try {
        const result = await api.activationStatus(request.deviceToken);
        if (!active) return;
        if (result.status === 'paired') {
          clearTimeout(timeout);
          clearInterval(timer);
          onPaired.current?.(request.deviceToken);
        } else if (result.status === 'expired') expire();
      } catch { /* Kısa kesintide kod süresi boyunca yeniden dene. */ }
      finally { checking = false; }
    }, 1000);
    return () => { active = false; clearTimeout(timeout); clearInterval(timer); };
  }, [api, request]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!ready || busy || request) return;
    setBusy(true);
    setError(null);
    try {
      if ('onPair' in props) await props.onPair(code);
      else props.onPaired((await props.api.pair(code)).deviceToken);
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  }

  return (
    <Box component="main" sx={{ minHeight: 'var(--rp-screen-height, 100dvh)', display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', placeItems: 'center', p: 3, bgcolor: ds.bg }}>
      <Box
        component="form"
        onSubmit={submit}
        noValidate
        aria-labelledby="pos-pair-title"
        sx={{ width: '100%', maxWidth: 460, bgcolor: ds.surface, border: `1px solid ${ds.line}`, borderRadius: '16px', p: { xs: 3, sm: 4 } }}
      >
        <Box sx={{ width: 52, height: 52, borderRadius: '14px', display: 'grid', placeItems: 'center', bgcolor: ds.accentSoft, color: ds.accent, mb: 2 }}>
          <PointOfSaleIcon />
        </Box>
        <Typography id="pos-pair-title" variant="h4" component="h1" sx={{ fontFamily: FONT_DISPLAY, fontWeight: 700, letterSpacing: '-0.02em', mb: 1 }}>
          Satış terminali kurulumu
        </Typography>
        <Typography color="text.secondary" sx={{ mb: 3 }}>
          Bu cihaz bir şubenin satış terminali olacak. Eşleme bir kez yapılır; sonra personel yalnızca PIN'iyle girer.
        </Typography>
        {registerSite && <Button href={registerLink('terminals')} target="_blank" rel="noopener noreferrer"
          sx={{ minHeight: 48, mb: 1, flexDirection: 'column', textTransform: 'none' }} fullWidth variant="outlined">
          Terminaller ve PIN'ler
          <Typography component="span" variant="caption" color="text.secondary" dir="ltr">app.roofpos.com</Typography>
        </Button>}
        {!!error && (
          <Alert severity="error" sx={{ mb: 2 }}>
            {errorText(error)}
          </Alert>
        )}
        {request && 'proof' in request ? <Stack spacing={2} sx={{ overflowWrap: 'anywhere' }}>
          <Typography>Panelde Terminal ekle bölümündeki Cihaz kodu alanına bu kodu 5 dakika içinde girin.</Typography>
          <Typography aria-label="Cihaz kodu" variant="h4" align="center">{request.code}</Typography>
          {target && <Alert severity="info">{target.businessName} / {target.branchName} / {target.name}</Alert>}
          <Button disabled={busy} variant="contained" onClick={device} sx={{ minHeight: 48 }}>{target ? 'Bu şubeyle eşle' : 'Şubeyi kontrol et'}</Button>
          <Button disabled={busy} onClick={() => { setRequest(undefined); setTarget(undefined); setError(null); }}>Panel koduyla eşle</Button>
        </Stack> : <Stack spacing={2}>
          {request && <Box textAlign="center">
            <Typography>Panelde Terminal ekle bölümündeki Aktivasyon kodu alanına bu kodu yazın.</Typography>
            <Typography variant="h4" letterSpacing={6} component="p">{request.code}</Typography>
            <Typography>Otomatik eşleme bekleniyor · {seconds} sn</Typography>
          </Box>}
          <TextField disabled={!!request}
            label="Eşleme kodu"
            value={code}
            onChange={(e) => setCode(formatPairingInput(e.target.value))}
            autoFocus={!touchKeyboardDevice()}
            autoComplete="off"
            placeholder="ABCD-EFGH"
            helperText="Panel › Satış ekranı › Terminaller'den kod alın. Kod 15 dakika geçerlidir."
            slotProps={{
              htmlInput: {
                autoCapitalize: 'characters',
                spellCheck: false,
                style: { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 'clamp(22px, 6vw, 28px)', letterSpacing: 4, textAlign: 'center', height: 44 },
              },
            }}
          />
          <Button type="submit" variant="contained" size="large" disabled={!ready || busy || !!request} sx={{ minHeight: 52, fontSize: 16 }}>
            {busy ? 'Eşleniyor…' : 'Eşle'}
          </Button>
          {!request && api && 'deviceCode' in api && <Button onClick={device} disabled={busy} sx={{ minHeight: 48 }}>Cihaz kodu göster</Button>}
          {!request && 'onPaired' in props && <Button variant="outlined" disabled={busy} onClick={start}>Aktivasyon kodu üret</Button>}
        </Stack>}
      </Box>
    </Box>
  );
}
