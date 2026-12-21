/**
 * Rapor dosyaları ve e-posta abonelikleri (rapor3).
 *
 * "Rapor dosyaları": satış raporlarından arka planda hazırlanan Excel/CSV
 * dosyaları; tür, durum ve biçim süzgeci, boyut, indir, sil. Hazırlanan
 * dosya varken liste kendiliğinden yenilenir.
 * "E-posta abonelikleri": günlük/haftalık satış özeti; alıcılar, şube
 * kapsamı, önizleme, deneme gönderimi ve teslim kaydı.
 */
import AddIcon from '@mui/icons-material/Add';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import DownloadIcon from '@mui/icons-material/Download';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import HistoryIcon from '@mui/icons-material/History';
import MailOutlineIcon from '@mui/icons-material/MailOutline';
import SendIcon from '@mui/icons-material/Send';
import VisibilityOutlinedIcon from '@mui/icons-material/VisibilityOutlined';
import {
  Alert,
  Autocomplete,
  Box,
  Button,
  Checkbox,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  FormGroup,
  FormLabel,
  IconButton,
  MenuItem,
  Paper,
  Stack,
  Switch,
  Tab,
  Tabs,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import { useMemo, useState } from 'react';
import { Link as RouterLink, useSearchParams } from 'react-router-dom';

import { ConfirmDialog, EmptyState, ErrorAlert, errorText, Loading, PageHeader } from '../../../components/common';
import { saveBlob } from '../../../lib/download';
import { fmtDate, fmtDateTime } from '../../../lib/format';
import { can } from '../../../lib/permissions';
import { useAccountMutation, useBranches, useBusinesses } from '../../../lib/queries';
import {
  DELIVERY_STATUS,
  type DigestPreview,
  FILE_STATUS,
  fmtBytes,
  LAST_STATUS,
  parseEmails,
  REPORT_FILES_KEY,
  REPORT_SUBS_KEY,
  type ReportFile,
  type ReportSubscription,
  type SubscriptionDraft,
  useDeliveries,
  useRecipientOptions,
  useReportFileCatalog,
  useReportFiles,
  useSubscriptionCatalog,
  useSubscriptionPreview,
  useSubscriptions,
} from '../../../lib/reportDelivery';
import { REPORTS_PATH } from '../../../lib/salesReports';
import { useAccess, useSession } from '../../../lib/session';
import { PAPER_COLORS } from '../../../design/tokens';

const TABS = [
  { key: 'dosyalar', label: 'Rapor dosyaları' },
  { key: 'abonelikler', label: 'E-posta abonelikleri' },
] as const;

export function ReportDeliveryPage() {
  const [params, setParams] = useSearchParams();
  const tab = params.get('sekme') === 'abonelikler' ? 'abonelikler' : 'dosyalar';
  return (
    <Box>
      <PageHeader title="Rapor dosyaları ve abonelikler" subtitle="Büyük raporları arka planda hazırlayın, özetleri e-postayla düzenli alın." />
      <Tabs
        data-tour="e-rapor-dosya-sekme"
        value={tab}
        onChange={(_, v: string) => setParams(v === 'dosyalar' ? {} : { sekme: v }, { replace: true })}
        variant="scrollable"
        allowScrollButtonsMobile
        sx={{ mb: 2, borderBottom: 1, borderColor: 'divider' }}
      >
        {TABS.map((t) => (
          <Tab key={t.key} value={t.key} label={t.label} />
        ))}
      </Tabs>
      {tab === 'dosyalar' ? <FilesTab /> : <SubscriptionsTab />}
    </Box>
  );
}

// ---------------------------------------------------------------------------
// Rapor dosyaları
// ---------------------------------------------------------------------------

function FilesTab() {
  const { api } = useSession();
  const [slug, setSlug] = useState('');
  const [status, setStatus] = useState('');
  const [format, setFormat] = useState('');
  const files = useReportFiles({ slug, status, format });
  const catalog = useReportFileCatalog();
  const [busy, setBusy] = useState<string | null>(null);
  const [dlError, setDlError] = useState<unknown>(null);
  const [deleting, setDeleting] = useState<ReportFile | null>(null);
  const remove = useAccountMutation((a, id: string) => a.delete(`/report-files/${id}`), [REPORT_FILES_KEY]);
  const filtered = !!(slug || status || format);

  async function download(f: ReportFile) {
    setDlError(null);
    setBusy(f.id);
    try {
      const out = await api.download(`/report-files/${f.id}/download`, f.fileName ?? `${f.slug}.${f.format}`);
      saveBlob(out.blob, out.filename);
    } catch (e) {
      setDlError(e);
    } finally {
      setBusy(null);
    }
  }

  const data = files.data;
  return (
    <Box>
      <Stack data-tour="e-rapor-dosya-suzgec" direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ mb: 2 }} useFlexGap flexWrap="wrap">
        <TextField select size="small" label="Rapor türü" value={slug} onChange={(e) => setSlug(e.target.value)} sx={{ minWidth: 220 }}>
          <MenuItem value="">Bütün raporlar</MenuItem>
          {(catalog.data ?? []).map((c) => (
            <MenuItem key={c.slug} value={c.slug}>
              {c.title}
            </MenuItem>
          ))}
        </TextField>
        <TextField select size="small" label="Durum" value={status} onChange={(e) => setStatus(e.target.value)} sx={{ minWidth: 160 }}>
          <MenuItem value="">Hepsi</MenuItem>
          {Object.entries(FILE_STATUS).map(([k, v]) => (
            <MenuItem key={k} value={k}>
              {v.label}
            </MenuItem>
          ))}
        </TextField>
        <TextField select size="small" label="Biçim" value={format} onChange={(e) => setFormat(e.target.value)} sx={{ minWidth: 120 }}>
          <MenuItem value="">Hepsi</MenuItem>
          <MenuItem value="xlsx">Excel</MenuItem>
          <MenuItem value="csv">CSV</MenuItem>
        </TextField>
        {filtered && (
          <Button onClick={() => (setSlug(''), setStatus(''), setFormat(''))} sx={{ alignSelf: { sm: 'center' } }}>
            Süzgeçleri temizle
          </Button>
        )}
      </Stack>
      {data && (
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
          Hazır dosyalar {data.ttlDays} gün saklanır, sonra kendiliğinden silinir. Toplam boyut: {fmtBytes(data.totalBytes)}.
        </Typography>
      )}
      <ErrorAlert error={files.error} />
      <ErrorAlert error={dlError} onRetry={() => setDlError(null)} />
      {files.isLoading && <Loading label="Dosyalar yükleniyor" />}
      {data && data.items.length === 0 && (
        <EmptyState
          title={filtered ? 'Süzgece uyan dosya yok' : 'Henüz hazırlanan dosya yok'}
          text={filtered ? 'Süzgeçleri değiştirin ya da temizleyin.' : 'Bir satış raporunu açıp "Arka planda hazırla"ya basın; dosya hazır olunca burada indirilir.'}
          action={!filtered && <Button component={RouterLink} to={REPORTS_PATH} variant="contained">Satış raporlarına git</Button>}
        />
      )}
      {data && data.items.length > 0 && (
        <Stack data-tour="e-rapor-dosya-liste" spacing={1} component="ul" sx={{ listStyle: 'none', p: 0, m: 0 }} aria-label="Rapor dosyaları">
          {data.items.map((f) => (
            <Paper key={f.id} component="li" variant="outlined" sx={{ p: 1.5, display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 1.5 }}>
              <Box sx={{ flex: '1 1 260px', minWidth: 0 }}>
                <Stack direction="row" spacing={1} alignItems="center" useFlexGap flexWrap="wrap">
                  <Typography sx={{ fontWeight: 600 }}>{f.title}</Typography>
                  <Chip size="small" label={f.format === 'xlsx' ? 'Excel' : 'CSV'} variant="outlined" />
                  <Chip size="small" label={FILE_STATUS[f.status].label} color={FILE_STATUS[f.status].color} />
                </Stack>
                <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>
                  {[periodText(f.params), fmtDateTime(f.createdAt), f.createdByName, f.status === 'READY' ? `${fmtBytes(f.sizeBytes)}${f.rowCount !== null ? ` · ${f.rowCount.toLocaleString('tr-TR')} satır` : ''}` : null]
                    .filter(Boolean)
                    .join(' · ')}
                </Typography>
                {f.status === 'FAILED' && f.error && (
                  <Typography variant="body2" color="error" sx={{ mt: 0.5 }}>
                    {f.error}
                  </Typography>
                )}
              </Box>
              <Stack direction="row" spacing={1} alignItems="center">
                <Button
                  size="small"
                  variant="outlined"
                  startIcon={<DownloadIcon />}
                  disabled={f.status !== 'READY' || busy === f.id}
                  onClick={() => void download(f)}
                  aria-label={`${f.title} dosyasını indir`}
                >
                  {busy === f.id ? 'İniyor' : 'İndir'}
                </Button>
                <Tooltip title="Sil">
                  <IconButton aria-label={`${f.title} dosyasını sil`} onClick={() => setDeleting(f)} size="small">
                    <DeleteOutlineIcon fontSize="small" />
                  </IconButton>
                </Tooltip>
              </Stack>
            </Paper>
          ))}
        </Stack>
      )}
      <ConfirmDialog
        open={!!deleting}
        title="Dosya silinsin mi?"
        text={deleting ? `"${deleting.title}" dosyası silinecek. Gerekirse rapordan yeniden hazırlayabilirsiniz.` : ''}
        confirmLabel="Sil"
        danger
        busy={remove.isPending}
        error={remove.error}
        onClose={() => (setDeleting(null), remove.reset())}
        onConfirm={() => deleting && remove.mutate(deleting.id, { onSuccess: () => setDeleting(null) })}
      />
    </Box>
  );
}

function periodText(p: Record<string, string>): string | null {
  if (p.from && p.to) return p.from === p.to ? fmtDate(p.from) : `${fmtDate(p.from)} – ${fmtDate(p.to)}`;
  if (p.day) return fmtDate(p.day);
  return null;
}

// ---------------------------------------------------------------------------
// E-posta abonelikleri
// ---------------------------------------------------------------------------

function SubscriptionsTab() {
  const subs = useSubscriptions();
  const branches = useBranches();
  const businesses = useBusinesses();
  const [editing, setEditing] = useState<ReportSubscription | 'new' | null>(null);
  const [previewOf, setPreviewOf] = useState<ReportSubscription | null>(null);
  const [historyOf, setHistoryOf] = useState<ReportSubscription | null>(null);
  const [deleting, setDeleting] = useState<ReportSubscription | null>(null);
  const [notice, setNotice] = useState<{ severity: 'success' | 'warning'; text: string } | null>(null);
  const toggle = useAccountMutation((a, v: { id: string; active: boolean }) => a.patch(`/report-subscriptions/${v.id}/active`, { active: v.active }), [REPORT_SUBS_KEY]);
  const remove = useAccountMutation((a, id: string) => a.delete(`/report-subscriptions/${id}`), [REPORT_SUBS_KEY]);
  const test = useAccountMutation(
    (a, id: string) => a.post<{ results: { recipient: string; status: string; error: string | null }[] }>(`/report-subscriptions/${id}/test`),
    [REPORT_SUBS_KEY],
  );

  const scopeLabel = (s: ReportSubscription) => {
    if (s.branchId) return branches.data?.find((b) => b.id === s.branchId)?.name ?? 'Şube';
    if (s.businessId) return `${businesses.data?.find((b) => b.id === s.businessId)?.name ?? 'İşletme'} (bütün şubeler)`;
    return 'Bütün şubeler';
  };

  function sendTest(s: ReportSubscription) {
    setNotice(null);
    test.mutate(s.id, {
      onSuccess: (r) => {
        const sent = r.results.filter((x) => x.status === 'SENT').length;
        // Alıcı başına neden: atlanan ya da gönderilemeyen her alıcı adıyla ve nedeniyle yazılır.
        const reasons = r.results
          .filter((x) => x.status !== 'SENT')
          .map((x) => `${x.recipient}: ${x.status === 'SKIPPED' ? 'atlandı' : 'gönderilemedi'}${x.error ? ` (${x.error})` : ''}`);
        setNotice(
          sent === r.results.length
            ? { severity: 'success', text: `Deneme e-postası ${sent} alıcıya gönderildi.` }
            : { severity: 'warning', text: `Deneme e-postası ${r.results.length} alıcıdan ${sent} kişiye gitti. ${reasons.join('; ')}.` },
        );
      },
    });
  }

  return (
    <Box>
      <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ sm: 'center' }} spacing={1.5} sx={{ mb: 2 }}>
        <Typography color="text.secondary" sx={{ maxWidth: 640 }}>
          Seçtiğiniz saatte satış özeti e-postayla gider. Özet, aboneliği kaydeden kişinin yetkisindeki şubelerle sınırlıdır.
        </Typography>
        <Button data-tour="e-rapor-abonelik-yeni" variant="contained" startIcon={<AddIcon />} onClick={() => setEditing('new')}>
          Yeni abonelik
        </Button>
      </Stack>
      {notice && (
        <Alert severity={notice.severity} sx={{ mb: 2 }} onClose={() => setNotice(null)}>
          {notice.text}
        </Alert>
      )}
      <ErrorAlert error={test.error} onRetry={() => test.reset()} />
      <ErrorAlert error={toggle.error} onRetry={() => toggle.reset()} />
      <ErrorAlert error={subs.error} />
      {subs.isLoading && <Loading label="Abonelikler yükleniyor" />}
      {subs.data && subs.data.length === 0 && (
        <EmptyState
          icon={<MailOutlineIcon />}
          title="Henüz rapor aboneliği yok"
          text="Günlük ya da haftalık satış özetini kendinize, yöneticilerinize ya da muhasebecinize e-postayla gönderin."
          action={<Button variant="contained" onClick={() => setEditing('new')}>İlk aboneliği kur</Button>}
        />
      )}
      {subs.data && subs.data.length > 0 && (
        <Stack data-tour="e-rapor-abonelik-liste" spacing={1.25} component="ul" sx={{ listStyle: 'none', p: 0, m: 0 }} aria-label="E-posta abonelikleri">
          {subs.data.map((s) => (
            <Paper key={s.id} component="li" variant="outlined" sx={{ p: 1.5 }}>
              <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} justifyContent="space-between" alignItems={{ md: 'center' }}>
                <Box sx={{ minWidth: 0 }}>
                  <Stack direction="row" spacing={1} alignItems="center" useFlexGap flexWrap="wrap">
                    <Typography sx={{ fontWeight: 600 }}>{s.name}</Typography>
                    <Chip size="small" label={s.active ? 'Etkin' : 'Kapalı'} color={s.active ? 'success' : 'default'} />
                    {s.lastStatus && <Chip size="small" variant="outlined" label={`Son gönderim: ${LAST_STATUS[s.lastStatus] ?? s.lastStatus}`} color={s.lastStatus === 'SENT' ? 'default' : 'warning'} />}
                  </Stack>
                  <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>
                    {s.scheduleLabel} · {scopeLabel(s)} · {s.memberIds.length + s.emails.length} alıcı · Kuran: {s.ownerName}
                    {s.nextRunAt ? ` · Sıradaki: ${fmtDateTime(s.nextRunAt)}` : ''}
                  </Typography>
                </Box>
                <Stack direction="row" spacing={0.5} alignItems="center" useFlexGap flexWrap="wrap">
                  <Button size="small" startIcon={<VisibilityOutlinedIcon />} onClick={() => setPreviewOf(s)}>
                    Önizle
                  </Button>
                  <Button size="small" startIcon={<SendIcon />} disabled={!s.editable || test.isPending} onClick={() => sendTest(s)} aria-label={`${s.name} için şimdi gönder (deneme)`}>
                    Şimdi gönder (deneme)
                  </Button>
                  <Button size="small" startIcon={<HistoryIcon />} onClick={() => setHistoryOf(s)}>
                    Teslim kaydı
                  </Button>
                  {s.editable && (
                    <>
                      <Tooltip title="Düzenle">
                        <IconButton size="small" aria-label={`${s.name} aboneliğini düzenle`} onClick={() => setEditing(s)}>
                          <EditOutlinedIcon fontSize="small" />
                        </IconButton>
                      </Tooltip>
                      <Tooltip title="Sil">
                        <IconButton size="small" aria-label={`${s.name} aboneliğini sil`} onClick={() => setDeleting(s)}>
                          <DeleteOutlineIcon fontSize="small" />
                        </IconButton>
                      </Tooltip>
                      <Switch
                        checked={s.active}
                        disabled={toggle.isPending}
                        onChange={(e) => toggle.mutate({ id: s.id, active: e.target.checked })}
                        slotProps={{ input: { 'aria-label': `${s.name} aboneliği etkin` } }}
                      />
                    </>
                  )}
                </Stack>
              </Stack>
            </Paper>
          ))}
        </Stack>
      )}
      {editing && <SubscriptionDialog initial={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
      {previewOf && <PreviewDialog title={previewOf.name} id={previewOf.id} onClose={() => setPreviewOf(null)} />}
      {historyOf && <DeliveriesDialog sub={historyOf} onClose={() => setHistoryOf(null)} />}
      <ConfirmDialog
        open={!!deleting}
        title="Abonelik silinsin mi?"
        text={deleting ? `"${deleting.name}" aboneliği ve teslim kaydı silinecek. Yalnız durdurmak için anahtarı kapatabilirsiniz.` : ''}
        confirmLabel="Sil"
        danger
        busy={remove.isPending}
        error={remove.error}
        onClose={() => (setDeleting(null), remove.reset())}
        onConfirm={() => deleting && remove.mutate(deleting.id, { onSuccess: () => setDeleting(null) })}
      />
    </Box>
  );
}

const HOURS = Array.from({ length: 24 }, (_, h) => h);
const pad = (n: number) => String(n).padStart(2, '0');

function toDraft(s: ReportSubscription | null): SubscriptionDraft {
  return s
    ? { name: s.name, sections: s.sections, frequency: s.frequency, weekday: s.weekday, sendHour: s.sendHour, timeZone: s.timeZone, businessId: s.businessId, branchId: s.branchId, memberIds: s.memberIds, emails: s.emails, active: s.active, attachXlsx: s.attachXlsx ?? true }
    : { name: 'Günlük satış özeti', sections: ['totals', 'branches', 'products', 'payments'], frequency: 'DAILY', weekday: 1, sendHour: 8, businessId: null, branchId: null, memberIds: [], emails: [], active: true, attachXlsx: true };
}

function SubscriptionDialog({ initial, onClose }: { initial: ReportSubscription | null; onClose(): void }) {
  const access = useAccess();
  const catalog = useSubscriptionCatalog();
  const recipients = useRecipientOptions();
  const branches = useBranches();
  const businesses = useBusinesses();
  const [draft, setDraft] = useState<SubscriptionDraft>(() => toDraft(initial));
  const [emailText, setEmailText] = useState(() => draft.emails.join(', '));
  const [preview, setPreview] = useState<DigestPreview | null>(null);
  const canExternal = !!access.data && (access.data.role.isOwner || can(access.data, 'SALES_MANAGE'));
  const parsed = useMemo(() => parseEmails(emailText), [emailText]);
  const body = { ...draft, weekday: draft.frequency === 'WEEKLY' ? draft.weekday : null, emails: canExternal ? parsed.valid : [] };
  const save = useAccountMutation((a, b: typeof body) => (initial ? a.put(`/report-subscriptions/${initial.id}`, b) : a.post('/report-subscriptions', b)), [REPORT_SUBS_KEY]);
  const previewMut = useAccountMutation((a, b: typeof body) => a.post<DigestPreview>('/report-subscriptions/preview', b), []);

  const scopeValue = draft.branchId ? `br:${draft.branchId}` : draft.businessId ? `bz:${draft.businessId}` : '';
  const setScope = (v: string) => setDraft((d) => ({ ...d, businessId: v.startsWith('bz:') ? v.slice(3) : null, branchId: v.startsWith('br:') ? v.slice(3) : null }));
  const selectedMembers = (recipients.data ?? []).filter((r) => draft.memberIds.includes(r.id));
  const recipientCount = draft.memberIds.length + body.emails.length;
  const errors = [
    !draft.name.trim() && 'Abonelik adını yazın.',
    draft.sections.length === 0 && 'En az bir bölüm seçin.',
    recipientCount === 0 && 'En az bir alıcı seçin.',
    parsed.invalid.length > 0 && `Geçersiz e-posta: ${parsed.invalid.join(', ')}`,
  ].filter(Boolean) as string[];

  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth scroll="paper">
      <DialogTitle>{initial ? 'Aboneliği düzenle' : 'Yeni e-posta aboneliği'}</DialogTitle>
      <DialogContent dividers>
        <Stack spacing={2}>
          {initial && (
            <Typography variant="body2" color="text.secondary">
              Kaydeden kişi aboneliğin sahibi olur; özet onun yetkisindeki şubelerle hesaplanır. Şu anki sahibi: {initial.ownerName}.
            </Typography>
          )}
          <TextField label="Abonelik adı" required value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} slotProps={{ htmlInput: { maxLength: 80 } }} />
          <Box>
            <FormLabel component="legend" sx={{ fontSize: 14, mb: 0.5 }}>
              E-postadaki bölümler
            </FormLabel>
            <FormGroup>
              {(catalog.data?.sections ?? []).map((s) => (
                <FormControlLabel
                  key={s.key}
                  control={
                    <Checkbox
                      checked={draft.sections.includes(s.key)}
                      onChange={(e) => setDraft((d) => ({ ...d, sections: e.target.checked ? [...d.sections, s.key] : d.sections.filter((k) => k !== s.key) }))}
                    />
                  }
                  label={
                    <Box>
                      <Typography component="span">{s.label}</Typography>
                      <Typography component="span" variant="body2" color="text.secondary" sx={{ display: 'block' }}>
                        {s.description}
                      </Typography>
                    </Box>
                  }
                  sx={{ alignItems: 'flex-start', mb: 0.5, '& .MuiCheckbox-root': { pt: 0.5 } }}
                />
              ))}
            </FormGroup>
          </Box>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
            <TextField select label="Sıklık" value={draft.frequency} onChange={(e) => setDraft({ ...draft, frequency: e.target.value as SubscriptionDraft['frequency'] })} sx={{ minWidth: 140 }}>
              <MenuItem value="DAILY">Günlük (dünün özeti)</MenuItem>
              <MenuItem value="WEEKLY">Haftalık (son 7 gün)</MenuItem>
            </TextField>
            {draft.frequency === 'WEEKLY' && (
              <TextField select label="Gün" value={draft.weekday ?? 1} onChange={(e) => setDraft({ ...draft, weekday: Number(e.target.value) })} sx={{ minWidth: 140 }}>
                {(catalog.data?.weekdays ?? []).map((w) => (
                  <MenuItem key={w.value} value={w.value}>
                    {w.label}
                  </MenuItem>
                ))}
              </TextField>
            )}
            <TextField select label="Saat" value={draft.sendHour} onChange={(e) => setDraft({ ...draft, sendHour: Number(e.target.value) })} sx={{ minWidth: 110 }}>
              {HOURS.map((h) => (
                <MenuItem key={h} value={h}>
                  {pad(h)}:00
                </MenuItem>
              ))}
            </TextField>
          </Stack>
          <TextField select label="Şube kapsamı" value={scopeValue} onChange={(e) => setScope(e.target.value)} helperText="Yalnız satışlarını görebildiğiniz şubeler özetlenir.">
            <MenuItem value="">Bütün şubeler</MenuItem>
            {(businesses.data ?? []).map((bz) => [
              <MenuItem key={`bz:${bz.id}`} value={`bz:${bz.id}`}>
                {bz.name} (bütün şubeler)
              </MenuItem>,
              ...(branches.data ?? [])
                .filter((br) => br.businessId === bz.id)
                .map((br) => (
                  <MenuItem key={`br:${br.id}`} value={`br:${br.id}`} sx={{ pl: 4 }}>
                    {br.name}
                  </MenuItem>
                )),
            ])}
          </TextField>
          <Autocomplete
            multiple
            options={recipients.data ?? []}
            loading={recipients.isLoading}
            value={selectedMembers}
            onChange={(_, v) => setDraft({ ...draft, memberIds: v.map((r) => r.id) })}
            getOptionLabel={(o) => `${o.name} · ${o.email}`}
            getOptionDisabled={(o) => !o.canSeeSales}
            isOptionEqualToValue={(a, b) => a.id === b.id}
            renderOption={(props, o) => (
              <li {...props} key={o.id}>
                <Box>
                  <Typography>{o.name}</Typography>
                  <Typography variant="body2" color="text.secondary">
                    {o.email} · {o.role}
                    {!o.canSeeSales && ' · satışları göremez'}
                  </Typography>
                </Box>
              </li>
            )}
            renderInput={(p) => <TextField {...p} label="İşletme kullanıcıları" helperText="Yalnız satış raporlarını görebilen kişiler seçilebilir." />}
          />
          {canExternal ? (
            <TextField
              label="Diğer e-posta adresleri"
              value={emailText}
              onChange={(e) => setEmailText(e.target.value)}
              multiline
              minRows={2}
              placeholder="muhasebe@ornek.com, ortak@ornek.com"
              error={parsed.invalid.length > 0}
              helperText={parsed.invalid.length ? `Geçersiz: ${parsed.invalid.join(', ')}` : 'Virgülle ayırın. Hesap dışı kişilere satış özeti gider; dikkatli ekleyin.'}
            />
          ) : (
            <Typography variant="body2" color="text.secondary">
              Hesap dışı e-posta adresi eklemek için hesap sahibi ya da satış yönetim izni gerekir.
            </Typography>
          )}
          <FormControlLabel control={<Switch checked={draft.active} onChange={(e) => setDraft({ ...draft, active: e.target.checked })} />} label="Etkin" />
          <FormControlLabel
            control={<Switch checked={draft.attachXlsx !== false} onChange={(e) => setDraft({ ...draft, attachXlsx: e.target.checked })} />}
            label="Özeti Excel (XLSX) eki olarak da gönder"
          />
          {errors.length > 0 && <Alert severity="info">{errors.join(' ')}</Alert>}
          <ErrorAlert error={save.error} onRetry={() => save.reset()} />
          <ErrorAlert error={previewMut.error} onRetry={() => previewMut.reset()} />
          {preview && <PreviewBody preview={preview} />}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ flexWrap: 'wrap', gap: 1 }}>
        <Button onClick={onClose}>Vazgeç</Button>
        <Button startIcon={<VisibilityOutlinedIcon />} disabled={errors.length > 0 || previewMut.isPending} onClick={() => previewMut.mutate(body, { onSuccess: (p) => setPreview(p) })}>
          {previewMut.isPending ? 'Hazırlanıyor' : 'Önizle'}
        </Button>
        <Button variant="contained" disabled={errors.length > 0 || save.isPending} onClick={() => save.mutate(body, { onSuccess: onClose })}>
          {save.isPending ? 'Kaydediliyor' : 'Kaydet'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function PreviewBody({ preview }: { preview: DigestPreview }) {
  const [mode, setMode] = useState<'html' | 'text'>('html');
  const list = Array.isArray(preview.recipients) ? preview.recipients : null;
  return (
    <Box>
      <Typography variant="body2" color="text.secondary">
        Konu
      </Typography>
      <Typography sx={{ fontWeight: 600, mb: 1, overflowWrap: 'anywhere' }}>{preview.subject}</Typography>
      {preview.attachment && (
        <Typography variant="body2" color="text.secondary" sx={{ mb: 0.5 }}>
          Ek: {preview.attachment.filename} ({Math.max(1, Math.round(preview.attachment.bytes / 1024))} KB)
        </Typography>
      )}
      {preview.chart && (
        <Box sx={{ mb: 1 }}>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 0.5 }}>
            Ek: {preview.chart.filename} ({Math.max(1, Math.round(preview.chart.bytes / 1024))} KB)
          </Typography>
          <Box component="img" src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(preview.chart.svg)}`} alt="E-postaya eklenen satış grafiği"
            sx={{ display: 'block', width: '100%', maxWidth: 720, height: 'auto', border: 1, borderColor: 'divider', borderRadius: 1 }} />
        </Box>
      )}
      {preview.sendAt && (
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
          Gönderim: {fmtDateTime(preview.sendAt)}
        </Typography>
      )}
      {list && (
        <Box sx={{ mb: 1 }}>
          <Typography variant="body2" color="text.secondary">
            Alıcılar
          </Typography>
          <Stack direction="row" spacing={0.5} useFlexGap flexWrap="wrap">
            {list.map((r) => (
              <Tooltip key={r.email} title={r.skip ?? ''}>
                <Chip size="small" label={r.name ? `${r.name} · ${r.email}` : r.email} color={r.skip ? 'warning' : 'default'} variant={r.skip ? 'filled' : 'outlined'} />
              </Tooltip>
            ))}
          </Stack>
          {list.some((r) => r.skip) && (
            <Typography variant="body2" color="warning.main" sx={{ mt: 0.5 }}>
              Sarı işaretli alıcılara gönderilmeyecek: {list.filter((r) => r.skip).map((r) => `${r.name ?? r.email} (${r.skip})`).join('; ')}
            </Typography>
          )}
        </Box>
      )}
      <Tabs value={mode} onChange={(_, v: 'html' | 'text') => setMode(v)} sx={{ minHeight: 36, mb: 1 }}>
        <Tab value="html" label="Görünüm" sx={{ minHeight: 36 }} />
        <Tab value="text" label="Düz metin" sx={{ minHeight: 36 }} />
      </Tabs>
      {mode === 'html' ? (
        <Box component="iframe" title="E-posta önizlemesi" sandbox="" srcDoc={preview.html} sx={{ width: '100%', height: 420, border: 1, borderColor: 'divider', borderRadius: 1, bgcolor: PAPER_COLORS.paper }} />
      ) : (
        <Box component="pre" sx={{ whiteSpace: 'pre-wrap', fontFamily: 'inherit', fontSize: 14, m: 0, p: 1.5, border: 1, borderColor: 'divider', borderRadius: 1, maxHeight: 420, overflow: 'auto' }}>
          {preview.text}
        </Box>
      )}
    </Box>
  );
}

function PreviewDialog({ title, id, onClose }: { title: string; id: string; onClose(): void }) {
  const preview = useSubscriptionPreview(id);
  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth scroll="paper">
      <DialogTitle>Önizleme: {title}</DialogTitle>
      <DialogContent dividers>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
          Bir sonraki gönderimde gidecek e-posta. Önizleme hiçbir şey göndermez.
        </Typography>
        {preview.isLoading && <Loading label="Önizleme hazırlanıyor" />}
        {preview.error ? <Alert severity="error">{errorText(preview.error)}</Alert> : null}
        {preview.data && <PreviewBody preview={preview.data} />}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Kapat</Button>
      </DialogActions>
    </Dialog>
  );
}

function DeliveriesDialog({ sub, onClose }: { sub: ReportSubscription; onClose(): void }) {
  const list = useDeliveries(sub.id);
  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth scroll="paper">
      <DialogTitle>Teslim kaydı: {sub.name}</DialogTitle>
      <DialogContent dividers>
        <ErrorAlert error={list.error} />
        {list.isLoading && <Loading label="Teslim kaydı yükleniyor" />}
        {list.data && list.data.length === 0 && <EmptyState title="Henüz gönderim yok" text={'İlk gönderimden sonra her alıcı için bir satır görünür. "Şimdi gönder (deneme)" ile hemen deneyebilirsiniz.'} />}
        {list.data && list.data.length > 0 && (
          <Stack spacing={0.75} component="ul" sx={{ listStyle: 'none', p: 0, m: 0 }} aria-label="Teslim kaydı">
            {list.data.map((d) => (
              <Paper key={d.id} component="li" variant="outlined" sx={{ p: 1, display: 'flex', flexWrap: 'wrap', gap: 1, alignItems: 'center' }}>
                <Typography variant="body2" sx={{ minWidth: 130 }}>
                  {fmtDateTime(d.createdAt)}
                </Typography>
                <Typography variant="body2" sx={{ flex: '1 1 200px', overflowWrap: 'anywhere' }}>
                  {d.recipient}
                </Typography>
                {d.isTest && <Chip size="small" variant="outlined" label="Deneme" />}
                <Chip size="small" label={DELIVERY_STATUS[d.status].label} color={DELIVERY_STATUS[d.status].color} />
                {d.periodFrom && (
                  <Typography variant="body2" color="text.secondary">
                    {d.periodFrom === d.periodTo ? fmtDate(d.periodFrom) : `${fmtDate(d.periodFrom)} – ${fmtDate(d.periodTo!)}`}
                  </Typography>
                )}
                {d.error && (
                  <Typography variant="body2" color={d.status === 'FAILED' ? 'error' : 'warning.main'} sx={{ flexBasis: '100%' }}>
                    {d.error}
                  </Typography>
                )}
              </Paper>
            ))}
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Kapat</Button>
      </DialogActions>
    </Dialog>
  );
}
