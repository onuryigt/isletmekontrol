/** Panelin sekiz karakterli koduyla veya cihazın altı haneli koduyla eşleme. */
import PointOfSaleIcon from '@mui/icons-material/PointOfSale';
import { Alert, Box, Button, Stack, TextField, Typography } from '@mui/material';
import type { PosApi } from './posApi';
import { type FormEvent, useEffect, useState } from 'react';

import { errorText } from '../../components/common';
import { useDs } from '../../design/ds';
import { FONT_DISPLAY } from '../../design/tokens';

/** Yazılanı "ABCD-EFGH" biçimine getirir (harf/rakam dışını atar, en çok 8 karakter). */
export function formatPairingInput(raw: string): string {
  const clean = raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
  return clean.length > 4 ? `${clean.slice(0, 4)}-${clean.slice(4)}` : clean;
}

export function PairScreen({ api, onPair }: {
  api?: Pick<PosApi, 'deviceCode' | 'deviceTarget'>; onPair(code: string, fromDevice?: boolean): Promise<void>;
}) {
  const ds = useDs();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [request, setRequest] = useState<Awaited<ReturnType<PosApi['deviceCode']>>>();
  const [target, setTarget] = useState<Awaited<ReturnType<PosApi['deviceTarget']>>>();
  useEffect(() => {
    if (!request) return;
    const timer = setTimeout(() => {
      setRequest(undefined); setTarget(undefined);
      setError(new Error('Cihaz kodunun süresi doldu. Yeni kod alın.'));
    }, Math.max(0, Date.parse(request.expiresAt) - Date.now()));
    return () => clearTimeout(timer);
  }, [request]);
  async function device() {
    if (!api || busy) return;
    setBusy(true);
    setError(null);
    try {
      if (!request) { setTarget(undefined); setRequest(await api.deviceCode()); }
      else if (!target) setTarget(await api.deviceTarget(request.proof));
      else await onPair(request.proof, true);
    } catch (err) { setError(err); }
    finally { setBusy(false); }
  }
  const ready = code.replace('-', '').length === 8;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!ready || busy || request) return;
    setBusy(true);
    setError(null);
    try {
      await onPair(code);
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  }

  return (
    <Box component="main" sx={{ minHeight: '100dvh', display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', placeItems: 'center', p: 3, bgcolor: ds.bg }}>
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
        {request ? <Stack spacing={2} sx={{ overflowWrap: 'anywhere' }}>
          <Typography>Panelde Terminal ekle bölümüne bu kodu 5 dakika içinde girin.</Typography>
          <Typography aria-label="Cihaz kodu" variant="h4" align="center">{request.code}</Typography>
          {target && <Alert severity="info">{target.businessName} / {target.branchName} / {target.name}</Alert>}
          <Button disabled={busy} variant="contained" onClick={device} sx={{ minHeight: 48 }}>{target ? 'Bu şubeyle eşle' : 'Şubeyi kontrol et'}</Button>
          <Button disabled={busy} onClick={() => { setRequest(undefined); setTarget(undefined); setError(null); }}>Panel koduyla eşle</Button>
        </Stack> : <Stack spacing={2}>
          <TextField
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
                style: { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 'clamp(22px, 6vw, 28px)', letterSpacing: 4, textAlign: 'center', height: 44 },
              },
            }}
          />
          <Button type="submit" variant="contained" size="large" disabled={!ready || busy} sx={{ minHeight: 52, fontSize: 16 }}>
            {busy ? 'Eşleniyor…' : 'Eşle'}
          </Button>
          {api && <Button onClick={device} disabled={busy} sx={{ minHeight: 48 }}>Cihaz kodu göster</Button>}
        </Stack>}
      </Box>
    </Box>
  );
}
