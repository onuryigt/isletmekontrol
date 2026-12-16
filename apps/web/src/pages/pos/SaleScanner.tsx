import QrCodeScannerIcon from '@mui/icons-material/QrCodeScanner';
import CameraAltOutlinedIcon from '@mui/icons-material/CameraAltOutlined';
import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, IconButton } from '@mui/material';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTerminalOption } from './Handheld';
import { useLanguage } from './terminalLanguage';

type Reader = new () => { detect(video: HTMLVideoElement): Promise<{ rawValue: string }[]> };
const reader = () => (globalThis as { BarcodeDetector?: Reader }).BarcodeDetector;

// Market okuyucusu tek karekodun her satırından sonra Enter gönderir.
export function useMarketScan(scan: (code: string) => void, enabled: boolean) {
  const [market, toggleMarket] = useTerminalOption('market');
  const last = useRef(scan);
  last.current = scan;
  const buffer = useRef('');
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => {
    clearTimeout(timer.current);
    buffer.current = '';
  }, [market, enabled]);
  const read = useCallback((text: string) => {
    if (!enabled) return;
    if (!market) return last.current(text);
    buffer.current += text.split(/[\r\n]+/).map(s => s.trim()).join('');
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      const code = buffer.current;
      buffer.current = '';
      if (code) last.current(code);
    }, 150);
  }, [enabled, market]);
  return { read, market, setMarket: (value: boolean) => { if (value !== market) toggleMarket(); } };
}

export function SaleScanner({ market, setMarket, read }: ReturnType<typeof useMarketScan>) {
  const { t } = useLanguage();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState(false);
  const [torch, setTorch] = useState<boolean>();
  const track = useRef<MediaStreamTrack | null>(null);
  const video = useRef<HTMLVideoElement>(null);
  const recent = useRef({ code: '', at: 0 });

  useEffect(() => {
    const Detector = reader();
    if (!open || !Detector) return;
    let stopped = false;
    let stream: MediaStream | undefined;
    let timer: ReturnType<typeof setTimeout>;
    const stop = () => stream?.getTracks().forEach(x => x.stop());
    async function start(Detector: Reader) {
      const detector = new Detector();
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } } });
      if (stopped || !video.current) return stop();
      track.current = stream.getVideoTracks()[0];
      if ((track.current?.getCapabilities?.() as { torch?: boolean })?.torch) setTorch(false);
      video.current.srcObject = stream;
      await video.current.play();
      async function frame() {
        if (stopped || !video.current) return;
        const [hit] = await detector.detect(video.current);
        if (stopped) return;
        const code = hit?.rawValue.trim();
        if (code && (code !== recent.current.code || Date.now() - recent.current.at >= 1000)) {
          recent.current = { code, at: Date.now() };
          setOpen(false);
          read(code);
          navigator.vibrate?.(50);
          return;
        }
        timer = setTimeout(() => void frame().catch(fail), 120);
      }
      await frame();
    }
    function fail() {
      if (!stopped) { stop(); setError(true); }
    }
    void start(Detector).catch(fail);
    return () => { stopped = true; clearTimeout(timer); stop(); track.current = null; };
  }, [open, read]);

  return <>
    <Button size="small" aria-label={t('Market QR', 'Retail QR')} title={t('Market QR', 'Retail QR')} aria-pressed={market} variant={market ? 'contained' : 'text'} onClick={() => setMarket(!market)}>
      <QrCodeScannerIcon fontSize="small" />
    </Button>
    {reader() && !!navigator.mediaDevices?.getUserMedia && <IconButton aria-label={t('Kamerayla tara', 'Scan with camera')}
      onClick={() => { setError(false); setTorch(undefined); setOpen(true); }}><CameraAltOutlinedIcon /></IconButton>}
    <Dialog open={open} onClose={() => setOpen(false)}>
      <DialogTitle>{t('Kamerayla tara', 'Scan with camera')}</DialogTitle>
      <DialogContent>
        {error ? <Alert severity="warning">{t('Kamera kullanılamıyor. İzni kontrol edin.', 'Check camera permission.')}</Alert>
          : <video muted playsInline ref={video} style={{ width: '100%' }} />}
      </DialogContent>
      <DialogActions>
        {!error && torch !== undefined && <Button aria-pressed={torch} onClick={async () => {
          try {
            await track.current?.applyConstraints({ advanced: [{ torch: !torch } as MediaTrackConstraintSet] });
            setTorch(!torch);
          } catch { setTorch(undefined); }
        }}>{t('Fener', 'Torch')}</Button>}
        <Button onClick={() => setOpen(false)}>{t('Kapat', 'Close')}</Button>
      </DialogActions>
    </Dialog>
  </>;
}
