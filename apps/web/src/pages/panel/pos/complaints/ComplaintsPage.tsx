import { Alert, Box, Button, Card, CardContent, Chip, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, Stack, Tab, Tabs, TextField, Typography } from '@mui/material';
import { useState } from 'react';
import { ErrorAlert, Loading } from '../../../../components/common';
import { usePosFloorPlan } from '../../../../lib/posPanel';
import { KitchenPanel, useRead, useSave, type BranchProps } from '../KitchenPanel';

export const sources: Record<string, string> = { QR: 'QR menü', PHONE: 'Telefon', WHATSAPP: 'WhatsApp', EMAIL: 'E-posta', GOOGLE: 'Google yorumu', IN_PERSON: 'Yüz yüze', OTHER: 'Diğer' };
export const categories: Record<string, string> = { UNCLASSIFIED: 'Sınıflanmadı', FOOD_SAFETY: 'Gıda güvenliği', PRODUCT: 'Ürün', SERVICE: 'Hizmet', WAITING: 'Bekleme', BILLING: 'Hesap ve ödeme', HYGIENE: 'Temizlik', OTHER: 'Diğer' };
export const statuses: Record<string, string> = { NEW: 'Açıklama bekliyor', IN_PROGRESS: 'Müşteriye dönülecek', AWAITING_CLOSURE: 'Kapatma onayında', CLOSED: 'Kapandı' };
const tabs: [string, string][] = [['NEW', 'Açıklama bekleyen'], ['IN_PROGRESS', 'Müşteriye dönüş'], ['AWAITING_CLOSURE', 'Kapatma onayında'], ['CRITICAL', 'Kritik'], ['OVERDUE', 'Süresi geçen'], ['CLOSED', 'Kapanan'], ['ALL', 'Tümü']];
const consents: Record<string, string> = { EXPLICIT_CONSENT: 'Açık rıza', CONTRACT: 'Sözleşmenin ifası', LEGITIMATE_INTEREST: 'Meşru menfaat' };
const channels: Record<string, string> = { PHONE: 'Telefonla arandı', WHATSAPP: 'WhatsApp ile yazıldı', EMAIL: 'E-posta gönderildi', IN_PERSON: 'Yüz yüze konuşuldu', NO_CONTACT: 'İletişim izni yok, kayıt düşüldü' };
const kinds: Record<string, string> = { OPENED: 'Açıldı', CLASSIFIED: 'Sınıflandırıldı', EXPLAINED: 'Şube açıklaması', ASSIGNED: 'Görevli değişti', REPLIED: 'Müşteriye dönüldü', CLOSED: 'Kapatıldı', REOPENED: 'Yeniden açıldı', NOTE: 'Not', UPDATED: 'İletişim bilgisi güncellendi' };

interface Row { id: string; number: number; source: string; category: string; critical: boolean; status: string; summary: string; stars: number | null; table: string | null; assignee: string | null; createdAt: string; dueAt: string; overdue: boolean; responseMinutes: number | null }
interface List { counts: Record<string, number>; responseHours: number; items: Row[] }
interface Detail extends Omit<Row, 'responseMinutes'> { explanation: string | null; satisfied: boolean | null; contact: string | null; consent: string; assigneeId: string | null; firstResponseAt: string | null; closedAt: string | null; events: { id: string; kind: string; note: string | null; data: Record<string, unknown> | null; actor: string | null; createdAt: string }[] }

const when = (v?: string | null) => v ? new Date(v).toLocaleString('tr-TR', { dateStyle: 'short', timeStyle: 'short' }) : '—';
function left(due: string) {
  const min = Math.round((new Date(due).getTime() - Date.now()) / 60000);
  if (min <= 0) return `Süre ${Math.round(-min / 60)} sa önce doldu`;
  return min >= 60 ? `${Math.floor(min / 60)} sa ${min % 60} dk kaldı` : `${min} dk kaldı`;
}

export function ComplaintsPage() {
  return <KitchenPanel title="Şikâyetler" subtitle="Önce sınıflandırın ve şube açıklamasını yazın, sonra müşteriye dönüp kapatın. Açıklama 24 saati geçerse şikâyet “Süresi geçen” sekmesinde öne çıkar.">
    {p => <Complaints {...p} />}
  </KitchenPanel>;
}

function Complaints({ branchId }: BranchProps) {
  const [tab, setTab] = useState('ALL');
  const [query, setQuery] = useState('');
  const [selected, select] = useState('');
  const [creating, create] = useState(false);
  const list = useRead<List>('complaints/' + branchId + '?tab=' + tab + '&q=' + encodeURIComponent(query.trim()));
  return <>
    <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap', alignItems: 'center' }} useFlexGap>
      <TextField data-tour="c-sikayet-ara" size="small" type="search" label="Numara ya da özetle ara" value={query} onChange={e => setQuery(e.target.value)} sx={{ minWidth: 220, flex: 1 }} />
      <Button data-tour="c-sikayet-kaydet" variant="contained" onClick={() => create(true)}>Şikâyet kaydet</Button>
    </Stack>
    <Tabs data-tour="c-sikayet-durum" value={tab} onChange={(_, v) => setTab(v)} variant="scrollable" allowScrollButtonsMobile aria-label="Şikâyet durumları">
      {tabs.map(([key, label]) => <Tab key={key} value={key} label={`${label}${list.data ? ' · ' + (list.data.counts[key] ?? 0) : ''}`} />)}
    </Tabs>
    <ErrorAlert error={list.error} />
    {list.isPending ? <Loading /> : <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', md: selected ? 'minmax(0,1fr) minmax(0,1.1fr)' : '1fr' } }}>
      <Stack data-tour="c-sikayet-liste" spacing={1} component="ul" aria-label="Şikâyet listesi" sx={{ listStyle: 'none', p: 0, m: 0 }}>
        {!list.data?.items.length && <Alert severity="info">{query || tab !== 'ALL' ? 'Bu süzgece uyan şikâyet yok.' : 'Henüz şikâyet yok. QR menüde yorumlu olumsuz görüşler buraya kendiliğinden düşer; telefon, Google ya da yüz yüze gelenleri “Şikâyet kaydet” ile ekleyin.'}</Alert>}
        {list.data?.items.map(r => <Card component="li" key={r.id} variant="outlined" sx={{ borderColor: selected === r.id ? 'primary.main' : undefined }}>
          <CardContent sx={{ cursor: 'pointer', '&:last-child': { pb: 2 } }} onClick={() => select(r.id)}>
            <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap', alignItems: 'center' }} useFlexGap>
              <Typography component="h3" variant="subtitle2"><Button size="small" onClick={() => select(r.id)} aria-label={`Şikâyet ${r.number} ayrıntısı`}>#{r.number}</Button></Typography>
              <Chip size="small" label={statuses[r.status]} color={r.status === 'CLOSED' ? 'default' : 'primary'} variant="outlined" />
              <Chip size="small" label={categories[r.category]} />
              {r.critical && <Chip size="small" color="error" label="Kritik" />}
              {r.overdue && <Chip size="small" color="warning" label="Süresi geçti" />}
            </Stack>
            <Typography sx={{ mt: 1 }}>{r.summary}</Typography>
            <Typography variant="caption" color="text.secondary">
              {sources[r.source]}{r.table ? ' · Masa ' + r.table : ''}{r.stars ? ` · ${r.stars}/5` : ''} · {when(r.createdAt)}
              {r.status === 'NEW' ? ' · ' + left(r.dueAt) : r.responseMinutes != null ? ` · İlk açıklama ${r.responseMinutes} dk` : ''}{r.assignee ? ' · ' + r.assignee : ''}
            </Typography>
          </CardContent>
        </Card>)}
      </Stack>
      {selected && <ComplaintDetail key={selected} branchId={branchId} id={selected} close={() => select('')} />}
    </Box>}
    {creating && <NewComplaint branchId={branchId} close={(id?: string) => { create(false); if (id) select(id); }} />}
  </>;
}

function ComplaintDetail({ branchId, id, close }: { branchId: string; id: string; close: () => void }) {
  const q = useRead<Detail>('complaints/' + branchId + '/' + id);
  const staff = useRead<{ membershipId: string; name: string }[]>('complaints/' + branchId + '/staff');
  const save = useSave();
  const [note, setNote] = useState('');
  const [category, setCategory] = useState('');
  const [channel, setChannel] = useState('');
  const [contact, setContact] = useState('');
  const [consent, setConsent] = useState('EXPLICIT_CONSENT');
  const d = q.data;
  const act = (body: object, success: string) => save.run(async a => {
    await a.post('/pos/complaints/' + branchId + '/' + id + '/action', body);
    setNote('');
  }, success);
  if (!d) return <Card variant="outlined"><CardContent>{q.error ? <ErrorAlert error={q.error} /> : <Loading />}</CardContent></Card>;
  const open = d.status !== 'CLOSED';
  return <Card variant="outlined" component="section" aria-label={`Şikâyet ${d.number}`}>
    <CardContent>
      <Stack spacing={2}>
        <Stack direction="row" sx={{ justifyContent: 'space-between', alignItems: 'center' }}>
          <Typography component="h2" variant="h6">Şikâyet #{d.number}</Typography>
          <Button onClick={close}>Kapat</Button>
        </Stack>
        <Typography>{d.summary}</Typography>
        <Typography variant="body2" color="text.secondary">
          {sources[d.source]}{d.table ? ' · Masa ' + d.table : ''}{d.stars ? ` · ${d.stars}/5` : ''} · {statuses[d.status]} · {when(d.createdAt)}
          {d.satisfied != null && (d.satisfied ? ' · Müşteri memnun' : ' · Müşteri memnun değil')}
        </Typography>
        {d.overdue && <Alert severity="warning">Şube açıklaması için verilen süre doldu. Önce sınıflandırıp açıklamayı yazın.</Alert>}
        {d.critical && <Alert severity="error">Kritik şikâyet. Gıda güvenliği kayıtları kendiliğinden kritik işaretlenir.</Alert>}
        {save.feedback}
        {open && <>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
            <TextField select size="small" label="Sınıf" value={category || d.category} onChange={e => setCategory(e.target.value)} sx={{ minWidth: 200 }}>
              {Object.entries(categories).filter(([k]) => k !== 'UNCLASSIFIED' || d.category === 'UNCLASSIFIED').map(([k, v]) => <MenuItem key={k} value={k}>{v}</MenuItem>)}
            </TextField>
            <Button disabled={save.busy || !category || category === d.category || category === 'UNCLASSIFIED'} onClick={() => act({ action: 'CLASSIFY', category }, 'Sınıf kaydedildi.')}>Sınıflandır</Button>
            <TextField select size="small" label="Görevli" value={d.assigneeId ?? ''} sx={{ minWidth: 200 }}
              onChange={e => act({ action: 'ASSIGN', assigneeId: e.target.value || null }, 'Görevli kaydedildi.')}>
              <MenuItem value="">Atanmadı</MenuItem>
              {staff.data?.map(m => <MenuItem key={m.membershipId} value={m.membershipId}>{m.name}</MenuItem>)}
            </TextField>
          </Stack>
          <TextField multiline minRows={2} label={d.status === 'NEW' ? 'Şube açıklaması' : d.status === 'IN_PROGRESS' ? 'Müşteriye verilen yanıt ya da açıklama' : 'Kapatma notu'}
            value={note} onChange={e => setNote(e.target.value)} inputProps={{ maxLength: 2000 }} helperText={d.explanation ? 'Kayıtlı açıklama: ' + d.explanation : 'Ne olduğunu ve alınan önlemi yazın.'} />
          <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap' }} useFlexGap>
            <Button variant={d.status === 'NEW' ? 'contained' : 'text'} disabled={save.busy || !note.trim() || d.category === 'UNCLASSIFIED'} onClick={() => act({ action: 'EXPLAIN', note }, 'Açıklama kaydedildi.')}>Açıklamayı kaydet</Button>
            {d.status === 'IN_PROGRESS' && <>
              <TextField select size="small" label="Müşteriye nasıl dönüldü" value={channel} onChange={e => setChannel(e.target.value)} sx={{ minWidth: 220 }}>
                {Object.entries(channels).map(([k, v]) => <MenuItem key={k} value={k} disabled={!d.contact && !['IN_PERSON', 'NO_CONTACT'].includes(k)}>{v}</MenuItem>)}
              </TextField>
              <Button variant="contained" disabled={save.busy || !channel || !note.trim()} onClick={() => act({ action: 'REPLY', channel, note }, 'Müşteriye dönüş kaydedildi.')}>Dönüşü kaydet</Button>
            </>}
            {d.status === 'AWAITING_CLOSURE' && <>
              <Button variant="contained" disabled={save.busy} onClick={() => act({ action: 'CLOSE', satisfied: true, note }, 'Şikâyet kapatıldı.')}>Memnun, kapat</Button>
              <Button disabled={save.busy} onClick={() => act({ action: 'CLOSE', satisfied: false, note }, 'Şikâyet kapatıldı.')}>Memnun değil, kapat</Button>
            </>}
            <Button disabled={save.busy || !note.trim()} onClick={() => act({ action: 'NOTE', note }, 'Not eklendi.')}>Yalnız not ekle</Button>
          </Stack>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
            <TextField size="small" label={d.contact ? 'Kayıtlı iletişim: ' + d.contact : 'Müşteri iletişim bilgisi'} value={contact} onChange={e => setContact(e.target.value)} inputProps={{ maxLength: 200 }} />
            <TextField select size="small" label="Hukuki dayanak" value={consent} onChange={e => setConsent(e.target.value)} sx={{ minWidth: 180 }}>
              {Object.entries(consents).map(([k, v]) => <MenuItem key={k} value={k}>{v}</MenuItem>)}
            </TextField>
            <Button disabled={save.busy || !contact.trim()} onClick={() => save.run(async a => { await a.post('/pos/complaints/' + branchId + '/' + id + '/action', { action: 'CONTACT', contact, consent }); setContact(''); }, 'İletişim bilgisi şifreli kaydedildi.')}>İletişimi kaydet</Button>
            {d.contact && <Button color="error" disabled={save.busy} onClick={() => act({ action: 'CONTACT' }, 'İletişim bilgisi silindi.')}>İletişimi sil</Button>}
          </Stack>
        </>}
        {(d.status === 'CLOSED' || d.status === 'AWAITING_CLOSURE') && <Stack direction="row" spacing={1}>
          {d.status === 'CLOSED' && <TextField size="small" label="Yeniden açma nedeni" value={note} onChange={e => setNote(e.target.value)} sx={{ flex: 1 }} />}
          <Button disabled={save.busy || !note.trim()} onClick={() => act({ action: 'REOPEN', note }, 'Şikâyet yeniden açıldı.')}>Yeniden aç</Button>
        </Stack>}
        <Box component="ol" aria-label="Zaman çizelgesi" sx={{ pl: 2, m: 0 }}>
          {d.events.map(e => <li key={e.id}>
            <Typography variant="body2"><strong>{kinds[e.kind] ?? e.kind}</strong> · {when(e.createdAt)} · {e.actor ?? (e.kind === 'OPENED' ? 'Sistem' : '—')}
              {e.kind === 'CLASSIFIED' && e.data?.to ? ' · ' + categories[String(e.data.to)] : ''}
              {e.kind === 'REPLIED' && e.data?.channel ? ' · ' + channels[String(e.data.channel)] : ''}
              {e.kind === 'CLOSED' && e.data?.satisfied != null ? (e.data.satisfied ? ' · Memnun' : ' · Memnun değil') : ''}
              {e.kind === 'EXPLAINED' && e.data?.late ? ' · Süre aşımıyla' : ''}</Typography>
            {e.note && <Typography variant="body2" color="text.secondary">{e.note}</Typography>}
          </li>)}
        </Box>
      </Stack>
    </CardContent>
  </Card>;
}

function NewComplaint({ branchId, close }: { branchId: string; close: (id?: string) => void }) {
  const floor = usePosFloorPlan(branchId);
  const save = useSave();
  const [f, set] = useState({ source: 'PHONE', summary: '', category: 'UNCLASSIFIED', tableId: '', contact: '', consent: 'EXPLICIT_CONSENT' });
  const tables = floor.data?.areas.flatMap(a => a.tables) ?? [];
  return <Dialog open onClose={() => close()} fullWidth maxWidth="sm" aria-labelledby="new-complaint">
    <DialogTitle id="new-complaint">Şikâyet kaydet</DialogTitle>
    <DialogContent>
      <Stack spacing={2} sx={{ pt: 1 }}>
        <TextField select label="Nereden geldi" value={f.source} onChange={e => set({ ...f, source: e.target.value })}>
          {Object.entries(sources).filter(([k]) => k !== 'QR').map(([k, v]) => <MenuItem key={k} value={k}>{v}</MenuItem>)}
        </TextField>
        <TextField required multiline minRows={3} label="Şikâyet özeti" value={f.summary} onChange={e => set({ ...f, summary: e.target.value })} inputProps={{ maxLength: 1000 }} />
        <TextField select label="Sınıf" value={f.category} onChange={e => set({ ...f, category: e.target.value })}>
          {Object.entries(categories).map(([k, v]) => <MenuItem key={k} value={k}>{v}</MenuItem>)}
        </TextField>
        <TextField select label="Masa (isteğe bağlı)" value={f.tableId} onChange={e => set({ ...f, tableId: e.target.value })}>
          <MenuItem value="">Masa yok</MenuItem>
          {tables.map(t => <MenuItem key={t.id} value={t.id}>{t.name}</MenuItem>)}
        </TextField>
        <TextField label="Müşteri iletişim bilgisi (isteğe bağlı)" value={f.contact} onChange={e => set({ ...f, contact: e.target.value })} inputProps={{ maxLength: 200 }}
          helperText="Şifreli saklanır; zaman çizelgesine yazılmaz." />
        {f.contact.trim() && <TextField select label="Hukuki dayanak" value={f.consent} onChange={e => set({ ...f, consent: e.target.value })}>
          {Object.entries(consents).map(([k, v]) => <MenuItem key={k} value={k}>{v}</MenuItem>)}
        </TextField>}
        {save.feedback}
      </Stack>
    </DialogContent>
    <DialogActions>
      <Button onClick={() => close()}>Vazgeç</Button>
      <Button variant="contained" disabled={save.busy || !f.summary.trim()} onClick={async () => {
        const body = { source: f.source, summary: f.summary, category: f.category, ...(f.tableId ? { tableId: f.tableId } : {}), ...(f.contact.trim() ? { contact: f.contact, consent: f.consent } : {}) };
        const r = await save.run(a => a.post<{ id: string }>('/pos/complaints/' + branchId, body), 'Şikâyet kaydedildi.');
        if (r) close(r.id);
      }}>Kaydet</Button>
    </DialogActions>
  </Dialog>;
}
