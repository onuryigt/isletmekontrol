import { Alert, Box, Button, Chip, TextField } from '@mui/material';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { POS_BOARD_COLORS } from '../../../../design/tokens';
import { ErrorAlert } from '../../../../components/common';
import { POS6_PATHS } from '../../../pos/pos6Routes';
import { Check, Count, KitchenPanel, Multi, Row, Section, channels, date, names, useRead, useSave, type BranchProps, type Station, type Printer } from '../KitchenPanel';

interface Board { id: string; name: string; theme: string; readyMinutes: number; sound: boolean; active: boolean; stationIds: string[]; channels: string[]; connection: string; lastSeenAt: string }
interface Address { path: string; qr: string }
const blank = { name: '', theme: 'DARK', readyMinutes: 10, sound: true, active: true, stationIds: [] as string[], channels: [] as string[] };
export const themes: Record<string, string> = { DARK: 'Koyu', LIGHT: 'Açık', CONTRAST: 'Yüksek kontrast', BRAND: 'Deniz', BLUE_ORANGE: 'Mavi ve turuncu', WARM: 'Sıcak' };
export function PosBoardsPage() {
  return <KitchenPanel title="Numaratör ekranları">{p => <Boards {...p} />}</KitchenPanel>;
}
function Boards({ branchId, businessId }: BranchProps) {
  const q = useRead<{ boards: Board[]; hasKds: boolean; warnings: { message: string }[] }>('order-boards?branchId=' + branchId, 30000);
  const stations = useRead<{ stations: Station[] }>('stations?businessId=' + businessId + '&branchId=' + branchId);
  const screens = useRead<Printer[]>('printers?branchId=' + branchId);
  const [draft, set] = useState(blank);
  const [id, edit] = useState('');
  const [address, show] = useState<Address>();
  const [sort, setSort] = useState<{ key: 'name' | 'theme' | 'active'; desc: boolean }>({ key: 'name', desc: false });
  const sorted = [...(q.data?.boards ?? [])].sort((a, b) => {
    const label = (row: Board) => sort.key === 'theme' ? themes[row.theme] : String(row[sort.key]);
    return label(a).localeCompare(label(b), 'tr', { numeric: true }) * (sort.desc ? -1 : 1);
  });
  const save = useSave();
  const url = location.origin + (address?.path ?? '');
  const path = '/pos/order-boards';
  const reset = () => { edit(''); set(blank); };
  const options = names(stations.data?.stations);
  for (const p of screens.data ?? []) if (p.kind === 'KDS' && p.stationId && options[p.stationId]) options[p.stationId] += ' · ' + p.name;
  return <>
    <ErrorAlert error={q.error || stations.error || screens.error} />{save.feedback}
    {q.data && !q.data.hasKds && <Alert severity="warning">Önce <Link to={POS6_PATHS.printers}>bir mutfak ekranı ekleyin</Link>.</Alert>}
    {q.data?.warnings.map(w => <Alert severity="warning" key={w.message}>{w.message} <Link to={POS6_PATHS.printSettings}>Yazdırma ayarları</Link></Alert>)}
    {address && <Section title="TV bağlantısı">
      <Alert severity="info">Gizli adresi yalnız TV’de kullanın.</Alert>
      <Box component="img" width={200} src={address.qr} alt="TV bağlantısı karekodu" />
      <Row><Button onClick={() => save.run(() => navigator.clipboard.writeText(url), 'Bağlantı kopyalandı.')}>Bağlantıyı kopyala</Button>
        <Button href={address.path} target="_blank" rel="noreferrer">Yeni sekmede aç</Button>
        <Button onClick={() => show(undefined)}>Gizle</Button>
      </Row>
    </Section>}
    <Section title="TV ekranları">
      {!q.data?.boards.length && <Alert severity="info" action={<Button onClick={() => document.getElementById('board-name')?.focus()}>Ekle</Button>}>Müşteriler sipariş numaralarını TV’den takip edebilir.</Alert>}
      <Row>{(['name', 'theme', 'active'] as const).map(key => <Button key={key}
        onClick={() => setSort({ key, desc: sort.key === key && !sort.desc })}>
        {{ name: 'Ad', theme: 'Tema', active: 'Aktif' }[key]} {sort.key === key && (sort.desc ? '↓' : '↑')}
      </Button>)}</Row>
      {sorted.map(b => <Row key={b.id}>
        <strong>{b.name}</strong>{themes[b.theme]} · {b.readyMinutes} dk
        <Chip label={b.lastSeenAt ? 'Son bağlantı ' + date(b.lastSeenAt) : 'Henüz bağlanmadı'} color={b.connection === 'STALE' ? 'error' : 'default'} />
        <Check label="Aktif" value={b.active} onChange={active => void save.run(a => a.patch(path + '/' + b.id, { active }))} />
        <Button onClick={() => { show(undefined); void save.run(async a => show(await a.post<Address>(path + '/' + b.id + '/link')), 'TV bağlantısı açıldı.'); }}>Bağlantıyı göster</Button>
        <Button onClick={() => { show(undefined); edit(b.id); set({ name: b.name, theme: b.theme, active: b.active, readyMinutes: b.readyMinutes, sound: b.sound, stationIds: b.stationIds, channels: b.channels }); }}>Düzenle</Button>
        <Button onClick={() => { if (window.confirm('Eski bağlantı geçersiz olacak. Yenilensin mi?')) void save.run(async a => show(await a.post<Address>(path + '/' + b.id + '/rotate-key'))); }}>Bağlantıyı yenile</Button>
        <Button color="error" onClick={() => { if (window.confirm('Ekran silinsin mi?')) void save.run(async a => { await a.patch(path + '/' + b.id, { archived: true }); show(undefined); }); }}>Sil</Button>
      </Row>)}
    </Section>
    <Section title={id ? 'Ekranı düzenle' : 'Numaratör ekle'}>
      {id && <Button onClick={() => save.run(async a => show(await a.post<Address>(path + '/' + id + '/link')), 'TV bağlantısı açıldı.')}>TV bağlantısını oku</Button>}
      <Row>
        <TextField helperText={!draft.name.trim() ? 'Ekran adı zorunludur.' : ''} id="board-name" size="small" label="Ekran adı" value={draft.name} onChange={e => set({ ...draft, name: e.target.value })} />
        <Count label="Hazır kalma (dk)" max={120} value={draft.readyMinutes} onChange={readyMinutes => set({ ...draft, readyMinutes })} />
        <Check label="Ses" value={draft.sound} onChange={sound => set({ ...draft, sound })} />
        <Check label="Etkin" value={draft.active} onChange={active => set({ ...draft, active })} />
      </Row>
      <Row>{Object.entries(themes).map(([theme, label]) => <Button key={theme} variant={theme === draft.theme ? 'contained' : 'outlined'} aria-pressed={theme === draft.theme} onClick={() => set({ ...draft, theme })}>{label}
        {[POS_BOARD_COLORS[theme].bg, POS_BOARD_COLORS[theme].ready].map(color => <Box key={color} component="span" sx={{ ml: 0.6, width: 14, height: 14, bgcolor: color, borderRadius: '50%', border: '1px solid currentColor' }} />)}
      </Button>)}</Row>
      <Multi label="İstasyon ve KDS · Boşsa tümü" value={draft.stationIds} options={options} onChange={stationIds => set({ ...draft, stationIds })} />
      <Multi label="Kanal · Boşsa tümü" value={draft.channels} options={{ ...channels, KIOSK: 'Kiosk' }} onChange={channels => set({ ...draft, channels })} />
      <Button variant="contained" disabled={save.busy || !draft.name.trim() || !q.data?.hasKds} onClick={() => save.run(async a => {
        if (id) await a.patch(path + '/' + id, draft); else show(await a.post<Address>(path, { ...draft, branchId }));
        reset();
      })}>Kaydet</Button>
      {id && <Button onClick={reset}>Vazgeç</Button>}
    </Section>
  </>;
}
