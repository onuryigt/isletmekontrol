import { Alert, Box, Button, Chip, TextField } from '@mui/material';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ErrorAlert } from '../../../../components/common';
import { POS6_PATHS } from '../../../pos/pos6Routes';
import { Check, Count, KitchenPanel, Multi, Row, Section, channels, date, names, useRead, useSave, type BranchProps, type Station, type Printer } from '../KitchenPanel';

interface Board { id: string; name: string; theme: string; readyMinutes: number; sound: boolean; active: boolean; stationIds: string[]; channels: string[]; connection: string; lastSeenAt: string }
interface Address { path: string; qr: string }
const blank = { name: '', theme: 'DARK', readyMinutes: 10, sound: true, active: true, stationIds: [] as string[], channels: [] as string[] };
export const themes: Record<string, string> = { DARK: 'Gece', LIGHT: 'Açık', CONTRAST: 'Yüksek kontrast', BRAND: 'Deniz' };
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
      <Alert severity="info">Gizli adres yalnız bu kez gösterilir. TV’de açın veya güvenli bir yere kaydedin.</Alert>
      <Box component="img" width={200} src={address.qr} alt="TV bağlantısı karekodu" />
      <Row><Button onClick={() => save.run(() => navigator.clipboard.writeText(url), 'Bağlantı kopyalandı.')}>Bağlantıyı kopyala</Button>
        <Button href={address.path} target="_blank" rel="noreferrer">Yeni sekmede aç</Button>
        <Button onClick={() => show(undefined)}>Gizle</Button>
      </Row>
    </Section>}
    <Section title="TV ekranları">
      {!q.data?.boards.length && <Alert severity="info" action={<Button onClick={() => document.getElementById('board-name')?.focus()}>Ekle</Button>}>Müşteriler sipariş numaralarını TV’den takip edebilir.</Alert>}
      {q.data?.boards.map(b => <Row key={b.id}>
        <strong>{b.name}</strong>{themes[b.theme]} · {b.readyMinutes} dk
        <Chip label={b.lastSeenAt ? 'Son bağlantı ' + date(b.lastSeenAt) : 'Henüz bağlanmadı'} color={b.connection === 'STALE' ? 'error' : 'default'} />
        <Check label="Aktif" value={b.active} onChange={active => void save.run(a => a.patch(path + '/' + b.id, { active }))} />
        <Button onClick={() => { edit(b.id); set({ name: b.name, theme: b.theme, active: b.active, readyMinutes: b.readyMinutes, sound: b.sound, stationIds: b.stationIds, channels: b.channels }); }}>Düzenle</Button>
        <Button onClick={() => { if (window.confirm('Eski bağlantı geçersiz olacak. Yenilensin mi?')) void save.run(async a => show(await a.post<Address>(path + '/' + b.id + '/rotate-key'))); }}>Bağlantıyı yenile</Button>
        <Button color="error" onClick={() => { if (window.confirm('Ekran silinsin mi?')) void save.run(async a => { await a.patch(path + '/' + b.id, { archived: true }); show(undefined); }); }}>Sil</Button>
      </Row>)}
    </Section>
    <Section title={id ? 'Ekranı düzenle' : 'Numaratör ekle'}>
      <Row>
        <TextField id="board-name" size="small" label="Ekran adı" value={draft.name} onChange={e => set({ ...draft, name: e.target.value })} />
        <Count label="Hazır kalma (dk)" max={120} value={draft.readyMinutes} onChange={readyMinutes => set({ ...draft, readyMinutes })} />
        <Check label="Ses" value={draft.sound} onChange={sound => set({ ...draft, sound })} />
        <Check label="Etkin" value={draft.active} onChange={active => set({ ...draft, active })} />
      </Row>
      <Row>{Object.entries(themes).map(([theme, label]) => <Button key={theme} variant={theme === draft.theme ? 'contained' : 'outlined'} aria-pressed={theme === draft.theme} onClick={() => set({ ...draft, theme })}>{label}</Button>)}</Row>
      <Multi label="İstasyon ve KDS · Boşsa tümü" value={draft.stationIds} options={options} onChange={stationIds => set({ ...draft, stationIds })} />
      <Multi label="Kanal · Boşsa tümü" value={draft.channels} options={channels} onChange={channels => set({ ...draft, channels })} />
      <Button variant="contained" disabled={save.busy || !draft.name.trim() || !q.data?.hasKds} onClick={() => save.run(async a => {
        if (id) await a.patch(path + '/' + id, draft); else show(await a.post<Address>(path, { ...draft, branchId }));
        reset();
      })}>Kaydet</Button>
      {id && <Button onClick={reset}>Vazgeç</Button>}
    </Section>
  </>;
}
