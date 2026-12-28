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
/** Bağlantıdan bulunan menü: ya yazı ya da sayfa görselleri. */
type Found = { text: string; pages: { no: number; image: string; label: string }[]; missing: number };
type Part = { no: number; items: MenuItem[]; warnings: string[] };
/** Bir istekte iki sayfa: yanıt süresine ve uzunluğuna sığar. Aynı anda en çok üç istek gider. */
const PART = 2;
const LANES = 3;

/** Parçaları site sırasıyla birleştirir. İki görselde de geçen aynı satır bir kez alınır. */
export function joinParts(parts: Part[]) {
  const seen = new Set<string>();
  const items: MenuItem[] = [];
  for (const item of [...parts].sort((a, b) => a.no - b.no).flatMap(p => p.items)) {
    const key = JSON.stringify([
      item.category.trim().toLocaleLowerCase('tr-TR'),
      item.name.trim().toLocaleLowerCase('tr-TR'),
      item.price,
      item.description.trim(),
    ]);
    if (seen.has(key)) continue;
    seen.add(key);
    items.push(item);
  }
  return { items, warnings: [...new Set(parts.flatMap(p => p.warnings))] };
}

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
  const [found, setFound] = useState<Found | null>(null);
  const [parts, setParts] = useState<Part[]>([]);
  const pages = source === 'photo' ? images.length : source === 'link' ? found?.pages.length ?? 0 : 0;
  const quote = useQuote(wallet, 'extract', Math.max(1, pages));
  const { consent, setConsent } = quote;
  const [progress, setProgress] = useState('');
  const [error, setError] = useState('');
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const busy = !!progress;
  const base = '/pos/onboarding/' + encodeURIComponent(branchId);
  const isQr = source === 'link';
  const valid = source === 'photo' ? images.length > 0 : isQr ? !!found && (!!found.text || found.pages.length > 0) : !!text.trim() && text.length <= 30000;
  const reset = () => { setError(''); setConsent(false); };
  const changeUrl = (value: string) => { setUrl(value); setFound(null); setParts([]); reset(); };
  const finishWith = (all: Part[]) => {
    const { items, warnings } = joinParts(all);
    if (items.length) onDraft(items, warnings);
    else setError(warnings.join(' ') || t('Ürün bulunamadı. Farklı bir kaynak deneyin.'));
  };

  async function read(files: File[]) {
    reset();
    if (isQr) changeUrl('');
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

  async function openLink() {
    if (!enabled || !branchId || !validLink(url) || busy) return;
    setFound(null);
    setParts([]);
    reset();
    onBusy?.(true);
    setProgress(t('Menü bağlantısı okunuyor…'));
    try {
      const data = await api.post<{ text: string; images?: string[]; labels?: string[]; missing?: number }>(base + '/link', { url: url.trim() });
      if (!mounted.current) return;
      const body = data.text.trim();
      const list = data.images ?? [];
      if (body.length > 30000 || (!body && !list.length)) setError(t('Menü bu bağlantıdan okunamadı. Menü metnini yapıştırın veya fotoğraf seçin.'));
      else setFound({ text: body, pages: body ? [] : list.map((image, no) => ({ no, image, label: data.labels?.[no] ?? '' })), missing: data.missing ?? 0 });
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t('Menü bu bağlantıdan okunamadı. Menü metnini yapıştırın veya fotoğraf seçin.'));
    } finally {
      setProgress('');
      onBusy?.(false);
    }
  }

  async function extract() {
    if (!enabled || !branchId || !valid || !consent || busy) return;
    const order = quote.begin();
    if (!order) return;
    onBusy?.(true);
    setProgress(t('Taslak hazırlanıyor…'));
    setError('');
    const failure = (e: unknown) => e instanceof ApiError ? e.message : t('Taslak oluşturulamadı. Tekrar deneyin veya ürünleri elle girin.');
    try {
      if (isQr && found?.pages.length) {
        const waiting: Found['pages'][] = [];
        for (let i = 0; i < found.pages.length; i += PART) waiting.push(found.pages.slice(i, i + PART));
        const total = found.pages.length;
        const done = [...parts];
        let left = found.pages;
        let problem = '';
        const lane = async () => {
          // Bir parça okunamazsa yenisi gönderilmez; okunanlar durur, kalanlar yeniden denenebilir.
          for (let next = waiting.shift(); next && !problem && mounted.current; next = waiting.shift()) {
            const sent = next;
            try {
              const r = await api.post<{ items: MenuItem[]; warnings: string[] }>(base + '/ai/extract',
                { ...order.part(sent.length), images: sent.map(p => p.image),
                  ...(sent.some(p => p.label) && { text: sent.map((p, i) => `${i + 1}. görselin sitedeki bölümü: ${p.label || '-'}`).join('\n') }) }); // i18n-ignore: modele giden veri
              done.push({ no: sent[0].no, items: r.items, warnings: r.warnings });
              left = left.filter(p => !sent.includes(p));
              if (mounted.current) setProgress(t('{n} / {toplam} sayfa okundu…', { n: total - left.length, toplam: total }));
            } catch (e) { problem ||= failure(e); }
          }
        };
        await Promise.all(Array.from({ length: LANES }, lane));
        if (!mounted.current) return;
        if (!problem) return finishWith(done);
        setParts(done);
        setFound({ ...found, pages: left });
        setError(problem);
        return;
      }
      const result = await api.post<{ items: MenuItem[]; warnings: string[] }>(base + '/ai/extract',
        source === 'photo' ? { ...order.charge, images } : { ...order.charge, text: isQr ? found?.text : text.trim() });
      if (mounted.current) finishWith([{ no: 0, ...result }]);
    } catch (e) {
      setError(failure(e));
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
        disabled={busy} error={!!url && !validLink(url)} onChange={e => changeUrl(e.target.value)}
        helperText={url && !validLink(url) ? t('Kullanıcı adı veya parola içermeyen HTTPS bağlantısı girin.') : t('Adresi kontrol edin. QR fotoğrafı cihazınızda okunur.')} />}
      {source === 'text' ? <TextField label={t('Menü metni')} multiline minRows={4} maxRows={10} value={text} slotProps={{input:{readOnly: !!wallet?.demo}}}
        onChange={e => { setText(e.target.value); reset(); }} disabled={busy}
        error={text.length > 30000} helperText={t('{n} / 30000 karakter', { n: text.length })} placeholder={t('Pideler\nKıymalı pide 250 TL')} /> : <>
        <Button component="label" variant="outlined" disabled={busy || (!isQr && images.length >= 4)} sx={{ minHeight: 48 }}>
          {isQr ? t('QR fotoğrafını oku') : t('Menü fotoğrafı seç (') + images.length + '/4)'}
          <input hidden type="file" aria-label={isQr ? t('QR görseli') : t('Menü görselleri')} multiple={!isQr} accept="image/jpeg,image/png"
            disabled={busy || (!isQr && images.length >= 4)}
            onChange={e => { const files = Array.from(e.target.files ?? []); e.target.value = ''; if (files.length) void read(files); }} />
        </Button>
        {isQr && <Button variant={found ? 'outlined' : 'contained'} disabled={!validLink(url) || busy} sx={{ minHeight: 48 }}
          onClick={() => void openLink()}>{t('Bağlantıyı oku')}</Button>}
        {isQr && found && <Alert severity={found.missing ? 'warning' : 'success'}>
          {found.text ? t('Menü yazısı bulundu.') : t('Menü görsellerden oluşuyor. {n} sayfa okunacak; menü olmayanları kaldırın.', { n: found.pages.length })}
          {!!found.missing && ' ' + t('{n} görsel alınamadı.', { n: found.missing })}
        </Alert>}
        {isQr && !!parts.length && <Alert severity="warning" action={
          <Button color="inherit" disabled={busy} onClick={() => finishWith(parts)}>{t('Okunanlarla devam et')}</Button>
        }>{t('Aşağıdaki sayfalar okunamadı. Yeniden deneyin veya okunan ürünlerle devam edin.')}</Alert>}
        {isQr && !!found?.pages.length && <Stack direction="row" flexWrap="wrap" useFlexGap gap={1}>
          {found.pages.map(({ no, image, label }) => <Box key={no} sx={{ width: 104 }}>
            <Box component="img" src={image} alt={t('Menü sayfası ') + (no + 1)} sx={{ width: '100%', height: 160, objectFit: 'contain' }} />
            <Button fullWidth disabled={busy} aria-label={t('{n}. sayfayı kaldır', { n: no + 1 })} onClick={() => {
              setFound({ ...found, pages: found.pages.filter(p => p.no !== no) }); reset();
            }}>{t('Kaldır')}</Button>
            {label && <Typography variant="caption" noWrap component="div" textAlign="center">{label}</Typography>}
          </Box>)}
        </Stack>}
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
