import CameraAltOutlinedIcon from '@mui/icons-material/CameraAltOutlined';
import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Stack, Typography } from '@mui/material';
import { useEffect, useRef, useState } from 'react';
import { LanguagePicker } from './LanguagePicker';
import { useLanguage } from './terminalLanguage';

const formats = ['qr_code', 'ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'code_93', 'itf', 'codabar', 'data_matrix', 'pdf417'];
type Detector = {
  new (options: { formats: string[] }): { detect(video: HTMLVideoElement): Promise<{ rawValue: string }[]> };
  getSupportedFormats?(): Promise<string[]>;
};

function scanner() {
  return (globalThis as { BarcodeDetector?: Detector }).BarcodeDetector;
}

/** Her açılışta yalnız bir sonuç. Bekleyen izin veya okuma, pencere kapandıktan sonra satış yapamaz. */
export function SaleCamera({ onScan, disabled, market }: { onScan(code: string): void; disabled: boolean; market: boolean }) {
  const { t } = useLanguage();
  const [open, setOpen] = useState(false);
  const [attempt, retry] = useState(0);
  const [error, setError] = useState('');
  const [help, setHelp] = useState(false);
  const [light, setLight] = useState<boolean>();
  const [repeat, setRepeat] = useState(false);
  const last = useRef({ code: '', at: 0 });
  const [video, setVideo] = useState<HTMLVideoElement | null>(null);
  const track = useRef<MediaStreamTrack | undefined>(undefined);
  const scan = useRef(onScan);
  scan.current = onScan;
  const available = !!scanner() && !!navigator.mediaDevices?.getUserMedia;
  useEffect(() => {
    if (!open) return;
    if (disabled || !available) { setOpen(false); return; }
    if (!video) return;
    const player = video;
    let stopped = false;
    let stream: MediaStream | undefined;
    let timer: ReturnType<typeof setTimeout>;
    let warningTimer: ReturnType<typeof setTimeout> | undefined;
    // Boş kare okuma hatasını anında silmesin. Geçerli kod gelirse beklemeden işle.
    function warn(kind: 'many' | 'invalid') {
      clearTimeout(warningTimer);
      setError(kind);
      warningTimer = setTimeout(() => setError(''), 2000);
    }
    function stop() {
      stopped = true;
      clearTimeout(timer);
      clearTimeout(warningTimer);
      stream?.getTracks().forEach(item => item.stop());
      stream = undefined;
      player.srcObject = null;
      track.current = undefined;
    }
    function hidden() {
      if (document.hidden) { stop(); setOpen(false); }
    }
    async function start() {
      setHelp(false);
      setLight(undefined);
      setError('');
      try {
        const Reader = scanner()!;
        const supported = await Reader.getSupportedFormats?.() ?? formats;
        const allowed = formats.filter(f => supported.includes(f));
        if (stopped) return;
        if (!allowed.length) { setError('format'); return; }
        const reader = new Reader({ formats: allowed });
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
        if (stopped) { stream.getTracks().forEach(item => item.stop()); return; }
        track.current = stream.getVideoTracks()[0];
        if ((track.current?.getCapabilities?.() as { torch?: boolean } | undefined)?.torch) setLight(false);
        player.srcObject = stream;
        await player.play();
        while (!stopped) {
          const found = await reader.detect(player);
          if (stopped || document.hidden) return;
          const raw = found[0]?.rawValue.trim() ?? '';
          const code = market ? raw.replace(/[\r\n]+/g, '') : raw;
          if (found.length > 1) warn('many');
          else if (code && !/^[0-9A-Za-z.-]{3,40}$/.test(code)) warn('invalid');
          else if (code && (code !== last.current.code || Date.now() - last.current.at >= 1000)) {
            last.current = { code, at: Date.now() };
            stop();
            setOpen(false);
            setRepeat(true);
            scan.current(code);
            navigator.vibrate?.(80);
            return;
          }
          await new Promise<void>(resolve => { timer = setTimeout(resolve, 120); });
        }
      } catch (e) {
        if (stopped) return;
        stop();
        setLight(undefined);
        setError(e && typeof e === 'object' && 'name' in e && typeof e.name === 'string' && ['NotAllowedError', 'SecurityError'].includes(e.name) ? 'permission' : 'camera');
      }
    }
    document.addEventListener('visibilitychange', hidden);
    void start();
    return () => { stop(); document.removeEventListener('visibilitychange', hidden); };
  }, [open, attempt, available, disabled, market, video]);

  if (!available) return null;
  const label = repeat ? t('Tekrar okut', 'Scan again') : t('Barkod okut', 'Scan barcode');
  async function torch() {
    const current = track.current;
    if (!current) return;
    try {
      await current.applyConstraints({ advanced: [{ torch: !light } as MediaTrackConstraintSet] });
      if (track.current === current) setLight(!light);
    } catch { if (track.current === current) setLight(undefined); }
  }
  return <>
    <Button aria-label={label} title={label} disabled={disabled} onClick={() => setOpen(true)} sx={{ minHeight: 48, minWidth: 48, px: 1 }}>
      <CameraAltOutlinedIcon />{repeat && <Box component="span" sx={{ ml: 0.5, fontSize: 12 }}>{label}</Box>}
    </Button>
    {open && <Dialog open onClose={() => setOpen(false)} fullWidth maxWidth="sm" aria-labelledby="scan-title"
      sx={{ '& .MuiDialog-paper': { m: 1, width: '100%' }, '& button': { minHeight: 48 } }}>
      <DialogTitle id="scan-title" sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>{label}<LanguagePicker compact /></DialogTitle>
      <DialogContent>
        <Stack spacing={1}>
          <Typography>{t('Tek barkodu çerçeveye hizalayın.', 'Align one barcode in the frame.')}</Typography>
          <Box sx={{ position: 'relative', bgcolor: 'black', borderRadius: 2, overflow: 'hidden', display: ['permission', 'camera', 'format'].includes(error) ? 'none' : 'block' }}>
            <video muted playsInline ref={setVideo} style={{ display: 'block', objectFit: 'contain', width: '100%', height: 'min(50dvh, 360px)' }} />
            <Box sx={{ position: 'absolute', inset: '18% 8%', border: '2px solid white', borderRadius: 2, boxShadow: '0 0 0 30rem #0005' }} />
          </Box>
          {error === 'permission' && <>
            <Alert severity="warning">{t('Kamera izni kapalı.', 'Camera permission denied.')}</Alert>
            <Button aria-expanded={help} onClick={() => setHelp(!help)}>{t('Kamera ayarları', 'Camera settings')}</Button>
            {help && <Typography>{t('Adres çubuğundan site ayarlarını açın, Kamera için İzin ver seçin ve tekrar deneyin.', 'Open site settings in the address bar, allow the camera and retry.')}</Typography>}
          </>}
          {error === 'camera' && <Alert severity="error">{t('Kamera açılamadı. Barkodu elle girebilirsiniz.', 'Camera unavailable. Enter the barcode manually.')}</Alert>}
          {error === 'format' && <Alert severity="warning">{t('Desteklenen barkod biçimi yok.', 'No supported barcode format.')}</Alert>}
          {error === 'many' && <Alert severity="warning">{t('Birden çok barkod görünüyor.', 'Multiple barcodes in view.')}</Alert>}
          {error === 'invalid' && <Alert severity="warning">{t('Ürün barkodu okunamadı.', 'Invalid product barcode.')}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        {light != null && <Button onClick={() => void torch()} aria-pressed={light}>{light ? t('Feneri kapat', 'Torch off') : t('Feneri aç', 'Torch on')}</Button>}
        {['permission', 'camera'].includes(error) && <Button variant="contained" onClick={() => retry(n => n + 1)}>{t('Tekrar dene', 'Retry')}</Button>}
        <Button onClick={() => setOpen(false)}>{t('Kapat', 'Close')}</Button>
      </DialogActions>
    </Dialog>}
  </>;
}
