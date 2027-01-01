import '../terminalWords';   // mutfak ekranı tek başına açılır, kasa sözlüğünü kendi getirir
import { errorCode } from '../../../lib/posTicketOps';
import { PreparationList } from './PreparationList';
import { ScreenLogo } from '../ScreenLogo';
import { Alert, Box, Button, Chip, MenuItem, Paper, Stack, TextField, Typography } from '@mui/material';
import { useEffect, useRef, useState } from 'react';
import { ErrorAlert } from '../../../components/common';
import { brandColors, POS_KDS_NIGHT } from '../../../design/tokens';
import { DeviceScreen, device, ring, useClock } from '../deviceScreen';
import { POS_LANGUAGES, type PosLanguage } from '../../../lib/posFloor';
import { LanguagePicker } from '../LanguagePicker';
import { reasonLabel } from '../reasonLabel';
import { TerminalDirection } from '../TerminalDirection';
import { LanguageScope, type Say, useLanguage, useSharedLocale } from '../terminalLanguage';
import { changeText, ITEM_STATUS, KITCHEN_CHANNELS, kitchenCourse } from './kitchenText';
import { useKitchen, type Item, type Order } from './useKitchen';

const LANGUAGES = 'ik.kds.diller';
/** Son görülen açık diller: internetsiz yeniden açılan ekran seçili dilde kalır. */
function lastLanguages(): PosLanguage[] | undefined {
  try {
    const known = (localStorage.getItem(LANGUAGES) ?? '').split(',').filter((code): code is PosLanguage => POS_LANGUAGES.includes(code as PosLanguage));
    return known.length ? known : undefined;
  } catch { return undefined; }
}

/** Açık diller sunucudan gelir; dil bu cihazda seçilir. Dil değişince siparişler yeniden yüklenmez. */
export function KdsPage() {
  const [languages, setLanguages] = useState(lastLanguages);
  return <DeviceScreen>
    <LanguageScope.Provider value={{ id: '', languages }}>
      <TerminalDirection><Kitchen onLanguages={setLanguages} /></TerminalDirection>
    </LanguageScope.Provider>
  </DeviceScreen>;
}

const pickerSlots = { select: { MenuProps: { sx: { '& .MuiMenuItem-root': { minHeight: 48 } } } } };

// Sunucu kartın yaşını en eski etkin kalemden başlatır. Sonradan çıkan
// ürünlerin bekleme süresini cihazın saatine bağlı olmadan hesapla.
function itemTimers(items: Item[], sentAt: string | undefined, age: number | null,
  station: { targetMinutes: number; warnMinutes: number } | undefined, tr: Say) {
  if (age === null) return [];
  const starts = items.map(i => Date.parse(i.sentAt ?? sentAt ?? ''));
  const oldest = Math.min(...starts.filter(Number.isFinite));
  return items.map((item, index) => {
    const offset = Number.isFinite(starts[index]) ? Math.round((starts[index] - oldest) / 1000) : 0;
    const seconds = Math.max(0, age - offset);
    const target = item.targetMinutes ?? station?.targetMinutes ?? 10;
    const late = seconds >= target * 60;
    const warn = late || seconds >= (item.warnMinutes ?? station?.warnMinutes ?? 5) * 60;
    return { late, warn, label: `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')} / ${tr('{n} dk', '{n} min', { n: target })}` };
  });
}

function ItemTimer({ timer }: { timer: ReturnType<typeof itemTimers>[number] | undefined }) {
  const { t: tr } = useLanguage();
  if (!timer) return null;
  return <>
    <Typography sx={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{timer.label}</Typography>
    {timer.warn && <Chip size="small" color="warning" label={timer.late ? tr('Gecikti', 'Late') : tr('Hedef yaklaşıyor', 'Target time is near')} />}
  </>;
}

function KitchenNote({ label, text }: { label: string; text: string }) {
  return <Box sx={{ my: 1, py: 0.75, px: 1.25, borderRadius: 1, bgcolor: 'warning.light', color: 'text.primary' }}>
    <Typography component="div" variant="body2" fontWeight={700}>{label}</Typography>
    <Typography sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{text}</Typography>
  </Box>;
}

const LAST_VIEW = 'ik.kds.ekran';
/** Cihazda son bırakılan ekran (`e:`) ya da istasyon (`i:`). */
const remember = (kind: 'e' | 'i', id: string) => id ? localStorage.setItem(LAST_VIEW, kind + ':' + id) : localStorage.removeItem(LAST_VIEW);

function Kitchen({ onLanguages }: { onLanguages(languages: PosLanguage[] | undefined): void }) {
  const { t: tr, language } = useLanguage();
  const locale = useSharedLocale();
  const spoken = { headers: { 'Accept-Language': language } };
  const channels = Object.fromEntries(Object.entries(KITCHEN_CHANNELS).map(([id, [name, english]]) => [id, tr(name, english)]));
  const statusText = (status: string) => ITEM_STATUS[status] && tr(...ITEM_STATUS[status]);
  const [station, setStation] = useState('');
  const [screen, setScreen] = useState('');
  const [done, setDone] = useState(false);
  const [channel, setChannel] = useState('');
  const [lateOnly, setLateOnly] = useState(false);
  const [night, setNight] = useState(() => localStorage.getItem('ik.kds.gece') === '1');
  const [sound, setSound] = useState<boolean>();
  const [individual, setIndividual] = useState(true);
  // Bu ekranda 3 × ürün yerine üç ayrı satır (tabak sayımı için); ayar cihazda kalır.
  const [unitRows, setUnitRows] = useState(() => localStorage.getItem('ik.kds.adet') === '1');
  const [summary, setSummary] = useState(false);
  const [panel, setPanel] = useState(false);
  const [focus, setFocus] = useState<{ id: string }>();
  const [error, setError] = useState<unknown>();
  const [pending, setPending] = useState<{ ids: string[]; status: string }>();
  const [undo, setUndo] = useState<{ until: number; items: Item[]; before: Item[] }>();
  const now = useClock();
  const { data, error: readError, offline, received, reload, stopReading, notice, dismiss } = useKitchen(station, done, sound, language);
  const open = data?.languages;
  useEffect(() => {
    if (!open) return;
    const known = open.filter(code => POS_LANGUAGES.includes(code));
    onLanguages(known);
    try { localStorage.setItem(LANGUAGES, known.join()); } catch { /* Saklama kapalıysa dil bağlantı gelince okunur. */ }
  }, [open?.join(), onLanguages]); // eslint-disable-line react-hooks/exhaustive-deps
  // Cihaz yeniden açılınca kendi ekranıyla başlar: panelde seçilen, yoksa burada son bırakılan. Artık olmayan seçim yok sayılır.
  const opened = useRef(false);
  useEffect(() => {
    if (!data || opened.current) return;
    opened.current = true;
    const [kind, id] = data.homeScreen ? ['e', data.homeScreen.id] : (localStorage.getItem(LAST_VIEW) ?? '').split(':');
    const home = kind === 'e' ? data.screens.find(s => s.id === id) : undefined;
    if (home) { setScreen(home.id); setStation(home.stationId ?? ''); }
    else if (kind === 'i' && data.stations.some(s => s.id === id)) setStation(id);
  }, [data]);
  const cancelled = data?.orders.filter(o => o.remoteCancelled) ?? [];
  const blockedItems = useRef(new Set<string>());
  blockedItems.current = new Set(cancelled.flatMap(o => o.items.map(i => i.id)));
  const blocked = (items: Item[]) => items.some(i => blockedItems.current.has(i.id));
  const undoBlocked = !!undo && blocked(undo.before);
  useEffect(() => { if (undoBlocked) setUndo(undefined); }, [undoBlocked]);
  const fields = data?.cardFields;
  const cards = (data?.orders ?? []).filter(o => !channel || o.channel === channel).map(o => {
    const s = data?.stations.find(s => s.id === o.stationId);
    const age = o.remoteCancelled || o.ageSec === null ? null : o.ageSec + Math.max(0, Math.floor((now - received) / 1000));
    const active = o.items.filter(i => i.status === 'SENT' || i.status === 'PREPARING');
    const timers = itemTimers(active, o.sentAt, age, s, tr);
    const late = timers.some(t => t.late);
    const warn = timers.some(t => t.warn);
    const mixed = timers.some(t => t.label !== timers[0].label || t.warn !== timers[0].warn);
    return { o, s, active, timers, mixed, late, warn };
  });
  const lateCards = cards.filter(card => card.late);
  const displayed = !done && lateOnly ? lateCards : cards;
  const hiddenCancellations = cancelled.filter(order => !displayed.some(({ o }) => o.id === order.id));
  const units = displayed.reduce((count, { o }) => o.remoteCancelled ? count :
    count + o.items.reduce((sum, i) => ['SENT', 'PREPARING'].includes(i.status) ? sum + i.quantity : sum, 0), 0);
  const canSummarize = !done && !readError && units > 0;
  const visible = !!focus && displayed.some(({ o }) => o.id === focus.id);
  useEffect(() => {
    if (!focus || !visible) return;
    document.getElementById(focus.id)?.scrollIntoView?.({ block: 'center' });
    const timer = setTimeout(() => setFocus(undefined), 2000);
    return () => clearTimeout(timer);
  }, [focus, visible]);
  if ([readError, error].some(err => errorCode(err) === 'TERMINAL_ROLE')) {
    return <Box component="main" sx={{ minHeight: '100dvh', display: 'grid', placeItems: 'center', p: 2 }}>
      <Stack component={Paper} role="alert" spacing={2} sx={{ p: 3, maxWidth: 480 }}>
        <Typography component="h1" variant="h5">{tr('Mutfak için ayrı cihaz kullanın', 'Use a separate device for the kitchen')}</Typography>
        <Typography>{tr('Bu cihazın eşlemesini koruyun. Satışa devam etmek için kasa sekmesine dönün.', 'Keep this device paired. Return to the till tab to continue selling.')}</Typography>
        <Typography>{tr('Panelden ayrı bir mutfak terminali oluşturun. Mutfak cihazında /mutfak sayfasını açıp o terminalin eşleme kodunu girin.', 'Create a separate kitchen terminal in the panel. Open the /mutfak page on the kitchen device and enter that terminal’s pairing code.')}</Typography>
        <Button variant="outlined" sx={{ minHeight: 48 }} onClick={() => window.location.reload()}>{tr('Tekrar dene', 'Try again')}</Button>
      </Stack>
    </Box>;
  }
  const actionsBlocked = !!pending || !!readError;
  async function mark(items: Item[], status: string, order?: Order) {
    if (actionsBlocked || order?.remoteCancelled || blocked(items)) return;
    setPending({ ids: items.map(i => i.id), status });
    setError(null);
    try {
      if (order) await device.post('/pos/kds/orders/' + order.id + '/recall', undefined, spoken);
      else {
        const result = items.length === 1
          ? [(await device.post<{ item: Item }>('/pos/kds/items/' + items[0].id + '/status', { status, version: items[0].version }, spoken)).item]
          : (await device.post<{ items: Item[] }>('/pos/kds/bulk', { status, itemIds: items.map(i => i.id) }, spoken)).items;
        if (status === 'READY' && !blocked(items)) setUndo({ items: result.filter(i => i.status === 'READY'), before: items, until: Date.now() + 5000 });
      }
    } catch (err) {
      setError(err);
      if (errorCode(err) === 'TERMINAL_ROLE') {
        stopReading.current();
        return false;
      }
    } finally { setPending(undefined); reload.current(); }
  }
  async function revert() {
    if (actionsBlocked || !undo || blocked(undo.before) || undo.until <= Date.now()) return;
    setUndo(undefined);
    for (const i of undo.items) {
      const old = undo.before.find(b => b.id === i.id);
      if (old && i.version === old.version + 1 && await mark([i], old.status) === false) break;
    }
  }
  const toolbar = { direction: 'row', flexWrap: 'wrap', spacing: 1, useFlexGap: true } as const;
  return <Box component="main" sx={{
    minHeight: 'var(--rp-screen-height, 100dvh)', p: { xs: 1, md: 3 }, bgcolor: night ? POS_KDS_NIGHT.bg : 'background.default', color: night ? POS_KDS_NIGHT.ink : 'text.primary',
    '& button, & .MuiSelect-select': { minHeight: 48, fontSize: 16 },
    '& button': { minWidth: 48 },
    '& .MuiSelect-select': { boxSizing: 'border-box' },
    ...(night && {
      '& .MuiPaper-root': { bgcolor: POS_KDS_NIGHT.surface, color: POS_KDS_NIGHT.ink },
      '& .MuiButton-text, & .MuiInputBase-root, & .MuiInputLabel-root, & .MuiSvgIcon-root': { color: POS_KDS_NIGHT.accent },
    }),
  }}>
    <Stack {...toolbar} alignItems="center" mb={2}>
      <ScreenLogo size={40} />
      <Typography variant="h5" component="h1">{tr('Mutfak', 'Kitchen')}</Typography>
      <TextField size="small" select label={tr('KDS ekranı', 'Kitchen display')} sx={{ minWidth: 160, width: { xs: '100%', sm: 'auto' } }} slotProps={pickerSlots} value={screen} onChange={e => {
        remember('e', e.target.value);
        setScreen(e.target.value);
        setStation(data?.screens.find(s => s.id === e.target.value)?.stationId ?? '');
      }}>
        <MenuItem value="">{tr('Tüm ekranlar', 'All displays')}</MenuItem>
        {data?.screens.map(s => <MenuItem key={s.id} value={s.id}>{s.name}</MenuItem>)}
      </TextField>
      <TextField size="small" select label={tr('İstasyon', 'Station')} sx={{ minWidth: 160, width: { xs: '100%', sm: 'auto' } }} slotProps={pickerSlots} value={station} onChange={e => { remember('i', e.target.value); setScreen(''); setStation(e.target.value); }}>
        <MenuItem value="">{tr('Expo · Tümü', 'Expo · All')}</MenuItem>
        {data?.stations.map(s => <MenuItem key={s.id} value={s.id}>{s.name}</MenuItem>)}
      </TextField>
      <Button aria-pressed={!done} variant={!done ? 'contained' : 'text'} onClick={() => setDone(false)}>{tr('Aktif', 'Active')} ({data?.counters.active ?? 0})</Button>
      <Button aria-pressed={done} variant={done ? 'contained' : 'text'} onClick={() => setDone(true)}>{tr('Tamamlananlar', 'Completed')} ({data?.counters.done ?? 0})</Button>
      <Button aria-pressed={individual} onClick={() => setIndividual(!individual)}>{individual ? tr('Kalem kalem açık', 'Item by item: on') : tr('Kalem kalem kapalı', 'Item by item: off')}</Button>
      <Button aria-expanded={panel} aria-controls={panel ? 'kds-notifications' : undefined} onClick={() => setPanel(!panel)}>{tr('Bildirimler', 'Notifications')} ({data?.notifications.length ?? 0})</Button>
      <Button aria-pressed={!!(sound ?? data?.bell)} onClick={() => { const enabled = !(sound ?? data?.bell); if (enabled) ring(); setSound(enabled); }}>{(sound ?? data?.bell) ? tr('Zil açık', 'Bell on') : tr('Zil kapalı', 'Bell off')}</Button>
      <Button aria-pressed={night} onClick={() => { localStorage.setItem('ik.kds.gece', night ? '0' : '1'); setNight(!night); }}>{tr('Gece kipi', 'Night mode')}</Button>
      <Button aria-pressed={unitRows} onClick={() => { localStorage.setItem('ik.kds.adet', unitRows ? '0' : '1'); setUnitRows(!unitRows); }}>{tr('Adetleri ayrı göster', 'Show units separately')}</Button>
      <Button onClick={() => document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.()}>{tr('Tam ekran', 'Full screen')}</Button>
      <LanguagePicker />
    </Stack>
    {notice && <Alert severity="warning" onClose={dismiss} sx={{ mb: 1 }}>{notice}</Alert>}
    {offline && <Alert severity="warning">{tr('Bağlantı yok. Altı saniyede bir kontrol ediliyor.', 'No connection. Checking every six seconds.')}</Alert>}
    <ErrorAlert error={error || readError} />
    {!!readError && <Button onClick={() => reload.current()}>{tr('Yeniden dene', 'Try again')}</Button>}
    {undo && !undoBlocked && undo.until > now && <Alert severity="success" action={<Button disabled={actionsBlocked} onClick={revert}>{tr('Geri al', 'Undo')}</Button>}>{tr('Hazır işaretlendi', 'Marked as ready')}</Alert>}
    {panel && <Paper id="kds-notifications" sx={{ p: 2, mb: 2, maxHeight: 280, overflow: 'auto' }}>
      <Button onClick={() => setPanel(false)}>{tr('Kapat', 'Close')}</Button>
      {data?.notifications.map(n => <Button color="error" key={n.itemId} onClick={() => {
        setChannel(''); setLateOnly(false);
        if (n.kind === 'VOID' && !data.orders.some(o => o.id === n.orderId)) setDone(true);
        setFocus({ id: n.orderId });
      }}>#{n.number} · {n.name} · {n.kind === 'VOID' ? tr('İptal', 'Cancelled') : tr('Değişti', 'Changed')} {n.note && changeText(n.note, tr)}</Button>)}
    </Paper>}
    {data?.heldCourses.filter(c => !cancelled.some(o => o.ticketId === c.ticketId)).map(c => <Chip sx={{ mb: 2, mr: 1 }} color="warning" key={c.ticketId + c.courseName} label={tr('#{no} · {mars} bekliyor', '#{no} · {mars} waiting', { no: c.ticketNumber, mars: kitchenCourse(c.courseName, tr) ?? '' })} />)}
    <Stack {...toolbar} alignItems="center" mb={2}>
      <TextField size="small" select label={tr('Sipariş kanalı', 'Order channel')} sx={{ minWidth: 160, width: { xs: '100%', sm: 'auto' } }} slotProps={pickerSlots} value={channel} onChange={e => setChannel(e.target.value)}>
        <MenuItem value="">{tr('Tüm kanallar', 'All channels')}</MenuItem>
        {Object.entries(channels).map(([id, title]) => <MenuItem key={id} value={id}>{title}</MenuItem>)}
      </TextField>
      {!done && <Button aria-pressed={lateOnly} variant={lateOnly ? 'contained' : 'outlined'} onClick={() => setLateOnly(!lateOnly)}>{tr('Gecikenler', 'Late orders')} ({lateCards.length})</Button>}
      {canSummarize && <Button aria-expanded={summary} aria-controls={summary ? 'kds-preparation' : undefined}
        variant={summary ? 'contained' : 'text'} onClick={() => setSummary(!summary)}>{tr('Hazırlık listesi', 'Preparation list')}</Button>}
      {(channel || (!done && lateOnly)) && <Button onClick={() => { setChannel(''); setLateOnly(false); }}>{tr('Filtreleri temizle', 'Clear filters')}</Button>}
    </Stack>
    {hiddenCancellations.length > 0 && <Alert severity="error" sx={{ mb: 1 }}>
      {tr('Platform iptali · Hazırlamayın · {no} · Yerel onay bekleniyor.', 'Cancelled by platform · Do not prepare · {no} · Waiting for local approval.', { no: hiddenCancellations.map(o => '#' + o.number).join(', ') })}
    </Alert>}
    {!!readError && displayed.length > 0 && <Alert severity="warning" sx={{ mb: 1 }}>{tr('Son okunan kartlar gösteriliyor. Güncel siparişler alınana kadar işlem yapılamaz.', 'Showing the last cards received. No action is possible until current orders arrive.')}</Alert>}
    {!done && !readError && displayed.length > 0 && <Typography sx={{ mb: 1 }} fontWeight={700}>
      {tr('Görünen kartlarda hazırlanacak ürün · {n}', 'Items to prepare on these cards · {n}', { n: units.toLocaleString(locale) })}
    </Typography>}
    {canSummarize && summary && <PreparationList cards={displayed} channels={channels} jump={id => {
      document.getElementById(id)?.focus({ preventScroll: true });
      setFocus({ id });
    }}/>}
    {!readError && data && !!data.orders.length && !displayed.length && <Alert severity="info">{tr('Seçili filtrelere uygun sipariş yok.', 'No orders match the filters.')}</Alert>}
    {!readError && data && !data.orders.length && <Alert severity="info">{done ? tr('Tamamlanan sipariş yok.', 'No completed orders.') : tr('Bekleyen sipariş yok.', 'No orders waiting.')}</Alert>}
    <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(min(100%,330px),1fr))', gap: 2, alignItems: 'start' }}>
      {displayed.map(({ o, s, active, timers, mixed, late, warn }) => {
        // Safran bant dikkat ister (gecikti ya da hedef yaklaşıyor); hangisi olduğunu kartta yazı söyler.
        const color = o.remoteCancelled ? 'error.main' : warn ? brandColors.saffron : 'divider';
        const queued = o.items.filter(i => i.status === 'SENT');
        const ready = o.items.filter(i => i.status === 'READY');
        return <Paper key={o.id} id={o.id} tabIndex={-1} aria-current={focus?.id === o.id || undefined} variant="outlined" sx={{ p: 2, borderTop: 6, borderTopColor: color, outline: focus?.id === o.id ? '4px solid' : undefined, outlineColor: 'warning.main' }}>
          <Stack {...toolbar} justifyContent="space-between">
            <Typography component="h2" variant="h5" fontWeight={700} sx={{ overflowWrap: 'anywhere' }}>#{o.number} {o.tableName}</Typography>
            {!mixed && timers.length > 0 && <Typography variant="h6" sx={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{timers[0].label}</Typography>}
          </Stack>
          {o.remoteCancelled && <Alert severity="error" variant="filled" sx={{ my: 1 }}>
            <Typography fontWeight={800}>{tr('Platform iptali · Hazırlamayın', 'Cancelled by platform · Do not prepare')}</Typography>
            {tr('Yerel onay bekleniyor. Kasayla görüşün.', 'Waiting for local approval. Check with the till.')}
          </Alert>}
          {!mixed && warn && <Chip size="small" color="warning" sx={{ mr: 1, ...(late && { bgcolor: brandColors.saffron, color: brandColors.ink }) }} label={late ? tr('Gecikti', 'Late') : tr('Hedef yaklaşıyor', 'Target time is near')} />}
          {[
            fields?.channel !== false && o.channel && channels[o.channel],
            fields?.station !== false && s?.name,
            kitchenCourse(o.courseName, tr),
            fields?.waiter !== false && o.waiterName,
          ].filter(Boolean).join(' · ')}
          {o.ticketNote && <KitchenNote label={tr('Sipariş notu', 'Order note')} text={o.ticketNote} />}
          {o.items.map(i => <Box key={i.id} sx={{ py: 1, borderBottom: 1, borderColor: 'divider' }}>
            {(i.status === 'VOIDED' || i.changeNote) && <Box sx={{ bgcolor: 'error.main', color: 'error.contrastText', p: 1 }}>{i.status === 'VOIDED' ? tr('İptal', 'Cancelled') : tr('Değişti', 'Changed')} {i.changeNote ? changeText(i.changeNote, tr) : i.voidReason && reasonLabel(i.voidReason, tr)}</Box>}
            {unitRows && Number.isInteger(i.quantity) && i.quantity > 1 && i.quantity <= 20
              ? <Box component="ol" aria-label={tr('{name}, {n} adet', '{name}, {n} pcs', { name: i.name, n: i.quantity })} sx={{ m: 0, p: 0, listStyle: 'none' }}>
                {Array.from({ length: i.quantity }, (_, k) => <Typography component="li" key={k} variant="h6" sx={{ textDecoration: o.remoteCancelled || i.status === 'VOIDED' ? 'line-through' : 'none' }}>1 × {i.name} <Typography component="span" variant="body2">({k + 1}/{i.quantity})</Typography></Typography>)}
              </Box>
              : <Typography variant="h6" sx={{ textDecoration: o.remoteCancelled || i.status === 'VOIDED' ? 'line-through' : 'none' }}>{i.quantity} × {i.name}</Typography>}
            {!!i.detail.length && <Box component="ul" sx={{ mt: 0, mb: 0.5, ps: 3 }}>
              {i.detail.map((d, k) => <li key={k}>{d.name}</li>)}
            </Box>}
            {i.note && <KitchenNote label={tr('Kalem notu', 'Item note')} text={i.note} />}
            {!o.remoteCancelled && <Stack {...toolbar} alignItems="center">
              {mixed && <ItemTimer timer={timers[active.indexOf(i)]} />}
              {statusText(pending?.ids.includes(i.id) ? pending.status : i.status)}
              {individual && i.status === 'SENT' && <Button disabled={actionsBlocked} onClick={() => mark([i], 'PREPARING')}>{tr('Başla', 'Begin')}</Button>}
              {individual && active.includes(i) && <Button disabled={actionsBlocked} variant="contained" color="success" onClick={() => mark([i], 'READY')}>{tr('Hazır', 'Ready')}</Button>}
              {individual && ready.includes(i) && <Button disabled={actionsBlocked} onClick={() => mark([i], 'SERVED')}>{tr('Servis edildi', 'Served')}</Button>}
            </Stack>}
          </Box>)}
          {!o.remoteCancelled && <Stack {...toolbar} mt={1}>
            {!!active.length && <>
              {!!queued.length && <Button disabled={actionsBlocked} onClick={() => mark(queued, 'PREPARING')}>{tr('Hazırlamaya başla', 'Start preparing')}</Button>}
              <Button disabled={actionsBlocked} variant="contained" onClick={() => mark(active, 'READY')}>{tr('Tümü hazır', 'All ready')}</Button>
            </>}
            {!!ready.length && <Button disabled={actionsBlocked} onClick={() => mark(ready, 'SERVED')}>{tr('Hazırları servis et', 'Serve ready items')}</Button>}
            {done && o.items.some(i => i.status !== 'VOIDED') && <Button disabled={actionsBlocked} onClick={() => { if (window.confirm(tr('Sipariş yeniden hazırlansın mı?', 'Prepare this order again?'))) void mark(o.items, 'PREPARING', o); }}>{tr('Geri çağır', 'Recall')}</Button>}
          </Stack>}
        </Paper>;
      })}
    </Box>
  </Box>;
}
