import { ModelQuote, type SetupWallet, useQuote } from './SetupWallet';
import { Alert, Box, Button, ButtonBase, Checkbox, FormControlLabel, Stack, TextField, Typography } from '@mui/material';
import { useState } from 'react';
import { fitWithin, IMAGE_TYPES, MAX_IMAGE_BYTES } from '../../../lib/posCatalog';
import { POS_MENU_INVALIDATE } from '../../../lib/posPanel';
import { useAccountMutation } from '../../../lib/queries';
import { JPEG_MATTE } from '../../../design/tokens';
import { useSession } from '../../../lib/session';
import { t as translate, tx } from '../../../i18n';

type SetupProps = { wallet?: SetupWallet; onBusy?(busy: boolean): void; branchId: string; enabled: boolean; items: { id: string; name: string; category: string }[] };
const templates = [
  { id: 'studio', label: tx('Stüdyo'), position: '66.6667% 85%', filter: 'brightness(1.12) saturate(.78)' },
  { id: 'natural', label: tx('Gün ışığı'), position: '0% 85%', filter: 'none' },
  { id: 'dark', label: tx('Koyu fon'), position: '100% 14%', filter: 'brightness(.84) contrast(1.14)' },
] as const;
type Style = typeof templates[number]['id'];
const formats = [...IMAGE_TYPES, 'image/heif', 'image/heic'];
const jpg = 'data:image/jpeg;base64,';

/** Redraw even a small photo so EXIF (including location) never leaves the device. */
async function compress(file: File) {
  const src = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = src;
    await image.decode();
    const canvas = document.createElement('canvas');
    const { width, height } = fitWithin(image.naturalWidth, image.naturalHeight, 1280);
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error();
    ctx.fillStyle = JPEG_MATTE;
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(image, 0, 0, width, height);
    for (const quality of [.88, .75, .6]) {
      const url = canvas.toDataURL('image/jpeg', quality);
      if (url.startsWith(jpg) && url.length < MAX_IMAGE_BYTES) return url;
    }
    throw new Error();
  } finally {
    URL.revokeObjectURL(src);
  }
}

function jpegBlob(url: string) {
  if (!url.startsWith(jpg) || url.length > jpg.length + 4 * Math.ceil(MAX_IMAGE_BYTES / 3)) throw new Error();
  const raw = atob(url.slice(jpg.length));
  if (!raw.startsWith('\xff\xd8\xff') || raw.length > MAX_IMAGE_BYTES) throw new Error();
  return new Blob([Uint8Array.from(raw, c => c.charCodeAt(0))], { type: 'image/jpeg' });
}

export function SetupStudio(props: SetupProps) {
  return <Studio key={props.branchId} {...props} />;
}

function Studio({ branchId, items, enabled, wallet, onBusy }: SetupProps) {
  const { api } = useSession();
  const [selected, select] = useState('');
  const item = items.find(i => i.id === selected);
  const [source, setSource] = useState('');
  const [result, setResult] = useState('');
  const [style, setStyle] = useState<Style>('studio');
  const quote = useQuote(wallet, 'style');
  const { consent, setConsent } = quote;
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState('');
  const upload = useAccountMutation(async (client, data: { id: string; photo: string }) => {
    const form = new FormData();
    form.append('file', jpegBlob(data.photo), 'urun.jpg');
    return client.upload('/pos/menu/items/' + encodeURIComponent(data.id) + '/image', form);
  }, POS_MENU_INVALIDATE);

  function reset() {
    setError('');
    setNotice('');
    setConsent(false);
    setSource('');
    setResult('');
  }

  async function pick(file?: File) {
    if (!file || busy || !item) return;
    reset();
    if (!formats.includes(file.type)) return setError(translate('JPEG, PNG, WebP veya HEIC fotoğraf seçin.'));
    if (file.size > 10 * 1024 * 1024) return setError(translate('En fazla 10 MB boyutunda bir fotoğraf seçin.'));
    setBusy(translate('Fotoğraf hazırlanıyor…'));
    try { setSource(await compress(file)); }
    catch { setError(translate('Fotoğraf açılamadı. JPEG veya PNG olarak yeniden deneyin.')); }
    finally { setBusy(''); }
  }

  async function generate() {
    if (!item || !source || !enabled || !consent || busy) return;
    const order = quote.begin();
    if (!order) return;
    onBusy?.(true);
    setError('');
    setBusy(translate('Ön izleme hazırlanıyor…'));
    try {
      const { image } = await api.post<{ image: string }>('/pos/onboarding/' + encodeURIComponent(branchId) + '/ai/style', {
        image: source, name: item.name.slice(0, 100), ...order.charge, style,
      });
      jpegBlob(image);
      setResult(image);
    } catch {
      setError(translate('Ön izleme hazırlanamadı. Tekrar deneyebilir veya kendi fotoğrafınızı kaydedebilirsiniz.'));
    } finally {
      await order.finish();
      setBusy('');
      onBusy?.(false);
    }
  }

  async function save() {
    if (!item || !source || busy) return;
    setBusy(translate('Kaydediliyor…'));
    setError('');
    try {
      await upload.mutateAsync({ id: item.id, photo: result || source });
      reset();
      setNotice(item.name + translate(' için fotoğraf kaydedildi.'));
    } catch { setError(translate('Fotoğraf kaydedilemedi. Bağlantınızı ve katalog yetkinizi kontrol edin.')); }
    finally { setBusy(''); }
  }

  return <Stack spacing={2}>
    <Typography variant="h6" component="h2">{translate('Ürün fotoğrafları')}</Typography>
    {!items.length ? <Typography color="text.secondary">{translate('Fotoğraf yüklemek için önce menüye bir ürün ekleyin.')}</Typography> : <>
      <TextField select fullWidth size="small" label={translate('Ürün')} value={item?.id ?? ''} disabled={!!busy}
        slotProps={{ select: { native: true }, inputLabel: { shrink: true } }}
        onChange={e => { reset(); select(e.target.value); }}>
        <option value="">{translate('Ürün seçin')}</option>
        {items.map(i => <option key={i.id} value={i.id}>{i.name} · {i.category}</option>)}
      </TextField>
      <Stack direction="row" flexWrap="wrap" gap={1}>
        {[translate('Fotoğraf çek'), translate('Dosya seç')].map((title, index) => <Button key={title} component="label" variant="outlined" disabled={!item || !!busy}>
          {title}
          <input hidden type="file" aria-label={title} accept={formats.join(',')} capture={index === 0 ? 'environment' : undefined}
            disabled={!item || !!busy} onChange={e => { void pick(e.target.files?.[0]); e.target.value = ''; }} />
        </Button>)}
      </Stack>
      {enabled && !wallet?.demo && <>
        <Box role="group" aria-label={translate('Fotoğraf stili')} sx={{ display: 'grid', gridTemplateColumns: 'repeat(3,minmax(0,1fr))', gap: 1, maxWidth: 620 }}>
          {templates.map(t => <ButtonBase key={t.id} aria-pressed={style === t.id} disabled={!!busy}
            onClick={() => { if (style !== t.id) { setStyle(t.id); setConsent(false); setResult(''); setError(''); } }}
            sx={{ flexDirection: 'column', borderRadius: 2, border: '2px solid', borderColor: style === t.id ? 'primary.main' : 'divider',
              p: .5, '&.Mui-focusVisible': { outline: '2px solid currentColor', outlineOffset: 2 } }}>
            <Box aria-hidden sx={{ width: '100%', aspectRatio: '1.45', borderRadius: 1, filter: t.filter,
              background: 'url(/demo-menu.webp) ' + t.position + ' / 400% auto no-repeat' }} />
            <Typography variant="body2" fontWeight={600} sx={{ py: .75 }}>{translate(t.label)}</Typography>
          </ButtonBase>)}
        </Box>
        <ModelQuote quote={quote} busy={!!busy} onChange={() => { setResult(''); setError(''); }} />
        {enabled && source && item && <Stack alignItems="flex-start">
          <FormControlLabel control={<Checkbox checked={consent} disabled={!!busy || !!quote.problem} onChange={e => setConsent(e.target.checked)} />}
            label={translate('Fotoğrafın ve ürün adının OpenAI hizmetine gönderilmesini ve gösterilen kredi tutarını onaylıyorum.')} />
          <Button disabled={!consent || !!busy} onClick={generate}>{translate('Ön izleme oluştur')}</Button>
        </Stack>}
      </>}
      {busy && <Typography role="status">{busy}</Typography>}
      {error && <Alert severity="error">{error}</Alert>}
      {notice && <Alert role="status" severity="success">{notice}</Alert>}
      {source && item && <>
        <Stack direction="row" gap={1} flexWrap="wrap">
          {[source, result].map((url, i) => url && <Box key={i} sx={{ flex: '1 1 160px', maxWidth: 320 }}>
            <Typography variant="body2">{i ? translate('Yapay zekâ önerisi') : translate('Kendi fotoğrafınız')}</Typography>
            <Box component="img" src={url} alt={i ? translate('{urun} öneri', { urun: item.name }) : translate('{urun} orijinal', { urun: item.name })} sx={{ width: '100%', aspectRatio: '4/3', objectFit: 'contain', borderRadius: 2 }} />
          </Box>)}
        </Stack>
        <Typography variant="body2">{translate('Onayladığınız fotoğraf katalogda {urun} ürününün mevcut görselinin yerini alır.', { urun: item.name })}</Typography>
        <Stack direction="row" flexWrap="wrap" gap={1}>
          <Button variant="contained" disabled={!!busy} onClick={save}>{result ? translate('Öneriyi onayla ve kaydet') : translate('Fotoğrafımı onayla ve kaydet')}</Button>
          {result && <Button disabled={!!busy} onClick={() => setResult('')}>{translate('Orijinale dön')}</Button>}
          <Button disabled={!!busy} onClick={reset}>{translate('Vazgeç')}</Button>
        </Stack>
      </>}
    </>}
  </Stack>;
}
