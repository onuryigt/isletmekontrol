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
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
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
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link as RouterLink, useSearchParams } from 'react-router-dom';

import { ConfirmDialog, EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { saveBlob } from '../../../lib/download';
import { ApiError } from '../../../api/client';
import { fmtDate, fmtDateTime } from '../../../lib/format';
import { useAccountMutation, useBranches, useBusinesses } from '../../../lib/queries';
import {
  DELIVERY_STATUS,
  FILE_STATUS,
  FORMAT_LABEL,
  fmtBytes,
  LAST_STATUS,
  REPORT_FILES_KEY,
  REPORT_SUBS_KEY,
  reportFileRef,
  type ReportFile,
  type ReportSubscription,
  scheduleText,
  useDeliveries,
  useNotifiedFile,
  useReportFileCatalog,
  useReportFiles,
  useSubscriptionCatalog,
  useSubscriptionPreview,
  useSubscriptions,
} from '../../../lib/reportDelivery';
import { reportText } from '../../../lib/reportTexts';
import { reportQs, REPORTS_PATH, withColumns } from '../../../lib/salesReports';
import { useSession } from '../../../lib/session';
import { OpeningReturn, useOpeningOrigin } from '../OpeningReturn';
import { currentLocale, t as translate, tx } from '../../../i18n';
import { DeliveryFiles, periodRange } from './DeliveryFiles';
import { PreviewBody, SubscriptionDialog } from './SubscriptionDialog';

const TABS = [
  { key: 'dosyalar', label: tx('Rapor dosyaları') },
  { key: 'abonelikler', label: tx('E-posta abonelikleri') },
] as const;

export function ReportDeliveryPage() {
  const { accountId, user, view, loading } = useSession();
  if (loading) return <Loading />;
  return <AccountReports key={JSON.stringify([accountId, user?.id, !!view])} />;
}

function AccountReports() {
  const [params, setParams] = useSearchParams();
  const origin = useOpeningOrigin();
  const tab = params.get('sekme') === 'abonelikler' ? 'abonelikler' : 'dosyalar';
  const file = params.get('dosya');
  const downloads = useFileDownloads();
  return (
    <Box>
      <OpeningReturn origin={origin} />
      <PageHeader title={translate('Rapor dosyaları ve abonelikler')} subtitle={translate('Büyük raporları arka planda hazırlayın, özetleri e-postayla düzenli alın.')} />
      <Tabs
        data-tour="e-rapor-dosya-sekme"
        value={tab}
        onChange={(_, v: string) => setParams(v === 'dosyalar' ? {} : { sekme: v }, { replace: true, state: origin })}
        variant="scrollable"
        allowScrollButtonsMobile
        sx={{ mb: 2, borderBottom: 1, borderColor: 'divider' }}
      >
        {TABS.map((t) => (
          <Tab key={t.key} value={t.key} label={translate(t.label)} />
        ))}
      </Tabs>
      {tab === 'dosyalar' ? <FilesTab key={file ?? ''} file={file} downloads={downloads} /> : <SubscriptionsTab />}
    </Box>
  );
}

// ---------------------------------------------------------------------------
// Rapor dosyaları
// ---------------------------------------------------------------------------

// Sekme değişince istek ve erişim kararı korunsun. Hesap, kişi veya
// destek oturumu değiştiğinde üst bileşen yenilenir ve eski dosya kaydedilmez.
function useFileDownloads() {
  const { api } = useSession();
  const inFlight = useRef(false);
  const focusDenied = useRef<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [dlError, setDlError] = useState<{ file: ReportFile; error: unknown } | null>(null);
  const [revoked, setRevoked] = useState<Set<string>>(() => new Set());
  const active = useRef(false);
  useLayoutEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  async function download(f: ReportFile) {
    if (inFlight.current || revoked.has(f.id)) return;
    inFlight.current = true;
    setDlError(null);
    setBusy(f.id);
    try {
      const out = await api.download(`/report-files/${f.id}/download`, f.fileName ?? `${f.slug}.${f.format}`);
      if (active.current) saveBlob(out.blob, out.filename);
    } catch (e) {
      if (!active.current) return;
      if (e instanceof ApiError && e.status === 403 && e.code === 'REPORT_ACCESS_CHANGED') {
        focusDenied.current = f.id;
        setRevoked(previous => new Set(previous).add(f.id));
      } else setDlError({ file: f, error: e });
    } finally {
      inFlight.current = false;
      if (active.current) setBusy(null);
    }
  }

  return { busy, dlError, revoked, download, focusDenied };
}

// Geciken yanıt, bu sırada seçilen süzgecin veya başka bir satırın
// odağını almamalı. İndirme düğmesi kalkmışsa yerine gelen bağlantıya geç.
function focusReportTarget(target: HTMLElement | null, fileId?: string) {
  if (!target) return;
  const active = document.activeElement;
  const fromBell = fileId && active instanceof HTMLElement && active.dataset.reportTarget === fileId;
  if (fromBell || active === document.body || active === target.closest('li')) target.focus();
}

function FilesTab({ file, downloads }: { file: string | null; downloads: ReturnType<typeof useFileDownloads> }) {
  const { busy, dlError, revoked, download, focusDenied } = downloads;
  const [slug, setSlug] = useState('');
  const [status, setStatus] = useState('');
  const [format, setFormat] = useState('');
  const files = useReportFiles({ slug, status, format });
  const catalog = useReportFileCatalog();
  const [deleting, setDeleting] = useState<ReportFile | null>(null);
  const remove = useAccountMutation((a, id: string) => a.delete(`/report-files/${id}`), [REPORT_FILES_KEY]);
  const filtered = !!(slug || status || format);

  const data = files.data;
  const listed = data?.items.find(f => f.id === file);
  const valid = !!file && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(file);
  const lookup = useNotifiedFile(valid && !filtered && !listed && files.isSuccess ? file : null);
  const selected = listed ?? (lookup.isSuccess && lookup.data.id === file ? lookup.data : undefined);
  const rows = selected ? [selected, ...(data?.items ?? []).filter(f => f.id !== selected.id)] : data?.items ?? [];
  const targetRef = useRef<HTMLLIElement>(null);
  const selectedId = selected?.id;
  const focused = useRef(false);
  const deniedLink = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    if (!focused.current && selectedId && targetRef.current) {
      focusReportTarget(targetRef.current, selectedId);
      focused.current = true;
    }
  }, [selectedId]);
  useEffect(() => {
    if (focusDenied.current) {
      focusReportTarget(deniedLink.current);
      focusDenied.current = null;
    }
  }, [revoked, focusDenied]);
  return (
    <Box>
      <Stack data-tour="e-rapor-dosya-suzgec" direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ mb: 2 }} useFlexGap flexWrap="wrap">
        <TextField select size="small" label={translate('Rapor türü')} value={slug} onChange={(e) => setSlug(e.target.value)} sx={{ minWidth: 220 }}>
          <MenuItem value="">{translate('Bütün raporlar')}</MenuItem>
          {(catalog.data ?? []).map((c) => (
            <MenuItem key={c.slug} value={c.slug}>
              {c.title}
            </MenuItem>
          ))}
        </TextField>
        <TextField select size="small" label={translate('Durum')} value={status} onChange={(e) => setStatus(e.target.value)} sx={{ minWidth: 160 }}>
          <MenuItem value="">{translate('Hepsi')}</MenuItem>
          {Object.entries(FILE_STATUS).map(([k, v]) => (
            <MenuItem key={k} value={k}>
              {v.label}
            </MenuItem>
          ))}
        </TextField>
        <TextField select size="small" label={translate('Biçim')} value={format} onChange={(e) => setFormat(e.target.value)} sx={{ minWidth: 120 }}>
          <MenuItem value="">{translate('Hepsi')}</MenuItem>
          <MenuItem value="xlsx">{translate('Excel')}</MenuItem>
          <MenuItem value="csv">{translate('CSV')}</MenuItem>
          {catalog.data?.some((c) => c.exportFormats?.includes('pdf')) && <MenuItem value="pdf">{translate('PDF')}</MenuItem>}
        </TextField>
        {filtered && (
          <Button onClick={() => (setSlug(''), setStatus(''), setFormat(''))} sx={{ alignSelf: { sm: 'center' } }}>
            {translate('Süzgeçleri temizle')}
          </Button>
        )}
      </Stack>
      {data && (
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
          {translate('Hazır dosyalar {gun} gün saklanır, sonra kendiliğinden silinir. Toplam boyut: {boyut}.', { gun: data.ttlDays, boyut: fmtBytes(data.totalBytes) })}
        </Typography>
      )}
      <ErrorAlert error={files.error} />
      {file !== null && !filtered && !selected && !files.isError && !files.isPending && (
        !valid || lookup.isSuccess || (lookup.error instanceof ApiError && [403, 404].includes(lookup.error.status))
          ? <Alert severity="info" sx={{ mb: 2 }}>{translate('Bu hesaptan bildirimdeki dosyaya erişilemiyor.')}</Alert>
          : lookup.isError ? <ErrorAlert error={lookup.error} onRetry={() => void lookup.refetch()} />
          : <Loading label={translate('Dosyalar yükleniyor')} />
      )}
      {files.isLoading && <Loading label={translate('Dosyalar yükleniyor')} />}
      {data && rows.length === 0 && (file === null || filtered) && (
        <EmptyState
          title={filtered ? translate('Süzgece uyan dosya yok') : translate('Henüz hazırlanan dosya yok')}
          text={filtered ? translate('Süzgeçleri değiştirin ya da temizleyin.') : translate('Bir satış raporunu açıp "Arka planda hazırla"ya basın; dosya hazır olunca burada indirilir.')}
          action={!filtered && <Button component={RouterLink} to={REPORTS_PATH} variant="contained">{translate('Satış raporlarına git')}</Button>}
        />
      )}
      {rows.length > 0 && (
        <Stack data-tour="e-rapor-dosya-liste" spacing={1} component="ul" sx={{ listStyle: 'none', p: 0, m: 0 }} aria-label={translate('Rapor dosyaları')}>
          {rows.map(f => {
            const denied = revoked.has(f.id);
            const report = denied && catalog.data?.find(c => c.slug === f.slug && /^[a-z0-9-]+$/.test(c.slug));
            const filters = report ? withColumns(reportQs(f.params ?? {}), f.params?.columns ?? null) : '';
            return (
              <Paper key={f.id} component="li" variant="outlined"
                ref={f.id === file ? targetRef : undefined} tabIndex={f.id === file ? -1 : undefined}
                aria-current={f.id === file ? 'true' : undefined}
                sx={{ p: 1.5, display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 1.5,
                  ...(f.id === file ? { borderColor: 'primary.main', bgcolor: 'action.selected', scrollMarginTop: 96 } : {}) }}>
                <Box sx={{ flex: '1 1 260px', minWidth: 0 }}>
                  {f.id === file && <Typography color="text.secondary" variant="caption">{translate('Bildirimdeki dosya')}</Typography>}
                  <Stack direction="row" spacing={1} alignItems="center" useFlexGap flexWrap="wrap">
                    <Typography sx={{ fontWeight: 600 }}>{f.title}</Typography>
                    <Chip size="small" label={translate(FORMAT_LABEL[f.format])} variant="outlined" />
                    {!denied && <Chip size="small" label={translate(FILE_STATUS[f.status].label)} color={FILE_STATUS[f.status].color} />}
                  </Stack>
                  <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>
                    {[periodText(f.params), fmtDateTime(f.createdAt), f.createdByName, f.status === 'READY' ? `${fmtBytes(f.sizeBytes)}${f.rowCount !== null ? ' · ' + translate('{n} satır', { n: f.rowCount.toLocaleString(currentLocale()) }) : ''}` : null]
                      .filter(Boolean)
                      .join(' · ')}
                  </Typography>
                  {denied && (
                    <Alert severity="warning" sx={{ mt: 1 }}>
                      {translate('Bu dosya artık erişiminiz olmayan bilgiler içeriyor. Raporu yeniden hazırlayın.')}
                    </Alert>
                  )}
                  {dlError?.file.id === f.id && <ErrorAlert error={dlError.error} onRetry={() => void download(f)} />}
                  {f.status === 'FAILED' && f.error && (
                    <Typography variant="body2" color="error" sx={{ mt: 0.5 }}>
                      {f.error}
                    </Typography>
                  )}
                  {f.status === 'FAILED' && (
                    <Typography variant="caption" color="text.secondary" component="p" sx={{ m: 0 }}>
                      {translate('Referans kodu: {kod}', { kod: reportFileRef(f.id) })}
                    </Typography>
                  )}
                </Box>
                <Stack direction="row" spacing={1} alignItems="center">
                  {denied ? (
                    <Button component={RouterLink} ref={focusDenied.current === f.id ? deniedLink : undefined}
                      to={report ? `${REPORTS_PATH}/${report.slug}${filters ? '?' + filters : ''}` : REPORTS_PATH}>
                      {report ? translate('Raporu aç') : translate('Satış raporlarına git')}
                    </Button>
                  ) : <Button
                    size="small"
                    variant="outlined"
                    startIcon={<DownloadIcon />}
                    disabled={f.status !== 'READY' || busy !== null}
                    onClick={() => void download(f)}
                    aria-label={translate('{title} dosyasını indir', { title: f.title })}
                  >
                    {busy === f.id ? translate('İniyor') : translate('İndir')}
                  </Button>}
                  <Tooltip title={translate('Sil')}>
                    <IconButton aria-label={translate('{title} dosyasını sil', { title: f.title })} onClick={() => setDeleting(f)} size="small">
                      <DeleteOutlineIcon fontSize="small" />
                    </IconButton>
                  </Tooltip>
                </Stack>
              </Paper>
            );
          })}
        </Stack>
      )}
      <ConfirmDialog
        open={!!deleting}
        title={translate('Dosya silinsin mi?')}
        text={deleting ? translate('"{title}" dosyası silinecek. Gerekirse rapordan yeniden hazırlayabilirsiniz.', { title: deleting.title }) : ''}
        confirmLabel={translate('Sil')}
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

export function SubscriptionsTab() {
  const source = useOpeningOrigin()?.opening;
  const subs = useSubscriptions();
  const catalog = useSubscriptionCatalog();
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

  const scopeError = source ? branches.error ?? businesses.error : null;
  const scopeAlert = scopeError && <ErrorAlert error={scopeError} onRetry={() => {
    if (branches.error && !branches.isFetching) void branches.refetch();
    if (businesses.error && !businesses.isFetching) void businesses.refetch();
  }} />;
  if (source) {
    if (branches.isPending || businesses.isPending) return <Loading />;
    // Arka plan sorgusu başarısız olsa da doğrulanmış kapsamın açık taslağını koru.
    if (scopeAlert && (!editing || !branches.data || !businesses.data)) return scopeAlert;
    if (!businesses.data?.some(b => b.id === source.businessId) ||
        !branches.data?.some(b => b.id === source.branchId && b.businessId === source.businessId && !b.archivedAt)) {
      return <Alert severity="warning">{translate('Şube bilgileri doğrulanamadı. Bağlantıyı ve yetkinizi kontrol edin.')}</Alert>;
    }
  }
  const scopeLabel = (s: ReportSubscription) => {
    if (s.branchId) return branches.data?.find((b) => b.id === s.branchId)?.name ?? translate('Şube');
    if (s.businessId) return translate('{isletme} (bütün şubeler)', { isletme: businesses.data?.find((b) => b.id === s.businessId)?.name ?? translate('İşletme') });
    return translate('Bütün şubeler');
  };

  function sendTest(s: ReportSubscription) {
    setNotice(null);
    test.mutate(s.id, {
      onSuccess: (r) => {
        const sent = r.results.filter((x) => x.status === 'SENT').length;
        // Alıcı başına neden: atlanan ya da gönderilemeyen her alıcı adıyla ve nedeniyle yazılır.
        const reasons = r.results
          .filter((x) => x.status !== 'SENT')
          .map((x) => `${x.recipient}: ${x.status === 'SKIPPED' ? translate('atlandı') : translate('gönderilemedi')}${x.error ? ` (${x.error})` : ''}`);
        setNotice(
          sent === r.results.length
            ? { severity: 'success', text: translate('Deneme e-postası {sent} alıcıya gönderildi.', { sent }) }
            : { severity: 'warning', text: translate('Deneme e-postası {length} alıcıdan {sent} kişiye gitti. {join}.', { length: r.results.length, sent, join: reasons.join('; ') }) },
        );
      },
    });
  }

  return (
    <Box>
      <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ sm: 'center' }} spacing={1.5} sx={{ mb: 2 }}>
        <Typography color="text.secondary" sx={{ maxWidth: 640 }}>
          {translate('Seçtiğiniz saatte satış özeti e-postayla gider. Özet, aboneliği kaydeden kişinin yetkisindeki şubelerle sınırlıdır.')}
        </Typography>
        <Button data-tour="e-rapor-abonelik-yeni" variant="contained" startIcon={<AddIcon />} onClick={() => setEditing('new')}>
          {translate('Yeni abonelik')}
        </Button>
      </Stack>
      {notice && (
        <Alert severity={notice.severity} sx={{ mb: 2 }} onClose={() => setNotice(null)}>
          {notice.text}
        </Alert>
      )}
      {catalog.data?.mailEnabled === false && <Alert severity="info" sx={{ mb: 2 }}>{translate('E-posta gönderimi kapalı. Rapor yine hazırlanır, dosyaları panelden indirilir.')}</Alert>}
      <ErrorAlert error={test.error} onRetry={() => test.reset()} />
      <ErrorAlert error={toggle.error} onRetry={() => toggle.reset()} />
      <ErrorAlert error={subs.error} />
      {subs.isLoading && <Loading label={translate('Abonelikler yükleniyor')} />}
      {subs.data && subs.data.length === 0 && (
        <EmptyState
          icon={<MailOutlineIcon />}
          title={translate('Henüz rapor aboneliği yok')}
          text={translate('Günlük ya da haftalık satış özetini kendinize, yöneticilerinize ya da muhasebecinize e-postayla gönderin.')}
          action={<Button variant="contained" onClick={() => setEditing('new')}>{translate('İlk aboneliği kur')}</Button>}
        />
      )}
      {subs.data && subs.data.length > 0 && (
        <Stack data-tour="e-rapor-abonelik-liste" spacing={1.25} component="ul" sx={{ listStyle: 'none', p: 0, m: 0 }} aria-label={translate('E-posta abonelikleri')}>
          {subs.data.map((s) => (
            <Paper key={s.id} component="li" variant="outlined" sx={{ p: 1.5 }}>
              <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} justifyContent="space-between" alignItems={{ md: 'center' }}>
                <Box sx={{ minWidth: 0 }}>
                  <Stack direction="row" spacing={1} alignItems="center" useFlexGap flexWrap="wrap">
                    <Typography sx={{ fontWeight: 600 }}>{s.name}</Typography>
                    <Chip size="small" label={s.active ? translate('Etkin') : translate('Kapalı|anahtar')} color={s.active ? 'success' : 'default'} />
                    {s.lastStatus && <Chip size="small" variant="outlined" label={translate('Son gönderim: {durum}', { durum: LAST_STATUS[s.lastStatus] ? translate(LAST_STATUS[s.lastStatus]) : s.lastStatus })} color={s.lastStatus === 'SENT' ? 'default' : 'warning'} />}
                  </Stack>
                  <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>
                    {s.report ? `${translate('Rapor: {ad}', { ad: reportText(s.report.title) })} (${translate(FORMAT_LABEL[s.report.format])}) · ` : ''}{scheduleText(s)} · {scopeLabel(s)} · {translate('{n} alıcı · Kuran: {kisi}', { n: s.memberIds.length + s.emails.length, kisi: s.ownerName })}
                    {s.nextRunAt ? ' · ' + translate('Sıradaki: {fmtDateTime}', { fmtDateTime: fmtDateTime(s.nextRunAt) }) : ''}
                  </Typography>
                </Box>
                <Stack direction="row" spacing={0.5} alignItems="center" useFlexGap flexWrap="wrap">
                  <Button size="small" startIcon={<VisibilityOutlinedIcon />} onClick={() => setPreviewOf(s)}>
                    {translate('Önizle')}
                  </Button>
                  <Button size="small" startIcon={<SendIcon />} disabled={!s.editable || test.isPending} onClick={() => sendTest(s)} aria-label={translate('{name} için şimdi gönder (deneme)', { name: s.name })}>
                    {translate('Şimdi gönder (deneme)')}
                  </Button>
                  <Button size="small" startIcon={<HistoryIcon />} onClick={() => setHistoryOf(s)}>
                    {translate('Teslim kaydı')}
                  </Button>
                  {s.editable && (
                    <>
                      <Tooltip title={translate('Düzenle')}>
                        <IconButton size="small" aria-label={translate('{name} aboneliğini düzenle', { name: s.name })} onClick={() => setEditing(s)}>
                          <EditOutlinedIcon fontSize="small" />
                        </IconButton>
                      </Tooltip>
                      <Tooltip title={translate('Sil')}>
                        <IconButton size="small" aria-label={translate('{name} aboneliğini sil', { name: s.name })} onClick={() => setDeleting(s)}>
                          <DeleteOutlineIcon fontSize="small" />
                        </IconButton>
                      </Tooltip>
                      <Switch
                        checked={s.active}
                        disabled={toggle.isPending}
                        onChange={(e) => toggle.mutate({ id: s.id, active: e.target.checked })}
                        slotProps={{ input: { 'aria-label': translate('{name} aboneliği etkin', { name: s.name }) } }}
                      />
                    </>
                  )}
                </Stack>
              </Stack>
            </Paper>
          ))}
        </Stack>
      )}
      {editing && <SubscriptionDialog key={source?.branchId} initial={editing === 'new' ? null : editing}
        preset={source ? { branchId: source.branchId } : undefined} onClose={() => setEditing(null)} />}
      {previewOf && <PreviewDialog title={previewOf.name} id={previewOf.id} onClose={() => setPreviewOf(null)} />}
      {historyOf && <DeliveriesDialog sub={historyOf} onClose={() => setHistoryOf(null)} />}
      <ConfirmDialog
        open={!!deleting}
        title={translate('Abonelik silinsin mi?')}
        text={deleting ? translate('"{name}" aboneliği ve teslim kaydı silinecek. Yalnız durdurmak için anahtarı kapatabilirsiniz.', { name: deleting.name }) : ''}
        confirmLabel={translate('Sil')}
        danger
        busy={remove.isPending}
        error={remove.error}
        onClose={() => (setDeleting(null), remove.reset())}
        onConfirm={() => deleting && remove.mutate(deleting.id, { onSuccess: () => setDeleting(null) })}
      />
    </Box>
  );
}

function PreviewDialog({ title, id, onClose }: { title: string; id: string; onClose(): void }) {
  const preview = useSubscriptionPreview(id);
  const catalog = useSubscriptionCatalog();
  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth scroll="paper">
      <DialogTitle>{translate('Önizleme:')}{' '}{title}</DialogTitle>
      <DialogContent dividers>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
          {translate('Bir sonraki gönderimde gidecek e-posta. Önizleme hiçbir şey göndermez.')}
        </Typography>
        {preview.isLoading && <Loading label={translate('Önizleme hazırlanıyor')} />}
        <ErrorAlert error={preview.error} />
        {!preview.error && preview.data && <PreviewBody preview={preview.data} sections={catalog.data?.sections} />}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{translate('Kapat')}</Button>
      </DialogActions>
    </Dialog>
  );
}

function DeliveriesDialog({ sub, onClose }: { sub: ReportSubscription; onClose(): void }) {
  const list = useDeliveries(sub.id);
  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth scroll="paper">
      <DialogTitle>{translate('Teslim kaydı:')}{' '}{sub.name}</DialogTitle>
      <DialogContent dividers>
        <ErrorAlert error={list.error} />
        {list.isLoading && <Loading label={translate('Teslim kaydı yükleniyor')} />}
        {list.data && list.data.length === 0 && <EmptyState title={translate('Henüz gönderim yok')} text={translate('İlk gönderimden sonra her alıcı için bir satır görünür. "Şimdi gönder (deneme)" ile hemen deneyebilirsiniz.')} />}
        {list.data && list.data.length > 0 && (
          <Stack spacing={0.75} component="ul" sx={{ listStyle: 'none', p: 0, m: 0 }} aria-label={translate('Teslim kaydı')}>
            {list.data.map((d) => (
              <Paper key={d.id} component="li" variant="outlined" sx={{ p: 1, display: 'flex', flexWrap: 'wrap', gap: 1, alignItems: 'center' }}>
                <Typography variant="body2" sx={{ minWidth: 130 }}>
                  {fmtDateTime(d.createdAt)}
                </Typography>
                <Typography variant="body2" sx={{ flex: '1 1 200px', overflowWrap: 'anywhere' }}>
                  {d.recipient === '-' ? translate('Bütün alıcılar') : d.recipient}
                </Typography>
                {d.isTest && <Chip size="small" variant="outlined" label={translate('Deneme')} />}
                <Chip size="small" label={d.uncertain ? translate('Sonucu bilinmiyor') : translate(DELIVERY_STATUS[d.status].label)} color={d.uncertain ? 'warning' : DELIVERY_STATUS[d.status].color} />
                {d.periodFrom && (
                  <Typography variant="body2" color="text.secondary">
                    {periodRange(d.periodFrom, d.periodTo)}
                  </Typography>
                )}
                {d.error && (
                  <Typography variant="body2" color={d.status === 'FAILED' && !d.uncertain ? 'error' : 'warning.main'} sx={{ flexBasis: '100%' }}>
                    {d.error}
                  </Typography>
                )}
                <DeliveryFiles files={d.files ?? []} />
              </Paper>
            ))}
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{translate('Kapat')}</Button>
      </DialogActions>
    </Dialog>
  );
}
