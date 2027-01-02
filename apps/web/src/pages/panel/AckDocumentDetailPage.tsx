/**
 * Belge onayı ayrıntısı (45. aşama): ilerleme, kişi kişi onay durumu,
 * içerik ve sürümler, sorular ve itirazlar; yayınlama, hatırlatma, arşiv.
 */
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import DownloadIcon from '@mui/icons-material/FileDownloadOutlined';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import PrintIcon from '@mui/icons-material/PrintOutlined';
import {
  Alert,
  Box,
  Button,
  Card,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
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
  Tabs,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link as RouterLink, useNavigate, useParams } from 'react-router-dom';

import { ApiError } from '../../api/client';
import type { AckDocumentDetail, AckPersonState, AckRecordRow, AckResponseView, AckVersionContent } from '../../api/types';
import { AckBody } from '../../components/AckBody';
import { ConfirmDialog, EmptyState, ErrorAlert, Loading } from '../../components/common';
import { Meter, SectionCard, StatTile, StatusBadge } from '../../components/ui';
import { dsOf, useDs } from '../../design/ds';
import { ACK_PANEL_PATH, ACK_STATE, fmtBytes, fmtWait, shortHash } from '../../lib/ackDocuments';
import { saveBlob } from '../../lib/download';
import { fmtDate, fmtDateTime } from '../../lib/format';
import { ACK_INVALIDATE, useAccountMutation, useAckDocument, useAckRecords } from '../../lib/queries';
import { useSession } from '../../lib/session';
import { useDebounced } from '../../lib/useDebounced';
import { AckDocumentEditor } from './AckDocumentEditor';
import { DocStatus } from './AckDocumentsPage';
import { t as translate } from '../../i18n';

type TabKey = 'people' | 'content' | 'versions' | 'responses';
type Action = 'publish' | 'remind' | 'archive' | 'restore' | 'delete' | 'discard' | null;

export function AckDocumentDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const q = useAckDocument(id);
  const doc = q.data;
  const [tab, setTab] = useState<TabKey | null>(null);
  const [editing, setEditing] = useState(false);
  const [action, setAction] = useState<Action>(null);
  const [notice, setNotice] = useState<string | null>(null);

  if (q.isPending) return <Loading />;
  if (!doc) {
    return (
      <>
        <ErrorAlert error={q.error} />
        <Button component={RouterLink} to={ACK_PANEL_PATH} startIcon={<ArrowBackIcon />}>
          {translate('Belge onayları')}
        </Button>
      </>
    );
  }

  const showPeople = doc.status !== 'DRAFT' && doc.canViewRecords;
  const active: TabKey = tab ?? (showPeople ? 'people' : 'content');
  const p = doc.progress;

  return (
    <>
      <Button component={RouterLink} to={ACK_PANEL_PATH} startIcon={<ArrowBackIcon />} size="small" color="inherit" sx={{ mb: 1, color: 'text.secondary' }}>
        {translate('Belge onayları')}
      </Button>
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} justifyContent="space-between" alignItems={{ md: 'flex-start' }} sx={{ mb: 2.5 }}>
        <Box sx={{ minWidth: 0 }}>
          <Typography variant="h5" component="h1" sx={{ overflowWrap: 'anywhere' }}>
            {doc.title}
          </Typography>
          <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mt: 0.75 }}>
            <DocStatus doc={doc} />
            <Typography color="text.secondary">
              {[doc.type?.name ?? translate('Tür seçilmedi'), doc.currentVersion ? translate('Sürüm {number}', { number: doc.currentVersion.number }) : null, translate('Hazırlayan: {createdByName}', { createdByName: doc.createdByName })].filter(Boolean).join(' · ')}
            </Typography>
          </Stack>
        </Box>
        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ flexShrink: 0 }}>
          {doc.canManage && doc.status === 'DRAFT' && (
            <Button color="inherit" onClick={() => setAction('delete')}>
              {translate('Taslağı sil')}
            </Button>
          )}
          {doc.canManage && doc.status === 'PUBLISHED' && (
            <Button color="inherit" onClick={() => setAction('archive')}>
              {translate('Arşivle')}
            </Button>
          )}
          {doc.canManage && doc.status === 'ARCHIVED' && (
            <Button variant="outlined" onClick={() => setAction('restore')}>
              {translate('Arşivden çıkar')}
            </Button>
          )}
          {doc.status === 'PUBLISHED' && doc.requiresConfirmation && (doc.canManage || doc.canRemind) && (
            <Tooltip
              title={
                doc.reminderWaitMinutes > 0
                  ? translate('Son hatırlatmanın üzerinden 6 saat geçmeli. Kalan: {fmtWait}.', { fmtWait: fmtWait(doc.reminderWaitMinutes) })
                  : doc.remindable === 0
                    ? translate('Hatırlatılacak kimse yok.')
                    : ''
              }
            >
              <span>
                <Button variant="outlined" onClick={() => setAction('remind')} disabled={!doc.canRemind || doc.reminderWaitMinutes > 0}>
                  {translate('Hatırlat')}{doc.remindable ? ` (${doc.remindable})` : ''}
                </Button>
              </span>
            </Tooltip>
          )}
          {doc.canManage && doc.status !== 'ARCHIVED' && (
            <Button variant="outlined" onClick={() => setEditing(true)}>
              {translate('Düzenle')}
            </Button>
          )}
          {doc.canManage && doc.status === 'DRAFT' && (
            <Button variant="contained" onClick={() => setAction('publish')}>
              {translate('Yayınla')}
            </Button>
          )}
          {doc.canManage && doc.status === 'PUBLISHED' && doc.hasDraft && (
            <Button variant="contained" onClick={() => setAction('publish')}>
              {translate('Yeni sürümü yayınla')}
            </Button>
          )}
        </Stack>
      </Stack>

      {notice && (
        <Alert severity="success" onClose={() => setNotice(null)} sx={{ mb: 2 }}>
          {notice}
        </Alert>
      )}
      {!doc.canManage && (
        <Alert severity="info" sx={{ mb: 2 }}>
          {translate('Bu belgenin hedef kitlesi yetki kapsamınızdan geniş. Yalnızca kapsamınızdaki kişileri görürsünüz; belgeyi değiştiremezsiniz.')}
        </Alert>
      )}

      {doc.status !== 'DRAFT' && (
        <Grid container spacing={2} sx={{ mb: 2 }}>
          <Grid size={{ xs: 12, md: 4 }}>
            <Card component="section" aria-label={translate('Onay ilerlemesi')} sx={{ p: 2.25, height: '100%' }}>
              <Typography component="h3" sx={{ fontSize: 12, fontWeight: 500, color: 'text.secondary' }}>
                {translate('Onay ilerlemesi')}
              </Typography>
              {p ? (
                <>
                  <Typography sx={(t) => ({ fontFamily: t.typography.h1.fontFamily, fontWeight: 600, fontSize: 24, letterSpacing: '-0.02em', lineHeight: 1.1, mt: 0.75, mb: 1.25 })}>
                    %{p.percent}
                  </Typography>
                  <Meter value={p.confirmed} max={Math.max(p.total, 1)} label={translate('Onaylayanların oranı')} />
                  <Typography variant="body2" color="text.secondary" sx={{ mt: 0.75 }}>
                    {translate('{toplam} kişiden {onaylayan} kişi onayladı', { toplam: p.total, onaylayan: p.confirmed })}
                  </Typography>
                </>
              ) : (
                <Typography color="text.secondary" sx={{ mt: 1 }}>
                  {translate('Bilgilendirme belgesi: onay istenmiyor.')}{' '}{translate('{n} kişiye gösteriliyor.', { n: doc.audienceCount })}
                </Typography>
              )}
            </Card>
          </Grid>
          {p && (
            <>
              <Grid size={{ xs: 4, md: 8 / 3 }}>
                <StatTile label={translate('Bekleyen')} value={String(p.pending)} note={doc.dueDate ? translate('son gün {tarih}', { tarih: fmtDate(doc.dueDate) }) : translate('süre yok')} />
              </Grid>
              <Grid size={{ xs: 4, md: 8 / 3 }}>
                <StatTile label={translate('Süresi geçen|gecikme')} value={String(p.overdue)} note={p.overdue ? <StatusBadge status="critical" label={translate('Gecikti')} /> : translate('geciken yok')} />
              </Grid>
              <Grid size={{ xs: 4, md: 8 / 3 }}>
                <StatTile label={translate('İtiraz eden')} value={String(p.rejected)} note={doc.openResponses ? translate('{n} yanıt bekliyor', { n: doc.openResponses }) : translate('açık soru yok')} />
              </Grid>
            </>
          )}
        </Grid>
      )}

      <Tabs value={active} onChange={(_, v: TabKey) => setTab(v)} sx={{ mb: 2 }} variant="scrollable">
        {showPeople && <Tab value="people" label={translate('Onay durumu')} />}
        <Tab value="content" label={translate('İçerik ve ayarlar')} />
        {doc.versions.length > 0 && <Tab value="versions" label={translate('Sürümler ({n})', { n: doc.versions.length })} />}
        {doc.status !== 'DRAFT' && <Tab value="responses" label={doc.responses.length ? translate('Sorular ve itirazlar ({n})', { n: doc.responses.length }) : translate('Sorular ve itirazlar')} />}
      </Tabs>

      {active === 'people' && showPeople && <PeopleTab doc={doc} />}
      {active === 'content' && <ContentTab doc={doc} onDiscard={() => setAction('discard')} />}
      {active === 'versions' && <VersionsTab doc={doc} />}
      {active === 'responses' && <ResponsesTab doc={doc} />}

      {editing && <AckDocumentEditor doc={doc} onClose={() => setEditing(false)} onSaved={() => setEditing(false)} />}
      {action && (
        <ActionDialog
          doc={doc}
          action={action}
          onClose={() => setAction(null)}
          onDone={(message) => {
            setAction(null);
            if (action === 'delete') navigate(ACK_PANEL_PATH);
            else setNotice(message);
          }}
        />
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// İşlemler: yayınla, hatırlat, arşivle, sil
// ---------------------------------------------------------------------------

function ActionDialog({ doc, action, onClose, onDone }: { doc: AckDocumentDetail; action: Exclude<Action, null>; onClose(): void; onDone(message: string): void }) {
  const newVersion = action === 'publish' && doc.status === 'PUBLISHED';
  const [reconfirm, setReconfirm] = useState(doc.reconfirmOnNewVersion);
  const run = useAccountMutation(async (api, _: void) => {
    const base = `/ack-documents/${doc.id}`;
    switch (action) {
      case 'publish':
        await api.post(`${base}/publish`, newVersion ? { requireReconfirm: reconfirm } : {});
        return newVersion ? translate('Sürüm {surum} yayınlandı.', { surum: doc.draft?.number ?? '' }) : translate('Belge yayınlandı; hedef kitleye bildirim gönderildi.');
      case 'remind': {
        const r = await api.post<{ reminded: number }>(`${base}/remind`);
        return translate('{reminded} kişiye hatırlatma gönderildi.', { reminded: r.reminded });
      }
      case 'archive':
        await api.post(`${base}/archive`);
        return translate('Belge arşivlendi. Onay kayıtları saklanıyor.');
      case 'restore':
        await api.post(`${base}/restore`);
        return translate('Belge yeniden yayında.');
      case 'discard':
        await api.post(`${base}/discard-draft`);
        return translate('Yayınlanmamış değişiklik silindi.');
      case 'delete':
        await api.delete(base);
        return translate('Taslak silindi.');
    }
  }, ACK_INVALIDATE);
  const go = () => run.mutate(undefined, { onSuccess: (message) => onDone(message) });

  if (action === 'publish') {
    const content = doc.draft;
    return (
      <Dialog open onClose={run.isPending ? undefined : onClose} maxWidth="sm" fullWidth>
        <DialogTitle>{newVersion ? translate('Sürüm {surum} yayınlansın mı?', { surum: content?.number ?? '' }) : translate('Belge yayınlansın mı?')}</DialogTitle>
        <DialogContent>
          <ErrorAlert error={run.error} />
          <Stack spacing={1.5}>
            <Typography>
              {newVersion
                ? translate('Yeni sürüm yayınlanınca personel bu sürümü görür. Önceki sürümler ve onayları geçmişte saklanır.')
                : translate('Yayınlanan belge hedef kitledeki herkesin Belgelerim ekranında görünür ve kişilere bildirim gider. Yayınlanan sürümün içeriği sonradan değiştirilemez; değişiklik yeni sürüm olarak yayınlanır.')}
            </Typography>
            <Typography color="text.secondary">
              {translate('Hedef kitle: {kitle}', { kitle: doc.audienceSummary })}
              {doc.dueDate ? ` · ${translate('Son onay günü: {tarih}', { tarih: fmtDate(doc.dueDate) })}` : ''}
              {!doc.requiresConfirmation ? ` · ${translate('Onay istenmiyor (bilgilendirme)')}` : ''}
            </Typography>
            {newVersion && content?.changeNote && <Alert severity="info">{translate('Değişiklik notu: {not}', { not: content.changeNote })}</Alert>}
            {newVersion && doc.requiresConfirmation && (
              <Box>
                <FormControlLabel control={<Checkbox checked={reconfirm} onChange={(e) => setReconfirm(e.target.checked)} />} label={translate('Daha önce onaylayanlardan yeniden onay iste')} />
                <Typography variant="body2" color="text.secondary">
                  {reconfirm
                    ? translate('Herkes yeni sürümü yeniden okuyup onaylar; ilerleme sıfırdan başlar ve kişilere bildirim gider.')
                    : translate('Önceki onaylar geçerli sayılır (ör. yazım düzeltmesi); yalnızca henüz onaylamayanlar yeni sürümü onaylar.')}
                </Typography>
              </Box>
            )}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} disabled={run.isPending}>{translate('Vazgeç')}</Button>
          <Button variant="contained" onClick={go} disabled={run.isPending}>
            {translate('Yayınla')}
          </Button>
        </DialogActions>
      </Dialog>
    );
  }

  const copy = {
    remind: {
      title: translate('Hatırlatma gönderilsin mi?'),
      text: translate('Onayı bekleyen {remindable} kişiye bildirim gider. İtiraz eden ve onaylayan kişilere gönderilmez. Aynı belge için 6 saatte bir hatırlatma gönderilebilir.', { remindable: doc.remindable }),
      label: translate('Hatırlat'),
      danger: false,
    },
    archive: {
      title: translate('Belge arşivlensin mi?'),
      text: translate('Arşivlenen belge onaya kapanır ve bekleyen kişilerin listesinden kalkar. Verilmiş onay kayıtları saklanır; belgeyi arşivden çıkarabilirsiniz.'),
      label: translate('Arşivle'),
      danger: false,
    },
    restore: { title: translate('Belge arşivden çıkarılsın mı?'), text: translate('Belge yeniden yayında olur; onaylamayan kişilerin listesine geri gelir.'), label: translate('Arşivden çıkar'), danger: false },
    discard: { title: translate('Yayınlanmamış değişiklik silinsin mi?'), text: translate('Hazırlanan yeni sürüm taslağı silinir. Yayındaki sürüm değişmez.'), label: translate('Taslağı sil'), danger: true },
    delete: { title: translate('Taslak silinsin mi?'), text: translate('Hiç yayınlanmamış bu taslak kalıcı olarak silinir.'), label: translate('Sil'), danger: true },
  }[action];
  return <ConfirmDialog open title={copy.title} text={copy.text} confirmLabel={copy.label} danger={copy.danger} busy={run.isPending} error={run.error} onConfirm={go} onClose={onClose} />;
}

// ---------------------------------------------------------------------------
// Onay durumu: kişi kişi tablo
// ---------------------------------------------------------------------------

const STATE_FILTERS: AckPersonState[] = ['PENDING', 'OVERDUE', 'REJECTED', 'CONFIRMED'];

function PeopleTab({ doc }: { doc: AckDocumentDetail }) {
  const { api } = useSession();
  const [status, setStatus] = useState('');
  const [branchId, setBranchId] = useState('');
  const [roleId, setRoleId] = useState('');
  const [search, setSearch] = useState('');
  const q = useDebounced(search.trim());
  const params = { status: status || undefined, branchId: branchId || undefined, roleId: roleId || undefined, q: q || undefined };
  const records = useAckRecords(doc.id, params);
  const [exportError, setExportError] = useState<unknown>(null);
  const [exporting, setExporting] = useState(false);
  const data = records.data;
  const filtered = !!(status || branchId || roleId || q);

  async function exportCsv() {
    setExportError(null);
    setExporting(true);
    try {
      const qs = new URLSearchParams(Object.entries(params).filter((e): e is [string, string] => !!e[1])).toString();
      const { blob, filename } = await api.download(`/ack-documents/${doc.id}/records/export${qs ? `?${qs}` : ''}`, 'belge-onaylari.csv');
      saveBlob(blob, filename);
    } catch (e) {
      setExportError(e);
    } finally {
      setExporting(false);
    }
  }

  return (
    <>
      <Card sx={{ p: 2, mb: 2 }}>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} alignItems={{ md: 'center' }} flexWrap="wrap" useFlexGap>
          {doc.requiresConfirmation && (
            <TextField select size="small" label={translate('Durum')} value={status} onChange={(e) => setStatus(e.target.value)} sx={{ minWidth: 160 }}>
              <MenuItem value="">{translate('Bütün durumlar')}</MenuItem>
              {STATE_FILTERS.map((s) => (
                <MenuItem key={s} value={s}>
                  {translate(ACK_STATE[s].label)}
                </MenuItem>
              ))}
            </TextField>
          )}
          <TextField select size="small" label={translate('Şube')} value={branchId} onChange={(e) => setBranchId(e.target.value)} sx={{ minWidth: 170 }}>
            <MenuItem value="">{translate('Bütün şubeler')}</MenuItem>
            {(data?.filters.branches ?? []).map((b) => (
              <MenuItem key={b.id} value={b.id}>
                {b.name}
              </MenuItem>
            ))}
          </TextField>
          <TextField select size="small" label={translate('Rol')} value={roleId} onChange={(e) => setRoleId(e.target.value)} sx={{ minWidth: 170 }}>
            <MenuItem value="">{translate('Bütün roller')}</MenuItem>
            {(data?.filters.roles ?? []).map((r) => (
              <MenuItem key={r.id} value={r.id}>
                {r.name}
              </MenuItem>
            ))}
          </TextField>
          <TextField size="small" label={translate('Kişi ara')} value={search} onChange={(e) => setSearch(e.target.value)} sx={{ minWidth: 180 }} />
          <Box sx={{ flex: 1 }} />
          <Button variant="outlined" startIcon={<DownloadIcon />} onClick={() => void exportCsv()} disabled={exporting || !data?.rows.length}>
            {translate('CSV indir')}
          </Button>
        </Stack>
      </Card>
      <ErrorAlert error={records.error ?? exportError} />
      {records.isPending ? (
        <Loading />
      ) : !data || data.rows.length === 0 ? (
        !records.error && (
          <EmptyState
            title={filtered ? translate('Bu süzgece uyan kişi yok') : translate('Hedef kitlede kimse yok')}
            text={filtered ? translate('Durum, şube, rol ya da arama seçimini değiştirin.') : translate('Seçilen şube ve rollere uyan etkin kişi bulunmuyor. Hedef kitleyi düzenleyebilirsiniz.')}
          />
        )
      ) : (
        <Card>
          <TableContainer>
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell>{translate('Kişi')}</TableCell>
                  <TableCell>{translate('Şube')}</TableCell>
                  <TableCell>{translate('Durum')}</TableCell>
                  <TableCell>{translate('Son gün')}</TableCell>
                  <TableCell>{translate('İlk açılış')}</TableCell>
                  <TableCell>{translate('Onay')}</TableCell>
                  <TableCell>{translate('Kayıt no')}</TableCell>
                  <TableCell align="right">{translate('Döküm')}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {data.rows.map((r) => (
                  <PersonRow key={r.membershipId} row={r} docId={doc.id} />
                ))}
              </TableBody>
            </Table>
          </TableContainer>
          <Typography variant="body2" color="text.secondary" sx={{ p: 1.5 }}>
            {filtered ? translate('{n} kişi listeleniyor (süzgeç uygulanıyor).', { n: data.rows.length }) : translate('{n} kişi listeleniyor.', { n: data.rows.length })}
          </Typography>
        </Card>
      )}
    </>
  );
}

function PersonRow({ row, docId }: { row: AckRecordRow; docId: string }) {
  const state = ACK_STATE[row.state];
  const c = row.confirmation;
  return (
    <TableRow sx={{ opacity: row.inAudience ? 1 : 0.7 }}>
      <TableCell>
        <Typography fontWeight={600}>{row.name}</Typography>
        <Typography variant="body2" color="text.secondary">
          {row.roleName}
        </Typography>
      </TableCell>
      <TableCell>{row.branchNames.join(', ')}</TableCell>
      <TableCell>
        <StatusBadge status={row.inAudience ? state.status : 'locked'} label={row.inAudience ? state.label : translate('Hedef kitle dışı')} />
        {row.lastResponse && !row.lastResponse.answered && (
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
            {row.lastResponse.kind === 'REJECTION' ? translate('İtirazı yanıt bekliyor') : translate('Sorusu yanıt bekliyor')}
          </Typography>
        )}
      </TableCell>
      <TableCell sx={(t) => (row.state === 'OVERDUE' ? { color: dsOf(t).crit, fontWeight: 600 } : {})}>{row.dueDate ? fmtDate(row.dueDate) : ''}</TableCell>
      <TableCell>{row.openedAt ? fmtDateTime(row.openedAt) : translate('Açmadı')}</TableCell>
      <TableCell>
        {c ? (
          <>
            {fmtDateTime(c.confirmedAt)}
            <Typography variant="body2" color="text.secondary">
              {c.outdated ? translate('Sürüm {surum} (eski sürüm)', { surum: c.versionNumber }) : translate('Sürüm {surum}', { surum: c.versionNumber })}
            </Typography>
          </>
        ) : (
          ''
        )}
      </TableCell>
      <TableCell sx={{ fontVariantNumeric: 'tabular-nums' }}>{c?.recordNo ?? ''}</TableCell>
      <TableCell align="right">
        <Tooltip title={translate('Yazdırılabilir onay kaydı')}>
          <IconButton
            size="small"
            component={RouterLink}
            to={`/belge-onay-kaydi/${docId}/${row.membershipId}`}
            target="_blank"
            rel="noopener"
            aria-label={translate('{name}: yazdırılabilir onay kaydı', { name: row.name })}
          >
            <PrintIcon fontSize="small" />
          </IconButton>
        </Tooltip>
      </TableCell>
    </TableRow>
  );
}

// ---------------------------------------------------------------------------
// İçerik ve ayarlar
// ---------------------------------------------------------------------------

function FileButton({ docId, version }: { docId: string; version: Pick<AckVersionContent, 'id' | 'file'> }) {
  const { api } = useSession();
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  if (!version.file) return null;
  const file = version.file;
  async function open() {
    setError(null);
    setBusy(true);
    try {
      const { blob } = await api.download(`/ack-documents/${docId}/versions/${version.id}/file`, file.name);
      const typed = new Blob([blob], { type: file.mime });
      if (typeof URL.createObjectURL !== 'function') return;
      const url = URL.createObjectURL(typed);
      if (!window.open(url, '_blank', 'noopener')) saveBlob(typed, file.name);
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Box sx={{ mt: 2 }}>
      <ErrorAlert error={error} />
      <Stack direction="row" spacing={1.5} alignItems="center" flexWrap="wrap" useFlexGap>
        <Button variant="outlined" startIcon={<OpenInNewIcon />} onClick={() => void open()} disabled={busy}>
          {translate('Ek dosyayı aç')}
        </Button>
        <Typography variant="body2" color="text.secondary">
          {file.name} · {file.mime === 'application/pdf' ? 'PDF' : translate('Resim')} · {fmtBytes(file.size)}
        </Typography>
      </Stack>
    </Box>
  );
}

function VersionView({ docId, version }: { docId: string; version: AckVersionContent }) {
  return (
    <>
      {version.body.trim() ? <AckBody text={version.body} /> : <Typography color="text.secondary">{translate('Bu sürümün metni yok; içerik ek dosyadadır.')}</Typography>}
      <FileButton docId={docId} version={version} />
    </>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <Box>
      <Typography variant="body2" color="text.secondary">
        {label}
      </Typography>
      <Typography sx={{ overflowWrap: 'anywhere' }}>{value}</Typography>
    </Box>
  );
}

function ContentTab({ doc, onDiscard }: { doc: AckDocumentDetail; onDiscard(): void }) {
  const draftOnly = doc.status === 'DRAFT';
  return (
    <Grid container spacing={2}>
      <Grid size={{ xs: 12, md: 8 }}>
        <Stack spacing={2}>
          {doc.draft && !draftOnly && (
            <SectionCard
              title={translate('Yayınlanmamış değişiklik (sürüm {surum} taslağı)', { surum: doc.draft.number })}
              subtitle={doc.draft.changeNote ? translate('Son düzenleme: {tarih} · Not: {not}', { tarih: fmtDateTime(doc.draft.updatedAt), not: doc.draft.changeNote }) : translate('Son düzenleme: {tarih}', { tarih: fmtDateTime(doc.draft.updatedAt) })}
              action={
                <Button color="inherit" onClick={onDiscard}>
                  {translate('Taslağı sil')}
                </Button>
              }
            >
              <Typography fontWeight={600} sx={{ mb: 1 }}>
                {doc.draft.title}
              </Typography>
              <VersionView docId={doc.id} version={doc.draft} />
            </SectionCard>
          )}
          {doc.current && (
            <SectionCard
              title={translate('Yayındaki sürüm ({surum})', { surum: doc.current.number })}
              subtitle={translate('{yayinlayan} · {tarih} · İçerik özeti {ozet}', { yayinlayan: doc.current.publishedByName ?? '', tarih: doc.current.publishedAt ? fmtDateTime(doc.current.publishedAt) : '', ozet: shortHash(doc.current.contentHash) })}
            >
              <VersionView docId={doc.id} version={doc.current} />
            </SectionCard>
          )}
          {draftOnly && doc.draft && (
            <SectionCard title={translate('Taslak içerik')} subtitle={translate('Son düzenleme: {fmtDateTime}', { fmtDateTime: fmtDateTime(doc.draft.updatedAt) })}>
              {doc.draft.body.trim() || doc.draft.file ? (
                <VersionView docId={doc.id} version={doc.draft} />
              ) : (
                <Typography color="text.secondary">{translate('Belgenin metni ya da ek dosyası henüz yok. Düzenle ile ekleyin.')}</Typography>
              )}
            </SectionCard>
          )}
          {draftOnly && !doc.draft && <Alert severity="info">{translate('Bu taslağın içeriğini yalnızca belgeyi yönetebilen kişi görür.')}</Alert>}
        </Stack>
      </Grid>
      <Grid size={{ xs: 12, md: 4 }}>
        <SectionCard title={translate('Ayarlar')}>
          <Stack spacing={1.5}>
            <Fact label={translate('Tür')} value={doc.type?.name ?? translate('Seçilmedi')} />
            <Fact label={translate('Hedef kitle')} value={doc.status !== 'DRAFT' ? translate('{kitle} ({n} kişi)', { kitle: doc.audienceSummary, n: doc.audienceCount }) : doc.audienceSummary} />
            <Fact label={translate('Onay')} value={doc.requiresConfirmation ? translate('Okundu onayı isteniyor (parola yeniden girilir)') : translate('İstenmiyor (bilgilendirme)')} />
            {doc.requiresConfirmation && (
              <>
                <Fact label={translate('Son onay günü')} value={doc.dueDate ? fmtDate(doc.dueDate) : translate('Süre yok')} />
                {doc.dueDate && <Fact label={translate('Sonradan katılana tanınan süre')} value={translate('{lateJoinerDays} gün', { lateJoinerDays: doc.lateJoinerDays })} />}
                <Fact label={translate('Yeni sürümde')} value={doc.reconfirmOnNewVersion ? translate('Herkesten yeniden onay istenir') : translate('Önceki onaylar geçerli sayılır')} />
                <Fact
                  label={translate('Hatırlatma')}
                  value={doc.reminderCount ? doc.lastReminderAt ? translate('{n} kez gönderildi; son: {tarih}', { n: doc.reminderCount, tarih: fmtDateTime(doc.lastReminderAt) }) : translate('{n} kez gönderildi', { n: doc.reminderCount }) : translate('Gönderilmedi')}
                />
              </>
            )}
            <Fact label={translate('Hazırlayan')} value={`${doc.createdByName} · ${fmtDateTime(doc.createdAt)}`} />
            {doc.archivedAt && <Fact label={translate('Arşivlenme')} value={fmtDateTime(doc.archivedAt)} />}
          </Stack>
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 2 }}>
            {doc.legalNote}
          </Typography>
        </SectionCard>
      </Grid>
    </Grid>
  );
}

// ---------------------------------------------------------------------------
// Sürümler
// ---------------------------------------------------------------------------

function VersionsTab({ doc }: { doc: AckDocumentDetail }) {
  const [openId, setOpenId] = useState<string | null>(null);
  return (
    <>
      <Card>
        <TableContainer>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>{translate('Sürüm')}</TableCell>
                <TableCell>{translate('Yayın|tarih')}</TableCell>
                <TableCell>{translate('Değişiklik notu')}</TableCell>
                <TableCell>{translate('Yeniden onay')}</TableCell>
                <TableCell align="right">{translate('Bu sürüme onay')}</TableCell>
                <TableCell>{translate('İçerik özeti')}</TableCell>
                <TableCell align="right">{translate('İçerik')}</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {doc.versions.map((v) => (
                <TableRow key={v.id}>
                  <TableCell>
                    <Typography fontWeight={600}>{translate('Sürüm')}{' '}{v.number}</Typography>
                    {v.number === doc.currentVersion?.number && <StatusBadge status="ahead" label={translate('Yayında|durum')} />}
                  </TableCell>
                  <TableCell>
                    {fmtDateTime(v.publishedAt)}
                    <Typography variant="body2" color="text.secondary">
                      {v.publishedByName}
                    </Typography>
                  </TableCell>
                  <TableCell sx={{ maxWidth: 260, overflowWrap: 'anywhere' }}>{v.changeNote ?? (v.number === 1 ? translate('İlk yayın') : '')}</TableCell>
                  <TableCell>{v.number === 1 ? '' : v.requiresReconfirm ? translate('İstendi') : translate('İstenmedi')}</TableCell>
                  <TableCell align="right">{v.confirmations}</TableCell>
                  <TableCell sx={{ fontFamily: 'monospace', fontSize: 12 }}>{shortHash(v.contentHash)}</TableCell>
                  <TableCell align="right">
                    <Button size="small" onClick={() => setOpenId(v.id)}>
                      {translate('Görüntüle')}
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      </Card>
      {openId && <VersionDialog docId={doc.id} versionId={openId} onClose={() => setOpenId(null)} />}
    </>
  );
}

function VersionDialog({ docId, versionId, onClose }: { docId: string; versionId: string; onClose(): void }) {
  const { api, accountId } = useSession();
  const q = useQuery({
    queryKey: ['ack-version', accountId, docId, versionId],
    queryFn: () => api.get<AckVersionContent>(`/ack-documents/${docId}/versions/${versionId}`),
    enabled: !!accountId,
  });
  const v = q.data;
  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle>{v ? translate('Sürüm {number}: {title}', { number: v.number, title: v.title }) : translate('Sürüm')}</DialogTitle>
      <DialogContent dividers>
        <ErrorAlert error={q.error} />
        {!v ? (
          !q.error && <Loading />
        ) : (
          <>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2, overflowWrap: 'anywhere' }}>
              {v.publishedByName} · {v.publishedAt ? fmtDateTime(v.publishedAt) : ''}{' '}· {translate('İçerik özeti (SHA-256): {ozet}', { ozet: v.contentHash ?? '' })}
            </Typography>
            <VersionView docId={docId} version={v} />
          </>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{translate('Kapat')}</Button>
      </DialogActions>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Sorular ve itirazlar
// ---------------------------------------------------------------------------

function ResponsesTab({ doc }: { doc: AckDocumentDetail }) {
  if (doc.responses.length === 0) {
    return <EmptyState title={translate('Soru ya da itiraz yok')} text={translate('Personel belgeyi okurken soru sorabilir ya da itiraz edebilir; burada görünür ve yanıtlanır.')} />;
  }
  const open = doc.responses.filter((r) => !r.answeredAt);
  const done = doc.responses.filter((r) => r.answeredAt);
  return (
    <Stack spacing={1.5}>
      {[...open, ...done].map((r) => (
        <ResponseCard key={r.id} docId={doc.id} response={r} />
      ))}
    </Stack>
  );
}

function ResponseCard({ docId, response: r }: { docId: string; response: AckResponseView }) {
  const ds = useDs();
  const [answer, setAnswer] = useState('');
  const send = useAccountMutation((api, body: { answer: string }) => api.post(`/ack-documents/${docId}/responses/${r.id}/answer`, body), ACK_INVALIDATE);
  const denied = send.error instanceof ApiError && send.error.status === 403;
  return (
    <Card sx={{ p: 2 }} component="article" aria-label={`${r.personName}: ${r.kind === 'REJECTION' ? 'itiraz' : 'soru'}`}>
      <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
        <Typography fontWeight={600}>{r.personName}</Typography>
        <StatusBadge status={r.kind === 'REJECTION' ? 'behind' : 'info'} label={r.kind === 'REJECTION' ? translate('İtiraz') : translate('Soru')} />
        {!r.answeredAt && <StatusBadge status="ontrack" label={translate('Yanıt bekliyor')} />}
        <Typography variant="body2" color="text.secondary">
          {fmtDateTime(r.createdAt)} · {translate('Sürüm {surum}', { surum: r.versionNumber })}
        </Typography>
      </Stack>
      <Typography sx={{ mt: 1, whiteSpace: 'pre-line', overflowWrap: 'anywhere' }}>{r.note}</Typography>
      {r.answeredAt ? (
        <Box sx={{ mt: 1.5, p: 1.5, borderRadius: 2, bgcolor: ds.surface2, border: `1px solid ${ds.line}` }}>
          <Typography variant="body2" color="text.secondary">
            {translate('{kisi} yanıtladı · {tarih}', { kisi: r.answeredByName ?? '', tarih: fmtDateTime(r.answeredAt) })}
          </Typography>
          <Typography sx={{ mt: 0.5, whiteSpace: 'pre-line', overflowWrap: 'anywhere' }}>{r.answer}</Typography>
        </Box>
      ) : r.canAnswer ? (
        <Box sx={{ mt: 1.5 }}>
          <ErrorAlert error={denied ? null : send.error} />
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'flex-start' }}>
            <TextField
              size="small"
              label={translate('{personName} için yanıt', { personName: r.personName ?? '' })}
              value={answer}
              onChange={(e) => setAnswer(e.target.value)}
              multiline
              maxRows={6}
              fullWidth
              slotProps={{ htmlInput: { maxLength: 1000 } }}
            />
            <Button variant="outlined" disabled={answer.trim().length < 2 || send.isPending} onClick={() => send.mutate({ answer: answer.trim() })} sx={{ flexShrink: 0 }}>
              {translate('Yanıtla')}
            </Button>
          </Stack>
        </Box>
      ) : (
        <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
          {translate('Bu kişiyi yönetme yetkisi olan yönetici yanıtlayabilir.')}
        </Typography>
      )}
    </Card>
  );
}
