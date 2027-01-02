import { Alert, Box, Button, Card, CardContent, Chip, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, Stack, Tab, Tabs, TextField, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import { useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ErrorAlert, Loading } from '../../../../components/common';
import { saveBlob } from '../../../../lib/download';
import { usePosFloorPlan } from '../../../../lib/posPanel';
import { can } from '../../../../lib/permissions';
import { useAccess, useSession } from '../../../../lib/session';
import { KitchenPanel, useRead, useSave, type BranchProps } from '../KitchenPanel';
import { ComplaintSettingsPanel, ComplaintTemplatesPanel, fillTemplate, type Templates } from './ComplaintSetup';
import { Link as RouterLink } from 'react-router-dom';
import { needFromSourcePath } from '../../../../lib/trainingSessions';
import { t as translate, tx, currentLocale } from '../../../../i18n';

export const sources: Record<string, string> = { QR: tx('QR menü'), PHONE: tx('Telefon'), WHATSAPP: tx('WhatsApp'), EMAIL: tx('E-posta'), GOOGLE: tx('Google yorumu'), IN_PERSON: tx('Yüz yüze'), OTHER: tx('Diğer') };
export const categories: Record<string, string> = { UNCLASSIFIED: tx('Sınıflanmadı'), FOOD_SAFETY: tx('Gıda güvenliği'), PRODUCT: tx('Ürün'), SERVICE: tx('Hizmet'), WAITING: tx('Bekleme'), BILLING: tx('Hesap ve ödeme'), HYGIENE: tx('Temizlik'), OTHER: tx('Diğer') };
export const statuses: Record<string, string> = { NEW: tx('Açıklama bekliyor'), IN_PROGRESS: tx('Müşteriye dönülecek'), AWAITING_CLOSURE: tx('Kapatma onayında'), CLOSED: tx('Kapandı') };
const tabsFor = (single: boolean): [string, string][] => [['NEW', translate('Açıklama bekleyen')], ['IN_PROGRESS', translate('Müşteriye dönüş')], ['AWAITING_CLOSURE', translate('Kapatma onayında')], ['CRITICAL', translate('Kritik')], ['OVERDUE', translate('Süresi geçen')],
  ['ESCALATED', single ? translate('Sahibe yükseltilen') : translate('Devredilen')], ['CLOSED', translate('Kapanan|durum')], ['ALL', translate('Tümü')]];
const TAB_KEYS = ['NEW', 'IN_PROGRESS', 'AWAITING_CLOSURE', 'CRITICAL', 'OVERDUE', 'ESCALATED', 'CLOSED', 'ALL'];
const escalatedLabel = (to: string | null | undefined, single: boolean) => to === 'MEMBER' ? translate('Seçilen kişiye devredildi') : single || to === 'OWNER' ? translate('İşletme sahibine yükseltildi') : translate('Genel merkeze devredildi');
const fileLabel = (mime: string) => mime === 'application/pdf' ? 'PDF' : translate('Fotoğraf');
const ACCEPT = 'image/png,image/jpeg,image/webp,application/pdf';
const MAX_ATTACHMENTS = 5;
const consents: Record<string, string> = { EXPLICIT_CONSENT: tx('Açık rıza'), CONTRACT: tx('Sözleşmenin ifası'), LEGITIMATE_INTEREST: tx('Meşru menfaat') };
const channels: Record<string, string> = { PHONE: tx('Telefonla arandı'), WHATSAPP: tx('WhatsApp ile yazıldı'), EMAIL: tx('E-posta gönderildi'), IN_PERSON: tx('Yüz yüze konuşuldu'), NO_CONTACT: tx('İletişim izni yok, kayıt düşüldü') };
const kinds: Record<string, string> = { OPENED: tx('Açıldı'), CLASSIFIED: tx('Sınıflandırıldı'), EXPLAINED: tx('Şube açıklaması'), ASSIGNED: tx('Görevli değişti'), REPLIED: tx('Müşteriye dönüldü'), CLOSED: tx('Kapatıldı'), REOPENED: tx('Yeniden açıldı'), NOTE: tx('Not'), UPDATED: tx('İletişim bilgisi güncellendi'),
  ESCALATED: tx('Süre doldu, devredildi'), ATTACHED: tx('Ek eklendi'), ATTACHMENT_REMOVED: tx('Ek kaldırıldı') };

interface Row { id: string; number: number; source: string; fromApp?: boolean; category: string; critical: boolean; status: string; summary: string; stars: number | null; table: string | null; assignee: string | null; createdAt: string; dueAt: string; overdue: boolean; responseMinutes: number | null; escalatedAt?: string | null; escalatedTo?: string | null }
interface List { counts: Record<string, number>; responseHours: number; criticalHours?: number; model?: string; items: Row[] }
interface Attachment { id: string; mimeType: string; sizeBytes: number; uploadedBy: string | null; createdAt: string }
interface Detail extends Omit<Row, 'responseMinutes'> { explanation: string | null; satisfied: boolean | null; contact: string | null; consent: string; assigneeId: string | null; firstResponseAt: string | null; closedAt: string | null;
  /** Müşteri uygulamasından gelen öneri; üye silindiyse yanıt gönderilemez. */
  memberName?: string | null; canReplyInApp?: boolean;
  branchName?: string; businessName?: string; model?: string; attachments?: Attachment[];
  events: { id: string; kind: string; note: string | null; data: Record<string, unknown> | null; actor: string | null; createdAt: string }[] }
interface EscalatedRow { id: string; branchId: string; branch: string; number: number; source: string; fromApp?: boolean; category: string; critical: boolean; status: string; summary: string; createdAt: string; dueAt: string; escalatedAt: string; escalatedTo: string | null }
interface Escalated { model: string; hq: boolean; items: EscalatedRow[] }

/** Uygulamadan gelen önerinin `source` alanı eski ekranlar için "Diğer" gelir. */
const sourceText = (r: { source: string; fromApp?: boolean }) => r.fromApp ? translate('Uygulama önerisi') : translate(sources[r.source]);
const when = (v?: string | null) => v ? new Date(v).toLocaleString(currentLocale(), { dateStyle: 'short', timeStyle: 'short' }) : '—';
function left(due: string) {
  const min = Math.round((new Date(due).getTime() - Date.now()) / 60000);
  if (min <= 0) return translate('Süre {n} sa önce doldu', { n: Math.round(-min / 60) });
  return min >= 60 ? translate('{sa} sa {dk} dk kaldı', { sa: Math.floor(min / 60), dk: min % 60 }) : translate('{dk} dk kaldı', { dk: min });
}

export function ComplaintsPage() {
  return <KitchenPanel title={translate('Şikâyetler')} subtitle={translate('Önce sınıflandırın ve şube açıklamasını yazın, sonra müşteriye dönüp kapatın. Açıklama süresi dolan şikâyet kendiliğinden devredilir; süre, devir ve şablonlar bu sayfadan yönetilir.')}>
    {p => <ComplaintArea {...p} />}
  </KitchenPanel>;
}

function ComplaintArea(p: BranchProps) {
  const [view, setView] = useState<'list' | 'templates' | 'settings'>('list');
  return <>
    <ToggleButtonGroup exclusive size="small" value={view} onChange={(_, v) => v && setView(v)} aria-label={translate('Şikâyet bölümü')} sx={{ flexWrap: 'wrap' }}>
      <ToggleButton value="list">{translate('Şikâyetler')}</ToggleButton>
      <ToggleButton value="templates">{translate('Yanıt şablonları')}</ToggleButton>
      <ToggleButton value="settings">{translate('Ayarlar')}</ToggleButton>
    </ToggleButtonGroup>
    {view === 'list' && <Complaints {...p} />}
    {view === 'templates' && <ComplaintTemplatesPanel branchId={p.branchId} />}
    {view === 'settings' && <ComplaintSettingsPanel branchId={p.branchId} dirty={p.dirty} />}
  </>;
}

function Complaints({ branchId }: BranchProps) {
  const [params] = useSearchParams();
  const [tab, setTab] = useState(() => TAB_KEYS.includes(params.get('tab') ?? '') ? params.get('tab')! : 'ALL');
  const [query, setQuery] = useState('');
  const [selected, select] = useState(() => params.get('id') ?? '');
  const [creating, create] = useState(false);
  const list = useRead<List>('complaints/' + branchId + '?tab=' + tab + '&q=' + encodeURIComponent(query.trim()));
  const single = list.data?.model === 'SINGLE';
  // Çok şubeli hesapta devredilenler yönetilen bütün şubelerden gelir (genel merkez görünümü).
  const across = tab === 'ESCALATED' && !!list.data && !single;
  return <>
    <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap', alignItems: 'center' }} useFlexGap>
      <TextField data-tour="c-sikayet-ara" size="small" type="search" label={translate('Numara ya da özetle ara')} value={query} onChange={e => setQuery(e.target.value)} sx={{ minWidth: 200, flex: 1 }} />
      <Button data-tour="c-sikayet-kaydet" variant="contained" onClick={() => create(true)}>{translate('Şikâyet kaydet')}</Button>
    </Stack>
    <Tabs data-tour="c-sikayet-durum" value={tab} onChange={(_, v) => { setTab(v); select(''); }} variant="scrollable" allowScrollButtonsMobile aria-label={translate('Şikâyet durumları')}>
      {tabsFor(single).map(([key, label]) => <Tab key={key} value={key} label={`${label}${list.data && !(across && key === 'ESCALATED') ? ' · ' + (list.data.counts[key] ?? 0) : ''}`} />)}
    </Tabs>
    {list.data && tab !== 'ESCALATED' && <Typography variant="body2" color="text.secondary">
      {translate('Açıklama süresi {n} saat', { n: list.data.responseHours })}{list.data.criticalHours && list.data.criticalHours < list.data.responseHours ? translate(', kritik ve gıda güvenliğinde {n} saat', { n: list.data.criticalHours }) : ''}{'. '}{single ? translate('Süre dolunca şikâyet işletme sahibine yükseltilir.') : translate('Süre dolunca şikâyet genel merkeze devredilir.')}
    </Typography>}
    <ErrorAlert error={list.error} />
    {across ? <EscalatedAcross selected={selected} select={select} /> : list.isPending ? <Loading /> : <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', md: selected ? 'minmax(0,1fr) minmax(0,1.1fr)' : '1fr' } }}>
      <Stack data-tour="c-sikayet-liste" spacing={1} component="ul" aria-label={translate('Şikâyet listesi')} sx={{ listStyle: 'none', p: 0, m: 0 }}>
        {!list.data?.items.length && <li><Alert severity="info">{tab === 'ESCALATED' && !query ? translate('Sahibe yükseltilen açık şikâyet yok.') : query || tab !== 'ALL' ? translate('Bu süzgece uyan şikâyet yok.') : translate('Henüz şikâyet yok. QR menüde yorumlu olumsuz görüşler buraya kendiliğinden düşer; telefon, Google ya da yüz yüze gelenleri “Şikâyet kaydet” ile ekleyin.')}</Alert></li>}
        {list.data?.items.map(r => <Card component="li" key={r.id} variant="outlined" sx={{ borderColor: selected === r.id ? 'primary.main' : undefined }}>
          <CardContent sx={{ cursor: 'pointer', '&:last-child': { pb: 2 } }} onClick={() => select(r.id)}>
            <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap', alignItems: 'center' }} useFlexGap>
              <Typography component="h3" variant="subtitle2"><Button size="small" onClick={() => select(r.id)} aria-label={translate('Şikâyet {no} ayrıntısı', { no: r.number })}>#{r.number}</Button></Typography>
              <Chip size="small" label={translate(statuses[r.status])} color={r.status === 'CLOSED' ? 'default' : 'primary'} variant="outlined" />
              <Chip size="small" label={translate(categories[r.category])} />
              {r.critical && <Chip size="small" color="error" label={translate('Kritik')} />}
              {r.overdue && <Chip size="small" color="warning" label={translate('Süresi geçti')} />}
              {r.escalatedAt && <Chip size="small" color="secondary" label={single ? translate('Sahibe yükseltildi') : translate('Devredildi')} />}
            </Stack>
            <Typography sx={{ mt: 1, overflowWrap: 'anywhere' }}>{r.summary}</Typography>
            <Typography variant="caption" color="text.secondary">
              {sourceText(r)}{r.table ? ' · ' + translate('Masa {masa}', { masa: r.table }) : ''}{r.stars ? ` · ${r.stars}/5` : ''} · {when(r.createdAt)}
              {r.status === 'NEW' ? ' · ' + left(r.dueAt) : r.responseMinutes != null ? translate(' · İlk açıklama {dk} dk', { dk: r.responseMinutes }) : ''}{r.assignee ? ' · ' + r.assignee : ''}
            </Typography>
          </CardContent>
        </Card>)}
      </Stack>
      {selected && <ComplaintDetail key={selected} branchId={branchId} id={selected} close={() => select('')} />}
    </Box>}
    {creating && <NewComplaint branchId={branchId} close={(id?: string) => { create(false); if (id) select(id); }} />}
  </>;
}

function EscalatedAcross({ selected, select }: { selected: string; select: (id: string) => void }) {
  const q = useRead<Escalated>('complaints-escalated');
  const row = q.data?.items.find(r => r.id === selected);
  if (q.error) return <ErrorAlert error={q.error} />;
  if (!q.data) return <Loading />;
  return <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', md: row ? 'minmax(0,1fr) minmax(0,1.1fr)' : '1fr' } }}>
    <Stack spacing={1} component="ul" aria-label={translate('Devredilen şikâyetler')} sx={{ listStyle: 'none', p: 0, m: 0 }}>
      <Typography variant="body2" color="text.secondary">{translate('Yönettiğiniz bütün şubelerde süresi içinde açıklanmadığı için devredilen ve henüz kapanmamış şikâyetler.')}</Typography>
      {!q.data.items.length && <Alert severity="success">{translate('Devredilen açık şikâyet yok.')}</Alert>}
      {q.data.items.map(r => <Card component="li" key={r.id} variant="outlined" sx={{ borderColor: selected === r.id ? 'primary.main' : undefined }}>
        <CardContent sx={{ '&:last-child': { pb: 2 } }}>
          <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap', alignItems: 'center' }} useFlexGap>
            <Button size="small" onClick={() => select(r.id)} aria-label={translate('{sube} şikâyet {no} ayrıntısı', { sube: r.branch, no: r.number })}>#{r.number}</Button>
            <Chip size="small" label={r.branch} />
            <Chip size="small" label={translate(statuses[r.status])} variant="outlined" />
            {r.critical && <Chip size="small" color="error" label={translate('Kritik')} />}
          </Stack>
          <Typography sx={{ mt: 1, overflowWrap: 'anywhere' }}>{r.summary}</Typography>
          <Typography variant="caption" color="text.secondary">{translate('{sinif} · Açıldı {tarih}', { sinif: translate(categories[r.category]), tarih: when(r.createdAt) })} · {escalatedLabel(r.escalatedTo, false)} {when(r.escalatedAt)}</Typography>
        </CardContent>
      </Card>)}
    </Stack>
    {row && <ComplaintDetail key={row.id} branchId={row.branchId} id={row.id} close={() => select('')} />}
  </Box>;
}

function ComplaintDetail({ branchId, id, close }: { branchId: string; id: string; close: () => void }) {
  const q = useRead<Detail>('complaints/' + branchId + '/' + id);
  const staff = useRead<{ membershipId: string; name: string }[]>('complaints/' + branchId + '/staff');
  const templates = useRead<Templates>('complaints/' + branchId + '/templates');
  const { api } = useSession();
  // Eğitim ihtiyacı yalnız personel yönetimi yetkisi olana açılır (sunucu da aynı yetkiyi ister).
  const { data: access } = useAccess();
  const canOpenNeed = can(access, 'PERSONNEL_MANAGE');
  const save = useSave();
  const file = useRef<HTMLInputElement | null>(null);
  const [templateId, setTemplateId] = useState('');
  const [downloadError, setDownloadError] = useState<unknown>(null);
  const [note, setNote] = useState('');
  const [category, setCategory] = useState('');
  const [channel, setChannel] = useState('');
  const [contact, setContact] = useState('');
  const [consent, setConsent] = useState('EXPLICIT_CONSENT');
  const d = q.data;
  const act = (body: Record<string, unknown>, success: string | ((saved: { notified?: boolean }) => string)) => save.run(async a => {
    const withTemplate = templateId && typeof body.note === 'string' && body.note ? { ...body, templateId } : body;
    const saved = await a.post<{ notified?: boolean }>('/pos/complaints/' + branchId + '/' + id + '/action', withTemplate);
    setNote(''); setTemplateId('');
    return saved;
  }, success);
  if (!d) return <Card variant="outlined"><CardContent>{q.error ? <ErrorAlert error={q.error} /> : <Loading />}</CardContent></Card>;
  const open = d.status !== 'CLOSED';
  const single = d.model === 'SINGLE';
  const attachments = d.attachments ?? [];
  // Duruma uyan şablonlar: önce bu sınıfa özel olanlar.
  const usage = d.status === 'NEW' ? 'EXPLAIN' : d.status === 'IN_PROGRESS' ? 'REPLY' : '';
  const choices = (templates.data?.items ?? []).filter(t => !t.archived && (t.usage === 'ANY' || t.usage === usage) && (!t.category || t.category === d.category))
    .sort((a, b) => Number(!!b.category) - Number(!!a.category));
  const insert = (tid: string) => {
    const t = choices.find(x => x.id === tid);
    if (!t) return;
    const text = fillTemplate(t.body, { branch: d.branchName ?? '', business: d.businessName ?? '', number: d.number });
    setNote(n => n.trim() ? n.trimEnd() + '\n' + text : text);
    setTemplateId(tid);
  };
  const download = async (att: Attachment, i: number) => {
    setDownloadError(null);
    try {
      const f = await api.download('/pos/complaints/' + branchId + '/' + id + '/attachments/' + att.id, `sikayet-${d.number}-ek-${i + 1}.${att.mimeType === 'application/pdf' ? 'pdf' : 'jpg'}`);
      saveBlob(f.blob, f.filename);
    } catch (e) { setDownloadError(e); }
  };
  return <Card variant="outlined" component="section" aria-label={translate('Şikâyet {number}', { number: d.number })}>
    <CardContent>
      <Stack spacing={2}>
        <Stack direction="row" sx={{ justifyContent: 'space-between', alignItems: 'center' }}>
          <Typography component="h2" variant="h6">{translate('Şikâyet #')}{d.number}</Typography>
          <Button onClick={close}>{translate('Kapat')}</Button>
        </Stack>
        <Typography>{d.summary}</Typography>
        {canOpenNeed && <Box><Button component={RouterLink} to={needFromSourcePath('COMPLAINT', d.id, translate('Şikâyet #{no}: {ozet}', { no: d.number, ozet: d.summary.slice(0, 80) }))} size="small" variant="outlined">{translate('Eğitim ihtiyacı aç')}</Button></Box>}
        <Typography variant="body2" color="text.secondary">
          {sourceText(d)}{d.table ? ' · ' + translate('Masa {masa}', { masa: d.table }) : ''}{d.stars ? ` · ${d.stars}/5` : ''}{d.memberName ? ' · ' + d.memberName : ''} · {translate(statuses[d.status])} · {when(d.createdAt)}
          {d.satisfied != null && (d.satisfied ? translate(' · Müşteri memnun') : translate(' · Müşteri memnun değil'))}
        </Typography>
        {d.overdue && <Alert severity="warning">{translate('Şube açıklaması için verilen süre doldu. Önce sınıflandırıp açıklamayı yazın.')}</Alert>}
        {d.escalatedAt && <Alert severity="info">{translate('{durum} ({tarih}). Şube açıklaması yine bu ekrandan yazılır.', { durum: escalatedLabel(d.escalatedTo, single), tarih: when(d.escalatedAt) })}</Alert>}
        {d.critical && <Alert severity="error">{translate('Kritik şikâyet. Gıda güvenliği kayıtları kendiliğinden kritik işaretlenir.')}</Alert>}
        {save.feedback}
        {open && <>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
            <TextField select size="small" label={translate('Sınıf')} value={category || d.category} onChange={e => setCategory(e.target.value)} sx={{ minWidth: 200 }}>
              {Object.entries(categories).filter(([k]) => k !== 'UNCLASSIFIED' || d.category === 'UNCLASSIFIED').map(([k, v]) => <MenuItem key={k} value={k}>{translate(v)}</MenuItem>)}
            </TextField>
            <Button disabled={save.busy || !category || category === d.category || category === 'UNCLASSIFIED'} onClick={() => act({ action: 'CLASSIFY', category }, translate('Sınıf kaydedildi.'))}>{translate('Sınıflandır')}</Button>
            <TextField select size="small" label={translate('Görevli')} value={d.assigneeId ?? ''} sx={{ minWidth: 200 }}
              onChange={e => act({ action: 'ASSIGN', assigneeId: e.target.value || null }, translate('Görevli kaydedildi.'))}>
              <MenuItem value="">{translate('Atanmadı')}</MenuItem>
              {staff.data?.map(m => <MenuItem key={m.membershipId} value={m.membershipId}>{m.name}</MenuItem>)}
            </TextField>
          </Stack>
          {choices.length > 0 && <TextField select size="small" label={translate('Şablondan ekle')} value="" onChange={e => insert(e.target.value)} sx={{ maxWidth: { sm: 360 } }}
            helperText={templateId ? translate('Şablon metne eklendi; göndermeden önce düzenleyebilirsiniz.') : undefined}>
            {choices.map(t => <MenuItem key={t.id} value={t.id}>{t.name}</MenuItem>)}
          </TextField>}
          <TextField multiline minRows={2} label={d.status === 'NEW' ? translate('Şube açıklaması') : d.status === 'IN_PROGRESS' ? translate('Müşteriye verilen yanıt ya da açıklama') : translate('Kapatma notu')}
            value={note} onChange={e => { setNote(e.target.value); if (!e.target.value) setTemplateId(''); }} inputProps={{ maxLength: 2000 }} helperText={d.canReplyInApp ? translate('Üye yalnız "Üyeye uygulamadan yanıtla" ile gönderdiğiniz metni görür.') : d.explanation ? translate('Kayıtlı açıklama: ') + d.explanation : translate('Ne olduğunu ve alınan önlemi yazın.')} />
          <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap' }} useFlexGap>
            {d.canReplyInApp && <Button variant="contained" disabled={save.busy || !note.trim()} onClick={() => act({ action: 'REPLY', channel: 'APP', note }, r => r.notified ? translate('Yanıt üyenin telefonuna gönderildi.') : translate('Yanıt kaydedildi; üyenin bildirimi kapalı, uygulamada görecek.'))}>{translate('Üyeye uygulamadan yanıtla')}</Button>}
            <Button variant={d.status === 'NEW' && !d.canReplyInApp ? 'contained' : 'text'} disabled={save.busy || !note.trim() || d.category === 'UNCLASSIFIED'} onClick={() => act({ action: 'EXPLAIN', note }, translate('Açıklama kaydedildi.'))}>{translate('Açıklamayı kaydet')}</Button>
            {d.status === 'IN_PROGRESS' && <>
              <TextField select size="small" label={translate('Müşteriye nasıl dönüldü')} value={channel} onChange={e => setChannel(e.target.value)} sx={{ minWidth: 220 }}>
                {Object.entries(channels).map(([k, v]) => <MenuItem key={k} value={k} disabled={!d.contact && !['IN_PERSON', 'NO_CONTACT'].includes(k)}>{translate(v)}</MenuItem>)}
              </TextField>
              <Button variant="contained" disabled={save.busy || !channel || !note.trim()} onClick={() => act({ action: 'REPLY', channel, note }, translate('Müşteriye dönüş kaydedildi.'))}>{translate('Dönüşü kaydet')}</Button>
            </>}
            {d.status === 'AWAITING_CLOSURE' && <>
              <Button variant="contained" disabled={save.busy} onClick={() => act({ action: 'CLOSE', satisfied: true, note }, translate('Şikâyet kapatıldı.'))}>{translate('Memnun, kapat')}</Button>
              <Button disabled={save.busy} onClick={() => act({ action: 'CLOSE', satisfied: false, note }, translate('Şikâyet kapatıldı.'))}>{translate('Memnun değil, kapat')}</Button>
            </>}
            <Button disabled={save.busy || !note.trim()} onClick={() => act({ action: 'NOTE', note }, translate('Not eklendi.'))}>{translate('Yalnız not ekle')}</Button>
          </Stack>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
            <TextField size="small" label={d.contact ? translate('Kayıtlı iletişim: ') + d.contact : translate('Müşteri iletişim bilgisi')} value={contact} onChange={e => setContact(e.target.value)} inputProps={{ maxLength: 200 }} />
            <TextField select size="small" label={translate('Hukuki dayanak')} value={consent} onChange={e => setConsent(e.target.value)} sx={{ minWidth: 180 }}>
              {Object.entries(consents).map(([k, v]) => <MenuItem key={k} value={k}>{translate(v)}</MenuItem>)}
            </TextField>
            <Button disabled={save.busy || !contact.trim()} onClick={() => save.run(async a => { await a.post('/pos/complaints/' + branchId + '/' + id + '/action', { action: 'CONTACT', contact, consent }); setContact(''); }, translate('İletişim bilgisi şifreli kaydedildi.'))}>{translate('İletişimi kaydet')}</Button>
            {d.contact && <Button color="error" disabled={save.busy} onClick={() => act({ action: 'CONTACT' }, translate('İletişim bilgisi silindi.'))}>{translate('İletişimi sil')}</Button>}
          </Stack>
        </>}
        {(d.status === 'CLOSED' || d.status === 'AWAITING_CLOSURE') && <Stack direction="row" spacing={1}>
          {d.status === 'CLOSED' && <TextField size="small" label={translate('Yeniden açma nedeni')} value={note} onChange={e => setNote(e.target.value)} sx={{ flex: 1 }} />}
          <Button disabled={save.busy || !note.trim()} onClick={() => act({ action: 'REOPEN', note }, translate('Şikâyet yeniden açıldı.'))}>{translate('Yeniden aç')}</Button>
        </Stack>}
        <Box component="section" aria-label={translate('Ekler')}>
          <Typography variant="subtitle2" component="h3">{translate('Ekler')}</Typography>
          <ErrorAlert error={downloadError} />
          <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap', alignItems: 'center', mt: 0.5 }} useFlexGap>
            {!attachments.length && <Typography variant="body2" color="text.secondary">{translate('Ek yok.')}</Typography>}
            {attachments.map((att, i) => <Chip key={att.id} size="small" label={`${fileLabel(att.mimeType)} ${i + 1}`} onClick={() => void download(att, i)}
              aria-label={translate('{tur} {n}: indir', { tur: fileLabel(att.mimeType), n: i + 1 })}
              onDelete={open ? () => save.run(a => a.delete('/pos/complaints/' + branchId + '/' + id + '/attachments/' + att.id), translate('Ek kaldırıldı.')) : undefined} />)}
            {open && attachments.length < MAX_ATTACHMENTS && <>
              <Button size="small" disabled={save.busy} onClick={() => file.current?.click()}>{translate('Fotoğraf ya da PDF ekle')}</Button>
              <input ref={file} type="file" hidden accept={ACCEPT} aria-label={translate('Eklenecek dosya')} onChange={e => {
                const picked = e.target.files?.[0];
                e.target.value = '';
                if (!picked) return;
                const form = new FormData();
                form.append('file', picked);
                void save.run(a => a.upload('/pos/complaints/' + branchId + '/' + id + '/attachments', form), translate('Ek eklendi.'));
              }} />
            </>}
          </Stack>
          <Typography variant="caption" color="text.secondary">{translate('JPEG, PNG, WebP ya da PDF; en çok {n} dosya, dosya başına 8 MB. Yalnız şubeyi yönetebilenler indirebilir.', { n: MAX_ATTACHMENTS })}</Typography>
        </Box>
        <Box component="ol" aria-label={translate('Zaman çizelgesi')} sx={{ pl: 2, m: 0 }}>
          {d.events.map(e => <li key={e.id}>
            <Typography variant="body2"><strong>{e.kind === 'ESCALATED' ? escalatedLabel(String(e.data?.to ?? ''), single) : kinds[e.kind] ? translate(kinds[e.kind]) : e.kind}</strong> · {when(e.createdAt)} · {e.actor ?? (e.kind === 'OPENED' || e.kind === 'ESCALATED' ? translate('Sistem') : '—')}
              {e.kind === 'CLASSIFIED' && e.data?.to ? ' · ' + translate(categories[String(e.data.to)]) : ''}
              {e.kind === 'REPLIED' && e.data?.channel ? ' · ' + translate(channels[String(e.data.channel)]) : ''}
              {e.kind === 'REPLIED' && e.data?.toApp ? ' · ' + translate('Uygulamadan yanıtlandı') : ''}
              {e.kind === 'CLOSED' && e.data?.satisfied != null ? (e.data.satisfied ? translate(' · Memnun') : translate(' · Memnun değil')) : ''}
              {e.kind === 'EXPLAINED' && e.data?.late ? translate(' · Süre aşımıyla') : ''}
              {e.kind === 'ASSIGNED' && e.data?.automatic ? translate(' · Varsayılan görevli: {kisi}', { kisi: String(e.data.assignee ?? '') }) : ''}
              {e.kind === 'ESCALATED' && e.data?.person ? ' · ' + String(e.data.person) : ''}
              {e.kind === 'ESCALATED' && e.data?.hours ? translate(' · {n} saatlik süre', { n: String(e.data.hours) }) : ''}
              {(e.kind === 'ATTACHED' || e.kind === 'ATTACHMENT_REMOVED') && e.data?.mimeType ? ' · ' + fileLabel(String(e.data.mimeType)) : ''}
              {e.data?.template ? translate(' · Şablon: {sablon}', { sablon: String(e.data.template) }) : ''}</Typography>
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
  return <Dialog open onClose={save.busy ? undefined : () => close()} fullWidth maxWidth="sm" aria-labelledby="new-complaint">
    <DialogTitle id="new-complaint">{translate('Şikâyet kaydet')}</DialogTitle>
    <DialogContent>
      <Stack spacing={2} sx={{ pt: 1 }}>
        <TextField select label={translate('Nereden geldi')} value={f.source} onChange={e => set({ ...f, source: e.target.value })}>
          {Object.entries(sources).filter(([k]) => k !== 'QR').map(([k, v]) => <MenuItem key={k} value={k}>{translate(v)}</MenuItem>)}
        </TextField>
        <TextField required multiline minRows={3} label={translate('Şikâyet özeti')} value={f.summary} onChange={e => set({ ...f, summary: e.target.value })} inputProps={{ maxLength: 1000 }} />
        <TextField select label={translate('Sınıf')} value={f.category} onChange={e => set({ ...f, category: e.target.value })}>
          {Object.entries(categories).map(([k, v]) => <MenuItem key={k} value={k}>{translate(v)}</MenuItem>)}
        </TextField>
        <TextField select label={translate('Masa (isteğe bağlı)')} value={f.tableId} onChange={e => set({ ...f, tableId: e.target.value })}>
          <MenuItem value="">{translate('Masa yok')}</MenuItem>
          {tables.map(t => <MenuItem key={t.id} value={t.id}>{t.name}</MenuItem>)}
        </TextField>
        <TextField label={translate('Müşteri iletişim bilgisi (isteğe bağlı)')} value={f.contact} onChange={e => set({ ...f, contact: e.target.value })} inputProps={{ maxLength: 200 }}
          helperText={translate('Şifreli saklanır; zaman çizelgesine yazılmaz.')} />
        {f.contact.trim() && <TextField select label={translate('Hukuki dayanak')} value={f.consent} onChange={e => set({ ...f, consent: e.target.value })}>
          {Object.entries(consents).map(([k, v]) => <MenuItem key={k} value={k}>{translate(v)}</MenuItem>)}
        </TextField>}
        {save.feedback}
      </Stack>
    </DialogContent>
    <DialogActions>
      <Button onClick={() => close()} disabled={save.busy}>{translate('Vazgeç')}</Button>
      <Button variant="contained" disabled={save.busy || !f.summary.trim()} onClick={async () => {
        const body = { source: f.source, summary: f.summary, category: f.category, ...(f.tableId ? { tableId: f.tableId } : {}), ...(f.contact.trim() ? { contact: f.contact, consent: f.consent } : {}) };
        const r = await save.run(a => a.post<{ id: string }>('/pos/complaints/' + branchId, body), translate('Şikâyet kaydedildi.'));
        if (r) close(r.id);
      }}>{translate('Kaydet')}</Button>
    </DialogActions>
  </Dialog>;
}
