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
  TableHead,
  TableRow,
  Tabs,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import { StackedTable } from '../../components/table/StackedTable';
import { FormEvent, useEffect, useMemo, useState } from 'react';
import { Link as RouterLink, useSearchParams } from 'react-router-dom';

import type { DocumentTrackingRow, PersonnelDocumentType } from '../../api/types';
import { ConfirmDialog, EmptyState, ErrorAlert, Loading, PageHeader } from '../../components/common';
import { FilterRow, StatTile, StatusBadge } from '../../components/ui';
import { saveBlob } from '../../lib/download';
import { fmtDate } from '../../lib/format';
import { can, scopeOf } from '../../lib/permissions';
import { daysLeftText, DOCUMENT_INVALIDATE, DOCUMENT_STATUS, useDocumentTracking, useDocumentTypes } from '../../lib/personnel';
import { useAccountMutation, useBranches, useBusinesses } from '../../lib/queries';
import { useAccess } from '../../lib/session';
import { BranchSelect } from './BranchFilter';
import { t as translate, tx } from '../../i18n';

const STATUS_FILTERS: { value: string; label: string }[] = [
  { value: 'ATTENTION', label: tx('Dikkat gerektirenler') },
  { value: 'EXPIRED', label: tx('Süresi dolanlar') },
  { value: 'EXPIRING', label: tx('Süresi yaklaşanlar') },
  { value: 'MISSING', label: tx('Eksik zorunlu belgeler') },
  { value: 'VALID', label: tx('Geçerli olanlar') },
  { value: 'ALL', label: tx('Tümü') },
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
      <PageHeader title={translate('Belge takibi')} subtitle={translate('Çalışanların belge ve sertifikalarının bitiş tarihleri. Süresi yaklaşan ve dolan belgeler için bildirim gider.')} />
      <Tabs data-tour="c-belge-sekme" value={tab} onChange={(_, v: number) => setTab(v)} sx={{ mb: 2 }}>
        <Tab label={translate('Belgeler')} />
        <Tab label={translate('Belge türleri')} />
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
    const header = [translate('Kişi'), translate('Şubeler'), translate('Belge türü'), translate('Belge no'), translate('Veriliş'), translate('Bitiş'), translate('Durum'), translate('Kalan gün'), translate('Belgesiz ilk vardiya')];
    const body = rows.map((r) => [
      r.personName,
      r.branches.join(', '),
      r.typeName,
      r.number ?? '',
      r.issuedOn ? fmtDate(r.issuedOn) : '',
      r.expiresOn ? fmtDate(r.expiresOn) : '',
      translate(DOCUMENT_STATUS[r.status].label),
      r.daysLeft === null ? '' : String(r.daysLeft),
      r.uncoveredShiftOn ? fmtDate(r.uncoveredShiftOn) : '',
    ]);
    const text = [header, ...body].map((r) => r.map(csvCell).join(';')).join('\r\n');
    saveBlob(new Blob([`﻿${text}`], { type: 'text/csv;charset=utf-8' }), `belge-takibi-${tracking.data?.today ?? ''}.csv`);
  }

  return (
    <>
      {summary && (
        <Grid container spacing={2} sx={{ mb: 2 }} data-tour="c-belge-ozet">
          <Grid size={{ xs: 6, md: 3 }}>
            <StatTile label={translate('Süresi dolan|durum')} value={String(summary.expired)} />
          </Grid>
          <Grid size={{ xs: 6, md: 3 }}>
            <StatTile label={translate('Süresi yaklaşan')} value={String(summary.expiring)} />
          </Grid>
          <Grid size={{ xs: 6, md: 3 }}>
            <StatTile label={translate('Eksik zorunlu belge')} value={String(summary.missing)} />
          </Grid>
          <Grid size={{ xs: 6, md: 3 }}>
            <StatTile label={translate('Geçerli belge')} value={String(summary.valid)} note={translate('{people} kişi', { people: summary.people })} />
          </Grid>
        </Grid>
      )}
      <FilterRow direction={{ xs: 'column', md: 'row' }} spacing={1.5} sx={{ mb: 2 }} alignItems={{ md: 'center' }} useFlexGap flexWrap="wrap" data-tour="c-belge-suzgec">
        <TextField select label={translate('Durum')} value={status} onChange={(e) => setStatus(e.target.value)} sx={{ minWidth: 220 }}>
          {STATUS_FILTERS.map((s) => (
            <MenuItem key={s.value} value={s.value}>
              {translate(s.label)}
            </MenuItem>
          ))}
        </TextField>
        <TextField select label={translate('Belge türü')} value={typeId} onChange={(e) => setTypeId(e.target.value)} sx={{ minWidth: 200 }}>
          <MenuItem value="">{translate('Tüm türler')}</MenuItem>
          {(types.data ?? []).map((t) => (
            <MenuItem key={t.id} value={t.id}>
              {t.name}
            </MenuItem>
          ))}
        </TextField>
        {(branches.data?.length ?? 0) > 1 && (
          <BranchSelect branches={branches.data ?? []} businesses={businesses.data ?? []} value={branchId} onChange={setBranchId} allLabel={translate('Tüm şubeler')} />
        )}
        <TextField label={translate('Kişi ara')} value={q} onChange={(e) => setQ(e.target.value)} sx={{ minWidth: 200 }} />
        <Button startIcon={<DownloadIcon />} onClick={exportCsv} disabled={rows.length === 0} sx={{ ml: { md: 'auto' } }}>
          {translate('CSV indir')}
        </Button>
      </FilterRow>
      <ErrorAlert error={tracking.error} onRetry={() => void tracking.refetch()} />
      {tracking.isPending ? (
        <Loading />
      ) : rows.length === 0 ? (
        <Card>
          {noTypes ? (
            <EmptyState
              title={translate('Henüz belge türü tanımlanmamış')}
              text={translate('Önce takip etmek istediğiniz belgeleri tanımlayın (ör. hijyen belgesi, ehliyet). Sonra belgeleri kişilerin kartından ekleyin.')}
              action={<Button onClick={onTypes}>{translate('Belge türlerine git')}</Button>}
            />
          ) : status === 'ATTENTION' ? (
            <EmptyState title={translate('Dikkat gerektiren belge yok')} text={translate('Süresi dolan, yaklaşan ya da eksik zorunlu belge bulunmuyor.')} action={<Button onClick={() => setStatus('ALL')}>{translate('Tüm belgeleri göster')}</Button>} />
          ) : (
            <EmptyState title={translate('Bu süzgeçlere uyan belge yok')} />
          )}
        </Card>
      ) : (
        <Card>
          <StackedTable>
            <Table size="small" aria-label={translate('Belge takibi')}>
              <TableHead>
                <TableRow>
                  <TableCell>{translate('Kişi')}</TableCell>
                  <TableCell>{translate('Belge')}</TableCell>
                  <TableCell>{translate('Bitiş')}</TableCell>
                  <TableCell>{translate('Durum')}</TableCell>
                  <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{translate('Dosya')}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {rows.map((r) => (
                  <TrackingRow key={`${r.membershipId}-${r.typeId}-${r.documentId ?? 'eksik'}`} row={r} />
                ))}
              </TableBody>
            </Table>
          </StackedTable>
          <Typography variant="body2" color="text.secondary" sx={{ px: 2, py: 1.25 }}>
            {translate('{n} satır', { n: rows.length })}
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
          {r.branches.join(', ') || translate('Bütün hesap')}
        </Typography>
      </TableCell>
      <TableCell>
        {r.typeName}
        {r.number && (
          <Typography variant="body2" color="text.secondary">
            {translate('No: {no}', { no: r.number })}
          </Typography>
        )}
      </TableCell>
      <TableCell sx={{ whiteSpace: 'nowrap' }}>{r.expiresOn ? fmtDate(r.expiresOn) : ''}</TableCell>
      <TableCell>
        <StatusBadge status={DOCUMENT_STATUS[r.status].status} label={translate(DOCUMENT_STATUS[r.status].label)} />
        {r.daysLeft !== null && (r.status === 'EXPIRED' || r.status === 'EXPIRING') && (
          <Typography variant="body2" color="text.secondary">
            {daysLeftText(r.daysLeft)}
          </Typography>
        )}
        {r.uncoveredShiftOn && (
          <Typography variant="body2" sx={{ fontWeight: 600 }}>
            {translate('{gun} günü belgesiz çalışacak', { gun: fmtDate(r.uncoveredShiftOn) })}
          </Typography>
        )}
      </TableCell>
      <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{r.hasFile && <AttachFileIcon fontSize="small" titleAccess={translate('Dosyası var')} />}</TableCell>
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
          {translate('Belge türleri hesabın tamamında ortaktır. Zorunlu işaretlenen tür, belgesi olmayan her çalışan için "eksik" olarak listelenir.')}
        </Typography>
        {canManage && (
          <Button variant="contained" startIcon={<AddIcon />} onClick={() => setEditing('new')}>
            {translate('Belge türü ekle')}
          </Button>
        )}
      </Stack>
      <ErrorAlert error={types.error} onRetry={() => void types.refetch()} />
      {types.isPending ? (
        <Loading />
      ) : list.length === 0 ? (
        <Card>
          <EmptyState
            title={translate('Belge türü yok')}
            text={translate('Örnek: Hijyen belgesi (bitişli, 30 gün önce uyarı), Ehliyet, İş güvenliği eğitimi sertifikası, İkametgah.')}
            action={canManage && <Button onClick={() => setEditing('new')}>{translate('İlk türü ekle')}</Button>}
          />
        </Card>
      ) : (
        <Card>
          <StackedTable>
            <Table size="small" aria-label={translate('Belge türleri')}>
              <TableHead>
                <TableRow>
                  <TableCell>{translate('Tür')}</TableCell>
                  <TableCell>{translate('Bitiş tarihi')}</TableCell>
                  <TableCell>{translate('Zorunlu')}</TableCell>
                  <TableCell align="right">{translate('Kayıtlı belge')}</TableCell>
                  {canManage && <TableCell align="right" aria-label={translate('İşlemler|eylem')} />}
                </TableRow>
              </TableHead>
              <TableBody>
                {list.map((t) => (
                  <TableRow key={t.id}>
                    <TableCell sx={{ fontWeight: 600 }}>{t.name}</TableCell>
                    <TableCell>{t.hasExpiry ? translate('Var · {n} gün önce uyarı', { n: t.warnDays }) : translate('Yok')}</TableCell>
                    <TableCell>{t.required ? <StatusBadge status="info" label={translate('Zorunlu')} /> : translate('İsteğe bağlı')}</TableCell>
                    <TableCell align="right">{t.documentCount ?? 0}</TableCell>
                    {canManage && (
                      <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                        <Tooltip title={translate('Düzenle')}>
                          <IconButton aria-label={translate('{name} türünü düzenle', { name: t.name })} onClick={() => setEditing(t)}>
                            <EditIcon />
                          </IconButton>
                        </Tooltip>
                        <Tooltip title={translate('Kaldır')}>
                          <IconButton aria-label={translate('{name} türünü kaldır', { name: t.name })} onClick={() => setArchiving(t)}>
                            <ArchiveIcon />
                          </IconButton>
                        </Tooltip>
                      </TableCell>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </StackedTable>
        </Card>
      )}
      {editing && <TypeDialog type={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
      <ConfirmDialog
        open={!!archiving}
        title={translate('Belge türü kaldırılsın mı?')}
        text={translate('"{name}" yeni belgelerde seçilemez ve takip listesinde görünmez. Kişilerin kartındaki {n} kayıtlı belge silinmez.', { name: archiving?.name ?? '', n: archiving?.documentCount ?? 0 })}
        confirmLabel={translate('Kaldır')}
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
    <Dialog open onClose={save.isPending ? undefined : onClose} fullWidth maxWidth="xs">
      <form onSubmit={submit} noValidate>
        <DialogTitle>{type ? translate('Belge türünü düzenle') : translate('Belge türü ekle')}</DialogTitle>
        <DialogContent>
          <ErrorAlert error={save.error} />
          <Stack spacing={2} sx={{ pt: 1 }}>
            <TextField label={translate('Tür adı')} value={name} onChange={(e) => setName(e.target.value)} autoFocus slotProps={{ htmlInput: { maxLength: 80 } }} placeholder={translate('Hijyen belgesi')} />
            <FormControlLabel control={<Switch checked={hasExpiry} onChange={(e) => setHasExpiry(e.target.checked)} />} label={hasExpiry ? translate('Bitiş tarihi var') : translate('Bitiş tarihi yok')} />
            {hasExpiry && (
              <TextField
                label={translate('Bitişten kaç gün önce uyarılsın')}
                value={warnDays}
                onChange={(e) => setWarnDays(e.target.value.replace(/[^\d]/g, ''))}
                error={!daysOk}
                helperText={daysOk ? translate('Kişiye ve yöneticilerine bildirim gider.') : translate('0 ile 365 arasında bir sayı girin.')}
                slotProps={{ htmlInput: { inputMode: 'numeric' } }}
              />
            )}
            <FormControlLabel control={<Switch checked={required} onChange={(e) => setRequired(e.target.checked)} />} label={required ? translate('Her çalışan için zorunlu') : translate('İsteğe bağlı')} />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} disabled={save.isPending}>{translate('Vazgeç')}</Button>
          <Button type="submit" variant="contained" disabled={save.isPending || name.trim().length < 2 || !daysOk}>
            {translate('Kaydet')}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
