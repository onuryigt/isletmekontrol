import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import QrCodeScannerIcon from '@mui/icons-material/QrCodeScanner';
import { Alert, Box, Button, Card, CardContent, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link as RouterLink, useLocation, useNavigate } from 'react-router-dom';

import { ApiError } from '../../api/client';
import type { ConfirmRequired } from '../../api/phase41';
import type { QrScanResult } from '../../api/types';
import { errorText } from '../../components/common';
import { fmtDuration, timeOf } from '../../lib/format';
import { confirmRequired, minutesLabel } from '../../lib/phase41';
import { extractQrToken, makeQrReader, QR_ERROR_TEXT } from '../../lib/qr';
import { normalizeHost } from '../../lib/staffSite';
import { useAccountMutation, useAttendanceMe } from '../../lib/queries';
import { AllowanceLine, CodeEntry, scanResultText, SecondConfirmDialog } from './AttendanceExtras';
import { DepartmentChoice } from './DepartmentChoice';
import { StaffShell } from './StaffShell';
import { t as translate } from '../../i18n';

// Kamera ve metin girişi aynı üç işlemi tanır. Tarayıcıyı okunan adrese
// göndermeyiz. Personel alımı ve kasa girişi ayrı onay ekranlarında açılır.
function readStaffCode(value: string) {
  const raw = value.trim();
  if (!raw || raw.length > 500) return null;
  const token = extractQrToken(raw);
  if (token) return { kind: 'attendance' as const, token };
  let url: URL;
  try {
    url = new URL(raw, window.location.origin);
  } catch {
    return null;
  }
  if (url.origin !== window.location.origin) {
    // Geçiş boyunca sunucu eski kasa adresiyle kod üretebilir. Yalnız
    // bu iki uygulama o kodu alır. Başka kurulumun izinleri genişlemez.
    const sites = ['https://app.roofpos.com', 'https://pos.roofpos.com'];
    if (!sites.includes(window.location.origin)) return null;
    const site = normalizeHost(window.__APP_SITE_HOST__);
    if (!sites.includes(url.origin) && (!site || url.origin !== 'https://' + site)) return null;
  }
  if (url.search || url.username || url.password) return null;
  const purchase = /^\/m\/puanim\/onay\/([A-Za-z0-9_-]{32})$/.exec(url.pathname);
  if (purchase && !url.hash) return { kind: 'purchase' as const, token: purchase[1] };
  if (url.pathname === '/m/pos-giris' && /^#[A-Za-z0-9_-]{43}$/.test(url.hash)) {
    return { kind: 'terminal' as const, token: url.hash.slice(1) };
  }
  return null;
}

function scanErrorText(err: unknown): string {
  if (err instanceof ApiError && err.code && QR_ERROR_TEXT[err.code] && /^(Bilgileri|Bu işlem|Bu kayıt)/.test(err.message)) {
    return translate(QR_ERROR_TEXT[err.code]);
  }
  return errorText(err);
}

/**
 * Kiosk QR'ı ile giriş-çıkış. Telefonun kamerasıyla okutulan bağlantı bu sayfayı
 * `#jeton` ile açar ve kayıt hemen gönderilir; sayfa içinden de kamera açılabilir.
 * Açık kayıt varsa çıkış, yoksa giriş yapılır (karar sunucuda).
 */
export function QrScanPage() {
  const location = useLocation();
  const shopping = new URLSearchParams(location.search).get('alim') === '1';
  const navigate = useNavigate();
  const [result, setResult] = useState<QrScanResult | null>(null);
  // Bölüm sorusu girişten sonra sorulur; seçenekler kişinin güncel kaydından okunur.
  const me = useAttendanceMe(result?.action === 'in');
  const [scanning, setScanning] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const sent = useRef<string | null>(null);
  const [need, setNeed] = useState<ConfirmRequired | null>(null);
  const [typeId, setTypeId] = useState('');
  const setType = useAccountMutation((api, breakTypeId: string) => api.post('/attendance/break/type', { breakTypeId: breakTypeId || null }), ['attendance-me', 'attendance', 'breaks']);
  const scan = useAccountMutation((api, body: object) => api.post<QrScanResult>('/attendance/qr', body), ['attendance-me', 'attendance']);

  const submit = useCallback(
    (text: string) => {
      const code = readStaffCode(text);
      if (code?.kind === 'purchase') {
        navigate('/m/puanim/onay/' + code.token);
        return;
      }
      if (shopping) {
        setLocalError(translate('Kasadaki personel alımı QR kodunu okutun.'));
        return;
      }
      if (code?.kind === 'terminal') {
        navigate('/m/pos-giris#' + code.token);
        return;
      }
      if (!code) {
        setLocalError(translate(QR_ERROR_TEXT.QR_INVALID));
        return;
      }
      const { token } = code;
      if (sent.current === token) return;
      sent.current = token;
      setLocalError(null);
      setResult(null);
      scan.reset();
      // Şube doğrulaması jetonla yapılır (QR yalnızca o şubenin kioskunda görünür); konum istenmez.
      scan.mutate({ token }, { onSuccess: (r) => setResult(r), onError: (e) => setNeed(confirmRequired(e)) });
    },
    [scan, navigate, shopping],
  );

  // Kamera uygulamasından gelen bağlantı: jetonu adresten alıp hemen gönder, sonra adresten sil.
  useEffect(() => {
    if (location.hash.length > 1) {
      const text = location.hash.slice(1);
      navigate(location.pathname, { replace: true });
      submit(text);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <StaffShell title={shopping ? translate('Personel alımı') : translate('QR ile giriş-çıkış')} back={shopping ? '/m/puanim' : '/m/giris-cikis'}>
      <Card>
        <CardContent sx={{ textAlign: 'center', py: 3 }}>
          {result ? (
            <Stack spacing={1.5} alignItems="center">
              <CheckCircleIcon color="success" sx={{ fontSize: 64 }} />
              <Typography variant="h5" component="p" fontWeight={700}>
                {scanResultText(result)}
              </Typography>
              {result.record && (
                <Typography color="text.secondary">
                  {result.record.branchName} · {timeOf(result.action === 'in' ? result.record.clockInAt : result.record.clockOutAt ?? result.record.clockInAt)}
                </Typography>
              )}
              {result.break && (
                <Typography color="text.secondary">
                  {result.action === 'break-start' ? translate('{saat} itibarıyla moladasınız', { saat: timeOf(result.break.startedAt) }) : translate('Mola {sure} sürdü', { sure: fmtDuration(result.break.minutes ?? 0) })}
                </Typography>
              )}
              {result.action === 'in' && me.data?.open && <DepartmentChoice key={me.data.open.id} me={me.data} />}
              <AllowanceLine allowance={result.allowance} />
              {result.action === 'break-start' && (result.breakTypes?.length ?? 0) > 0 && (
                <Stack direction="row" spacing={1} alignItems="center">
                  <TextField select size="small" label={translate('Mola türü')} value={typeId} onChange={(e) => setTypeId(e.target.value)} sx={{ minWidth: 180, textAlign: 'left' }}>
                    <MenuItem value="">{translate('Genel mola')}</MenuItem>
                    {result.breakTypes!.map((t) => (
                      <MenuItem key={t.id} value={t.id}>
                        {t.name} {t.paid ? translate('(ücretli)') : translate('(ücretsiz)')}
                      </MenuItem>
                    ))}
                  </TextField>
                  <Button variant="outlined" onClick={() => setType.mutate(typeId)} disabled={setType.isPending}>
                    {setType.isSuccess ? translate('Kaydedildi') : translate('Türü kaydet')}
                  </Button>
                </Stack>
              )}
              {setType.error && <Alert severity="error">{setType.error instanceof Error ? setType.error.message : translate('Mola türü kaydedilemedi.')}</Alert>}
              {result.overtime && (
                <Alert severity="info" sx={{ textAlign: 'left' }}>
                  {translate('{sure} fazla mesai bildirildi. Yöneticiniz onaylayınca puantaja işlenir.', { sure: minutesLabel(result.overtime.declaredMinutes) })}
                </Alert>
              )}
              {result.closedMissingClockOut && (
                <Alert severity="warning" sx={{ textAlign: 'left' }}>
                  {translate('Önceki girişinizin çıkışı yapılmamıştı. O kaydın süresi sayılmıyor; çıkış saatini yöneticiniz girecek.')}
                </Alert>
              )}
              <Button component={RouterLink} to="/m/giris-cikis" variant="contained">
                {translate('Tamam')}
              </Button>
            </Stack>
          ) : scan.isPending ? (
            <Typography>{translate('Kaydediliyor…')}</Typography>
          ) : (
            <>
              {(localError || (scan.error && !confirmRequired(scan.error))) && (
                <Alert severity="error" sx={{ mb: 2, textAlign: 'left' }}>
                  {localError ?? scanErrorText(scan.error)}
                </Alert>
              )}
              {scanning ? (
                <Scanner
                  onText={(t) => {
                    setScanning(false);
                    sent.current = null;
                    submit(t);
                  }}
                  onError={(m) => {
                    setScanning(false);
                    setLocalError(m);
                  }}
                  onCancel={() => setScanning(false)}
                />
              ) : (
                <Stack spacing={2} alignItems="center">
                  <QrCodeScannerIcon sx={{ fontSize: 64 }} color="primary" />
                  <Typography color="text.secondary">
                    {shopping ? translate('Kasada gösterilen personel alımı QR kodunu okutun.') : translate('Şubedeki kiosk ekranında görünen QR\'ı okutun. İçerideyseniz çıkış, değilseniz giriş yapılır.')}
                  </Typography>
                  <Button size="large" variant="contained" startIcon={<QrCodeScannerIcon />} onClick={() => {
                    scan.reset();
                    setLocalError(null);
                    setScanning(true);
                  }}>
                    {translate('Kamerayı aç')}
                  </Button>
                  <Typography variant="body2" color="text.secondary">
                    {translate('Telefonunuzun kendi kamerasıyla da okutabilirsiniz; açılan bağlantı sizi buraya getirir.')}
                  </Typography>
                  {!shopping && <CodeEntry onResult={(r) => setResult(r)} />}
                </Stack>
              )}
            </>
          )}
        </CardContent>
      </Card>
      {need && (
        <SecondConfirmDialog
          need={need}
          busy={scan.isPending}
          error={scan.error}
          onClose={() => {
            setNeed(null);
            sent.current = null;
          }}
          onConfirm={(a) =>
            scan.mutate(
              { token: need.ticket, ...a },
              {
                onSuccess: (r) => {
                  setNeed(null);
                  setResult(r);
                },
                onError: (e) => setNeed(confirmRequired(e) ?? need),
              },
            )
          }
        />
      )}
    </StaffShell>
  );
}

function Scanner({ onText, onError, onCancel }: { onText(t: string): void; onError(m: string): void; onCancel(): void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const done = useRef(false);

  useEffect(() => {
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    async function start() {
      if (!navigator.mediaDevices?.getUserMedia) {
        onError(translate('Bu tarayıcı kamerayı açamıyor. Telefonunuzun kamera uygulamasıyla okutun.'));
        return;
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
      } catch {
        if (!stopped) onError(translate('Kameraya izin verilmedi. Tarayıcı ayarlarından kamera iznini açın ya da telefonunuzun kamerasıyla okutun.'));
        return;
      }
      if (stopped || !videoRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      videoRef.current.srcObject = stream;
      await videoRef.current.play().catch(() => undefined);
      if (stopped) return;
      const read = await makeQrReader();
      const tick = async () => {
        if (stopped || done.current || !videoRef.current || !canvasRef.current) return;
        try {
          const text = await read(videoRef.current, canvasRef.current);
          if (stopped || done.current) return;
          if (text && readStaffCode(text)) {
            done.current = true;
            onText(text);
            return;
          }
        } catch {
          /* bir kare okunamadı: devam */
        }
        if (!stopped) timer = setTimeout(() => void tick(), 250);
      };
      void tick();
    }
    void start().catch(() => {
      if (!stopped) onError(translate('Bu tarayıcı kamerayı açamıyor. Telefonunuzun kamera uygulamasıyla okutun.'));
    });
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      stream?.getTracks().forEach((t) => t.stop());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <Stack spacing={2} alignItems="center">
      <Box sx={{ width: '100%', maxWidth: 360, aspectRatio: '1', bgcolor: 'black', borderRadius: 2, overflow: 'hidden' }}>
        <video ref={videoRef} muted playsInline aria-label={translate('Kamera görüntüsü')} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
      </Box>
      <canvas ref={canvasRef} hidden />
      <Typography color="text.secondary">{translate('QR\'ı çerçevenin içine getirin.')}</Typography>
      <Button onClick={onCancel}>{translate('Vazgeç')}</Button>
    </Stack>
  );
}
