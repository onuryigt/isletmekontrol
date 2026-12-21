/**
 * Şube ağı (genel merkez ağ yönetimi): şubeler (profil, bölge, format,
 * durum ve geçmişi), bölgeler ve bölge kırılımlı ciro, açılış projeleri,
 * şube belgeleri, ürün lansmanı ve çok şubeye tek seferde görev.
 */
import EditIcon from '@mui/icons-material/EditOutlined';
import HistoryIcon from '@mui/icons-material/History';
import {
  Button,
  Card,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Grid,
  IconButton,
  LinearProgress,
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
import { FormEvent, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';

import { ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { ResponsiveTable } from '../../../components/ResponsiveTable';
import { StatTile, StatusBadge } from '../../../components/ui';
import { fmtDate } from '../../../lib/format';
import { type BranchStatus, type NetworkBranch, type NetworkOverview, NETWORK_KEYS, STATUS_LABEL, STATUS_TONE, useNetworkOverview, useStatusHistory } from '../../../lib/network';
import { useAccountMutation, useMembers } from '../../../lib/queries';
import { DispatchTab, DocumentsTab, LaunchesTab, OpeningsTab, RegionsTab } from './NetworkTabs';

const TABS = [
  { key: 'subeler', label: 'Şubeler' },
  { key: 'bolgeler', label: 'Bölgeler ve ciro' },
  { key: 'acilis', label: 'Açılış projeleri' },
  { key: 'belgeler', label: 'Şube belgeleri' },
  { key: 'lansman', label: 'Ürün lansmanı' },
  { key: 'gorev', label: 'Toplu görev' },
] as const;

export function NetworkPage() {
  const [params, setParams] = useSearchParams();
  const tab = TABS.some((t) => t.key === params.get('sekme')) ? params.get('sekme')! : 'subeler';
  const overview = useNetworkOverview();
  return (
    <>
      <PageHeader title="Şube ağı" subtitle="Bölgeler, şube profili ve durumu, açılışlar, belgeler, lansmanlar ve şubelere toplu görev." />
      <Tabs
        value={tab}
        onChange={(_, v) => setParams((p) => { const n = new URLSearchParams(p); n.set('sekme', v); return n; }, { replace: true })}
        variant="scrollable"
        allowScrollButtonsMobile
        sx={{ mb: 2 }}
        data-tour="ag-sekme"
      >
        {TABS.map((t) => <Tab key={t.key} value={t.key} label={t.label} />)}
      </Tabs>
      {overview.isLoading ? <Loading /> : overview.error ? <ErrorAlert error={overview.error} onRetry={() => overview.refetch()} /> : overview.data && (
        <>
          {tab === 'subeler' && <BranchesTab data={overview.data} />}
          {tab === 'bolgeler' && <RegionsTab data={overview.data} />}
          {tab === 'acilis' && <OpeningsTab data={overview.data} />}
          {tab === 'belgeler' && <DocumentsTab data={overview.data} />}
          {tab === 'lansman' && <LaunchesTab data={overview.data} />}
          {tab === 'gorev' && <DispatchTab data={overview.data} />}
        </>
      )}
    </>
  );
}

function BranchesTab({ data }: { data: NetworkOverview }) {
  const [edit, setEdit] = useState<NetworkBranch | null>(null);
  const [status, setStatus] = useState<NetworkBranch | null>(null);
  const [history, setHistory] = useState<NetworkBranch | null>(null);
  const [region, setRegion] = useState('');
  const rows = data.branches.filter((b) => !region || b.regionId === region || b.areaId === region);
  const atRisk = data.branches.filter((b) => b.opening?.atRisk).length;
  const lowCompliance = data.branches.filter((b) => b.status === 'ACTIVE' && b.compliance.percent < 100).length;
  return (
    <Stack spacing={2}>
      <Grid container spacing={2} data-tour="ag-ozet">
        <Grid size={{ xs: 6, md: 3 }}><StatTile label="Şube" value={data.branches.length} /></Grid>
        <Grid size={{ xs: 6, md: 3 }}><StatTile label="Açık" value={data.statuses.find((s) => s.key === 'ACTIVE')?.count ?? 0} /></Grid>
        <Grid size={{ xs: 6, md: 3 }}><StatTile label="Riskli açılış" value={atRisk} trend={atRisk ? 'bad' : 'neutral'} /></Grid>
        <Grid size={{ xs: 6, md: 3 }}><StatTile label="Belgesi eksik açık şube" value={lowCompliance} trend={lowCompliance ? 'bad' : 'neutral'} /></Grid>
      </Grid>
      <TextField select label="Bölge" value={region} onChange={(e) => setRegion(e.target.value)} sx={{ maxWidth: 280 }} slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}>
        <MenuItem value="">Bütün bölgeler</MenuItem>
        {data.regions.map((r) => <MenuItem key={r.id} value={r.id}>{r.parentId ? `— ${r.name}` : r.name}</MenuItem>)}
      </TextField>
      <ResponsiveTable
        label="Şube ağı"
        rows={rows}
        rowKey={(b) => b.branchId}
        empty="Şube yok."
        card={(b) => ({
          title: b.branchName,
          subtitle: [b.regionName, b.areaName, b.formatName].filter(Boolean).join(' · ') || 'Bölge yok',
          badge: <StatusBadge status={STATUS_TONE[b.status]} label={b.statusLabel} />,
          fields: [
            { label: 'Belge uyumu', value: `%${b.compliance.percent}` },
            b.opening && { label: 'Açılış', value: `%${b.opening.percent}${b.opening.atRisk ? ' · riskte' : ''}` },
            !!b.managerName && { label: 'Sorumlu', value: b.managerName },
          ],
          actions: <RowActions b={b} onEdit={setEdit} onStatus={setStatus} onHistory={setHistory} />,
        })}
      >
        <TableContainer component={Card}>
          <Table size="small" aria-label="Şube ağı">
            <TableHead>
              <TableRow>
                <TableCell>Şube</TableCell>
                <TableCell>Bölge / alan</TableCell>
                <TableCell>Format</TableCell>
                <TableCell>Durum</TableCell>
                <TableCell>Açılış</TableCell>
                <TableCell align="right">Belge uyumu</TableCell>
                <TableCell>Sorumlu</TableCell>
                <TableCell align="right" />
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((b) => (
                <TableRow key={b.branchId} hover>
                  <TableCell>
                    <Typography variant="body2" fontWeight={600}>{b.branchName}</Typography>
                    <Typography variant="caption" color="text.secondary">{b.businessName}</Typography>
                  </TableCell>
                  <TableCell>{b.regionName ? `${b.regionName}${b.areaName ? ` › ${b.areaName}` : ''}` : '—'}</TableCell>
                  <TableCell>{b.formatName ?? '—'}</TableCell>
                  <TableCell>
                    <StatusBadge status={STATUS_TONE[b.status]} label={b.statusLabel} />
                    {b.statusSince && <Typography variant="caption" display="block" color="text.secondary">{fmtDate(b.statusSince)} itibarıyla</Typography>}
                  </TableCell>
                  <TableCell>
                    {b.opening ? (
                      <Tooltip title={b.opening.name}>
                        <span>%{b.opening.percent}{b.opening.atRisk ? ' · riskte' : ''}</span>
                      </Tooltip>
                    ) : b.openedOn ? `${fmtDate(b.openedOn)} (${b.ageDays} gün)` : '—'}
                  </TableCell>
                  <TableCell align="right">
                    <Tooltip title={[...b.compliance.missing.map((m) => `Eksik: ${m}`), ...b.compliance.expired.map((m) => `Süresi doldu: ${m}`)].join(' · ') || 'Zorunlu belgeler tamam'}>
                      <span>%{b.compliance.percent}</span>
                    </Tooltip>
                  </TableCell>
                  <TableCell>{b.managerName ?? '—'}</TableCell>
                  <TableCell align="right"><RowActions b={b} onEdit={setEdit} onStatus={setStatus} onHistory={setHistory} /></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      </ResponsiveTable>
      {edit && <ProfileDialog b={edit} data={data} onClose={() => setEdit(null)} />}
      {status && <StatusDialog b={status} onClose={() => setStatus(null)} />}
      {history && <HistoryDialog b={history} onClose={() => setHistory(null)} />}
    </Stack>
  );
}

function RowActions({ b, onEdit, onStatus, onHistory }: { b: NetworkBranch; onEdit(b: NetworkBranch): void; onStatus(b: NetworkBranch): void; onHistory(b: NetworkBranch): void }) {
  return (
    <Stack direction="row" spacing={0.5} justifyContent="flex-end">
      {b.canEdit && <IconButton size="small" aria-label={`${b.branchName} profilini düzenle`} onClick={() => onEdit(b)}><EditIcon fontSize="small" /></IconButton>}
      {b.canEdit && <Button size="small" onClick={() => onStatus(b)}>Durum</Button>}
      <IconButton size="small" aria-label={`${b.branchName} durum geçmişi`} onClick={() => onHistory(b)}><HistoryIcon fontSize="small" /></IconButton>
    </Stack>
  );
}

const numOrNull = (s: string) => (s.trim() ? Number(s) : null);

function ProfileDialog({ b, data, onClose }: { b: NetworkBranch; data: NetworkOverview; onClose(): void }) {
  const members = useMembers();
  const [f, setF] = useState({
    regionId: b.areaId ?? b.regionId ?? '',
    formatId: b.formatId ?? '',
    openedOn: b.openedOn ?? '',
    areaM2: b.areaM2?.toString() ?? '',
    seats: b.seats?.toString() ?? '',
    phone: b.phone ?? '',
    managerMembershipId: b.managerMembershipId ?? '',
    note: b.note ?? '',
  });
  const save = useAccountMutation((api, body: unknown) => api.put(`/network/branches/${b.branchId}/profile`, body), NETWORK_KEYS);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate(
      { regionId: f.regionId || null, formatId: f.formatId || null, openedOn: f.openedOn || null, areaM2: numOrNull(f.areaM2), seats: numOrNull(f.seats), phone: f.phone || null, managerMembershipId: f.managerMembershipId || null, note: f.note || null },
      { onSuccess: onClose },
    );
  };
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm" component="form" onSubmit={submit}>
      <DialogTitle>{b.branchName} profili</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          {save.error && <ErrorAlert error={save.error} />}
          <TextField select label="Bölge / alan" value={f.regionId} onChange={set('regionId')} slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}>
            <MenuItem value="">Bölge yok</MenuItem>
            {data.regions.map((r) => <MenuItem key={r.id} value={r.id}>{r.parentId ? `— ${r.name}` : r.name}</MenuItem>)}
          </TextField>
          <TextField select label="Format" value={f.formatId} onChange={set('formatId')} slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}>
            <MenuItem value="">Format yok</MenuItem>
            {data.formats.map((x) => <MenuItem key={x.id} value={x.id}>{x.name}</MenuItem>)}
          </TextField>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField label="Açılış günü" type="date" value={f.openedOn} onChange={set('openedOn')} slotProps={{ inputLabel: { shrink: true } }} fullWidth />
            <TextField label="Alan (m²)" value={f.areaM2} onChange={set('areaM2')} inputMode="numeric" fullWidth />
            <TextField label="Oturma kapasitesi" value={f.seats} onChange={set('seats')} inputMode="numeric" fullWidth />
          </Stack>
          <TextField label="Telefon" value={f.phone} onChange={set('phone')} />
          <TextField select label="Şube sorumlusu" value={f.managerMembershipId} onChange={set('managerMembershipId')} slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}>
            <MenuItem value="">Seçilmedi</MenuItem>
            {(members.data ?? []).filter((m) => m.status === 'ACTIVE').map((m) => <MenuItem key={m.id} value={m.id}>{m.user.fullName}</MenuItem>)}
          </TextField>
          <TextField label="Not" value={f.note} onChange={set('note')} multiline minRows={2} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Vazgeç</Button>
        <Button type="submit" variant="contained" disabled={save.isPending}>Kaydet</Button>
      </DialogActions>
    </Dialog>
  );
}

function StatusDialog({ b, onClose }: { b: NetworkBranch; onClose(): void }) {
  const [to, setTo] = useState<BranchStatus | ''>('');
  const [effectiveOn, setEffectiveOn] = useState('');
  const [reason, setReason] = useState('');
  const save = useAccountMutation((api, body: unknown) => api.post(`/network/branches/${b.branchId}/status`, body), [...NETWORK_KEYS, 'network-status-history']);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!to) return;
    save.mutate({ status: to, effectiveOn: effectiveOn || undefined, reason: reason || undefined }, { onSuccess: onClose });
  };
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="xs" component="form" onSubmit={submit}>
      <DialogTitle>{b.branchName}: durum değiştir</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          {save.error && <ErrorAlert error={save.error} />}
          <Typography variant="body2">Şu an: <strong>{b.statusLabel}</strong></Typography>
          <TextField select required label="Yeni durum" value={to} onChange={(e) => setTo(e.target.value as BranchStatus)}>
            {b.nextStatuses.map((s) => <MenuItem key={s} value={s}>{STATUS_LABEL[s]}</MenuItem>)}
          </TextField>
          <TextField label="Geçerlilik günü" type="date" value={effectiveOn} onChange={(e) => setEffectiveOn(e.target.value)} helperText="Boşsa bugün. İleri bir gün de seçebilirsiniz." slotProps={{ inputLabel: { shrink: true } }} />
          <TextField label="Neden" value={reason} onChange={(e) => setReason(e.target.value)} required={to === 'CLOSED'} multiline minRows={2} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Vazgeç</Button>
        <Button type="submit" variant="contained" disabled={!to || save.isPending}>Kaydet</Button>
      </DialogActions>
    </Dialog>
  );
}

function HistoryDialog({ b, onClose }: { b: NetworkBranch; onClose(): void }) {
  const q = useStatusHistory(b.branchId);
  const rows = useMemo(() => q.data ?? [], [q.data]);
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle>{b.branchName}: durum geçmişi</DialogTitle>
      <DialogContent>
        {q.isLoading ? <LinearProgress /> : q.error ? <ErrorAlert error={q.error} /> : !rows.length ? (
          <Typography color="text.secondary">Henüz durum değişikliği yok.</Typography>
        ) : (
          <Stack spacing={1.5}>
            {rows.map((r) => (
              <Card key={r.id} variant="outlined" sx={{ p: 1.5 }}>
                <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap">
                  <Typography variant="body2" fontWeight={600}>{fmtDate(r.effectiveOn)}</Typography>
                  <Typography variant="body2">{r.fromLabel ?? '—'} → {r.toLabel}</Typography>
                  <Typography variant="caption" color="text.secondary">{r.durationDays} gün sürdü</Typography>
                </Stack>
                {r.reason && <Typography variant="body2" color="text.secondary">{r.reason}</Typography>}
                {r.changedByName && <Typography variant="caption" color="text.secondary">{r.changedByName}</Typography>}
              </Card>
            ))}
          </Stack>
        )}
      </DialogContent>
      <DialogActions><Button onClick={onClose}>Kapat</Button></DialogActions>
    </Dialog>
  );
}
