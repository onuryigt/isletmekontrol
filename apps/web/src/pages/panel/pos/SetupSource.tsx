import { Alert, Box, Button, Checkbox, FormControlLabel, Stack, TextField, Typography } from '@mui/material';
import { useEffect, useRef, useState } from 'react';
import { ApiError } from '../../../api/client';
import { useSession } from '../../../lib/session';

type MenuItem = { category: string; name: string; description: string; price: number | null };
type SourceProps = { branchId: string; enabled: boolean; onDraft(items: MenuItem[], warnings: string[]): void };
const sources = { photo: 'Fotoğraf', link: 'QR veya bağlantı', text: 'Metin' };
type Source = keyof typeof sources;

function validLink(raw: string) {
  try {
    const url = new URL(raw.trim());
    return url.protocol === 'https:' && !url.username && !url.password && raw.length <= 2048;
  } catch { return false; }
}

// Decode locally and redraw to strip location metadata before sending menu images.
async function canvasFrom(file: File, max: number) {
  if (!['image/jpeg', 'image/png'].includes(file.type) || file.size > 16 * 1024 * 1024) throw new Error();
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx || !canvas.width || !canvas.height) throw new Error();
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return { canvas, ctx };
  } finally {
    bitmap.close();
  }
}

async function menuPhoto(file: File) {
  const { canvas } = await canvasFrom(file, 2400);
  for (const quality of [0.92, 0.82, 0.68, 0.5]) {
    const url = canvas.toDataURL('image/jpeg', quality);
    if (url.startsWith('data:image/jpeg;base64,') && url.length <= 2 * 1024 * 1024) return url;
  }
  throw new Error();
}

async function menuQr(file: File) {
  const { canvas, ctx } = await canvasFrom(file, 1600);
  const { default: jsQR } = await import('jsqr');
  const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height);
  return jsQR(data, width, height)?.data.trim() ?? '';
}

export function SetupSource(props: SourceProps) {
  const { accountId } = useSession();
  return <SourcePicker key={JSON.stringify([accountId, props.branchId, props.enabled])} {...props} />;
}

function SourcePicker({ branchId, enabled, onDraft }: SourceProps) {
  const { api } = useSession();
  const [source, setSource] = useState<Source>('photo');
  const [images, setImages] = useState<string[]>([]);
  const [url, setUrl] = useState('');
  const [text, setText] = useState('');
  const [consent, setConsent] = useState(false);
  const [progress, setProgress] = useState('');
  const [error, setError] = useState('');
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const busy = !!progress;
  const isQr = source === 'link';
  const valid = source === 'photo' ? images.length > 0 : isQr ? validLink(url) : !!text.trim() && text.length <= 30000;
  const reset = () => { setError(''); setConsent(false); };

  async function read(files: File[]) {
    reset();
    if (isQr) setUrl('');
    else if (files.length + images.length > 4) return setError('En fazla dört fotoğraf seçebilirsiniz.');
    setProgress(isQr ? 'QR kod okunuyor…' : 'Fotoğraflar hazırlanıyor…');
    try {
      if (isQr) {
        const link = await menuQr(files[0]);
        if (validLink(link)) setUrl(link);
        else setError('QR kodunda güvenli bir menü bağlantısı bulunamadı. Bağlantıyı elle girin.');
      } else {
        const added: string[] = [];
        for (const file of files) {
          if (!mounted.current) return;
          added.push(await menuPhoto(file));
        }
        setImages([...images, ...added]);
      }
    } catch {
      setError('Görsel okunamadı. En fazla 16 MB boyutunda bir JPEG veya PNG seçin.');
    } finally { setProgress(''); }
  }

  async function extract() {
    if (!enabled || !branchId || !valid || !consent || busy) return;
    const base = '/pos/onboarding/' + encodeURIComponent(branchId);
    setProgress(isQr ? 'Menü bağlantısı okunuyor…' : 'Taslak hazırlanıyor…');
    setError('');
    try {
      const input = isQr ? (await api.post<{ text: string }>(base + '/link', { url: url.trim() })).text.trim() : text.trim();
      if (!mounted.current) return;
      if (isQr && (!input || input.length > 30000)) {
        setError('Menü bu bağlantıdan okunamadı. Menü metnini yapıştırın veya fotoğraf seçin.');
        return;
      }
      setProgress('Taslak hazırlanıyor…');
      const result = await api.post<{ items: MenuItem[]; warnings: string[] }>(base + '/ai/extract',
        source === 'photo' ? { consent: true, images } : { consent: true, text: input });
      if (!mounted.current) return;
      if (!result.items.length) setError(result.warnings.join(' ') || 'Ürün bulunamadı. Farklı bir kaynak deneyin.');
      else onDraft(result.items, result.warnings);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Taslak oluşturulamadı. Tekrar deneyin veya ürünleri elle girin.');
    } finally { setProgress(''); }
  }

  return <Stack spacing={2}>
    {enabled && <>
      <Stack direction="row" useFlexGap flexWrap="wrap" gap={1} role="group" aria-label="Menü kaynağı">
        {(Object.keys(sources) as Source[]).map(key => <Button key={key} aria-pressed={key === source}
          disabled={busy} variant={key === source ? 'contained' : 'outlined'} sx={{ minHeight: 44 }}
          onClick={() => { setSource(key); reset(); }}>{sources[key]}</Button>)}
      </Stack>
      {isQr && <TextField label="Herkese açık menü bağlantısı" type="url" value={url} placeholder="https://"
        disabled={busy} error={!!url && !valid} onChange={e => { setUrl(e.target.value); reset(); }}
        helperText={url && !valid ? 'Kullanıcı adı veya parola içermeyen HTTPS bağlantısı girin.' : 'Adresi kontrol edin. QR fotoğrafı cihazınızda okunur.'} />}
      {source === 'text' ? <TextField label="Menü metni" multiline minRows={4} maxRows={10} value={text}
        onChange={e => { setText(e.target.value); reset(); }} disabled={busy}
        error={text.length > 30000} helperText={text.length + ' / 30000 karakter'} placeholder={'Pideler\nKıymalı pide 250 TL'} /> : <>
        <Button component="label" variant="outlined" disabled={busy || (!isQr && images.length >= 4)} sx={{ minHeight: 48 }}>
          {isQr ? 'QR fotoğrafını oku' : 'Menü fotoğrafı seç (' + images.length + '/4)'}
          <input hidden type="file" aria-label={isQr ? 'QR görseli' : 'Menü görselleri'} multiple={!isQr} accept="image/jpeg,image/png"
            disabled={busy || (!isQr && images.length >= 4)}
            onChange={e => { const files = Array.from(e.target.files ?? []); e.target.value = ''; if (files.length) void read(files); }} />
        </Button>
        {!isQr && !!images.length && <Stack direction="row" flexWrap="wrap" useFlexGap gap={1}>
          {images.map((src, i) => <Box key={i} sx={{ width: 104 }}>
            <Box component="img" src={src} alt={'Menü sayfası ' + (i + 1)} sx={{ width: '100%', height: 112, objectFit: 'contain' }} />
            <Button fullWidth disabled={busy} aria-label={i + 1 + '. fotoğrafı kaldır'} onClick={() => {
              setImages(images.filter((_, j) => i !== j)); reset();
            }}>Kaldır</Button>
          </Box>)}
        </Stack>}
      </>}
      <Typography variant="body2" color="text.secondary">
        Yalnızca menü içeriği paylaşın. Müşteri bilgisi veya özel bağlantı eklemeyin. Fiyatları kaydetmeden önce kontrol edin.
      </Typography>
      <FormControlLabel control={<Checkbox checked={consent} disabled={!valid || busy} onChange={e => setConsent(e.target.checked)} />}
        label="Menü içeriğinin taslak oluşturmak için yapay zekâ sağlayıcısına gönderilmesini onaylıyorum." />
      {error && <Alert severity="error">{error}</Alert>}
      {busy && <Typography role="status">{progress}</Typography>}
    </>}
    <Stack direction="row" flexWrap="wrap" useFlexGap gap={1}>
      {enabled && <Button disabled={!valid || !consent || busy || !branchId} variant="contained" sx={{ minHeight: 44 }}
        onClick={() => void extract()}>Taslak oluştur</Button>}
      <Button disabled={busy} variant="outlined" sx={{ minHeight: 44 }}
        onClick={() => onDraft([{ category: '', name: '', price: null, description: '' }], [])}>Ürünleri elle gir</Button>
    </Stack>
  </Stack>;
}
