/**
 * Duyurular, yönetici sayfası (42. aşama): gönderilenler, zamanlanmışlar,
 * taslaklar, arşiv, şablonlar ve kendiliğinden giden bildirimlerin
 * günlüğü. Her duyuruda kimin okuduğu, kimin okumadığı görülür; okumayanlara
 * hatırlatma gönderilir.
 */
import AddIcon from '@mui/icons-material/Add';
import CampaignIcon from '@mui/icons-material/CampaignOutlined';
import DownloadIcon from '@mui/icons-material/Download';
import {
  Alert,
  Box,
  Button,
  Card,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Drawer,
  Grid,
  IconButton,
  MenuItem,
  Stack,
  Tab,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TableSortLabel,
  Tabs,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import { useMemo, useState } from 'react';
import { Link as RouterLink, useSearchParams } from 'react-router-dom';

import { ConfirmDialog, EmptyState, ErrorAlert, Loading, PageHeader } from '../../components/common';
import { FilterRow, Meter, StatTile, StatusBadge } from '../../components/ui';
import { saveBlob } from '../../lib/download';
import { addDays, dayKey, fmtDate, fmtDateTime, fmtPct } from '../../lib/format';
import {
  type AnnouncementBucket,
  type AnnouncementDetail,
  type AnnouncementSummary,
  type AnnouncementTemplate,
  announcementState,
  AUDIENCE_LABEL,
  type AnnouncementAudience,
  BUCKET_LABEL,
  LATE_PATH,
  NOTICE_INVALIDATE,
  readStatus,
  REMINDER_SETTINGS_PATH,
  toCsvText,
  useAnnouncement,
  useAnnouncementOptions,
  useAnnouncements,
  useAnnouncementTemplates,
  useAuthImage,
  useNoticeLog,
} from '../../lib/notices';
import { can } from '../../lib/permissions';
import { useAccountMutation } from '../../lib/queries';
import { useAccess, useSession } from '../../lib/session';
import { useDebounced } from '../../lib/useDebounced';
import { AnnouncementEditor } from './AnnouncementEditor';
import { t as translate, tx } from '../../i18n';
import { LINK_MARK, withLink } from './i18nMark';

type TabKey = AnnouncementBucket | 'TEMPLATES' | 'LOG';
const TABS: { key: TabKey; slug: string }[] = [
  { key: 'SENT', slug: 'gonderilenler' },
  { key: 'SCHEDULED', slug: 'zamanlanmis' },
  { key: 'DRAFT', slug: 'taslaklar' },
  { key: 'TEMPLATES', slug: 'sablonlar' },
  { key: 'LOG', slug: 'otomatik' },
  { key: 'ARCHIVED', slug: 'arsiv' },
];
const TAB_LABEL: Record<TabKey, string> = { ...BUCKET_LABEL, TEMPLATES: tx('Şablonlar'), LOG: tx('Otomatik bildirimler') };

export function AnnouncementsPage() {
  const [params, setParams] = useSearchParams();
  const tab = TABS.find((t) => t.slug === params.get('sekme'))?.key ?? 'SENT';
  const openId = params.get('duyuru');
  const [editor, setEditor] = useState<{ id?: string; templateId?: string } | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const set = (entries: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(entries)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    setParams(next, { replace: true });
  };

  return (
    <>
      <PageHeader
        title={translate('Duyurular')}
        subtitle={translate('Ekibe duyuru gönderin: herkese, seçtiğiniz kişilere ya da o gün vardiyası olanlara. Kimin okuduğunu görün, okumayanlara hatırlatın.')}
        action={
          <Button variant="contained" startIcon={<AddIcon />} onClick={() => setEditor({})}>
            {translate('Yeni duyuru')}
          </Button>
        }
      />
      {flash && (
        <Alert severity="success" sx={{ mb: 2 }} onClose={() => setFlash(null)}>
          {flash}
        </Alert>
      )}
      <Tabs data-tour="c-duyuru-sekme" value={tab} onChange={(_, v: TabKey) => set({ sekme: TABS.find((t) => t.key === v)!.slug, duyuru: null })} variant="scrollable" sx={{ mb: 2 }}>
        {TABS.map((t) => (
          <Tab key={t.key} value={t.key} label={translate(TAB_LABEL[t.key])} />
        ))}
      </Tabs>
      {tab === 'TEMPLATES' ? (
        <TemplatesTab onUse={(templateId) => setEditor({ templateId })} />
      ) : tab === 'LOG' ? (
        <NoticeLogTab />
      ) : (
        <AnnouncementList bucket={tab} onOpen={(id) => set({ duyuru: id })} onNew={() => setEditor({})} />
      )}
      {openId && (
        <AnnouncementDrawer
          id={openId}
          onClose={() => set({ duyuru: null })}
          onEdit={() => setEditor({ id: openId })}
          onFlash={setFlash}
          onOpen={(id) => set({ duyuru: id, sekme: 'taslaklar' })}
        />
      )}
      {editor && <EditorLoader editor={editor} onClose={() => setEditor(null)} onSaved={(id, msg) => {
        setEditor(null);
        setFlash(msg);
        set({ duyuru: id });
      }} />}
    </>
  );
}

function EditorLoader({ editor, onClose, onSaved }: { editor: { id?: string; templateId?: string }; onClose(): void; onSaved(id: string, msg: string): void }) {
  const detail = useAnnouncement(editor.id ?? null);
  if (editor.id && !detail.data) return detail.error ? <ErrorAlert error={detail.error} /> : null;
  return <AnnouncementEditor announcement={detail.data} templateId={editor.templateId} onClose={onClose} onSaved={onSaved} />;
}

// ---------------------------------------------------------------------------
// Liste
// ---------------------------------------------------------------------------

type Preset = 'all' | '7' | '30' | '90';
type SortKey = 'title' | 'date' | 'recipients' | 'read';

function AnnouncementList({ bucket, onOpen, onNew }: { bucket: AnnouncementBucket; onOpen(id: string): void; onNew(): void }) {
  const options = useAnnouncementOptions();
  const [search, setSearch] = useState('');
  const q = useDebounced(search.trim());
  const [branchId, setBranchId] = useState('');
  const [preset, setPreset] = useState<Preset>('all');
  const [sort, setSort] = useState<{ key: SortKey; dir: 'asc' | 'desc' }>({ key: 'date', dir: bucket === 'SCHEDULED' ? 'asc' : 'desc' });
  const from = preset === 'all' ? undefined : dayKey(addDays(new Date(), -Number(preset)));
  const list = useAnnouncements({ status: bucket, q: q || undefined, branchId: branchId || undefined, from });
  const data = list.data;
  const filtered = !!q || !!branchId || preset !== 'all';
  const dateOf = (a: AnnouncementSummary) => (a.status === 'SENT' ? a.sentAt : a.status === 'SCHEDULED' ? a.sendAt : a.updatedAt) ?? a.createdAt;

  const items = useMemo(() => {
    const rows = [...(data?.items ?? [])];
    const dir = sort.dir === 'asc' ? 1 : -1;
    rows.sort((a, b) => {
      if (sort.key === 'title') return dir * a.title.localeCompare(b.title, 'tr');
      if (sort.key === 'recipients') return dir * (a.recipientCount - b.recipientCount);
      if (sort.key === 'read') return dir * (a.readPercent - b.readPercent);
      return dir * (new Date(dateOf(a)).getTime() - new Date(dateOf(b)).getTime());
    });
    return rows;
  }, [data, sort]);

  const head = (key: SortKey, label: string, align?: 'right') => (
    <TableCell align={align} sortDirection={sort.key === key ? sort.dir : false}>
      <TableSortLabel active={sort.key === key} direction={sort.key === key ? sort.dir : 'asc'} onClick={() => setSort((p) => ({ key, dir: p.key === key && p.dir === 'asc' ? 'desc' : 'asc' }))}>
        {label}
      </TableSortLabel>
    </TableCell>
  );

  function exportCsv() {
    const out = toCsvText(
      [translate('Başlık'), translate('Durum'), translate('Hedef kitle'), translate('Şubeler'), translate('Tarih'), translate('Alıcı'), translate('Okuyan'), translate('Okunma (%)'), translate('Hazırlayan')],
      items.map((a) => [
        a.title,
        announcementState(a).label,
        a.audienceLabel,
        a.branchNames.join(', ') || translate('Bütün şubeler'),
        fmtDateTime(dateOf(a)),
        String(a.recipientCount),
        String(a.readCount),
        String(a.readPercent),
        a.createdByName,
      ]),
    );
    saveBlob(new Blob([out], { type: 'text/csv;charset=utf-8' }), `duyurular-${bucket.toLowerCase()}.csv`);
  }

  const s = data?.summary;
  return (
    <>
      <ErrorAlert error={list.error} onRetry={() => void list.refetch()} />
      {bucket === 'SENT' && s && (
        <Grid container spacing={2} sx={{ mb: 2 }}>
          <Grid size={{ xs: 6, md: 3 }}>
            <StatTile label={translate('Gönderilen duyuru')} value={String(s.sent)} note={translate('son 30 günde {n}', { n: s.sentLast30 })} />
          </Grid>
          <Grid size={{ xs: 6, md: 3 }}>
            <StatTile label={translate('Ulaşılan kişi')} value={String(s.recipients)} note={translate('duyuru başına alıcıların toplamı')} />
          </Grid>
          <Grid size={{ xs: 6, md: 3 }}>
            <StatTile label={translate('Okunma oranı')} value={fmtPct(s.readPercent, 2)} note={<StatusBadge status={readStatus({ recipientCount: s.recipients, readPercent: s.readPercent })} label={s.readPercent >= 80 ? translate('İyi') : translate('Hatırlatma gerekebilir')} />} />
          </Grid>
          <Grid size={{ xs: 6, md: 3 }}>
            <StatTile label={translate('Okunmamış')} value={String(s.unread)} note={translate('{SCHEDULED} zamanlanmış, {DRAFT} taslak', { SCHEDULED: data!.counts.SCHEDULED, DRAFT: data!.counts.DRAFT })} />
          </Grid>
        </Grid>
      )}
      <Card sx={{ p: 2, mb: 2 }}>
        <FilterRow direction={{ xs: 'column', md: 'row' }} spacing={2} alignItems={{ md: 'center' }} flexWrap="wrap" useFlexGap>
          <TextField size="small" label={translate('Başlıkta ya da metinde ara')} value={search} onChange={(e) => setSearch(e.target.value)} sx={{ minWidth: 240 }} />
          <TextField select size="small" label={translate('Şube')} value={branchId} onChange={(e) => setBranchId(e.target.value)} sx={{ minWidth: 200 }}>
            <MenuItem value="">{translate('Bütün şubeler')}</MenuItem>
            {(options.data?.branches ?? []).map((b) => (
              <MenuItem key={b.id} value={b.id}>
                {b.businessName} › {b.name}
              </MenuItem>
            ))}
          </TextField>
          <ToggleButtonGroup size="small" exclusive value={preset} onChange={(_, v: Preset | null) => v && setPreset(v)} aria-label={translate('Tarih aralığı')}>
            <ToggleButton value="7">{translate('Son 7 gün')}</ToggleButton>
            <ToggleButton value="30">{translate('Son 30 gün')}</ToggleButton>
            <ToggleButton value="90">{translate('Son 90 gün')}</ToggleButton>
            <ToggleButton value="all">{translate('Tümü')}</ToggleButton>
          </ToggleButtonGroup>
          <Button size="small" startIcon={<DownloadIcon />} disabled={!items.length} onClick={exportCsv} sx={{ ml: { md: 'auto' } }}>
            {translate('CSV indir')}
          </Button>
        </FilterRow>
      </Card>
      {list.isPending ? (
        <Loading />
      ) : items.length === 0 ? (
        !list.error && (
          <EmptyState
            icon={<CampaignIcon />}
            title={filtered ? translate('Bu süzgece uyan duyuru yok') : translate(EMPTY_TITLE[bucket])}
            text={filtered ? translate('Arama, şube ya da tarih seçimini değiştirin.') : translate(EMPTY_TEXT[bucket])}
            action={
              !filtered &&
              bucket !== 'ARCHIVED' && (
                <Button variant="outlined" onClick={onNew}>
                  {translate('Duyuru hazırla')}
                </Button>
              )
            }
          />
        )
      ) : (
        <Card>
          <TableContainer>
            <Table size="small" aria-label={translate(TAB_LABEL[bucket])}>
              <TableHead>
                <TableRow>
                  {head('title', translate('Duyuru'))}
                  <TableCell>{translate('Hedef kitle')}</TableCell>
                  {head('date', bucket === 'SENT' ? translate('Gönderim') : bucket === 'SCHEDULED' ? translate('Gönderilecek') : translate('Son değişiklik'))}
                  {head('recipients', translate('Alıcı'), 'right')}
                  {head('read', translate('Okunma'))}
                </TableRow>
              </TableHead>
              <TableBody>
                {items.map((a) => (
                  <TableRow key={a.id} hover sx={{ cursor: 'pointer' }} onClick={() => onOpen(a.id)}>
                    <TableCell>
                      <Typography fontWeight={600} sx={{ overflowWrap: 'anywhere' }}>
                        {a.title}
                      </Typography>
                      <Typography variant="body2" color="text.secondary" noWrap sx={{ maxWidth: 380 }}>
                        {a.body}
                      </Typography>
                    </TableCell>
                    <TableCell>
                      {a.audienceLabel}
                      <Typography variant="body2" color="text.secondary">
                        {a.audience === 'MEMBERS' ? translate('{memberCount} kişi seçildi', { memberCount: a.memberCount }) : a.branchNames.join(', ') || translate('Bütün şubeler')}
                      </Typography>
                    </TableCell>
                    <TableCell>
                      {fmtDateTime(dateOf(a))}
                      <Typography variant="body2" color="text.secondary">
                        {a.createdByName}
                      </Typography>
                    </TableCell>
                    <TableCell align="right">{a.status === 'SENT' ? a.recipientCount : ''}</TableCell>
                    <TableCell sx={{ minWidth: 170 }}>
                      {a.status === 'SENT' ? (
                        <Box>
                          <Meter value={a.readCount} max={Math.max(a.recipientCount, 1)} label={translate('{title}: okunma oranı', { title: a.title })} />
                          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                            {a.readCount} / {a.recipientCount} · {fmtPct(a.readPercent)}
                          </Typography>
                        </Box>
                      ) : (
                        <StatusBadge status={announcementState(a).status} label={announcementState(a).label} />
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        </Card>
      )}
    </>
  );
}

const EMPTY_TITLE: Record<AnnouncementBucket, string> = {
  SENT: tx('Henüz duyuru gönderilmedi'),
  SCHEDULED: tx('Zamanlanmış duyuru yok'),
  DRAFT: tx('Taslak yok'),
  ARCHIVED: tx('Arşiv boş'),
};
const EMPTY_TEXT: Record<AnnouncementBucket, string> = {
  SENT: tx('Yeni menü, toplantı ya da kural değişikliği gibi bir haberi ekibe telefonlarından ulaştırın.'),
  SCHEDULED: tx('Duyuruyu hazırlarken bir gönderim zamanı seçerseniz burada bekler.'),
  DRAFT: tx('Kaydedip sonra göndermek istediğiniz duyurular burada durur.'),
  ARCHIVED: tx('Arşivlediğiniz duyurular burada durur; geri alabilirsiniz.'),
};

// ---------------------------------------------------------------------------
// Ayrıntı
// ---------------------------------------------------------------------------

type Confirm = 'send' | 'unschedule' | 'remind' | 'archive' | 'restore' | 'delete' | null;

function AnnouncementDrawer({ id, onClose, onEdit, onFlash, onOpen }: { id: string; onClose(): void; onEdit(): void; onFlash(msg: string): void; onOpen(id: string): void }) {
  const detail = useAnnouncement(id);
  const a = detail.data;
  const { api } = useSession();
  const image = useAuthImage(a?.hasImage ? `/announcements/${id}/image` : null, a?.updatedAt);
  const [confirm, setConfirm] = useState<Confirm>(null);
  const [readFilter, setReadFilter] = useState<'all' | 'read' | 'unread'>('all');
  const [templateOpen, setTemplateOpen] = useState(false);
  const [textOpen, setTextOpen] = useState(false);
  const [templateName, setTemplateName] = useState('');
  const act = useAccountMutation(async (x, kind: Exclude<Confirm, null> | 'duplicate' | 'template') => {
    if (kind === 'send') return x.post(`/announcements/${id}/send`, {});
    if (kind === 'unschedule') return x.post(`/announcements/${id}/unschedule`);
    if (kind === 'remind') return x.post(`/announcements/${id}/remind`);
    if (kind === 'archive') return x.post(`/announcements/${id}/archive`);
    if (kind === 'restore') return x.post(`/announcements/${id}/restore`);
    if (kind === 'duplicate') return x.post(`/announcements/${id}/duplicate`);
    if (kind === 'template') return x.post(`/announcements/${id}/save-template`, { name: templateName.trim() });
    return x.delete(`/announcements/${id}`);
  }, NOTICE_INVALIDATE);
  const MESSAGES: Record<string, string> = {
    send: translate('Duyuru gönderildi.'),
    unschedule: translate('Zamanlama kaldırıldı; duyuru taslaklarda.'),
    remind: translate('Okumayanlara hatırlatma gönderildi.'),
    archive: translate('Duyuru arşivlendi.'),
    restore: translate('Duyuru arşivden çıkarıldı.'),
    delete: a?.status === 'SENT' ? translate('Duyuru silindi.') : translate('Taslak silindi.'),
    template: translate('Şablon kaydedildi.'),
  };
  function run(kind: Exclude<Confirm, null> | 'duplicate' | 'template') {
    act.mutate(kind, {
      onSuccess: (res) => {
        setConfirm(null);
        setTemplateOpen(false);
        if (kind === 'duplicate') {
          onFlash(translate('Kopya taslak olarak oluşturuldu.'));
          onOpen((res as { id: string }).id);
          return;
        }
        onFlash(MESSAGES[kind]);
        if (kind === 'delete') onClose();
      },
    });
  }
  async function exportCsv() {
    const { blob, filename } = await api.download(`/announcements/${id}/receipts.csv`, 'duyuru-okundu.csv');
    saveBlob(blob, filename);
  }
  const recipients = (a?.recipients ?? []).filter((r) => (readFilter === 'all' ? true : readFilter === 'read' ? r.read : !r.read));
  const state = a ? announcementState(a) : null;

  return (
    <Drawer anchor="right" open onClose={act.isPending ? undefined : onClose} slotProps={{ paper: { sx: { width: { xs: '100%', sm: 560 }, p: 2.5 } } }}>
      <Stack direction="row" alignItems="flex-start" spacing={1}>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography variant="h6" component="h2" sx={{ overflowWrap: 'anywhere' }}>
            {a?.title ?? translate('Duyuru')}
          </Typography>
          {a && state && (
            <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mt: 0.5 }}>
              <StatusBadge status={state.status} label={state.label} />
              <Typography variant="body2" color="text.secondary">
                {a.createdByName}
                {a.sentAt ? ` · ${fmtDateTime(a.sentAt)}` : a.sendAt ? ` · ${translate('{tarih} için', { tarih: fmtDateTime(a.sendAt) })}` : ''}
              </Typography>
            </Stack>
          )}
        </Box>
        <IconButton aria-label={translate('Kapat')} onClick={onClose} disabled={act.isPending}>
          <CloseIcon />
        </IconButton>
      </Stack>
      <ErrorAlert error={detail.error} onRetry={() => void detail.refetch()} />
      {detail.isPending ? (
        <Loading />
      ) : (
        a && (
          <Stack spacing={2} sx={{ mt: 2 }}>
            {image && <Box component="img" src={image} alt={translate('Duyuru görseli')} sx={{ maxWidth: '100%', maxHeight: 260, objectFit: 'contain', borderRadius: 1 }} />}
            <Typography sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{a.body}</Typography>
            <Typography variant="body2" color="text.secondary">
              {translate(AUDIENCE_LABEL[a.audience])} · {a.audience === 'MEMBERS' ? a.members.map((m) => m.name).join(', ') : a.branchNames.join(', ') || translate('Bütün şubeler')}
              {a.template ? ` · ${translate('Şablon: {ad}', { ad: a.template.name })}` : ''}
            </Typography>
            <ErrorAlert error={act.error} />
            <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
              {a.canEdit && (
                <Button variant="outlined" onClick={onEdit}>
                  {translate('Düzenle')}
                </Button>
              )}
              {a.status === 'DRAFT' && !a.archived && a.canSend !== false && (
                <Button variant="contained" onClick={() => setConfirm('send')}>
                  {translate('Şimdi gönder')}
                </Button>
              )}
              {a.status === 'SCHEDULED' && a.canSend !== false && <Button onClick={() => setConfirm('unschedule')}>{translate('Zamanlamayı kaldır')}</Button>}
              {a.status === 'SENT' && !a.archived && a.canSend !== false && (
                <Button variant="contained" disabled={a.unreadCount === 0 || (a.remindWaitMinutes ?? 0) > 0} onClick={() => setConfirm('remind')}>
                  {(a.remindWaitMinutes ?? 0) > 0 ? translate('Hatırlatma {remindWaitMinutes} dk sonra', { remindWaitMinutes: a.remindWaitMinutes ?? 0 }) : translate('Okumayanlara hatırlat')}
                </Button>
              )}
              <Button onClick={() => run('duplicate')} disabled={act.isPending}>
                {translate('Kopyala')}
              </Button>
              <Button
                onClick={() => {
                  setTemplateName(a.title.slice(0, 80));
                  setTemplateOpen(true);
                }}
              >
                {translate('Şablon olarak kaydet')}
              </Button>
              {!a.canEdit && a.canEditText && <Button onClick={() => setTextOpen(true)}>{translate('Yazıyı düzelt')}</Button>}
              {(a.canDelete ?? a.status === 'DRAFT') && <Button color="error" onClick={() => setConfirm('delete')}>{translate('Sil')}</Button>}
              {a.status !== 'SCHEDULED' && a.canArchive !== false && (a.archived ? <Button onClick={() => setConfirm('restore')}>{translate('Arşivden çıkar')}</Button> : <Button onClick={() => setConfirm('archive')}>{translate('Arşivle')}</Button>)}
            </Stack>

            {a.status === 'SENT' && (
              <Box component="section" aria-label={translate('Okundu bilgisi')}>
                <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1 }}>
                  <Typography fontWeight={600} sx={{ flex: 1 }}>
                    {translate('Okundu bilgisi: {okuyan} / {alici} (%{oran})', { okuyan: a.readCount, alici: a.recipientCount, oran: a.readPercent })}
                  </Typography>
                  <Button size="small" startIcon={<DownloadIcon />} onClick={() => void exportCsv()}>
                    {translate('CSV')}
                  </Button>
                </Stack>
                <Meter value={a.readCount} max={Math.max(a.recipientCount, 1)} label={translate('Okunma oranı')} />
                <ToggleButtonGroup size="small" exclusive value={readFilter} onChange={(_, v) => v && setReadFilter(v)} sx={{ my: 1.5 }} aria-label={translate('Okuma durumu')}>
                  <ToggleButton value="all">{translate('Tümü ({n})', { n: a.recipientCount })}</ToggleButton>
                  <ToggleButton value="unread">{translate('Okumayan ({n})', { n: a.unreadCount })}</ToggleButton>
                  <ToggleButton value="read">{translate('Okuyan ({n})', { n: a.readCount })}</ToggleButton>
                </ToggleButtonGroup>
                <Table size="small" aria-label={translate('Alıcılar')}>
                  <TableHead>
                    <TableRow>
                      <TableCell>{translate('Kişi')}</TableCell>
                      <TableCell>{translate('Durum')}</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {recipients.map((r) => (
                      <TableRow key={r.membershipId}>
                        <TableCell>
                          {r.name}
                          <Typography variant="body2" color="text.secondary">
                            {[r.roleName, r.branchNames.join(', '), r.active ? null : translate('Hesaptan ayrıldı')].filter(Boolean).join(' · ')}
                          </Typography>
                        </TableCell>
                        <TableCell>
                          {r.read ? <StatusBadge status="ahead" label={translate('Okudu, {fmtDateTime}', { fmtDateTime: fmtDateTime(r.readAt!) })} /> : <StatusBadge status="behind" label={translate('Okumadı')} />}
                        </TableCell>
                      </TableRow>
                    ))}
                    {recipients.length === 0 && (
                      <TableRow>
                        <TableCell colSpan={2}>
                          <Typography color="text.secondary">{translate('Bu süzgece uyan kişi yok.')}</Typography>
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              </Box>
            )}
          </Stack>
        )
      )}
      {a && (
        <ConfirmDialog
          open={!!confirm}
          title={confirm === 'delete' && a.status === 'SENT' ? translate('Gönderilmiş duyuru silinsin mi?') : translate(CONFIRM_TITLE[confirm ?? 'send'])}
          text={
            confirm === 'send'
              ? translate('Duyuru şimdi hedef kitleye gönderilecek ve telefonlarına bildirim gidecek. Kime gittiği sonradan değiştirilemez.')
              : confirm === 'remind'
                ? translate('Duyuruyu okumayan {unreadCount} kişiye hatırlatma bildirimi gider. Aynı duyuru için 6 saatte bir gönderilebilir.', { unreadCount: a.unreadCount })
                : confirm === 'delete'
                  ? a.status === 'SENT'
                    ? translate('Duyuru ve okundu listesi kalıcı olarak silinir, ekibin listesinden kalkar. Telefona düşen bildirim geri alınamaz. Okundu listesi gerekiyorsa önce CSV olarak indirin ya da duyuruyu arşivleyin.')
                    : translate('Taslak ve görseli kalıcı olarak silinir. Bu işlem geri alınamaz.')
                  : confirm === 'archive'
                    ? translate('Duyuru arşive taşınır ve personelin listesinden kalkar. Arşivden geri alabilirsiniz.')
                    : confirm === 'restore'
                      ? translate('Duyuru arşivden çıkar ve yeniden listelenir.')
                      : translate('Duyuru gönderilmez ve taslaklara döner.')
          }
          confirmLabel={translate(CONFIRM_LABEL[confirm ?? 'send'])}
          danger={confirm === 'delete'}
          busy={act.isPending}
          error={act.error}
          onClose={() => {
            setConfirm(null);
            act.reset();
          }}
          onConfirm={() => confirm && run(confirm)}
        />
      )}
      {a && textOpen && (
        <SentTextDialog
          announcement={a}
          onClose={() => setTextOpen(false)}
          onSaved={() => {
            setTextOpen(false);
            onFlash(translate('Duyurunun yazısı düzeltildi.'));
          }}
        />
      )}
      <Dialog open={templateOpen} onClose={act.isPending ? undefined : () => setTemplateOpen(false)} maxWidth="xs" fullWidth>
        <DialogTitle>{translate('Şablon olarak kaydet')}</DialogTitle>
        <DialogContent>
          <TextField autoFocus fullWidth label={translate('Şablon adı')} value={templateName} onChange={(e) => setTemplateName(e.target.value)} slotProps={{ htmlInput: { maxLength: 80 } }} sx={{ mt: 1 }} />
          <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
            {translate('Başlık, metin, hedef kitle türü ve görsel şablona kopyalanır.')}
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setTemplateOpen(false)} disabled={act.isPending}>{translate('Vazgeç')}</Button>
          <Button variant="contained" disabled={!templateName.trim() || act.isPending} onClick={() => run('template')}>
            {translate('Kaydet')}
          </Button>
        </DialogActions>
      </Dialog>
    </Drawer>
  );
}

/** Gönderilmiş duyurunun başlığını ve metnini düzeltir; kime gittiği ve kimin okuduğu değişmez. */
function SentTextDialog({ announcement: a, onClose, onSaved }: { announcement: AnnouncementDetail; onClose(): void; onSaved(): void }) {
  const limits = useAnnouncementOptions().data?.limits;
  const [title, setTitle] = useState(a.title);
  const [body, setBody] = useState(a.body);
  const save = useAccountMutation((x) => x.put(`/announcements/${a.id}`, { title: title.trim(), body: body.trim() }), NOTICE_INVALIDATE);
  const same = title.trim() === a.title && body.trim() === a.body;
  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{translate('Duyurunun yazısını düzelt')}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <Typography variant="body2" color="text.secondary">
            {translate('Yeniden bildirim gitmez, okuyanlar okumuş kalır. Uygulamadaki duyuru ve bildirim yeni yazıyla görünür; telefona düşen bildirim eski kalır.')}
          </Typography>
          <TextField label={translate('Başlık')} value={title} onChange={(e) => setTitle(e.target.value)} slotProps={{ htmlInput: { maxLength: limits?.title ?? 120 } }} required fullWidth />
          <TextField label={translate('Metin')} value={body} onChange={(e) => setBody(e.target.value)} slotProps={{ htmlInput: { maxLength: limits?.body ?? 2000 } }} multiline minRows={4} required fullWidth />
          <ErrorAlert error={save.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={save.isPending}>{translate('Vazgeç')}</Button>
        <Button variant="contained" disabled={save.isPending || same || !title.trim() || !body.trim()} onClick={() => save.mutate(undefined, { onSuccess: onSaved })}>
          {translate('Kaydet')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

const CONFIRM_TITLE: Record<Exclude<Confirm, null>, string> = {
  send: tx('Duyuru gönderilsin mi?'),
  unschedule: tx('Zamanlama kaldırılsın mı?'),
  remind: tx('Okumayanlara hatırlatılsın mı?'),
  archive: tx('Duyuru arşivlensin mi?'),
  restore: tx('Duyuru arşivden çıkarılsın mı?'),
  delete: tx('Taslak silinsin mi?'),
};
const CONFIRM_LABEL: Record<Exclude<Confirm, null>, string> = {
  send: tx('Gönder'),
  unschedule: tx('Zamanlamayı kaldır'),
  remind: tx('Hatırlat'),
  archive: tx('Arşivle'),
  restore: tx('Arşivden çıkar'),
  delete: tx('Sil'),
};

// ---------------------------------------------------------------------------
// Şablonlar
// ---------------------------------------------------------------------------

function TemplatesTab({ onUse }: { onUse(templateId: string): void }) {
  const [archived, setArchived] = useState(false);
  const list = useAnnouncementTemplates(archived);
  const [editing, setEditing] = useState<AnnouncementTemplate | 'new' | null>(null);
  const [archiving, setArchiving] = useState<AnnouncementTemplate | null>(null);
  const [search, setSearch] = useState('');
  const toggle = useAccountMutation((x, t: AnnouncementTemplate) => x.post(`/announcements/templates/${t.id}/${t.archived ? 'restore' : 'archive'}`), NOTICE_INVALIDATE);
  const rows = (list.data ?? []).filter((t) => !search.trim() || `${t.name} ${t.title}`.toLocaleLowerCase('tr').includes(search.trim().toLocaleLowerCase('tr')));
  return (
    <>
      <Card sx={{ p: 2, mb: 2 }}>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} alignItems={{ md: 'center' }}>
          <ToggleButtonGroup size="small" exclusive value={archived ? 'archived' : 'active'} onChange={(_, v) => v && setArchived(v === 'archived')} aria-label={translate('Şablon durumu')}>
            <ToggleButton value="active">{translate('Kullanımda')}</ToggleButton>
            <ToggleButton value="archived">{translate('Arşiv')}</ToggleButton>
          </ToggleButtonGroup>
          <TextField size="small" label={translate('Şablonda ara')} value={search} onChange={(e) => setSearch(e.target.value)} />
          <Button variant="outlined" startIcon={<AddIcon />} onClick={() => setEditing('new')} sx={{ ml: { md: 'auto' } }}>
            {translate('Yeni şablon')}
          </Button>
        </Stack>
      </Card>
      <ErrorAlert error={list.error ?? toggle.error} onRetry={() => void list.refetch()} />
      {list.isPending ? (
        <Loading />
      ) : rows.length === 0 ? (
        <EmptyState
          title={archived ? translate('Arşivde şablon yok') : search ? translate('Aramaya uyan şablon yok') : translate('Henüz şablon yok')}
          text={archived ? undefined : translate('Sık gönderdiğiniz duyuruları (haftalık toplantı, temizlik günü) şablon olarak kaydedin; tek tıkla yeniden gönderin.')}
        />
      ) : (
        <Card>
          <TableContainer>
            <Table size="small" aria-label={translate('Şablonlar')}>
              <TableHead>
                <TableRow>
                  <TableCell>{translate('Şablon')}</TableCell>
                  <TableCell>{translate('Hedef kitle')}</TableCell>
                  <TableCell align="right">{translate('Kullanım')}</TableCell>
                  <TableCell>{translate('Son kullanım')}</TableCell>
                  <TableCell align="right" />
                </TableRow>
              </TableHead>
              <TableBody>
                {rows.map((t) => (
                  <TableRow key={t.id}>
                    <TableCell>
                      <Typography fontWeight={600}>{t.name}</Typography>
                      <Typography variant="body2" color="text.secondary">
                        {t.title}
                        {t.hasImage ? ` · ${translate('görselli')}` : ''}
                      </Typography>
                    </TableCell>
                    <TableCell>{t.audienceLabel}</TableCell>
                    <TableCell align="right">{t.useCount}</TableCell>
                    <TableCell>{t.lastUsedAt ? fmtDateTime(t.lastUsedAt) : translate('Kullanılmadı')}</TableCell>
                    <TableCell align="right">
                      <Stack direction="row" spacing={1} justifyContent="flex-end">
                        {!t.archived && (
                          <Button size="small" variant="outlined" onClick={() => onUse(t.id)}>
                            {translate('Kullan|eylem')}
                          </Button>
                        )}
                        {!t.archived && (
                          <Button size="small" onClick={() => setEditing(t)}>
                            {translate('Düzenle')}
                          </Button>
                        )}
                        <Button size="small" onClick={() => (t.archived ? toggle.mutate(t) : setArchiving(t))}>
                          {t.archived ? translate('Geri al|arşiv') : translate('Arşivle')}
                        </Button>
                      </Stack>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        </Card>
      )}
      {editing && <TemplateDialog template={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
      <ConfirmDialog
        open={!!archiving}
        title={translate('Şablon arşivlensin mi?')}
        text={archiving ? translate('"{name}" şablon listesinden kalkar. Arşiv sekmesinden geri alabilirsiniz.', { name: archiving.name }) : ''}
        confirmLabel={translate('Arşivle')}
        busy={toggle.isPending}
        onClose={() => setArchiving(null)}
        onConfirm={() => archiving && toggle.mutate(archiving, { onSuccess: () => setArchiving(null) })}
      />
    </>
  );
}

function TemplateDialog({ template, onClose }: { template: AnnouncementTemplate | null; onClose(): void }) {
  const [name, setName] = useState(template?.name ?? '');
  const [title, setTitle] = useState(template?.title ?? '');
  const [body, setBody] = useState(template?.body ?? '');
  const [audience, setAudience] = useState<AnnouncementAudience>(template?.audience ?? 'ALL');
  const save = useAccountMutation(
    (x, _: void) => {
      const payload = { name: name.trim(), title: title.trim(), body: body.trim(), audience };
      return template ? x.put(`/announcements/templates/${template.id}`, payload) : x.post('/announcements/templates', payload);
    },
    NOTICE_INVALIDATE,
  );
  const ok = name.trim() && title.trim() && body.trim();
  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{template ? translate('Şablonu düzenle') : translate('Yeni şablon')}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField label={translate('Şablon adı')} required value={name} onChange={(e) => setName(e.target.value)} slotProps={{ htmlInput: { maxLength: 80 } }} />
          <TextField label={translate('Duyuru başlığı')} required value={title} onChange={(e) => setTitle(e.target.value)} slotProps={{ htmlInput: { maxLength: 120 } }} />
          <TextField label={translate('Metin')} required multiline minRows={4} value={body} onChange={(e) => setBody(e.target.value)} slotProps={{ htmlInput: { maxLength: 2000 } }} />
          <TextField select label={translate('Hedef kitle')} value={audience} onChange={(e) => setAudience(e.target.value as AnnouncementAudience)}>
            {(Object.keys(AUDIENCE_LABEL) as AnnouncementAudience[]).map((k) => (
              <MenuItem key={k} value={k}>
                {translate(AUDIENCE_LABEL[k])}
              </MenuItem>
            ))}
          </TextField>
          <ErrorAlert error={save.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={save.isPending}>{translate('Vazgeç')}</Button>
        <Button variant="contained" disabled={!ok || save.isPending} onClick={() => save.mutate(undefined, { onSuccess: onClose })}>
          {translate('Kaydet')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Otomatik bildirim günlüğü
// ---------------------------------------------------------------------------

function NoticeLogTab() {
  const { data: access } = useAccess();
  const today = dayKey(new Date());
  const [from, setFrom] = useState(dayKey(addDays(new Date(), -6)));
  const [to, setTo] = useState(today);
  const [kind, setKind] = useState('');
  const [search, setSearch] = useState('');
  const q = useDebounced(search.trim());
  const log = useNoticeLog({ from, to, kind: kind || undefined, q: q || undefined });
  const data = log.data;
  const preset = (days: number) => {
    setFrom(dayKey(addDays(new Date(), -(days - 1))));
    setTo(today);
  };
  function exportCsv() {
    const out = toCsvText(
      [translate('Zaman'), translate('Tür'), translate('Ayrıntı'), translate('Şube'), translate('Alıcı')],
      (data?.items ?? []).map((i) => [fmtDateTime(i.createdAt), i.kindLabel, i.summary ?? '', i.branchName ?? '', String(i.recipients)]),
    );
    saveBlob(new Blob([out], { type: 'text/csv;charset=utf-8' }), `otomatik-bildirimler-${from}-${to}.csv`);
  }
  return (
    <>
      <Alert severity="info" sx={{ mb: 2 }}>
        {translate('Vardiya, giriş-çıkış ve görev hatırlatmaları kendiliğinden gider; her biri burada bir kez görünür.')}{' '}
        {can(access, 'BUSINESS_UPDATE') && (
          <>
            {withLink(translate('Ayarları {baglanti} değiştirebilirsiniz.', { baglanti: LINK_MARK }), (
              <Box component={RouterLink} to={REMINDER_SETTINGS_PATH} sx={{ color: 'inherit' }}>
                {translate('hatırlatma ayarlarından')}
              </Box>
            ))}{' '}
          </>
        )}
        {withLink(translate('{baglanti} ekranında canlı durumu görün.', { baglanti: LINK_MARK }), (
          <Box component={RouterLink} to={LATE_PATH} sx={{ color: 'inherit' }}>
            {translate('Bugün geç kalanlar')}
          </Box>
        ))}
      </Alert>
      <Card sx={{ p: 2, mb: 2 }}>
        <FilterRow direction={{ xs: 'column', md: 'row' }} spacing={2} alignItems={{ md: 'center' }} flexWrap="wrap" useFlexGap>
          <ToggleButtonGroup size="small" exclusive aria-label={translate('Tarih aralığı')} value={null}>
            <ToggleButton value="1" onClick={() => preset(1)}>
              {translate('Bugün')}
            </ToggleButton>
            <ToggleButton value="7" onClick={() => preset(7)}>
              {translate('Son 7 gün')}
            </ToggleButton>
            <ToggleButton value="30" onClick={() => preset(30)}>
              {translate('Son 30 gün')}
            </ToggleButton>
          </ToggleButtonGroup>
          <TextField size="small" type="date" label={translate('Başlangıç')} value={from} onChange={(e) => setFrom(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
          <TextField size="small" type="date" label={translate('Bitiş')} value={to} onChange={(e) => setTo(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
          <TextField select size="small" label={translate('Tür')} value={kind} onChange={(e) => setKind(e.target.value)} sx={{ minWidth: 220 }}>
            <MenuItem value="">{translate('Bütün türler')}</MenuItem>
            {(data?.kinds ?? []).map((k) => (
              <MenuItem key={k.code} value={k.code}>
                {k.label}
              </MenuItem>
            ))}
          </TextField>
          <TextField size="small" label={translate('Ara (kişi, şube)')} value={search} onChange={(e) => setSearch(e.target.value)} />
          <Button size="small" startIcon={<DownloadIcon />} disabled={!data?.items.length} onClick={exportCsv} sx={{ ml: { md: 'auto' } }}>
            {translate('CSV indir')}
          </Button>
        </FilterRow>
      </Card>
      <ErrorAlert error={log.error} onRetry={() => void log.refetch()} />
      {data && data.byKind.length > 0 && (
        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mb: 2 }}>
          <Typography variant="body2" color="text.secondary">
            {fmtDate(data.from)} – {fmtDate(data.to)}: {translate('{bildirim} bildirim, {kisi} kişiye ulaştı.', { bildirim: data.total, kisi: data.reached })}
          </Typography>
          {data.byKind.map((k) => (
            <Button key={k.kind} size="small" aria-pressed={kind === k.kind} variant={kind === k.kind ? 'contained' : 'outlined'} onClick={() => setKind(kind === k.kind ? '' : k.kind)}>
              {k.label}: {k.count}
            </Button>
          ))}
        </Stack>
      )}
      {log.isPending ? (
        <Loading />
      ) : !data || data.items.length === 0 ? (
        !log.error && <EmptyState title={translate('Bu aralıkta otomatik bildirim yok')} text={translate('Hatırlatma zamanı gelen vardiya, giriş-çıkış ya da görev olduğunda burada görünür.')} />
      ) : (
        <Card>
          <TableContainer>
            <Table size="small" aria-label={translate('Otomatik bildirimler')}>
              <TableHead>
                <TableRow>
                  <TableCell>{translate('Zaman')}</TableCell>
                  <TableCell>{translate('Tür')}</TableCell>
                  <TableCell>{translate('Ayrıntı')}</TableCell>
                  <TableCell>{translate('Şube')}</TableCell>
                  <TableCell align="right">{translate('Alıcı')}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {data.items.map((i) => (
                  <TableRow key={i.id}>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDateTime(i.createdAt)}</TableCell>
                    <TableCell>{i.kindLabel}</TableCell>
                    <TableCell sx={{ overflowWrap: 'anywhere' }}>{i.summary}</TableCell>
                    <TableCell>{i.branchName ?? ''}</TableCell>
                    <TableCell align="right">{i.recipients}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        </Card>
      )}
    </>
  );
}
