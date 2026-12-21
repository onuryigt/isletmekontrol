import { ModelQuote, type SetupWallet, useQuote } from './SetupWallet';
import { Alert, Box, Button, Checkbox, FormControlLabel, Stack, TextField, Typography } from '@mui/material';
import { useEffect, useRef, useState } from 'react';
import { ApiError } from '../../../api/client';
import { JPEG_MATTE } from '../../../design/tokens';
import { useSession } from '../../../lib/session';
import { t, tx } from '../../../i18n';

type MenuItem = { category: string; name: string; description: string; price: number | null };
type SourceProps = { wallet?: SetupWallet; onBusy?(busy: boolean): void; branchId: string; enabled: boolean; onDraft(items: MenuItem[], warnings: string[]): void };
const sources = { photo: tx('Fotoğraf'), link: tx('QR veya bağlantı'), text: tx('Metin') };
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
    ctx.fillStyle = JPEG_MATTE;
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
  return <SourcePicker key={JSON.stringify([accountId, props.branchId, props.wallet?.demo])} {...props} />;
}

function SourcePicker({ branchId, enabled, onDraft, wallet, onBusy }: SourceProps) {
  const { api } = useSession();
  const [source, setSource] = useState<Source>(wallet?.demo ? 'text' : 'photo');
  const [images, setImages] = useState<string[]>([]);
  const [url, setUrl] = useState('');
  const [text, setText] = useState(wallet?.demo ? t('Örnek kaşarlı pide 185 TL, örnek ayran 35 TL') : '');
  const quote = useQuote(wallet, 'extract', source === 'photo' ? Math.max(1, images.length) : 1);
  const { consent, setConsent } = quote;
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
    else if (files.length + images.length > 4) return setError(t('En fazla dört fotoğraf seçebilirsiniz.'));
    setProgress(isQr ? t('QR kod okunuyor…') : t('Fotoğraflar hazırlanıyor…'));
    try {
      if (isQr) {
        const link = await menuQr(files[0]);
        if (validLink(link)) setUrl(link);
        else setError(t('QR kodunda güvenli bir menü bağlantısı bulunamadı. Bağlantıyı elle girin.'));
      } else {
        const added: string[] = [];
        for (const file of files) {
          if (!mounted.current) return;
          added.push(await menuPhoto(file));
        }
        setImages([...images, ...added]);
      }
    } catch {
      setError(t('Görsel okunamadı. En fazla 16 MB boyutunda bir JPEG veya PNG seçin.'));
    } finally { setProgress(''); }
  }

  async function extract() {
    if (!enabled || !branchId || !valid || !consent || busy) return;
    const order = quote.begin();
    if (!order) return;
    onBusy?.(true);
    const base = '/pos/onboarding/' + encodeURIComponent(branchId);
    setProgress(isQr ? t('Menü bağlantısı okunuyor…') : t('Taslak hazırlanıyor…'));
    setError('');
    try {
      const input = isQr ? (await api.post<{ text: string }>(base + '/link', { url: url.trim() })).text.trim() : text.trim();
      if (!mounted.current) return;
      if (isQr && (!input || input.length > 30000)) {
        setError(t('Menü bu bağlantıdan okunamadı. Menü metnini yapıştırın veya fotoğraf seçin.'));
        return;
      }
      setProgress(t('Taslak hazırlanıyor…'));
      const result = await api.post<{ items: MenuItem[]; warnings: string[] }>(base + '/ai/extract',
        source === 'photo' ? { ...order.charge, images } : { ...order.charge, text: input });
      if (!mounted.current) return;
      if (!result.items.length) setError(result.warnings.join(' ') || t('Ürün bulunamadı. Farklı bir kaynak deneyin.'));
      else onDraft(result.items, result.warnings);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t('Taslak oluşturulamadı. Tekrar deneyin veya ürünleri elle girin.'));
    } finally {
      await order.finish();
      setProgress('');
      onBusy?.(false);
    }
  }

  return <Stack spacing={2}>
    {enabled && <>
      {wallet?.demo ? <Typography>{t('Örnek taslakla fiyat ve KDV kontrolünü deneyin. Denemede fotoğraf veya bağlantı okunmaz.')}</Typography> :
      <Stack direction="row" useFlexGap flexWrap="wrap" gap={1} role="group" aria-label={t('Menü kaynağı')}>
        {(Object.keys(sources) as Source[]).map(key => <Button key={key} aria-pressed={key === source}
          disabled={busy} variant={key === source ? 'contained' : 'outlined'} sx={{ minHeight: 44 }}
          onClick={() => { setSource(key); reset(); }}>{t(sources[key])}</Button>)}
      </Stack>}
      {isQr && <TextField label={t('Herkese açık menü bağlantısı')} type="url" value={url} placeholder="https://"
        disabled={busy} error={!!url && !valid} onChange={e => { setUrl(e.target.value); reset(); }}
        helperText={url && !valid ? t('Kullanıcı adı veya parola içermeyen HTTPS bağlantısı girin.') : t('Adresi kontrol edin. QR fotoğrafı cihazınızda okunur.')} />}
      {source === 'text' ? <TextField label={t('Menü metni')} multiline minRows={4} maxRows={10} value={text} slotProps={{input:{readOnly: !!wallet?.demo}}}
        onChange={e => { setText(e.target.value); reset(); }} disabled={busy}
        error={text.length > 30000} helperText={t('{n} / 30000 karakter', { n: text.length })} placeholder={t('Pideler\nKıymalı pide 250 TL')} /> : <>
        <Button component="label" variant="outlined" disabled={busy || (!isQr && images.length >= 4)} sx={{ minHeight: 48 }}>
          {isQr ? t('QR fotoğrafını oku') : t('Menü fotoğrafı seç (') + images.length + '/4)'}
          <input hidden type="file" aria-label={isQr ? t('QR görseli') : t('Menü görselleri')} multiple={!isQr} accept="image/jpeg,image/png"
            disabled={busy || (!isQr && images.length >= 4)}
            onChange={e => { const files = Array.from(e.target.files ?? []); e.target.value = ''; if (files.length) void read(files); }} />
        </Button>
        {!isQr && !!images.length && <Stack direction="row" flexWrap="wrap" useFlexGap gap={1}>
          {images.map((src, i) => <Box key={i} sx={{ width: 104 }}>
            <Box component="img" src={src} alt={t('Menü sayfası ') + (i + 1)} sx={{ width: '100%', height: 112, objectFit: 'contain' }} />
            <Button fullWidth disabled={busy} aria-label={t('{n}. fotoğrafı kaldır', { n: i + 1 })} onClick={() => {
              setImages(images.filter((_, j) => i !== j)); reset();
            }}>{t('Kaldır')}</Button>
          </Box>)}
        </Stack>}
      </>}
      <Typography variant="body2" color="text.secondary">
        {t('Yalnızca menü içeriği paylaşın. Müşteri bilgisi veya özel bağlantı eklemeyin. Fiyatları kaydetmeden önce kontrol edin.')}
      </Typography>
      <ModelQuote quote={quote} busy={busy} />
      <FormControlLabel control={<Checkbox checked={consent} disabled={!valid || busy || !!quote.problem} onChange={e => setConsent(e.target.checked)} />}
        label={wallet?.demo ? t('Örnek taslak için deneme kredisi kullanımını onaylıyorum.') :
          t('Menü içeriğinin {recipient} gönderilmesini ve gösterilen kredi tutarını onaylıyorum.', { recipient: quote.recipient })} />
      {error && <Alert severity="error">{error}</Alert>}
      {busy && <Typography role="status">{progress}</Typography>}
    </>}
    <Stack direction="row" flexWrap="wrap" useFlexGap gap={1}>
      {enabled && <Button disabled={!valid || !consent || busy || !branchId} variant="contained" sx={{ minHeight: 44 }}
        onClick={() => void extract()}>{t('Taslak oluştur')}</Button>}
      <Button disabled={busy} variant="outlined" sx={{ minHeight: 44 }}
        onClick={() => onDraft([{ category: '', name: '', price: null, description: '' }], [])}>{t('Ürünleri elle gir')}</Button>
    </Stack>
  </Stack>;
}
