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
import { Meter, StatTile, StatusBadge } from '../../components/ui';
import { saveBlob } from '../../lib/download';
import { addDays, dayKey, fmtDate, fmtDateTime } from '../../lib/format';
import {
  type AnnouncementBucket,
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

type TabKey = AnnouncementBucket | 'TEMPLATES' | 'LOG';
const TABS: { key: TabKey; slug: string }[] = [
  { key: 'SENT', slug: 'gonderilenler' },
  { key: 'SCHEDULED', slug: 'zamanlanmis' },
  { key: 'DRAFT', slug: 'taslaklar' },
  { key: 'TEMPLATES', slug: 'sablonlar' },
  { key: 'LOG', slug: 'otomatik' },
  { key: 'ARCHIVED', slug: 'arsiv' },
];
const TAB_LABEL: Record<TabKey, string> = { ...BUCKET_LABEL, TEMPLATES: 'Şablonlar', LOG: 'Otomatik bildirimler' };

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
        title="Duyurular"
        subtitle="Ekibe duyuru gönderin: herkese, seçtiğiniz kişilere ya da o gün vardiyası olanlara. Kimin okuduğunu görün, okumayanlara hatırlatın."
        action={
          <Button variant="contained" startIcon={<AddIcon />} onClick={() => setEditor({})}>
            Yeni duyuru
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
          <Tab key={t.key} value={t.key} label={TAB_LABEL[t.key]} />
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
      ['Başlık', 'Durum', 'Hedef kitle', 'Şubeler', 'Tarih', 'Alıcı', 'Okuyan', 'Okunma (%)', 'Hazırlayan'],
      items.map((a) => [
        a.title,
        announcementState(a).label,
        a.audienceLabel,
        a.branchNames.join(', ') || 'Bütün şubeler',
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
            <StatTile label="Gönderilen duyuru" value={String(s.sent)} note={`son 30 günde ${s.sentLast30}`} />
          </Grid>
          <Grid size={{ xs: 6, md: 3 }}>
            <StatTile label="Ulaşılan kişi" value={String(s.recipients)} note="duyuru başına alıcıların toplamı" />
          </Grid>
          <Grid size={{ xs: 6, md: 3 }}>
            <StatTile label="Okunma oranı" value={`%${s.readPercent}`} note={<StatusBadge status={readStatus({ recipientCount: s.recipients, readPercent: s.readPercent })} label={s.readPercent >= 80 ? 'İyi' : 'Hatırlatma gerekebilir'} />} />
          </Grid>
          <Grid size={{ xs: 6, md: 3 }}>
            <StatTile label="Okunmamış" value={String(s.unread)} note={`${data!.counts.SCHEDULED} zamanlanmış, ${data!.counts.DRAFT} taslak`} />
          </Grid>
        </Grid>
      )}
      <Card sx={{ p: 2, mb: 2 }}>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} alignItems={{ md: 'center' }} flexWrap="wrap" useFlexGap>
          <TextField size="small" label="Başlıkta ya da metinde ara" value={search} onChange={(e) => setSearch(e.target.value)} sx={{ minWidth: 240 }} />
          <TextField select size="small" label="Şube" value={branchId} onChange={(e) => setBranchId(e.target.value)} sx={{ minWidth: 200 }}>
            <MenuItem value="">Bütün şubeler</MenuItem>
            {(options.data?.branches ?? []).map((b) => (
              <MenuItem key={b.id} value={b.id}>
                {b.businessName} › {b.name}
              </MenuItem>
            ))}
          </TextField>
          <ToggleButtonGroup size="small" exclusive value={preset} onChange={(_, v: Preset | null) => v && setPreset(v)} aria-label="Tarih aralığı">
            <ToggleButton value="7">Son 7 gün</ToggleButton>
            <ToggleButton value="30">Son 30 gün</ToggleButton>
            <ToggleButton value="90">Son 90 gün</ToggleButton>
            <ToggleButton value="all">Tümü</ToggleButton>
          </ToggleButtonGroup>
          <Button size="small" startIcon={<DownloadIcon />} disabled={!items.length} onClick={exportCsv} sx={{ ml: { md: 'auto' } }}>
            CSV indir
          </Button>
        </Stack>
      </Card>
      {list.isPending ? (
        <Loading />
      ) : items.length === 0 ? (
        !list.error && (
          <EmptyState
            icon={<CampaignIcon />}
            title={filtered ? 'Bu süzgece uyan duyuru yok' : EMPTY_TITLE[bucket]}
            text={filtered ? 'Arama, şube ya da tarih seçimini değiştirin.' : EMPTY_TEXT[bucket]}
            action={
              !filtered &&
              bucket !== 'ARCHIVED' && (
                <Button variant="outlined" onClick={onNew}>
                  Duyuru hazırla
                </Button>
              )
            }
          />
        )
      ) : (
        <Card>
          <TableContainer>
            <Table size="small" aria-label={TAB_LABEL[bucket]}>
              <TableHead>
                <TableRow>
                  {head('title', 'Duyuru')}
                  <TableCell>Hedef kitle</TableCell>
                  {head('date', bucket === 'SENT' ? 'Gönderim' : bucket === 'SCHEDULED' ? 'Gönderilecek' : 'Son değişiklik')}
                  {head('recipients', 'Alıcı', 'right')}
                  {head('read', 'Okunma')}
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
                        {a.audience === 'MEMBERS' ? `${a.memberCount} kişi seçildi` : a.branchNames.join(', ') || 'Bütün şubeler'}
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
                          <Meter value={a.readCount} max={Math.max(a.recipientCount, 1)} label={`${a.title}: okunma oranı`} />
                          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                            {a.readCount} / {a.recipientCount} · %{a.readPercent}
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
  SENT: 'Henüz duyuru gönderilmedi',
  SCHEDULED: 'Zamanlanmış duyuru yok',
  DRAFT: 'Taslak yok',
  ARCHIVED: 'Arşiv boş',
};
const EMPTY_TEXT: Record<AnnouncementBucket, string> = {
  SENT: 'Yeni menü, toplantı ya da kural değişikliği gibi bir haberi ekibe telefonlarından ulaştırın.',
  SCHEDULED: 'Duyuruyu hazırlarken bir gönderim zamanı seçerseniz burada bekler.',
  DRAFT: 'Kaydedip sonra göndermek istediğiniz duyurular burada durur.',
  ARCHIVED: 'Arşivlediğiniz duyurular burada durur; geri alabilirsiniz.',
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
    send: 'Duyuru gönderildi.',
    unschedule: 'Zamanlama kaldırıldı; duyuru taslaklarda.',
    remind: 'Okumayanlara hatırlatma gönderildi.',
    archive: 'Duyuru arşivlendi.',
    restore: 'Duyuru arşivden çıkarıldı.',
    delete: 'Taslak silindi.',
    template: 'Şablon kaydedildi.',
  };
  function run(kind: Exclude<Confirm, null> | 'duplicate' | 'template') {
    act.mutate(kind, {
      onSuccess: (res) => {
        setConfirm(null);
        setTemplateOpen(false);
        if (kind === 'duplicate') {
          onFlash('Kopya taslak olarak oluşturuldu.');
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
    <Drawer anchor="right" open onClose={onClose} slotProps={{ paper: { sx: { width: { xs: '100%', sm: 560 }, p: 2.5 } } }}>
      <Stack direction="row" alignItems="flex-start" spacing={1}>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography variant="h6" component="h2" sx={{ overflowWrap: 'anywhere' }}>
            {a?.title ?? 'Duyuru'}
          </Typography>
          {a && state && (
            <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mt: 0.5 }}>
              <StatusBadge status={state.status} label={state.label} />
              <Typography variant="body2" color="text.secondary">
                {a.createdByName}
                {a.sentAt ? ` · ${fmtDateTime(a.sentAt)}` : a.sendAt ? ` · ${fmtDateTime(a.sendAt)} için` : ''}
              </Typography>
            </Stack>
          )}
        </Box>
        <IconButton aria-label="Kapat" onClick={onClose}>
          <CloseIcon />
        </IconButton>
      </Stack>
      <ErrorAlert error={detail.error} onRetry={() => void detail.refetch()} />
      {detail.isPending ? (
        <Loading />
      ) : (
        a && (
          <Stack spacing={2} sx={{ mt: 2 }}>
            {image && <Box component="img" src={image} alt="Duyuru görseli" sx={{ maxWidth: '100%', maxHeight: 260, objectFit: 'contain', borderRadius: 1 }} />}
            <Typography sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{a.body}</Typography>
            <Typography variant="body2" color="text.secondary">
              {AUDIENCE_LABEL[a.audience]} · {a.audience === 'MEMBERS' ? a.members.map((m) => m.name).join(', ') : a.branchNames.join(', ') || 'Bütün şubeler'}
              {a.template ? ` · Şablon: ${a.template.name}` : ''}
            </Typography>
            <ErrorAlert error={act.error} />
            <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
              {a.canEdit && (
                <Button variant="outlined" onClick={onEdit}>
                  Düzenle
                </Button>
              )}
              {a.status === 'DRAFT' && !a.archived && (
                <Button variant="contained" onClick={() => setConfirm('send')}>
                  Şimdi gönder
                </Button>
              )}
              {a.status === 'SCHEDULED' && <Button onClick={() => setConfirm('unschedule')}>Zamanlamayı kaldır</Button>}
              {a.status === 'SENT' && !a.archived && (
                <Button variant="contained" disabled={a.unreadCount === 0 || (a.remindWaitMinutes ?? 0) > 0} onClick={() => setConfirm('remind')}>
                  {(a.remindWaitMinutes ?? 0) > 0 ? `Hatırlatma ${a.remindWaitMinutes} dk sonra` : 'Okumayanlara hatırlat'}
                </Button>
              )}
              <Button onClick={() => run('duplicate')} disabled={act.isPending}>
                Kopyala
              </Button>
              <Button
                onClick={() => {
                  setTemplateName(a.title.slice(0, 80));
                  setTemplateOpen(true);
                }}
              >
                Şablon olarak kaydet
              </Button>
              {a.status === 'DRAFT' && <Button color="error" onClick={() => setConfirm('delete')}>Sil</Button>}
              {a.status !== 'SCHEDULED' && (a.archived ? <Button onClick={() => setConfirm('restore')}>Arşivden çıkar</Button> : <Button onClick={() => setConfirm('archive')}>Arşivle</Button>)}
            </Stack>

            {a.status === 'SENT' && (
              <Box component="section" aria-label="Okundu bilgisi">
                <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1 }}>
                  <Typography fontWeight={600} sx={{ flex: 1 }}>
                    Okundu bilgisi: {a.readCount} / {a.recipientCount} (%{a.readPercent})
                  </Typography>
                  <Button size="small" startIcon={<DownloadIcon />} onClick={() => void exportCsv()}>
                    CSV
                  </Button>
                </Stack>
                <Meter value={a.readCount} max={Math.max(a.recipientCount, 1)} label="Okunma oranı" />
                <ToggleButtonGroup size="small" exclusive value={readFilter} onChange={(_, v) => v && setReadFilter(v)} sx={{ my: 1.5 }} aria-label="Okuma durumu">
                  <ToggleButton value="all">Tümü ({a.recipientCount})</ToggleButton>
                  <ToggleButton value="unread">Okumayan ({a.unreadCount})</ToggleButton>
                  <ToggleButton value="read">Okuyan ({a.readCount})</ToggleButton>
                </ToggleButtonGroup>
                <Table size="small" aria-label="Alıcılar">
                  <TableHead>
                    <TableRow>
                      <TableCell>Kişi</TableCell>
                      <TableCell>Durum</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {recipients.map((r) => (
                      <TableRow key={r.membershipId}>
                        <TableCell>
                          {r.name}
                          <Typography variant="body2" color="text.secondary">
                            {[r.roleName, r.branchNames.join(', '), r.active ? null : 'Hesaptan ayrıldı'].filter(Boolean).join(' · ')}
                          </Typography>
                        </TableCell>
                        <TableCell>
                          {r.read ? <StatusBadge status="ahead" label={`Okudu, ${fmtDateTime(r.readAt!)}`} /> : <StatusBadge status="behind" label="Okumadı" />}
                        </TableCell>
                      </TableRow>
                    ))}
                    {recipients.length === 0 && (
                      <TableRow>
                        <TableCell colSpan={2}>
                          <Typography color="text.secondary">Bu süzgece uyan kişi yok.</Typography>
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
          title={CONFIRM_TITLE[confirm ?? 'send']}
          text={
            confirm === 'send'
              ? 'Duyuru şimdi hedef kitleye gönderilecek ve telefonlarına bildirim gidecek. Gönderilen duyuru değiştirilemez.'
              : confirm === 'remind'
                ? `Duyuruyu okumayan ${a.unreadCount} kişiye hatırlatma bildirimi gider. Aynı duyuru için 6 saatte bir gönderilebilir.`
                : confirm === 'delete'
                  ? 'Taslak ve görseli kalıcı olarak silinir. Bu işlem geri alınamaz.'
                  : confirm === 'archive'
                    ? 'Duyuru arşive taşınır ve personelin listesinden kalkar. Arşivden geri alabilirsiniz.'
                    : confirm === 'restore'
                      ? 'Duyuru arşivden çıkar ve yeniden listelenir.'
                      : 'Duyuru gönderilmez ve taslaklara döner.'
          }
          confirmLabel={CONFIRM_LABEL[confirm ?? 'send']}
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
      <Dialog open={templateOpen} onClose={() => setTemplateOpen(false)} maxWidth="xs" fullWidth>
        <DialogTitle>Şablon olarak kaydet</DialogTitle>
        <DialogContent>
          <TextField autoFocus fullWidth label="Şablon adı" value={templateName} onChange={(e) => setTemplateName(e.target.value)} slotProps={{ htmlInput: { maxLength: 80 } }} sx={{ mt: 1 }} />
          <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
            Başlık, metin, hedef kitle türü ve görsel şablona kopyalanır.
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setTemplateOpen(false)}>Vazgeç</Button>
          <Button variant="contained" disabled={!templateName.trim() || act.isPending} onClick={() => run('template')}>
            Kaydet
          </Button>
        </DialogActions>
      </Dialog>
    </Drawer>
  );
}

const CONFIRM_TITLE: Record<Exclude<Confirm, null>, string> = {
  send: 'Duyuru gönderilsin mi?',
  unschedule: 'Zamanlama kaldırılsın mı?',
  remind: 'Okumayanlara hatırlatılsın mı?',
  archive: 'Duyuru arşivlensin mi?',
  restore: 'Duyuru arşivden çıkarılsın mı?',
  delete: 'Taslak silinsin mi?',
};
const CONFIRM_LABEL: Record<Exclude<Confirm, null>, string> = {
  send: 'Gönder',
  unschedule: 'Zamanlamayı kaldır',
  remind: 'Hatırlat',
  archive: 'Arşivle',
  restore: 'Arşivden çıkar',
  delete: 'Sil',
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
          <ToggleButtonGroup size="small" exclusive value={archived ? 'archived' : 'active'} onChange={(_, v) => v && setArchived(v === 'archived')} aria-label="Şablon durumu">
            <ToggleButton value="active">Kullanımda</ToggleButton>
            <ToggleButton value="archived">Arşiv</ToggleButton>
          </ToggleButtonGroup>
          <TextField size="small" label="Şablonda ara" value={search} onChange={(e) => setSearch(e.target.value)} />
          <Button variant="outlined" startIcon={<AddIcon />} onClick={() => setEditing('new')} sx={{ ml: { md: 'auto' } }}>
            Yeni şablon
          </Button>
        </Stack>
      </Card>
      <ErrorAlert error={list.error ?? toggle.error} onRetry={() => void list.refetch()} />
      {list.isPending ? (
        <Loading />
      ) : rows.length === 0 ? (
        <EmptyState
          title={archived ? 'Arşivde şablon yok' : search ? 'Aramaya uyan şablon yok' : 'Henüz şablon yok'}
          text={archived ? undefined : 'Sık gönderdiğiniz duyuruları (haftalık toplantı, temizlik günü) şablon olarak kaydedin; tek tıkla yeniden gönderin.'}
        />
      ) : (
        <Card>
          <TableContainer>
            <Table size="small" aria-label="Şablonlar">
              <TableHead>
                <TableRow>
                  <TableCell>Şablon</TableCell>
                  <TableCell>Hedef kitle</TableCell>
                  <TableCell align="right">Kullanım</TableCell>
                  <TableCell>Son kullanım</TableCell>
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
                        {t.hasImage ? ' · görselli' : ''}
                      </Typography>
                    </TableCell>
                    <TableCell>{t.audienceLabel}</TableCell>
                    <TableCell align="right">{t.useCount}</TableCell>
                    <TableCell>{t.lastUsedAt ? fmtDateTime(t.lastUsedAt) : 'Kullanılmadı'}</TableCell>
                    <TableCell align="right">
                      <Stack direction="row" spacing={1} justifyContent="flex-end">
                        {!t.archived && (
                          <Button size="small" variant="outlined" onClick={() => onUse(t.id)}>
                            Kullan
                          </Button>
                        )}
                        {!t.archived && (
                          <Button size="small" onClick={() => setEditing(t)}>
                            Düzenle
                          </Button>
                        )}
                        <Button size="small" onClick={() => (t.archived ? toggle.mutate(t) : setArchiving(t))}>
                          {t.archived ? 'Geri al' : 'Arşivle'}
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
        title="Şablon arşivlensin mi?"
        text={archiving ? `"${archiving.name}" şablon listesinden kalkar. Arşiv sekmesinden geri alabilirsiniz.` : ''}
        confirmLabel="Arşivle"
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
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{template ? 'Şablonu düzenle' : 'Yeni şablon'}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField label="Şablon adı" required value={name} onChange={(e) => setName(e.target.value)} slotProps={{ htmlInput: { maxLength: 80 } }} />
          <TextField label="Duyuru başlığı" required value={title} onChange={(e) => setTitle(e.target.value)} slotProps={{ htmlInput: { maxLength: 120 } }} />
          <TextField label="Metin" required multiline minRows={4} value={body} onChange={(e) => setBody(e.target.value)} slotProps={{ htmlInput: { maxLength: 2000 } }} />
          <TextField select label="Hedef kitle" value={audience} onChange={(e) => setAudience(e.target.value as AnnouncementAudience)}>
            {(Object.keys(AUDIENCE_LABEL) as AnnouncementAudience[]).map((k) => (
              <MenuItem key={k} value={k}>
                {AUDIENCE_LABEL[k]}
              </MenuItem>
            ))}
          </TextField>
          <ErrorAlert error={save.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Vazgeç</Button>
        <Button variant="contained" disabled={!ok || save.isPending} onClick={() => save.mutate(undefined, { onSuccess: onClose })}>
          Kaydet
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
      ['Zaman', 'Tür', 'Ayrıntı', 'Şube', 'Alıcı'],
      (data?.items ?? []).map((i) => [fmtDateTime(i.createdAt), i.kindLabel, i.summary ?? '', i.branchName ?? '', String(i.recipients)]),
    );
    saveBlob(new Blob([out], { type: 'text/csv;charset=utf-8' }), `otomatik-bildirimler-${from}-${to}.csv`);
  }
  return (
    <>
      <Alert severity="info" sx={{ mb: 2 }}>
        Vardiya, giriş-çıkış ve görev hatırlatmaları kendiliğinden gider; her biri burada bir kez görünür.{' '}
        {can(access, 'BUSINESS_UPDATE') && (
          <>
            Ayarları{' '}
            <Box component={RouterLink} to={REMINDER_SETTINGS_PATH} sx={{ color: 'inherit' }}>
              hatırlatma ayarlarından
            </Box>{' '}
            değiştirebilirsiniz.{' '}
          </>
        )}
        <Box component={RouterLink} to={LATE_PATH} sx={{ color: 'inherit' }}>
          Bugün geç kalanlar
        </Box>{' '}
        ekranında canlı durumu görün.
      </Alert>
      <Card sx={{ p: 2, mb: 2 }}>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} alignItems={{ md: 'center' }} flexWrap="wrap" useFlexGap>
          <ToggleButtonGroup size="small" exclusive aria-label="Tarih aralığı" value={null}>
            <ToggleButton value="1" onClick={() => preset(1)}>
              Bugün
            </ToggleButton>
            <ToggleButton value="7" onClick={() => preset(7)}>
              Son 7 gün
            </ToggleButton>
            <ToggleButton value="30" onClick={() => preset(30)}>
              Son 30 gün
            </ToggleButton>
          </ToggleButtonGroup>
          <TextField size="small" type="date" label="Başlangıç" value={from} onChange={(e) => setFrom(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
          <TextField size="small" type="date" label="Bitiş" value={to} onChange={(e) => setTo(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
          <TextField select size="small" label="Tür" value={kind} onChange={(e) => setKind(e.target.value)} sx={{ minWidth: 220 }}>
            <MenuItem value="">Bütün türler</MenuItem>
            {(data?.kinds ?? []).map((k) => (
              <MenuItem key={k.code} value={k.code}>
                {k.label}
              </MenuItem>
            ))}
          </TextField>
          <TextField size="small" label="Ara (kişi, şube)" value={search} onChange={(e) => setSearch(e.target.value)} />
          <Button size="small" startIcon={<DownloadIcon />} disabled={!data?.items.length} onClick={exportCsv} sx={{ ml: { md: 'auto' } }}>
            CSV indir
          </Button>
        </Stack>
      </Card>
      <ErrorAlert error={log.error} onRetry={() => void log.refetch()} />
      {data && data.byKind.length > 0 && (
        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mb: 2 }}>
          <Typography variant="body2" color="text.secondary">
            {fmtDate(data.from)} – {fmtDate(data.to)}: {data.total} bildirim, {data.reached} kişiye ulaştı.
          </Typography>
          {data.byKind.map((k) => (
            <Button key={k.kind} size="small" variant={kind === k.kind ? 'contained' : 'outlined'} onClick={() => setKind(kind === k.kind ? '' : k.kind)}>
              {k.label}: {k.count}
            </Button>
          ))}
        </Stack>
      )}
      {log.isPending ? (
        <Loading />
      ) : !data || data.items.length === 0 ? (
        !log.error && <EmptyState title="Bu aralıkta otomatik bildirim yok" text="Hatırlatma zamanı gelen vardiya, giriş-çıkış ya da görev olduğunda burada görünür." />
      ) : (
        <Card>
          <TableContainer>
            <Table size="small" aria-label="Otomatik bildirimler">
              <TableHead>
                <TableRow>
                  <TableCell>Zaman</TableCell>
                  <TableCell>Tür</TableCell>
                  <TableCell>Ayrıntı</TableCell>
                  <TableCell>Şube</TableCell>
                  <TableCell align="right">Alıcı</TableCell>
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
