import { Alert, Box, Button, TextField } from '@mui/material';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ErrorAlert } from '../../../../components/common';
import { usePosMenu } from '../../../../lib/posPanel';
import type { DisplayDesign, Slide } from '../../../pos/display/DisplayStage';
import { DisplayDesigner } from './DisplayDesigner';
import { useSortable } from '../Sortable';
import { Check, Count, KitchenPanel, Pick, Row, Section, date, names, useRead, useSave, type BranchProps } from '../KitchenPanel';
import { t as translate, tx } from '../../../../i18n';
import { translatedOptions } from '../richText';

interface Terminal { terminalId: string; name: string; branchId: string; sourceTerminalId: string | null; lastSeenAt: string | null }
interface SavedSlide extends Slide { branchId: string | null; archived: boolean; expired: boolean; live: boolean; menuItemId?: string | null; screen?: SlideScreen }
type SlideScreen = 'PAY' | 'KIOSK' | 'BOTH' | 'QR';
/** k-cihaz: slayt hangi ekranda döner. Kiosk bekleme ekranı ayrı slayt kümesi taşır. */
const SLIDE_SCREENS: Record<SlideScreen, string> = { PAY: tx('Müşteri ekranı'), KIOSK: tx('Kiosk'), BOTH: tx('İkisi de'), QR: tx('QR menü afişi') };

const images = ['image/png', 'image/jpeg', 'image/webp'];
const videos = ['video/mp4', 'video/webm'];
function fileError(file: File, videoBytes: number) {
  if (!file.size) return translate('Dosya boş.');
  if (images.includes(file.type)) return file.size > 2 * 1024 * 1024 ? translate('Görsel en fazla 2 MB olabilir.') : '';
  if (videos.includes(file.type)) return file.size > videoBytes ? translate('Video en fazla {n} MB olabilir.', { n: videoBytes / 1024 ** 2 }) : '';
  return translate('PNG, JPEG, WebP, MP4 veya WebM seçin.');
}

export function PosDisplaysPage() {
  return <KitchenPanel title={translate('Müşteri ekranı ve slaytlar')}>{p => <Displays {...p} />}</KitchenPanel>;
}
function Displays({ branchId, businessId, dirty }: BranchProps) {
  const [archive, setArchive] = useState(false);
  const q = useRead<{ displays: Terminal[]; sources: Terminal[]; design?: DisplayDesign; hasLogo: boolean; logoUpdatedAt?: string | null }>('customer-displays?businessId=' + businessId);
  const slides = useRead<{ slides: SavedSlide[]; screens?: SlideScreen[]; limits?: { videoBytes: number } }>('slides?businessId=' + businessId + '&archived=' + archive);
  const menu = usePosMenu(businessId);
  const save = useSave();
  // Eski sunucu QR afişini kabul etmez. Afişte video oynatılmaz.
  const screens = (video?: boolean) => Object.fromEntries(Object.entries(translatedOptions(SLIDE_SCREENS, translate)).filter(([k]) => k !== 'QR' || (slides.data?.screens?.includes('QR') && !video)));
  const [title, name] = useState('');
  const [menuItemId, pick] = useState('');
  const [durationSec, duration] = useState(5);
  const [from, start] = useState('');
  const [to, end] = useState('');
  const [file, upload] = useState<File>();
  const [local, scope] = useState(true);
  const [screen, setScreen] = useState<SlideScreen>('PAY');
  const [view, setView] = useState<'ALL' | SlideScreen>('ALL');
  const [designDirty, setDesignDirty] = useState(false);
  const [previewUrl, setPreviewUrl] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const videoBytes = slides.data?.limits?.videoBytes ?? 25 * 1024 ** 2;
  const mediaError = file ? fileError(file, videoBytes) || (screen === 'QR' && videos.includes(file.type) ? translate('QR menü afişi video olamaz; görsel ya da ürün kartı seçin.') : '') : '';
  const error = mediaError || (!Number.isInteger(durationSec) || durationSec < 1 || durationSec > 300
    ? translate('Süre 1 ile 300 saniye arasında tam sayı olmalı.')
    : from && to && new Date(from) >= new Date(to) ? translate('Bitiş, başlangıçtan sonra olmalı.') : '');
  useEffect(() => {
    dirty?.(designDirty || !!(title || file || menuItemId || from || to));
  }, [dirty, designDirty, title, file, menuItemId, from, to]);
  useEffect(() => {
    if (!file || mediaError || !URL.createObjectURL) return setPreviewUrl('');
    const url = URL.createObjectURL(file);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file, mediaError]);
  const order = useSortable({ items: slides.data?.slides ?? [], getId: s => s.id, getLabel: s => s.title || s.product?.name || translate('Slayt'), onReorder: ids => save.run(a => a.put('/pos/slides/order', { businessId, ids })) });
  const products = useMemo(() => {
    const map = new Map<string, { id: string; name: string; price: number; imageUrl: string | null }>();
    for (const item of menu.data?.items ?? []) {
      const branch = item.branchPrices?.find(price => price.branchId === branchId);
      if (item.archived || !item.active || branch?.available === false) continue;
      map.set(item.id, { id: item.id, name: item.name, price: branch?.price ?? item.price, imageUrl: item.imageUrl });
    }
    return map;
  }, [menu.data, branchId]);
  const current = order.ordered
    .filter(s => ['PAY', 'BOTH'].includes(s.screen ?? 'PAY'))
    .filter(s => s.live && (!s.branchId || s.branchId === branchId) && (!s.menuItemId || products.has(s.menuItemId)))
    .map(s => s.menuItemId ? { ...s, product: products.get(s.menuItemId) } : s);
  const pending = menuItemId ? { kind: 'PRODUCT', product: products.get(menuItemId) }
    : file && previewUrl && !mediaError ? { kind: videos.includes(file.type) ? 'VIDEO' : 'IMAGE', url: previewUrl } : undefined;
  const displays = q.data?.displays.filter(t => t.branchId === branchId);
  return <>
    <ErrorAlert error={q.error || slides.error || menu.error} />{save.feedback}
    {q.data?.design && <DisplayDesigner businessId={businessId} name={menu.data?.business?.name ?? 'İşletme'}
      saved={q.data.design} hasLogo={q.data.hasLogo} logoUpdatedAt={q.data.logoUpdatedAt} onDirty={setDesignDirty}
      slides={current} pending={pending ? { id: 'preview', title, durationSec, ...pending } : undefined} />}
    <Section tour="pos-musteri-bagla" title={translate('Satış terminaline bağla')}>
      {!displays?.length && <Alert severity="info">{translate('Terminaller sayfasında müşteri ekranı rolü verin. Eşleme kodunu arka ekranda girin ve burada kaynak kasayı seçin.')}</Alert>}
      {displays?.map(d => <Row key={d.terminalId}><strong>{d.name}</strong>
        <Pick label={translate('Kaynak kasa')} empty={translate('Bağlı değil')} value={d.sourceTerminalId} options={Object.fromEntries(q.data!.sources.filter(t => t.branchId === branchId).map(t => [t.terminalId, t.name]))}
          onChange={v => void save.run(a => a.put('/pos/customer-displays', { terminalId: d.terminalId, sourceTerminalId: v || null }))} />
        {translate('Son bağlantı {tarih}', { tarih: date(d.lastSeenAt) })}
      </Row>)}
    </Section>
    <Section tour="pos-musteri-yeni-slayt" title={translate('Yeni slayt')}>
      <Box component="fieldset" disabled={save.busy} sx={{ m: 0, p: 0, border: 0, minWidth: 0, display: 'grid', gap: 2 }}>
        <Row>
          <TextField label={translate('Başlık')} size="small" slotProps={{ htmlInput: { maxLength: 80 } }} value={title} onChange={e => name(e.target.value)} />
          <Count label={translate('Süre (sn)')} value={durationSec} max={300} onChange={duration} />
          <Check label={translate('Yalnız bu şube')} value={local} onChange={scope} />
          <Pick label={translate('Ekran')} value={screen} options={screens()} onChange={v => setScreen(v as SlideScreen)} />
        </Row>
        <Row>
          <TextField type="datetime-local" size="small" slotProps={{ inputLabel: { shrink: true } }} label={translate('Başlangıç')} value={from} onChange={e => start(e.target.value)} />
          <TextField type="datetime-local" size="small" slotProps={{ inputLabel: { shrink: true } }} label={translate('Bitiş')} value={to} onChange={e => end(e.target.value)} />
        </Row>
        <Row>
          <Pick label={translate('Ürün kartı')} value={menuItemId} empty={translate('Dosya yükle')} options={names([...products.values()])} onChange={id => { upload(undefined); pick(id); }} />
          {!menuItemId && <label style={{ maxWidth: '100%' }}>{translate('Görsel (2 MB) veya video ({mb} MB)', { mb: videoBytes / 1024 ** 2 })}{' '}<input ref={input} style={{ maxWidth: '100%' }} type="file" accept={[...images, ...videos].join(',')} onChange={e => upload(e.target.files?.[0])} /></label>}
          {file && <Button disabled={save.busy} onClick={() => { upload(undefined); if (input.current) input.current.value = ''; }}>{translate('Dosyayı kaldır')}</Button>}
          {error && <Alert severity="error">{error}</Alert>}
          {!menuItemId && !file && <Alert severity="info">{translate('Slayt için dosya veya ürün kartı seçin.')}</Alert>}
          <Button variant="contained" disabled={save.busy || !!error || (menuItemId ? !products.get(menuItemId) : !file)} onClick={() => save.run(async a => {
            const fields = { businessId, title, screen, ...(local ? { branchId } : {}), ...(from ? { startsAt: new Date(from).toISOString() } : {}), ...(to ? { endsAt: new Date(to).toISOString() } : {}) };
            if (menuItemId) await a.post('/pos/slides', { ...fields, durationSec, menuItemId });
            else if (file) {
              const form = new FormData(); form.append('file', file);
              await a.upload('/pos/slides/upload?' + new URLSearchParams({ ...fields, durationSec: String(durationSec) }), form);
            }
            name(''); duration(5); start(''); end(''); pick(''); upload(undefined); scope(true); setScreen('PAY');
            if (input.current) input.current.value = '';
          }, translate('Slayt eklendi.'))}>{translate('Slayt ekle')}</Button>
        </Row>
      </Box>
    </Section>
    <Section tour="pos-musteri-slaytlar" title={translate('İşletme slaytları')}>
      <Row>
        <Check label={translate('Arşivi göster')} value={archive} onChange={setArchive} />
        <Pick label={translate('Gösterilen ekran')} value={view} options={{ ALL: translate('Tümü'), ...screens() }} onChange={v => setView(v as 'ALL' | SlideScreen)} />
      </Row>
      {order.live}
      {!order.ordered.length && translate('Henüz slayt yok.')}
      {order.ordered.filter(s => view === 'ALL' || (s.screen ?? 'PAY') === view || (s.screen === 'BOTH' && view !== 'QR')).map(s => <Box key={s.id} {...order.rowProps(s)}><Row>
        {order.handle(s)}{s.title || s.product?.name || (s.kind === 'VIDEO' ? translate('Video') : translate('Görsel'))} · {translate('{n} sn', { n: s.durationSec })} · {s.branchId === branchId ? translate('Bu şube') : s.branchId ? translate('Diğer şube') : translate('Tüm şubeler')}
        {s.expired ? translate('Süresi doldu') : date(s.startsAt) + ' / ' + date(s.endsAt)}
        <Pick label={translate('Ekran')} value={s.screen ?? 'PAY'} options={screens(s.kind === 'VIDEO')} onChange={v => void save.run(a => a.patch('/pos/slides/' + s.id, { screen: v }))} />
        <Button onClick={() => save.run(a => a.patch('/pos/slides/' + s.id, { archived: !s.archived }))}>{s.archived ? translate('Geri al|arşiv') : translate('Arşivle')}</Button>
        <Button color="error" onClick={() => { if (window.confirm(translate('Slayt silinsin mi?'))) void save.run(a => a.delete('/pos/slides/' + s.id)); }}>{translate('Sil')}</Button>
      </Row></Box>)}
    </Section>
    <Alert severity="info">{translate('Kiosk bekleme ekranı “Kiosk” ya da “İkisi de” seçilen slaytları gösterir; hiç yoksa QR menü ayarındaki eski görsel listesi kullanılır.')}{' '}<Button href="/panel/satis-ekrani/paket/menu#kiosk">{translate('Eski kiosk görselleri')}</Button></Alert>
  </>;
}
