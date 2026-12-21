/**
 * Belge takibi (39. aşama): çalışanların kendi belge ve sertifikalarının
 * (hijyen belgesi, ehliyet vb.) bitiş tarihleri tek listede; süresi dolan,
 * yaklaşan ve eksik zorunlu belgeler öne çıkar. İkinci sekmede hesabın
 * belge türleri tanımlanır.
 */
import AddIcon from '@mui/icons-material/Add';
import ArchiveIcon from '@mui/icons-material/ArchiveOutlined';
import AttachFileIcon from '@mui/icons-material/AttachFile';
import DownloadIcon from '@mui/icons-material/FileDownloadOutlined';
import EditIcon from '@mui/icons-material/EditOutlined';
import {
  Button,
  Card,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  Grid,
  IconButton,
  Link,
  MenuItem,
  Stack,
  Switch,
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
import { FormEvent, useEffect, useMemo, useState } from 'react';
import { Link as RouterLink, useSearchParams } from 'react-router-dom';

import type { DocumentTrackingRow, PersonnelDocumentType } from '../../api/types';
import { ConfirmDialog, EmptyState, ErrorAlert, Loading, PageHeader } from '../../components/common';
import { StatTile, StatusBadge } from '../../components/ui';
import { saveBlob } from '../../lib/download';
import { fmtDate } from '../../lib/format';
import { can, scopeOf } from '../../lib/permissions';
import { daysLeftText, DOCUMENT_INVALIDATE, DOCUMENT_STATUS, useDocumentTracking, useDocumentTypes } from '../../lib/personnel';
import { useAccountMutation, useBranches, useBusinesses } from '../../lib/queries';
import { useAccess } from '../../lib/session';
import { BranchSelect } from './BranchFilter';

const STATUS_FILTERS: { value: string; label: string }[] = [
  { value: 'ATTENTION', label: 'Dikkat gerektirenler' },
  { value: 'EXPIRED', label: 'Süresi dolanlar' },
  { value: 'EXPIRING', label: 'Süresi yaklaşanlar' },
  { value: 'MISSING', label: 'Eksik zorunlu belgeler' },
  { value: 'VALID', label: 'Geçerli olanlar' },
  { value: 'ALL', label: 'Tümü' },
];

export function PersonnelDocumentsPage() {
  const [params, setParams] = useSearchParams();
  const tab = params.get('sekme') === 'turler' ? 1 : 0;
  const setTab = (v: number) => {
    const next = new URLSearchParams(params);
    if (v === 1) next.set('sekme', 'turler');
    else next.delete('sekme');
    setParams(next, { replace: true });
  };
  return (
    <>
      <PageHeader title="Belge takibi" subtitle="Çalışanların belge ve sertifikalarının bitiş tarihleri. Süresi yaklaşan ve dolan belgeler için bildirim gider." />
      <Tabs data-tour="c-belge-sekme" value={tab} onChange={(_, v: number) => setTab(v)} sx={{ mb: 2 }}>
        <Tab label="Belgeler" />
        <Tab label="Belge türleri" />
      </Tabs>
      {tab === 0 ? <TrackingTab onTypes={() => setTab(1)} /> : <TypesTab />}
    </>
  );
}

function csvCell(v: string) {
  return /[";\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

function TrackingTab({ onTypes }: { onTypes(): void }) {
  const { data: access } = useAccess();
  const branches = useBranches(can(access, 'BRANCH_VIEW'));
  const businesses = useBusinesses(can(access, 'BUSINESS_VIEW'));
  const types = useDocumentTypes(false);
  const [status, setStatus] = useState('ATTENTION');
  const [branchId, setBranchId] = useState('');
  const [typeId, setTypeId] = useState('');
  const [q, setQ] = useState('');
  const [search, setSearch] = useState('');
  // Yazarken her tuşta istek gitmesin.
  useEffect(() => {
    const t = setTimeout(() => setSearch(q.trim()), 300);
    return () => clearTimeout(t);
  }, [q]);
  const query = useMemo(() => ({ status, branchId: branchId || undefined, typeId: typeId || undefined, q: search || undefined }), [status, branchId, typeId, search]);
  const tracking = useDocumentTracking(query);
  const rows = tracking.data?.rows ?? [];
  const summary = tracking.data?.summary;
  const noTypes = types.data?.length === 0;

  function exportCsv() {
    const header = ['Kişi', 'Şubeler', 'Belge türü', 'Belge no', 'Veriliş', 'Bitiş', 'Durum', 'Kalan gün'];
    const body = rows.map((r) => [
      r.personName,
      r.branches.join(', '),
      r.typeName,
      r.number ?? '',
      r.issuedOn ? fmtDate(r.issuedOn) : '',
      r.expiresOn ? fmtDate(r.expiresOn) : '',
      DOCUMENT_STATUS[r.status].label,
      r.daysLeft === null ? '' : String(r.daysLeft),
    ]);
    const text = [header, ...body].map((r) => r.map(csvCell).join(';')).join('\r\n');
    saveBlob(new Blob([`﻿${text}`], { type: 'text/csv;charset=utf-8' }), `belge-takibi-${tracking.data?.today ?? ''}.csv`);
  }

  return (
    <>
      {summary && (
        <Grid container spacing={2} sx={{ mb: 2 }} data-tour="c-belge-ozet">
          <Grid size={{ xs: 6, md: 3 }}>
            <StatTile label="Süresi dolan" value={String(summary.expired)} />
          </Grid>
          <Grid size={{ xs: 6, md: 3 }}>
            <StatTile label="Süresi yaklaşan" value={String(summary.expiring)} />
          </Grid>
          <Grid size={{ xs: 6, md: 3 }}>
            <StatTile label="Eksik zorunlu belge" value={String(summary.missing)} />
          </Grid>
          <Grid size={{ xs: 6, md: 3 }}>
            <StatTile label="Geçerli belge" value={String(summary.valid)} note={`${summary.people} kişi`} />
          </Grid>
        </Grid>
      )}
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} sx={{ mb: 2 }} alignItems={{ md: 'center' }} useFlexGap flexWrap="wrap" data-tour="c-belge-suzgec">
        <TextField select label="Durum" value={status} onChange={(e) => setStatus(e.target.value)} sx={{ minWidth: 220 }}>
          {STATUS_FILTERS.map((s) => (
            <MenuItem key={s.value} value={s.value}>
              {s.label}
            </MenuItem>
          ))}
        </TextField>
        <TextField select label="Belge türü" value={typeId} onChange={(e) => setTypeId(e.target.value)} sx={{ minWidth: 200 }}>
          <MenuItem value="">Tüm türler</MenuItem>
          {(types.data ?? []).map((t) => (
            <MenuItem key={t.id} value={t.id}>
              {t.name}
            </MenuItem>
          ))}
        </TextField>
        {(branches.data?.length ?? 0) > 1 && (
          <BranchSelect branches={branches.data ?? []} businesses={businesses.data ?? []} value={branchId} onChange={setBranchId} allLabel="Tüm şubeler" />
        )}
        <TextField label="Kişi ara" value={q} onChange={(e) => setQ(e.target.value)} sx={{ minWidth: 200 }} />
        <Button startIcon={<DownloadIcon />} onClick={exportCsv} disabled={rows.length === 0} sx={{ ml: { md: 'auto' } }}>
          CSV indir
        </Button>
      </Stack>
      <ErrorAlert error={tracking.error} onRetry={() => void tracking.refetch()} />
      {tracking.isPending ? (
        <Loading />
      ) : rows.length === 0 ? (
        <Card>
          {noTypes ? (
            <EmptyState
              title="Henüz belge türü tanımlanmamış"
              text="Önce takip etmek istediğiniz belgeleri tanımlayın (ör. hijyen belgesi, ehliyet). Sonra belgeleri kişilerin kartından ekleyin."
              action={<Button onClick={onTypes}>Belge türlerine git</Button>}
            />
          ) : status === 'ATTENTION' ? (
            <EmptyState title="Dikkat gerektiren belge yok" text="Süresi dolan, yaklaşan ya da eksik zorunlu belge bulunmuyor." action={<Button onClick={() => setStatus('ALL')}>Tüm belgeleri göster</Button>} />
          ) : (
            <EmptyState title="Bu süzgeçlere uyan belge yok" />
          )}
        </Card>
      ) : (
        <Card>
          <TableContainer>
            <Table size="small" aria-label="Belge takibi">
              <TableHead>
                <TableRow>
                  <TableCell>Kişi</TableCell>
                  <TableCell>Belge</TableCell>
                  <TableCell>Bitiş</TableCell>
                  <TableCell>Durum</TableCell>
                  <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>Dosya</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {rows.map((r) => (
                  <TrackingRow key={`${r.membershipId}-${r.typeId}-${r.documentId ?? 'eksik'}`} row={r} />
                ))}
              </TableBody>
            </Table>
          </TableContainer>
          <Typography variant="body2" color="text.secondary" sx={{ px: 2, py: 1.25 }}>
            {rows.length} satır
          </Typography>
        </Card>
      )}
    </>
  );
}

function TrackingRow({ row: r }: { row: DocumentTrackingRow }) {
  return (
    <TableRow hover>
      <TableCell>
        <Link component={RouterLink} to={`/panel/kisiler/${r.membershipId}?sekme=belgeler`} underline="hover" color="inherit" sx={{ fontWeight: 600 }}>
          {r.personName}
        </Link>
        <Typography variant="body2" color="text.secondary">
          {r.branches.join(', ') || 'Bütün hesap'}
        </Typography>
      </TableCell>
      <TableCell>
        {r.typeName}
        {r.number && (
          <Typography variant="body2" color="text.secondary">
            No: {r.number}
          </Typography>
        )}
      </TableCell>
      <TableCell sx={{ whiteSpace: 'nowrap' }}>{r.expiresOn ? fmtDate(r.expiresOn) : ''}</TableCell>
      <TableCell>
        <StatusBadge status={DOCUMENT_STATUS[r.status].status} label={DOCUMENT_STATUS[r.status].label} />
        {r.daysLeft !== null && (r.status === 'EXPIRED' || r.status === 'EXPIRING') && (
          <Typography variant="body2" color="text.secondary">
            {daysLeftText(r.daysLeft)}
          </Typography>
        )}
      </TableCell>
      <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{r.hasFile && <AttachFileIcon fontSize="small" titleAccess="Dosyası var" />}</TableCell>
    </TableRow>
  );
}

function TypesTab() {
  const { data: access } = useAccess();
  const scope = scopeOf(access, 'PERSONNEL_MANAGE');
  const canManage = scope === 'ACCOUNT' || scope === 'BUSINESS';
  const types = useDocumentTypes(false);
  const [editing, setEditing] = useState<PersonnelDocumentType | 'new' | null>(null);
  const [archiving, setArchiving] = useState<PersonnelDocumentType | null>(null);
  const archive = useAccountMutation((api, id: string) => api.delete(`/personnel/document-types/${id}`), DOCUMENT_INVALIDATE);
  const list = types.data ?? [];

  return (
    <>
      <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={2} sx={{ mb: 2 }}>
        <Typography variant="body2" color="text.secondary" sx={{ maxWidth: 640 }}>
          Belge türleri hesabın tamamında ortaktır. Zorunlu işaretlenen tür, belgesi olmayan her çalışan için "eksik" olarak listelenir.
        </Typography>
        {canManage && (
          <Button variant="contained" startIcon={<AddIcon />} onClick={() => setEditing('new')}>
            Belge türü ekle
          </Button>
        )}
      </Stack>
      <ErrorAlert error={types.error} onRetry={() => void types.refetch()} />
      {types.isPending ? (
        <Loading />
      ) : list.length === 0 ? (
        <Card>
          <EmptyState
            title="Belge türü yok"
            text="Örnek: Hijyen belgesi (bitişli, 30 gün önce uyarı), Ehliyet, İş güvenliği eğitimi sertifikası, İkametgah."
            action={canManage && <Button onClick={() => setEditing('new')}>İlk türü ekle</Button>}
          />
        </Card>
      ) : (
        <Card>
          <TableContainer>
            <Table size="small" aria-label="Belge türleri">
              <TableHead>
                <TableRow>
                  <TableCell>Tür</TableCell>
                  <TableCell>Bitiş tarihi</TableCell>
                  <TableCell>Zorunlu</TableCell>
                  <TableCell align="right">Kayıtlı belge</TableCell>
                  {canManage && <TableCell align="right" aria-label="İşlemler" />}
                </TableRow>
              </TableHead>
              <TableBody>
                {list.map((t) => (
                  <TableRow key={t.id}>
                    <TableCell sx={{ fontWeight: 600 }}>{t.name}</TableCell>
                    <TableCell>{t.hasExpiry ? `Var · ${t.warnDays} gün önce uyarı` : 'Yok'}</TableCell>
                    <TableCell>{t.required ? <StatusBadge status="info" label="Zorunlu" /> : 'İsteğe bağlı'}</TableCell>
                    <TableCell align="right">{t.documentCount ?? 0}</TableCell>
                    {canManage && (
                      <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                        <Tooltip title="Düzenle">
                          <IconButton aria-label={`${t.name} türünü düzenle`} onClick={() => setEditing(t)}>
                            <EditIcon />
                          </IconButton>
                        </Tooltip>
                        <Tooltip title="Kaldır">
                          <IconButton aria-label={`${t.name} türünü kaldır`} onClick={() => setArchiving(t)}>
                            <ArchiveIcon />
                          </IconButton>
                        </Tooltip>
                      </TableCell>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        </Card>
      )}
      {editing && <TypeDialog type={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
      <ConfirmDialog
        open={!!archiving}
        title="Belge türü kaldırılsın mı?"
        text={`"${archiving?.name}" yeni belgelerde seçilemez ve takip listesinde görünmez. Kişilerin kartındaki ${archiving?.documentCount ?? 0} kayıtlı belge silinmez.`}
        confirmLabel="Kaldır"
        danger
        busy={archive.isPending}
        error={archive.error}
        onClose={() => {
          setArchiving(null);
          archive.reset();
        }}
        onConfirm={() => archive.mutate(archiving!.id, { onSuccess: () => setArchiving(null) })}
      />
    </>
  );
}

function TypeDialog({ type, onClose }: { type: PersonnelDocumentType | null; onClose(): void }) {
  const [name, setName] = useState(type?.name ?? '');
  const [hasExpiry, setHasExpiry] = useState(type?.hasExpiry ?? true);
  const [warnDays, setWarnDays] = useState(String(type?.warnDays ?? 30));
  const [required, setRequired] = useState(type?.required ?? false);
  const days = Number(warnDays);
  const daysOk = !hasExpiry || (warnDays !== '' && Number.isInteger(days) && days >= 0 && days <= 365);
  const save = useAccountMutation<void>((api) => {
    const body = { name: name.trim(), hasExpiry, warnDays: hasExpiry ? days : 0, required };
    return type ? api.patch(`/personnel/document-types/${type.id}`, body) : api.post('/personnel/document-types', body);
  }, DOCUMENT_INVALIDATE);

  function submit(e: FormEvent) {
    e.preventDefault();
    save.mutate(undefined, { onSuccess: onClose });
  }
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="xs">
      <form onSubmit={submit} noValidate>
        <DialogTitle>{type ? 'Belge türünü düzenle' : 'Belge türü ekle'}</DialogTitle>
        <DialogContent>
          <ErrorAlert error={save.error} />
          <Stack spacing={2} sx={{ pt: 1 }}>
            <TextField label="Tür adı" value={name} onChange={(e) => setName(e.target.value)} autoFocus slotProps={{ htmlInput: { maxLength: 80 } }} placeholder="Hijyen belgesi" />
            <FormControlLabel control={<Switch checked={hasExpiry} onChange={(e) => setHasExpiry(e.target.checked)} />} label={hasExpiry ? 'Bitiş tarihi var' : 'Bitiş tarihi yok'} />
            {hasExpiry && (
              <TextField
                label="Bitişten kaç gün önce uyarılsın"
                value={warnDays}
                onChange={(e) => setWarnDays(e.target.value.replace(/[^\d]/g, ''))}
                error={!daysOk}
                helperText={daysOk ? 'Kişiye ve yöneticilerine bildirim gider.' : '0 ile 365 arasında bir sayı girin.'}
                slotProps={{ htmlInput: { inputMode: 'numeric' } }}
              />
            )}
            <FormControlLabel control={<Switch checked={required} onChange={(e) => setRequired(e.target.checked)} />} label={required ? 'Her çalışan için zorunlu' : 'İsteğe bağlı'} />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose}>Vazgeç</Button>
          <Button type="submit" variant="contained" disabled={save.isPending || name.trim().length < 2 || !daysOk}>
            Kaydet
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
