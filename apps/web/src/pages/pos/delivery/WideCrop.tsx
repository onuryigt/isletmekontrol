/** Ürün kartının geniş görseli için kırpma penceresi: 7:2 çerçeve, yakınlık ve konum. Dosya tarayıcıda kırpılır, yalnız sonuç yüklenir. */
import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Slider, Stack, Typography } from '@mui/material';
import { useEffect, useRef, useState } from 'react';

import { t } from '../../../i18n';

const RATIO = 7 / 2;
const OUT_WIDTH = 1050;

/** `zoom` 1: sığan en büyük çerçeve. `x`, `y` 0-1: çerçevenin boşluk içindeki yeri. */
export function cropRect(w: number, h: number, zoom: number, x: number, y: number) {
  const width = Math.round(Math.min(w, h * RATIO) / zoom);
  const height = Math.max(1, Math.round(width / RATIO));
  return { x: Math.round((w - width) * x), y: Math.round((h - height) * y), width, height };
}

const within = (n: number) => Math.min(1, Math.max(0, n));

export function WideCrop({ file, onDone, onClose }: { file: File; onDone(file: File): void; onClose(): void }) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    const u = URL.createObjectURL(file);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [file]);
  const img = useRef<HTMLImageElement>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [failed, setFailed] = useState('');
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState({ zoom: 1, x: 0.5, y: 0.5 });
  const grab = useRef<{ px: number; py: number; x: number; y: number } | null>(null);
  const r = size && cropRect(size.w, size.h, view.zoom, view.x, view.y);

  const crop = async () => {
    if (!r || !img.current) return;
    setBusy(true);
    const canvas = document.createElement('canvas');
    canvas.width = Math.min(OUT_WIDTH, r.width);
    canvas.height = Math.max(1, Math.round(canvas.width / RATIO));
    const g = canvas.getContext('2d');
    if (g) {
      // Saydam alan JPEG'de siyah çıkmasın.
      g.fillStyle = 'white';
      g.fillRect(0, 0, canvas.width, canvas.height);
      g.drawImage(img.current, r.x, r.y, r.width, r.height, 0, 0, canvas.width, canvas.height);
    }
    const blob = g && await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg', 0.88));
    setBusy(false);
    if (!blob) return setFailed(t('Görsel kırpılamadı. Başka bir görsel deneyin.'));
    onDone(new File([blob], file.name.replace(/\.[^.]*$/, '') + '.jpg', { type: 'image/jpeg' }));
  };
  const slider = (label: string, value: number, min: number, max: number, step: number, set: (n: number) => void) => (
    <Box>
      <Typography variant="body2" aria-hidden>{label}</Typography>
      <Slider aria-label={label} value={value} min={min} max={max} step={step} disabled={!r} onChange={(_e, v) => set(v as number)} />
    </Box>
  );

  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="sm" aria-labelledby="wide-crop-title">
      <DialogTitle id="wide-crop-title">{t('Geniş görseli kırp')}</DialogTitle>
      <DialogContent>
        <Stack spacing={1.5}>
          <Box
            sx={{ position: 'relative', width: '100%', aspectRatio: '7 / 2', overflow: 'hidden', borderRadius: 2, bgcolor: 'action.hover', touchAction: 'none', cursor: r ? 'grab' : undefined }}
            onPointerDown={(e) => { if (!r) return; e.currentTarget.setPointerCapture?.(e.pointerId); grab.current = { px: e.clientX, py: e.clientY, x: view.x, y: view.y }; }}
            onPointerMove={(e) => {
              const from = grab.current, box = e.currentTarget.getBoundingClientRect();
              if (!from || !r || !size || !box.width) return;
              // Parmakla birlikte görsel kayar; çerçeve ters yöne gider.
              const move = (px: number, frame: number, crop: number, full: number, at: number) => (full > crop ? within(at - (px * crop) / frame / (full - crop)) : at);
              const x = move(e.clientX - from.px, box.width, r.width, size.w, from.x), y = move(e.clientY - from.py, box.height, r.height, size.h, from.y);
              setView((v) => ({ ...v, x, y }));
            }}
            onPointerUp={() => { grab.current = null; }}
            onPointerCancel={() => { grab.current = null; }}
          >
            {url && <Box component="img" ref={img} src={url} alt={t('Kırpılacak görsel')} draggable={false}
              onLoad={(e) => { const i = e.currentTarget as HTMLImageElement; setSize({ w: i.naturalWidth, h: i.naturalHeight }); }}
              onError={() => { setSize(null); setFailed(t('Görsel açılamadı. JPEG, PNG ya da WebP bir dosya seçin.')); }}
              style={r && size ? { width: `${(size.w / r.width) * 100}%`, height: `${(size.h / r.height) * 100}%`, left: `${(-r.x / r.width) * 100}%`, top: `${(-r.y / r.height) * 100}%` } : { opacity: 0 }}
              sx={{ position: 'absolute', maxWidth: 'none', userSelect: 'none' }} />}
          </Box>
          <Typography variant="body2" color="text.secondary">{t('Misafir menüde bu çerçeveyi görür. Görseli sürükleyin ya da aşağıdan ayarlayın.')}</Typography>
          {slider(t('Yakınlık'), view.zoom, 1, 4, 0.05, (zoom) => setView((v) => ({ ...v, zoom })))}
          {slider(t('Sola ve sağa'), Math.round(view.x * 100), 0, 100, 1, (n) => setView((v) => ({ ...v, x: n / 100 })))}
          {slider(t('Yukarı ve aşağı'), Math.round(view.y * 100), 0, 100, 1, (n) => setView((v) => ({ ...v, y: n / 100 })))}
          {failed && <Alert severity="error">{failed}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>{t('Vazgeç')}</Button>
        <Button variant="contained" onClick={() => void crop()} disabled={!r || busy}>{t('Kırp ve yükle')}</Button>
      </DialogActions>
    </Dialog>
  );
}
