/** Terminal eşleme: panelden alınan 8 karakterlik kod (ABCD-EFGH). */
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

export function PairScreen(props: {
  api: Pick<PosApi, 'pair' | 'startActivation' | 'activationStatus'>;
  onPaired(token: string): void;
 } | { onPair(code: string): Promise<void> }) {
  const api = 'api' in props ? props.api : undefined;
  const onPaired = useRef('onPaired' in props ? props.onPaired : undefined);
  onPaired.current = 'onPaired' in props ? props.onPaired : undefined;
  const [request, setRequest] = useState<{ code: string; deviceToken: string; deadline: number }>();
  const [seconds, setSeconds] = useState(0);
  const ds = useDs();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const ready = code.replace('-', '').length === 8;

  async function start() {
    if (!api) return;
    setBusy(true);
    setError(null);
    try {
      const value = crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000;
      const code = String(value).padStart(6, '0');
      const result = await api.startActivation(code);
      setSeconds(300);
      setRequest({ deviceToken: result.deviceToken, code, deadline: Date.now() + 300_000 });
    } catch (e) { setError(e); }
    finally { setBusy(false); }
  }

  useEffect(() => {
    if (!request || !api || !onPaired.current) return;
    let active = true;
    let busy = false;
    const expire = () => {
      setRequest(undefined);
      setError(new Error('Aktivasyon kodunun süresi doldu. Yeni kod üretin.'));
    };
    const timer = setInterval(async () => {
      const left = Math.ceil((request.deadline - Date.now()) / 1000);
      if (left <= 0) return expire();
      setSeconds(left);
      if (busy || left % 3) return;
      busy = true;
      try {
        const result = await api.activationStatus(request.deviceToken);
        if (!active) return;
        if (result.status === 'paired') {
          clearInterval(timer);
          onPaired.current?.(request.deviceToken);
        }
        else if (result.status === 'expired') expire();
      } catch { /* Kısa kesintide kod süresi boyunca yeniden dene. */ }
      finally { busy = false; }
    }, 1000);
    return () => { active = false; clearInterval(timer); };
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
    <Box component="main" sx={{ minHeight: '100dvh', display: 'grid', placeItems: 'center', p: 3, bgcolor: ds.bg }}>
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
        {!!error && (
          <Alert severity="error" sx={{ mb: 2 }}>
            {errorText(error)}
          </Alert>
        )}
        <Stack spacing={2}>
          {request ? <Box textAlign="center">
            <Typography>Panelde Terminal ekle bölümüne bu aktivasyon kodunu yazın.</Typography>
            <Typography variant="h4" letterSpacing={6} component="p">{request.code}</Typography>
            <Typography>Otomatik eşleme bekleniyor · {seconds} sn</Typography>
          </Box> : api && <Button variant="outlined" disabled={busy} onClick={() => void start()}>Aktivasyon kodu üret</Button>}
          <TextField disabled={!!request}
            label="Eşleme kodu"
            value={code}
            onChange={(e) => setCode(formatPairingInput(e.target.value))}
            autoFocus
            autoComplete="off"
            placeholder="ABCD-EFGH"
            helperText="Panel › Satış ekranı › Terminaller'den kod alın. Kod 15 dakika geçerlidir."
            slotProps={{
              htmlInput: {
                autoCapitalize: 'characters',
                spellCheck: false,
                style: { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 28, letterSpacing: 6, textAlign: 'center', height: 44 },
              },
            }}
          />
          <Button type="submit" variant="contained" size="large" disabled={!ready || busy || !!request} sx={{ minHeight: 52, fontSize: 16 }}>
            {busy ? 'Eşleniyor…' : 'Eşle'}
          </Button>
        </Stack>
      </Box>
    </Box>
  );
}
