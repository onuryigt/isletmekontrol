import { Alert, Box, Button, Chip, Switch, TextField, Typography } from '@mui/material';
import { useEffect, useState } from 'react';
import { useSession } from '../../../../lib/session';
import { Link } from 'react-router-dom';
import { POS_BOARD_COLORS } from '../../../../design/tokens';
import { ErrorAlert } from '../../../../components/common';
import {
  BADGE_CHANNELS, BADGE_NAMES, DELIVERY_MODES, PLACEMENTS, SOUND_REPEATS, SOUNDS, badgesOf, colorProblem, dominantColor, paletteOf, playBoardSound, sampleColumns, suggestColors,
  type BoardBadges, type BoardColors,
} from '../../../../lib/boardLook';
import { BoardView } from '../../../pos/board/BoardView';
import { POS6_PATHS } from '../../../pos/pos6Routes';
import { Check, Count, KitchenPanel, Multi, Pick, Row, Section, channels, date, names, useRead, useSave, type BranchProps, type Station, type Printer } from '../KitchenPanel';
import { t, tx } from '../../../../i18n';
import { mark, richText, translatedOptions } from '../richText';

interface Board {
  id: string; name: string; theme: string; readyMinutes: number; sound: boolean; active: boolean; stationIds: string[]; channels: string[]; connection: string; lastSeenAt: string;
  colors: BoardColors | null; showLogo: boolean; soundKind: string; showTables: boolean; badges: BoardBadges; deliveryMode: string;
  soundVolume: number; soundRepeat: number; ownLogo?: boolean;
}
interface Address { path: string; qr: string }
type Draft = Omit<Board, 'id' | 'connection' | 'lastSeenAt' | 'ownLogo'>;
const blank: Draft = {
  name: '', theme: 'DARK', readyMinutes: 10, sound: true, active: true, stationIds: [], channels: [],
  colors: null, showLogo: false, soundKind: 'BELL', showTables: false, badges: badgesOf(null), deliveryMode: 'INLINE',
  soundVolume: 80, soundRepeat: 1,
};

/** Panoya özel logonun önizlemesi (oturumla okunur; yoksa boş). */
function useBoardLogo(id: string, version: unknown) {
  const { api } = useSession();
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    if (!id) { setUrl(undefined); return; }
    let live = true, made = '';
    api.download('/pos/order-boards/' + id + '/logo', 'logo').then(f => {
      if (!live || !f.blob.size || !URL.createObjectURL) return;
      made = URL.createObjectURL(f.blob);
      setUrl(made);
    }).catch(() => live && setUrl(undefined));
    return () => { live = false; if (made) URL.revokeObjectURL(made); setUrl(undefined); };
  }, [api, id, version]);
  return url;
}
export const themes: Record<string, string> = { DARK: tx('Koyu'), LIGHT: tx('Açık|tema'), CONTRAST: tx('Yüksek kontrast'), BRAND: tx('Deniz'), BLUE_ORANGE: tx('Mavi ve turuncu'), WARM: tx('Sıcak') };
const COLOR_LABELS: Record<keyof BoardColors, string> = { bg: tx('Zemin'), ink: tx('Yazı'), ready: tx('“Hazır” rengi') };

export function PosBoardsPage() {
  return <KitchenPanel title={t('Numaratör ekranları')}>{p => <Boards {...p} />}</KitchenPanel>;
}

function Boards({ branchId, businessId }: BranchProps) {
  const q = useRead<{ boards: Board[]; hasKds: boolean; warnings: { message: string }[] }>('order-boards?branchId=' + branchId, 30000);
  const stations = useRead<{ stations: Station[] }>('stations?businessId=' + businessId + '&branchId=' + branchId);
  const screens = useRead<Printer[]>('printers?branchId=' + branchId);
  const [draft, set] = useState<Draft>(blank);
  const [id, edit] = useState('');
  const [address, show] = useState<Address>();
  const [hint, setHint] = useState('');
  const [sort, setSort] = useState<{ key: 'name' | 'theme' | 'active'; desc: boolean }>({ key: 'name', desc: false });
  const sorted = [...(q.data?.boards ?? [])].sort((a, b) => {
    const label = (row: Board) => sort.key === 'theme' ? themes[row.theme] : String(row[sort.key]);
    return label(a).localeCompare(label(b), 'tr', { numeric: true }) * (sort.desc ? -1 : 1);
  });
  const save = useSave();
  const editing = q.data?.boards.find(b => b.id === id);
  const logoUrl = useBoardLogo(editing?.ownLogo ? id : '', editing);
  const url = location.origin + (address?.path ?? '');
  const path = '/pos/order-boards';
  const reset = () => { edit(''); set(blank); setHint(''); };
  const options = names(stations.data?.stations);
  for (const p of screens.data ?? []) if (p.kind === 'KDS' && p.stationId && options[p.stationId]) options[p.stationId] += ' · ' + p.name;
  const palette = paletteOf(draft);
  const problem = draft.colors ? colorProblem(draft.colors) : '';
  const setColor = (k: keyof BoardColors, v: string) => set({ ...draft, colors: { ...palette, [k]: v.toUpperCase() } });
  const setBadge = (ch: typeof BADGE_CHANNELS[number], v: Partial<BoardBadges['items'][typeof ch]>) =>
    set({ ...draft, badges: { ...draft.badges, items: { ...draft.badges.items, [ch]: { ...draft.badges.items[ch], ...v } } } });
  const suggest = async (file?: File) => {
    setHint('');
    if (!file) return;
    const src = URL.createObjectURL(file);
    try {
      const color = await dominantColor(src);
      if (!color) { setHint(t('Görselde belirgin bir renk bulunamadı.')); return; }
      set({ ...draft, colors: suggestColors(color) });
      setHint(t('Renkler logodan önerildi; görsel yüklenmedi, yalnız tarayıcınızda okundu.'));
    } catch {
      setHint(t('Görsel okunamadı. PNG, JPG ya da WebP deneyin.'));
    } finally {
      URL.revokeObjectURL(src);
    }
  };
  return <>
    <ErrorAlert error={q.error || stations.error || screens.error} />{save.feedback}
    {q.data && !q.data.hasKds && <Alert severity="warning">{richText(t('Önce {baglanti}.', { baglanti: mark('baglanti') }), { baglanti: <Link to={POS6_PATHS.printers}>{t('bir mutfak ekranı ekleyin')}</Link> })}</Alert>}
    {q.data?.warnings.map(w => <Alert severity="warning" key={w.message}>{w.message} <Link to={POS6_PATHS.printSettings}>{t('Yazdırma ayarları')}</Link></Alert>)}
    {address && <Section title={t('TV bağlantısı')}>
      <Alert severity="info">{t('Gizli adresi yalnız TV’de kullanın.')}</Alert>
      <Box component="img" width={200} src={address.qr} alt={t('TV bağlantısı karekodu')} />
      <Row><Button onClick={() => save.run(() => navigator.clipboard.writeText(url), t('Bağlantı kopyalandı.'))}>{t('Bağlantıyı kopyala')}</Button>
        <Button href={address.path} target="_blank" rel="noreferrer">{t('Yeni sekmede aç')}</Button>
        <Button onClick={() => show(undefined)}>{t('Gizle')}</Button>
      </Row>
    </Section>}
    <Section tour="pos-numarator-liste" title={t('TV ekranları')}>
      {!q.data?.boards.length && <Alert severity="info" action={<Button onClick={() => document.getElementById('board-name')?.focus()}>{t('Ekle')}</Button>}>{t('Müşteriler sipariş numaralarını TV’den takip edebilir.')}</Alert>}
      <Row>{(['name', 'theme', 'active'] as const).map(key => <Button key={key}
        onClick={() => setSort({ key, desc: sort.key === key && !sort.desc })}>
        {{ name: t('Ad'), theme: t('Tema'), active: t('Aktif') }[key]} {sort.key === key && (sort.desc ? '↓' : '↑')}
      </Button>)}</Row>
      {sorted.map(b => <Row key={b.id}>
        <strong>{b.name}</strong>{b.colors ? t('Özel renkler') : t(themes[b.theme])} · {t('{n} dk', { n: b.readyMinutes })}{b.sound ? ' · ' + t(SOUNDS[b.soundKind as keyof typeof SOUNDS] ?? 'Zil') : ' · ' + t('Sessiz')}
        <Chip label={b.lastSeenAt ? t('Son bağlantı ') + date(b.lastSeenAt) : t('Henüz bağlanmadı')} color={b.connection === 'STALE' ? 'error' : 'default'} />
        <Check label={t('Aktif')} value={b.active} onChange={active => void save.run(a => a.patch(path + '/' + b.id, { active }))} />
        <Button onClick={() => { show(undefined); void save.run(async a => show(await a.post<Address>(path + '/' + b.id + '/link')), t('TV bağlantısı açıldı.')); }}>{t('Bağlantıyı göster')}</Button>
        <Button onClick={() => {
          show(undefined); edit(b.id); setHint('');
          set({ name: b.name, theme: b.theme, active: b.active, readyMinutes: b.readyMinutes, sound: b.sound, stationIds: b.stationIds, channels: b.channels,
            colors: b.colors ?? null, showLogo: !!b.showLogo, soundKind: b.soundKind ?? 'BELL', showTables: !!b.showTables, badges: badgesOf(b.badges), deliveryMode: b.deliveryMode ?? 'INLINE',
            soundVolume: b.soundVolume ?? 80, soundRepeat: b.soundRepeat ?? 1 });
        }}>{t('Düzenle')}</Button>
        <Button onClick={() => { if (window.confirm(t('Eski bağlantı geçersiz olacak. Yenilensin mi?'))) void save.run(async a => show(await a.post<Address>(path + '/' + b.id + '/rotate-key'))); }}>{t('Bağlantıyı yenile')}</Button>
        <Button color="error" onClick={() => { if (window.confirm(t('Ekran silinsin mi?'))) void save.run(async a => { await a.patch(path + '/' + b.id, { archived: true }); show(undefined); }); }}>{t('Sil')}</Button>
      </Row>)}
    </Section>
    <Section tour="pos-numarator-form" title={id ? t('Ekranı düzenle') : t('Numaratör ekle')}>
      {id && <Button onClick={() => save.run(async a => show(await a.post<Address>(path + '/' + id + '/link')), t('TV bağlantısı açıldı.'))}>{t('TV bağlantısını oku')}</Button>}
      <Row>
        <TextField helperText={!draft.name.trim() ? t('Ekran adı zorunludur.') : ''} id="board-name" size="small" label={t('Ekran adı')} value={draft.name} onChange={e => set({ ...draft, name: e.target.value })} />
        <Count label={t('Hazır kalma (dk)')} max={120} value={draft.readyMinutes} onChange={readyMinutes => set({ ...draft, readyMinutes })} />
        <Check label={t('Etkin')} value={draft.active} onChange={active => set({ ...draft, active })} />
      </Row>

      <Typography component="h3" variant="subtitle1">{t('Görünüm')}</Typography>
      <Row>{Object.entries(themes).map(([theme, label]) => <Button key={theme} variant={!draft.colors && theme === draft.theme ? 'contained' : 'outlined'} aria-pressed={!draft.colors && theme === draft.theme} onClick={() => set({ ...draft, theme, colors: null })}>{t(label)}
        {[POS_BOARD_COLORS[theme].bg, POS_BOARD_COLORS[theme].ready].map(color => <Box key={color} component="span" sx={{ ml: 0.6, width: 14, height: 14, bgcolor: color, borderRadius: '50%', border: '1px solid currentColor' }} />)}
      </Button>)}</Row>
      <Box component="fieldset" sx={{ border: 1, borderColor: 'divider', borderRadius: 1, minWidth: 0 }}>
        <legend>{t('Özel renkler')}</legend>
        <Row>
          {(Object.keys(COLOR_LABELS) as (keyof BoardColors)[]).map(k => <TextField key={k} size="small" type="color" label={t(COLOR_LABELS[k])} value={palette[k]} sx={{ width: 120 }}
            onChange={e => setColor(k, e.target.value)} />)}
          <Button component="label">{t('Logodan renk öner')}
            <input hidden type="file" accept="image/png,image/jpeg,image/webp" aria-label={t('Renk önerisi için logo seçin')} onChange={e => { void suggest(e.target.files?.[0]); e.target.value = ''; }} />
          </Button>
          {draft.colors && <Button onClick={() => set({ ...draft, colors: null })}>{t('Tema renklerine dön')}</Button>}
        </Row>
        {problem && <Alert severity="error" sx={{ mt: 1 }}>{problem}{' '}{t('TV uzaktan okunur; daha koyu ya da daha açık bir renk seçin.')}</Alert>}
        {hint && <Alert severity="info" sx={{ mt: 1 }} onClose={() => setHint('')}>{hint}</Alert>}
      </Box>
      <Box component="fieldset" sx={{ border: 1, borderColor: 'divider', borderRadius: 1, minWidth: 0 }}>
        <legend>{t('Logo')}</legend>
        <Row>
          <Check label={t('TV’de logo göster')} value={draft.showLogo} onChange={showLogo => set({ ...draft, showLogo })} />
          {id ? <>
            <Button component="label" disabled={save.busy}>{editing?.ownLogo ? t('Pano logosunu değiştir') : t('Bu panoya logo yükle')}
              <input hidden type="file" accept="image/png,image/jpeg,image/webp" aria-label={t('Pano logosu seçin')} onChange={e => {
                const file = e.target.files?.[0]; e.target.value = '';
                if (!file) return;
                if (file.size > 1024 * 1024) { setHint(t('Logo en fazla 1 MB olabilir.')); return; }
                const form = new FormData(); form.append('file', file);
                void save.run(async a => { await a.upload(path + '/' + id + '/logo', form); set(d => ({ ...d, showLogo: true })); }, t('Pano logosu yüklendi.'));
              }} />
            </Button>
            {editing?.ownLogo && <Button color="error" disabled={save.busy} onClick={() => save.run(a => a.delete(path + '/' + id + '/logo'), t('Pano logosu kaldırıldı; işletme logosu gösterilecek.'))}>{t('Pano logosunu kaldır')}</Button>}
          </> : <Typography variant="body2" color="text.secondary">{t('Panoya özel logo, ekran kaydedildikten sonra yüklenir.')}</Typography>}
        </Row>
        <Typography variant="body2" color="text.secondary">{editing?.ownLogo ? t('Bu panonun kendi logosu gösterilir.') : t('Panoya özel logo yoksa işletme logosu gösterilir.')}{' '}{t('PNG, JPEG ya da WebP, en çok 1 MB.')}</Typography>
      </Box>

      <Typography component="h3" variant="subtitle1">{t('Ses')}</Typography>
      <Row>
        <Check label={t('Sipariş hazır olunca ses çal')} value={draft.sound} onChange={sound => set({ ...draft, sound })} />
        {draft.sound && <><Pick label={t('Ses türü')} value={draft.soundKind} options={translatedOptions(SOUNDS, t)} onChange={soundKind => set({ ...draft, soundKind })} />
          <Pick label={t('Tekrar|ses')} value={String(draft.soundRepeat)} options={translatedOptions(SOUND_REPEATS, t)} onChange={v => set({ ...draft, soundRepeat: Number(v) })} />
          <TextField size="small" type="number" label={t('Ses düzeyi (%)')} sx={{ width: 140 }} value={draft.soundVolume}
            slotProps={{ htmlInput: { min: 10, max: 100, step: 10 } }} onChange={e => set({ ...draft, soundVolume: Math.min(100, Math.max(10, Math.round(Number(e.target.value) || 10))) })} />
          <Button onClick={() => playBoardSound(draft.soundKind, draft.soundVolume, draft.soundRepeat)}>{t('Dinle')}</Button></>}
      </Row>
      {draft.sound && <Typography variant="body2" color="text.secondary">{t('Tarayıcılar sesi ancak bir dokunuştan sonra çalar: TV’de sayfayı açınca ekrana bir kez dokunun.')}</Typography>}

      <Typography component="h3" variant="subtitle1">{t('Siparişler')}</Typography>
      <Multi label={t('İstasyon ve KDS · Boşsa tümü')} value={draft.stationIds} options={options} onChange={stationIds => set({ ...draft, stationIds })} />
      <Multi label={t('Kanal · Boşsa tümü')} value={draft.channels} options={{ ...channels, KIOSK: 'Kiosk' }} onChange={channels => set({ ...draft, channels })} />
      <Check label={t('Masalı siparişlerde masa adını göster (ör. “105 Bahçe 4”)')} value={draft.showTables} onChange={showTables => set({ ...draft, showTables })} />
      <Pick label={t('Paket siparişler')} value={draft.deliveryMode} options={translatedOptions(DELIVERY_MODES, t)} onChange={deliveryMode => set({ ...draft, deliveryMode })} />

      <Box component="fieldset" sx={{ border: 1, borderColor: 'divider', borderRadius: 1, minWidth: 0 }}>
        <legend>{t('Sipariş türü rozetleri')}</legend>
        <Pick label={t('Rozet nerede görünsün')} value={draft.badges.placement} options={translatedOptions(PLACEMENTS, t)} onChange={placement => set({ ...draft, badges: { ...draft.badges, placement: placement as BoardBadges['placement'] } })} />
        {draft.badges.placement !== 'NONE' && BADGE_CHANNELS.map(ch => <Row key={ch}>
          <Switch checked={draft.badges.items[ch].enabled} slotProps={{ input: { 'aria-label': t('{kanal} rozeti', { kanal: t(BADGE_NAMES[ch]) }) } }} onChange={e => setBadge(ch, { enabled: e.target.checked })} />
          <TextField size="small" label={t('{kanal} etiketi', { kanal: t(BADGE_NAMES[ch]) })} value={draft.badges.items[ch].label} disabled={!draft.badges.items[ch].enabled}
            slotProps={{ htmlInput: { maxLength: 20 } }} helperText={draft.badges.items[ch].label.trim() ? '' : t('Boşsa varsayılan ad')} onChange={e => setBadge(ch, { label: e.target.value })} />
          <TextField size="small" type="color" label={t('Renk')} sx={{ width: 90 }} value={draft.badges.items[ch].color} disabled={!draft.badges.items[ch].enabled} onChange={e => setBadge(ch, { color: e.target.value.toUpperCase() })} />
        </Row>)}
      </Box>

      <Typography component="h3" variant="subtitle1">{t('Önizleme')}</Typography>
      <Box role="img" aria-label={t('Numaratör önizlemesi (örnek numaralar)')} sx={{ maxWidth: 720 }}>
        <BoardView compact title={draft.name.trim() || t('Numaratör')} look={draft} columns={sampleColumns(draft)} logoUrl={draft.showLogo ? logoUrl : undefined} />
      </Box>
      <Typography variant="body2" color="text.secondary">{t('Önizlemedeki numaralar örnektir; işletme logosu yalnız TV’de görünür.')}</Typography>

      <Row>
        <Button variant="contained" disabled={save.busy || !draft.name.trim() || !q.data?.hasKds || !!problem} onClick={() => save.run(async a => {
          if (id) await a.patch(path + '/' + id, draft); else show(await a.post<Address>(path, { ...draft, branchId }));
          reset();
        })}>{t('Kaydet')}</Button>
        {id && <Button onClick={reset}>{t('Vazgeç')}</Button>}
      </Row>
    </Section>
  </>;
}
