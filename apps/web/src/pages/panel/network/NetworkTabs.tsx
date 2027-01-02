/**
 * Şube ağı sekmeleri: bölgeler ve ciro, açılış projeleri, şube belgeleri,
 * ürün lansmanı, toplu görev.
 */
import AddIcon from '@mui/icons-material/Add';
import ArchiveIcon from '@mui/icons-material/ArchiveOutlined';
import AttachFileIcon from '@mui/icons-material/AttachFile';
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import {
  Alert,
  Box,
  Button,
  Card,
  Checkbox,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  FormControlLabel,
  Grid,
  IconButton,
  LinearProgress,
  ListSubheader,
  MenuItem,
  Stack,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import { FormEvent, useMemo, useRef, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { ConfirmDialog, EmptyState, ErrorAlert, Loading } from '../../../components/common';
import { ResponsiveTable } from '../../../components/ResponsiveTable';
import { StatTile, StatusBadge } from '../../../components/ui';
import { saveBlob } from '../../../lib/download';
import { fmtChange, fmtDate, fmtDateTime, fmtMoney, fmtPct } from '../../../lib/format';
import {
  type BranchDoc,
  DOC_STATUS,
  groupByRegion,
  type Launch,
  NETWORK_KEYS,
  type NetworkOverview,
  type OpeningProject,
  type Target,
  useBranchDocs,
  useBranchRegions,
  useDispatches,
  useLaunchItems,
  useLaunches,
  useOpenings,
  useRegionSales,
} from '../../../lib/network';
import { useAccountMutation, useMembers, useTaskDay } from '../../../lib/queries';
import { useAccess } from '../../../lib/session';
import { todayKey } from '../../../lib/personnel';
import { isTaskHq } from '../../../lib/taskFlow';
import { useSession } from '../../../lib/session';
import { t as translate } from '../../../i18n';

const shiftDay = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** Geri alınamayan silmeden önce ne olacağını söyleyip sorar. */
interface Removal { title: string; text: string; confirm: string; id: string }

function RemoveDialog({ value, pending, error, onClose, onConfirm }: { value: Removal | null; pending: boolean; error: unknown; onClose(): void; onConfirm(id: string): void }) {
  return <ConfirmDialog open={!!value} title={value?.title ?? ''} text={value?.text ?? ''} confirmLabel={value?.confirm ?? ''} danger busy={pending} error={error} onClose={onClose} onConfirm={() => { if (value) onConfirm(value.id); }} />;
}

// ---------------------------------------------------------------------------
// Hedef seçici (şube, bölge, format)
// ---------------------------------------------------------------------------

function TargetPicker({ data, value, onChange }: { data: NetworkOverview; value: Target; onChange(t: Target): void }) {
  const regions = useBranchRegions();
  const groups = groupByRegion(data.branches.map((b) => ({ id: b.branchId, name: b.branchName })), regions.data);
  return (
    <Stack spacing={2}>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
        <TextField select fullWidth label={translate('Bölgeler')} value={value.regionIds ?? []} slotProps={{ select: { multiple: true } }}
          onChange={(e) => onChange({ ...value, regionIds: e.target.value as unknown as string[] })}>
          {data.regions.map((r) => <MenuItem key={r.id} value={r.id}>{r.parentId ? `— ${r.name}` : r.name}</MenuItem>)}
        </TextField>
        <TextField select fullWidth label={translate('Formatlar')} value={value.formatIds ?? []} slotProps={{ select: { multiple: true } }}
          onChange={(e) => onChange({ ...value, formatIds: e.target.value as unknown as string[] })}>
          {data.formats.map((f) => <MenuItem key={f.id} value={f.id}>{f.name}</MenuItem>)}
        </TextField>
      </Stack>
      <TextField select fullWidth label={translate('Şubeler')} value={value.branchIds ?? []} slotProps={{ select: { multiple: true } }}
        onChange={(e) => onChange({ ...value, branchIds: e.target.value as unknown as string[] })}>
        {groups.flatMap((g) => [
          ...(g.label ? [<ListSubheader key={`h:${g.label}`}>{g.label}</ListSubheader>] : []),
          ...g.items.map((b) => <MenuItem key={b.id} value={b.id}>{b.name}</MenuItem>),
        ])}
      </TextField>
      <FormControlLabel control={<Switch checked={!!value.includeInactive} onChange={(e) => onChange({ ...value, includeInactive: e.target.checked })} />} label={translate('Planlanan, geçici kapalı ve kapanan şubeler de girsin')} />
    </Stack>
  );
}

const emptyTarget = (t: Target) => !t.branchIds?.length && !t.regionIds?.length && !t.formatIds?.length;

// ---------------------------------------------------------------------------
// Bölgeler ve ciro
// ---------------------------------------------------------------------------

export function RegionsTab({ data }: { data: NetworkOverview }) {
  const members = useMembers(data.canManageNetwork);
  const [to, setTo] = useState(shiftDay(todayKey(), -1));
  const [from, setFrom] = useState(shiftDay(todayKey(), -7));
  const sales = useRegionSales(from, to);
  const [region, setRegion] = useState<{ id?: string; name: string; code: string; parentId: string; managerMembershipId: string } | null>(null);
  const [format, setFormat] = useState<{ id?: string; name: string; description: string } | null>(null);
  const saveRegion = useAccountMutation((api, r: NonNullable<typeof region>) => {
    const body = { name: r.name, code: r.code || null, parentId: r.parentId || null, managerMembershipId: r.managerMembershipId || null };
    return r.id ? api.put(`/network/regions/${r.id}`, body) : api.post('/network/regions', body);
  }, NETWORK_KEYS);
  const archiveRegion = useAccountMutation((api, id: string) => api.delete(`/network/regions/${id}`), NETWORK_KEYS);
  const saveFormat = useAccountMutation((api, f: NonNullable<typeof format>) => {
    const body = { name: f.name, description: f.description || null };
    return f.id ? api.put(`/network/formats/${f.id}`, body) : api.post('/network/formats', body);
  }, NETWORK_KEYS);
  const archiveFormat = useAccountMutation((api, id: string) => api.delete(`/network/formats/${id}`), NETWORK_KEYS);
  const tops = data.regions.filter((r) => !r.parentId);
  const [dropRegion, setDropRegion] = useState<Removal | null>(null);
  const [dropFormat, setDropFormat] = useState<Removal | null>(null);
  const askRegion = (r: { id: string; name: string }) => { archiveRegion.reset(); setDropRegion({ id: r.id, title: translate('{name} arşivlensin mi?', { name: r.name }), text: translate('Bölge ve altındaki alanlar arşivlenir, şubeleri bölgesiz kalır. Bölge sorumlusu bu şubelere bölgesi üzerinden ulaşamaz.'), confirm: translate('Arşivle') }); };
  const askFormat = (f: { id: string; name: string }) => { archiveFormat.reset(); setDropFormat({ id: f.id, title: translate('{name} arşivlensin mi?', { name: f.name }), text: translate('Arşivlenen format seçimlerden kalkar; bu formattaki şubeler formatsız kalır.'), confirm: translate('Arşivle') }); };
  return (
    <Stack spacing={3}>
      <Card sx={{ p: 2 }} data-tour="ag-bolge">
        <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1 }}>
          <Typography variant="h6" component="h2">{translate('Bölgeler ve alanlar')}</Typography>
          {data.canManageNetwork && <Button startIcon={<AddIcon />} onClick={() => setRegion({ name: '', code: '', parentId: '', managerMembershipId: '' })}>{translate('Bölge ekle')}</Button>}
        </Stack>
        <RemoveDialog value={dropRegion} pending={archiveRegion.isPending} error={archiveRegion.error} onClose={() => setDropRegion(null)} onConfirm={(id) => archiveRegion.mutate(id, { onSuccess: () => setDropRegion(null) })} />
        {!data.regions.length ? <Typography color="text.secondary">{translate('Henüz bölge yok. Bölge ekleyin, alanları bir bölgenin altına koyun.')}</Typography> : (
          <Stack spacing={1}>
            {tops.map((r) => (
              <Box key={r.id}>
                <RegionLine r={r} canEdit={data.canManageNetwork} onEdit={() => setRegion({ id: r.id, name: r.name, code: r.code ?? '', parentId: '', managerMembershipId: r.managerMembershipId ?? '' })} onArchive={() => askRegion(r)} />
                {data.regions.filter((a) => a.parentId === r.id).map((a) => (
                  <Box key={a.id} sx={{ pl: 3 }}>
                    <RegionLine r={a} canEdit={data.canManageNetwork} onEdit={() => setRegion({ id: a.id, name: a.name, code: a.code ?? '', parentId: r.id, managerMembershipId: a.managerMembershipId ?? '' })} onArchive={() => askRegion(a)} />
                  </Box>
                ))}
              </Box>
            ))}
          </Stack>
        )}
      </Card>

      <Card sx={{ p: 2 }}>
        <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1 }}>
          <Typography variant="h6" component="h2">{translate('Şube formatları')}</Typography>
          {data.canManageNetwork && <Button startIcon={<AddIcon />} onClick={() => setFormat({ name: '', description: '' })}>{translate('Format ekle')}</Button>}
        </Stack>
        <RemoveDialog value={dropFormat} pending={archiveFormat.isPending} error={archiveFormat.error} onClose={() => setDropFormat(null)} onConfirm={(id) => archiveFormat.mutate(id, { onSuccess: () => setDropFormat(null) })} />
        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
          {data.formats.map((f) => (
            <Chip key={f.id} label={translate('{name} · {branchCount} şube', { name: f.name, branchCount: f.branchCount })} onClick={data.canManageNetwork ? () => setFormat({ id: f.id, name: f.name, description: f.description ?? '' }) : undefined}
              onDelete={data.canManageNetwork ? () => askFormat(f) : undefined} />
          ))}
          {!data.formats.length && <Typography color="text.secondary">{translate('Henüz format yok (cadde, AVM, kiosk ...).')}</Typography>}
        </Stack>
      </Card>

      <Card sx={{ p: 2 }} data-tour="ag-ciro">
        <Typography variant="h6" component="h2" sx={{ mb: 1 }}>{translate('Bölge kırılımlı ciro')}</Typography>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} sx={{ mb: 2 }}>
          <TextField label={translate('Başlangıç')} type="date" value={from} onChange={(e) => setFrom(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
          <TextField label={translate('Bitiş')} type="date" value={to} onChange={(e) => setTo(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
        </Stack>
        {sales.isLoading ? <Loading /> : sales.error ? <ErrorAlert error={sales.error} onRetry={() => sales.refetch()} /> : sales.data && (
          <>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
              {translate('Toplam {tutar}', { tutar: fmtMoney(sales.data.total) })} · {translate('Kıyas: {aralik}', { aralik: `${fmtDate(sales.data.previous.from)} – ${fmtDate(sales.data.previous.to)}` })}
            </Typography>
            <ResponsiveTable
              label={translate('Bölge cirosu')}
              rows={[...sales.data.regions, ...sales.data.areas]}
              rowKey={(r) => `${r.areaName ? 'a' : 'r'}:${r.key}`}
              empty={translate('Bu aralıkta satış yok.')}
              card={(r) => ({
                title: r.areaName ? `${r.regionName} › ${r.areaName}` : r.regionName,
                amount: fmtMoney(r.revenue),
                fields: [
                  { label: translate('Şube'), value: r.branches },
                  { label: translate('Şube başına'), value: fmtMoney(r.averagePerBranch) },
                  { label: translate('Pay'), value: fmtPct(r.sharePct, 2) },
                  { label: translate('Önceki döneme göre'), value: fmtChange(r.changePct) },
                ],
              })}
            >
              <TableContainer>
                <Table size="small" aria-label={translate('Bölge cirosu')}>
                  <TableHead>
                    <TableRow>
                      <TableCell>{translate('Bölge / alan')}</TableCell>
                      <TableCell align="right">{translate('Şube')}</TableCell>
                      <TableCell align="right">{translate('Ciro')}</TableCell>
                      <TableCell align="right">{translate('Şube başına')}</TableCell>
                      <TableCell align="right">{translate('Ortalama fiş')}</TableCell>
                      <TableCell align="right">{translate('Pay')}</TableCell>
                      <TableCell align="right">{translate('Önceki döneme göre')}</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {[...sales.data.regions, ...sales.data.areas].map((r) => (
                      <TableRow key={`${r.areaName ? 'a' : 'r'}:${r.key}`}>
                        <TableCell sx={{ pl: r.areaName ? 4 : 2 }}>{r.areaName ? `${r.regionName} › ${r.areaName}` : r.regionName}</TableCell>
                        <TableCell align="right">{r.branches}</TableCell>
                        <TableCell align="right">{fmtMoney(r.revenue)}</TableCell>
                        <TableCell align="right">{fmtMoney(r.averagePerBranch)}</TableCell>
                        <TableCell align="right">{fmtMoney(r.averageTicket)}</TableCell>
                        <TableCell align="right">{fmtPct(r.sharePct, 2)}</TableCell>
                        <TableCell align="right">{fmtChange(r.changePct)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
            </ResponsiveTable>
          </>
        )}
      </Card>

      {region && (
        <Dialog open onClose={saveRegion.isPending ? undefined : () => setRegion(null)} fullWidth maxWidth="xs" component="form" onSubmit={(e: FormEvent) => { e.preventDefault(); saveRegion.mutate(region, { onSuccess: () => setRegion(null) }); }}>
          <DialogTitle>{region.id ? translate('Bölgeyi düzenle') : translate('Bölge ekle')}</DialogTitle>
          <DialogContent>
            <Stack spacing={2} sx={{ mt: 1 }}>
              {saveRegion.error && <ErrorAlert error={saveRegion.error} />}
              <TextField required label={translate('Ad')} value={region.name} onChange={(e) => setRegion({ ...region, name: e.target.value })} />
              <TextField label={translate('Kod')} value={region.code} onChange={(e) => setRegion({ ...region, code: e.target.value })} />
              <TextField select label={translate('Üst bölge')} value={region.parentId} onChange={(e) => setRegion({ ...region, parentId: e.target.value })} helperText={translate('Seçerseniz bu kayıt o bölgenin alanı olur.')} slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}>
                <MenuItem value="">{translate('Yok (bölge)')}</MenuItem>
                {tops.filter((t) => t.id !== region.id).map((t) => <MenuItem key={t.id} value={t.id}>{t.name}</MenuItem>)}
              </TextField>
              <TextField select label={translate('Bölge sorumlusu')} helperText={translate('Seçtiğiniz kişi, kendi rolünün izinleriyle bu bölgedeki bütün şubeleri görür ve yönetir.')} value={region.managerMembershipId} onChange={(e) => setRegion({ ...region, managerMembershipId: e.target.value })} slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}>
                <MenuItem value="">{translate('Seçilmedi')}</MenuItem>
                {/* Yalnız kasada çalışan kişi panele giremez; bölge ona şube açmaz. */}
                {(members.data ?? []).filter((m) => m.status === 'ACTIVE' && (m.loginType !== 'TILL' || m.id === region.managerMembershipId)).map((m) => <MenuItem key={m.id} value={m.id}>{m.user.fullName}</MenuItem>)}
              </TextField>
            </Stack>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setRegion(null)} disabled={saveRegion.isPending}>{translate('Vazgeç')}</Button>
            <Button type="submit" variant="contained" disabled={saveRegion.isPending}>{translate('Kaydet')}</Button>
          </DialogActions>
        </Dialog>
      )}
      {format && (
        <Dialog open onClose={saveFormat.isPending ? undefined : () => setFormat(null)} fullWidth maxWidth="xs" component="form" onSubmit={(e: FormEvent) => { e.preventDefault(); saveFormat.mutate(format, { onSuccess: () => setFormat(null) }); }}>
          <DialogTitle>{format.id ? translate('Formatı düzenle') : translate('Format ekle')}</DialogTitle>
          <DialogContent>
            <Stack spacing={2} sx={{ mt: 1 }}>
              {saveFormat.error && <ErrorAlert error={saveFormat.error} />}
              <TextField required label={translate('Ad')} value={format.name} onChange={(e) => setFormat({ ...format, name: e.target.value })} />
              <TextField label={translate('Açıklama')} value={format.description} onChange={(e) => setFormat({ ...format, description: e.target.value })} />
            </Stack>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setFormat(null)} disabled={saveFormat.isPending}>{translate('Vazgeç')}</Button>
            <Button type="submit" variant="contained" disabled={saveFormat.isPending}>{translate('Kaydet')}</Button>
          </DialogActions>
        </Dialog>
      )}
    </Stack>
  );
}

function RegionLine({ r, canEdit, onEdit, onArchive }: { r: NetworkOverview['regions'][number]; canEdit: boolean; onEdit(): void; onArchive(): void }) {
  return (
    <Stack direction="row" alignItems="center" spacing={1} useFlexGap flexWrap="wrap" sx={{ py: 0.5 }}>
      <Typography fontWeight={r.parentId ? 400 : 600}>{r.name}</Typography>
      {r.code && <Chip size="small" label={r.code} />}
      <Typography variant="body2" color="text.secondary">{translate('{n} şube', { n: r.branchCount })}{r.managerName ? ` · ${r.managerName}` : ''}</Typography>
      <Box sx={{ flex: 1 }} />
      {canEdit && <Button size="small" onClick={onEdit}>{translate('Düzenle')}</Button>}
      {canEdit && <IconButton size="small" aria-label={translate('{name} arşivle', { name: r.name })} onClick={onArchive}><ArchiveIcon fontSize="small" /></IconButton>}
    </Stack>
  );
}

// ---------------------------------------------------------------------------
// Açılış projeleri
// ---------------------------------------------------------------------------

export function OpeningsTab({ data }: { data: NetworkOverview }) {
  const q = useOpenings();
  const members = useMembers();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ branchId: '', name: '', targetOn: '', ownerMembershipId: '' });
  const create = useAccountMutation((api, body: unknown) => api.post('/network/openings', body), NETWORK_KEYS);
  const editable = data.branches.filter((b) => b.canEdit);
  return (
    <Stack spacing={2} data-tour="ag-acilis">
      <Stack direction="row" justifyContent="flex-end">
        {editable.length > 0 && <Button variant="contained" startIcon={<AddIcon />} onClick={() => setOpen(true)}>{translate('Açılış projesi')}</Button>}
      </Stack>
      {q.isLoading ? <Loading /> : q.error ? <ErrorAlert error={q.error} onRetry={() => q.refetch()} /> : !q.data?.length ? (
        <EmptyState title={translate('Açılış projesi yok')} text={translate('Yeni şube için proje açın: hazır aşama listesi hedef güne göre takvimlenir, adımları şubede göreve çevirebilirsiniz.')} />
      ) : q.data.map((p) => <ProjectCard key={p.id} p={p} />)}
      {open && (
        <Dialog open onClose={create.isPending ? undefined : () => setOpen(false)} fullWidth maxWidth="xs" component="form" onSubmit={(e: FormEvent) => {
          e.preventDefault();
          create.mutate({ branchId: form.branchId, name: form.name, targetOn: form.targetOn || null, ownerMembershipId: form.ownerMembershipId || null }, { onSuccess: () => setOpen(false) });
        }}>
          <DialogTitle>{translate('Açılış projesi')}</DialogTitle>
          <DialogContent>
            <Stack spacing={2} sx={{ mt: 1 }}>
              {create.error && <ErrorAlert error={create.error} />}
              <TextField select required label={translate('Şube')} value={form.branchId} onChange={(e) => setForm({ ...form, branchId: e.target.value })}>
                {editable.map((b) => <MenuItem key={b.branchId} value={b.branchId}>{b.branchName}</MenuItem>)}
              </TextField>
              <TextField required label={translate('Proje adı')} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
              <TextField label={translate('Hedef açılış günü')} type="date" value={form.targetOn} onChange={(e) => setForm({ ...form, targetOn: e.target.value })} helperText={translate('Verilirse adımların son günü bu tarihten geriye sayılır.')} slotProps={{ inputLabel: { shrink: true } }} />
              <TextField select label={translate('Proje sorumlusu')} value={form.ownerMembershipId} onChange={(e) => setForm({ ...form, ownerMembershipId: e.target.value })} slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}>
                <MenuItem value="">{translate('Seçilmedi')}</MenuItem>
                {(members.data ?? []).filter((m) => m.status === 'ACTIVE').map((m) => <MenuItem key={m.id} value={m.id}>{m.user.fullName}</MenuItem>)}
              </TextField>
            </Stack>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setOpen(false)} disabled={create.isPending}>{translate('Vazgeç')}</Button>
            <Button type="submit" variant="contained" disabled={create.isPending}>{translate('Oluştur')}</Button>
          </DialogActions>
        </Dialog>
      )}
    </Stack>
  );
}

function ProjectCard({ p }: { p: OpeningProject }) {
  const members = useMembers(p.canEdit);
  const [step, setStep] = useState({ phase: '', title: '', dueOn: '', assigneeMembershipId: '' });
  const update = useAccountMutation((api, v: { stepId: string; body: unknown }) => api.patch(`/network/openings/${p.id}/steps/${v.stepId}`, v.body), NETWORK_KEYS);
  const toTask = useAccountMutation((api, stepId: string) => api.post(`/network/openings/${p.id}/steps/${stepId}/task`), NETWORK_KEYS);
  const remove = useAccountMutation((api, stepId: string) => api.delete(`/network/openings/${p.id}/steps/${stepId}`), NETWORK_KEYS);
  const add = useAccountMutation((api, body: unknown) => api.post(`/network/openings/${p.id}/steps`, body), NETWORK_KEYS);
  const finish = useAccountMutation((api, status: string) => api.patch(`/network/openings/${p.id}`, { status }), NETWORK_KEYS);
  const [drop, setDrop] = useState<Removal | null>(null);
  const phases = [...new Set(p.steps.map((s) => s.phase))];
  const err = update.error ?? toTask.error ?? add.error ?? finish.error;
  return (
    <Card sx={{ p: 2 }}>
      <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" spacing={1}>
        <Box>
          <Typography variant="h6" component="h2">{p.name}</Typography>
          <Typography variant="body2" color="text.secondary">
            {p.branchName}{p.targetOn ? ` · ${translate('Hedef {tarih}', { tarih: fmtDate(p.targetOn) })}` : ''}{p.progress.daysToTarget !== null ? ` (${translate('{n} gün', { n: p.progress.daysToTarget })})` : ''}{p.ownerName ? ` · ${p.ownerName}` : ''}
          </Typography>
        </Box>
        <Stack direction="row" spacing={1} alignItems="center">
          {p.status !== 'ACTIVE' ? <StatusBadge status={p.status === 'DONE' ? 'ahead' : 'locked'} label={p.status === 'DONE' ? translate('Tamamlandı') : translate('İptal|durum')} />
            : p.progress.atRisk ? <StatusBadge status="critical" label={translate('Riskte · {overdueCount} adım gecikti', { overdueCount: p.progress.overdueCount })} /> : <StatusBadge status="ontrack" label={translate('Planda')} />}
          {p.canEdit && p.status === 'ACTIVE' && <Button size="small" disabled={p.progress.done < p.progress.total} onClick={() => finish.mutate('DONE')}>{translate('Bitir')}</Button>}
        </Stack>
      </Stack>
      <LinearProgress variant="determinate" value={p.progress.percent} sx={{ my: 1.5 }} aria-label={translate('{name} ilerleme', { name: p.name })} />
      <Typography variant="caption" color="text.secondary">{fmtPct(p.progress.percent, 2)} · {translate('{yapilan}/{toplam} adım', { yapilan: p.progress.done, toplam: p.progress.total })}{p.progress.maxLateDays ? ` · ${translate('en uzun gecikme {n} gün', { n: p.progress.maxLateDays })}` : ''}</Typography>
      {err && <ErrorAlert error={err} />}
      <RemoveDialog value={drop} pending={remove.isPending} error={remove.error} onClose={() => setDrop(null)} onConfirm={(id) => remove.mutate(id, { onSuccess: () => setDrop(null) })} />
      {phases.map((phase) => (
        <Box key={phase} sx={{ mt: 1.5 }}>
          <Typography variant="subtitle2">{phase}</Typography>
          {p.steps.filter((s) => s.phase === phase).map((s) => (
            <Stack key={s.id} direction="row" alignItems="center" spacing={1} sx={{ py: 0.25 }} flexWrap="wrap">
              <Checkbox size="small" checked={!!s.doneAt} disabled={!p.canEdit || p.status !== 'ACTIVE'} onChange={(e) => update.mutate({ stepId: s.id, body: { done: e.target.checked } })} slotProps={{ input: { 'aria-label': s.title } }} />
              <Typography variant="body2" sx={{ textDecoration: s.doneAt ? 'line-through' : undefined, flex: 1, minWidth: 160 }}>{s.title}</Typography>
              {s.dueOn && <Typography variant="caption" color={s.late ? 'error' : 'text.secondary'}>{fmtDate(s.dueOn)}</Typography>}
              {s.assigneeName && <Chip size="small" label={s.assigneeName} />}
              {s.taskId && <Chip size="small" color="info" label={translate('Görevde')} />}
              {p.canEdit && !s.doneAt && !s.taskId && p.status === 'ACTIVE' && <Button size="small" onClick={() => toTask.mutate(s.id)}>{translate('Göreve çevir')}</Button>}
              {p.canEdit && p.status === 'ACTIVE' && <IconButton size="small" aria-label={translate('{title} sil', { title: s.title })} onClick={() => { remove.reset(); setDrop({ id: s.id, title: translate('{title} silinsin mi?', { title: s.title }), text: translate('Adım açılış projesinden kalkar; geri alınamaz.'), confirm: translate('Sil') }); }}><DeleteIcon fontSize="small" /></IconButton>}
            </Stack>
          ))}
        </Box>
      ))}
      {p.canEdit && p.status === 'ACTIVE' && (
        <Stack component="form" direction={{ xs: 'column', md: 'row' }} spacing={1} useFlexGap flexWrap={{ md: 'wrap' }} sx={{ mt: 2 }} onSubmit={(e: FormEvent) => {
          e.preventDefault();
          add.mutate({ phase: step.phase, title: step.title, dueOn: step.dueOn || null, assigneeMembershipId: step.assigneeMembershipId || null }, { onSuccess: () => setStep({ phase: step.phase, title: '', dueOn: '', assigneeMembershipId: '' }) });
        }}>
          <TextField size="small" required label={translate('Aşama')} value={step.phase} onChange={(e) => setStep({ ...step, phase: e.target.value })} />
          <TextField size="small" required label={translate('Adım')} value={step.title} onChange={(e) => setStep({ ...step, title: e.target.value })} sx={{ flex: { md: '1 1 240px' } }} />
          <TextField size="small" type="date" label={translate('Son gün')} value={step.dueOn} onChange={(e) => setStep({ ...step, dueOn: e.target.value })} slotProps={{ inputLabel: { shrink: true } }} />
          <TextField size="small" select label={translate('Sorumlu')} value={step.assigneeMembershipId} onChange={(e) => setStep({ ...step, assigneeMembershipId: e.target.value })} sx={{ minWidth: 160 }} slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}>
            <MenuItem value="">—</MenuItem>
            {(members.data ?? []).filter((m) => m.status === 'ACTIVE').map((m) => <MenuItem key={m.id} value={m.id}>{m.user.fullName}</MenuItem>)}
          </TextField>
          <Button type="submit" disabled={add.isPending}>{translate('Adım ekle')}</Button>
        </Stack>
      )}
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Şube belgeleri
// ---------------------------------------------------------------------------

export function DocumentsTab({ data }: { data: NetworkOverview }) {
  const q = useBranchDocs();
  const { api } = useSession();
  const [status, setStatus] = useState('');
  const [edit, setEdit] = useState<Partial<BranchDoc> & { branchId: string } | null>(null);
  const [drop, setDrop] = useState<Removal | null>(null);
  const askRemove = (d: BranchDoc) => { remove.reset(); setDrop({ id: d.id, title: translate('{title} silinsin mi?', { title: d.title }), text: d.hasFile ? translate('{sube} şubesinin belgesi, yüklenen dosyasıyla birlikte kalıcı olarak silinir.', { sube: d.branchName }) : translate('{sube} şubesinin belge kaydı kalıcı olarak silinir.', { sube: d.branchName }), confirm: translate('Sil') }); };
  const fileRef = useRef<HTMLInputElement>(null);
  const [uploadFor, setUploadFor] = useState<string | null>(null);
  const save = useAccountMutation((api, d: NonNullable<typeof edit>) => {
    const body = { kind: d.kind, title: d.title, number: d.number || null, issuedOn: d.issuedOn || null, expiresOn: d.expiresOn || null, warnDays: d.warnDays ?? 30, note: d.note || null };
    return d.id ? api.patch(`/network/documents/${d.id}`, body) : api.post('/network/documents', { ...body, branchId: d.branchId });
  }, NETWORK_KEYS);
  const remove = useAccountMutation((api, id: string) => api.delete(`/network/documents/${id}`), NETWORK_KEYS);
  const upload = useAccountMutation((api, v: { id: string; file: File }) => {
    const form = new FormData();
    form.append('file', v.file);
    return api.upload(`/network/documents/${v.id}/file`, form);
  }, NETWORK_KEYS);
  const download = async (d: BranchDoc) => {
    const r = await api.download(`/network/documents/${d.id}/file`, d.fileName ?? 'belge');
    saveBlob(r.blob, r.filename);
  };
  const rows = useMemo(() => (q.data?.documents ?? []).filter((d) => !status || d.status === status), [q.data, status]);
  const editable = data.branches.filter((b) => b.canEdit);
  if (q.isLoading) return <Loading />;
  if (q.error) return <ErrorAlert error={q.error} onRetry={() => q.refetch()} />;
  const docs = q.data!;
  const add = (branchId: string, kind = docs.kinds[0]) => { save.reset(); setEdit({ branchId, kind: kind.key, title: kind.label, warnDays: 30 }); };
  const kindLabel = (key?: string) => docs.kinds.find((k) => k.key === key)?.label ?? '';
  return (
    <Stack spacing={2} data-tour="ag-belge">
      <Grid container spacing={2}>
        <Grid size={{ xs: 4 }}><StatTile label={translate('Süresi dolan|durum')} value={docs.counts.expired} trend={docs.counts.expired ? 'bad' : 'neutral'} /></Grid>
        <Grid size={{ xs: 4 }}><StatTile label={translate('Süresi yaklaşan')} value={docs.counts.expiring} /></Grid>
        <Grid size={{ xs: 4 }}><StatTile label={translate('Belge')} value={docs.counts.total} /></Grid>
      </Grid>
      <Card sx={{ p: 2 }} data-tour="ag-uyum">
        <Typography variant="h6" component="h2">{translate('Zorunlu belge uyumu')}</Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
          {translate('Zorunlu türler: {turler}.', { turler: docs.kinds.filter((k) => k.required).map((k) => k.label).join(', ') })}
        </Typography>
        <Stack divider={<Divider />} spacing={1.5}>
          {docs.compliance.map((c) => {
            const mine = editable.some((b) => b.branchId === c.branchId);
            return (
              <Box key={c.branchId}>
                <Stack direction="row" spacing={1.5} alignItems="center">
                  <Typography sx={{ flex: { xs: 1, sm: '0 0 160px' }, minWidth: 0 }} fontWeight={600}><bdi>{c.branchName}</bdi></Typography>
                  <LinearProgress variant="determinate" value={c.percent} sx={{ flex: 1 }} color={c.percent === 100 ? 'success' : c.percent >= 50 ? 'warning' : 'error'} aria-label={translate('{branchName} uyum', { branchName: c.branchName })} />
                  <Typography variant="body2" sx={{ minWidth: 48 }} textAlign="end">{fmtPct(c.percent, 2)}</Typography>
                </Stack>
                {c.expired.length > 0 && <Typography variant="body2" color="error" sx={{ mt: 0.5 }}>{translate('Süresi dolan: {liste}', { liste: c.expired.join(', ') })}</Typography>}
                {c.missing.length > 0 && (
                  <Stack direction="row" useFlexGap flexWrap="wrap" alignItems="center" spacing={1} sx={{ mt: 1 }}>
                    <Typography variant="body2" color="text.secondary">{translate('Eksik:')}</Typography>
                    {c.missing.map((m) => {
                      const kind = docs.kinds.find((k) => k.label === m);
                      return mine && kind
                        ? <Chip key={m} variant="outlined" icon={<AddIcon />} label={m} aria-label={translate('{sube}: {belge} ekle', { sube: c.branchName, belge: m })} onClick={() => add(c.branchId, kind)} sx={{ minHeight: { xs: 44, md: 32 }, maxWidth: '100%' }} />
                        : <Chip key={m} variant="outlined" label={m} sx={{ maxWidth: '100%' }} />;
                    })}
                  </Stack>
                )}
              </Box>
            );
          })}
        </Stack>
      </Card>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} justifyContent="space-between">
        <TextField select label={translate('Durum')} value={status} onChange={(e) => setStatus(e.target.value)} sx={{ minWidth: 220 }} slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}>
          <MenuItem value="">{translate('Tümü')}</MenuItem>
          {Object.entries(DOC_STATUS).map(([k, v]) => <MenuItem key={k} value={k}>{v.label}</MenuItem>)}
        </TextField>
        {editable.length > 0 && <Button variant="contained" startIcon={<AddIcon />} onClick={() => add(editable[0].branchId)}>{translate('Belge ekle')}</Button>}
      </Stack>
      {upload.error && <ErrorAlert error={upload.error} />}
      <RemoveDialog value={drop} pending={remove.isPending} error={remove.error} onClose={() => setDrop(null)} onConfirm={(id) => remove.mutate(id, { onSuccess: () => setDrop(null) })} />
      <input ref={fileRef} type="file" hidden accept="application/pdf,image/jpeg,image/png,image/webp" onChange={(e) => {
        const f = e.target.files?.[0];
        if (f && uploadFor) upload.mutate({ id: uploadFor, file: f });
        e.target.value = '';
      }} />
      <ResponsiveTable
        label={translate('Şube belgeleri')}
        rows={rows}
        rowKey={(d) => d.id}
        empty={translate('Belge yok.')}
        card={(d) => ({
          title: d.title,
          subtitle: `${d.branchName} · ${d.kindLabel}`,
          badge: <StatusBadge status={DOC_STATUS[d.status].tone} label={translate(DOC_STATUS[d.status].label)} />,
          fields: [!!d.expiresOn && { label: translate('Bitiş'), value: `${fmtDate(d.expiresOn)}${d.daysLeft !== null ? ` (${translate('{n} gün', { n: d.daysLeft })})` : ''}` }, !!d.number && { label: translate('No'), value: d.number }],
          actions: <DocActions d={d} onEdit={() => setEdit({ ...d })} onRemove={() => askRemove(d)} onUpload={() => { setUploadFor(d.id); fileRef.current?.click(); }} onDownload={() => void download(d)} />,
        })}
      >
        <TableContainer component={Card}>
          <Table size="small" aria-label={translate('Şube belgeleri')}>
            <TableHead>
              <TableRow>
                <TableCell>{translate('Şube')}</TableCell>
                <TableCell>{translate('Tür')}</TableCell>
                <TableCell>{translate('Belge')}</TableCell>
                <TableCell>{translate('Bitiş')}</TableCell>
                <TableCell>{translate('Durum')}</TableCell>
                <TableCell align="right" />
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((d) => (
                <TableRow key={d.id}>
                  <TableCell>{d.branchName}</TableCell>
                  <TableCell>{d.kindLabel}</TableCell>
                  <TableCell>{d.title}{d.number ? ` · ${d.number}` : ''}</TableCell>
                  <TableCell>{d.expiresOn ? `${fmtDate(d.expiresOn)}${d.daysLeft !== null ? ` (${translate('{n} gün', { n: d.daysLeft })})` : ''}` : '—'}</TableCell>
                  <TableCell><StatusBadge status={DOC_STATUS[d.status].tone} label={translate(DOC_STATUS[d.status].label)} /></TableCell>
                  <TableCell align="right"><DocActions d={d} onEdit={() => setEdit({ ...d })} onRemove={() => askRemove(d)} onUpload={() => { setUploadFor(d.id); fileRef.current?.click(); }} onDownload={() => void download(d)} /></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      </ResponsiveTable>
      {edit && (
        <Dialog open onClose={() => { if (!save.isPending) setEdit(null); }} fullWidth maxWidth="sm" component="form" onSubmit={(e: FormEvent) => { e.preventDefault(); save.mutate(edit, { onSuccess: () => setEdit(null) }); }}>
          <DialogTitle>{edit.id ? translate('Belgeyi düzenle') : translate('Belge ekle')}</DialogTitle>
          <DialogContent>
            <Stack spacing={2} sx={{ mt: 1 }}>
              {save.error && <ErrorAlert error={save.error} />}
              {!edit.id && (
                <TextField select required label={translate('Şube')} value={edit.branchId} onChange={(e) => setEdit({ ...edit, branchId: e.target.value })}>
                  {editable.map((b) => <MenuItem key={b.branchId} value={b.branchId}>{b.branchName}</MenuItem>)}
                </TextField>
              )}
              <TextField select required label={translate('Tür')} value={edit.kind ?? ''} onChange={(e) => setEdit({ ...edit, kind: e.target.value, title: !edit.title || edit.title === kindLabel(edit.kind) ? kindLabel(e.target.value) : edit.title })}>
                {docs.kinds.map((k) => <MenuItem key={k.key} value={k.key}>{k.required ? translate('{tur} (zorunlu)', { tur: k.label }) : k.label}</MenuItem>)}
              </TextField>
              <TextField required label={translate('Belge adı')} value={edit.title ?? ''} onChange={(e) => setEdit({ ...edit, title: e.target.value })} />
              <TextField label={translate('Belge no')} value={edit.number ?? ''} onChange={(e) => setEdit({ ...edit, number: e.target.value })} />
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
                <TextField fullWidth label={translate('Veriliş')} type="date" value={edit.issuedOn ?? ''} onChange={(e) => setEdit({ ...edit, issuedOn: e.target.value })} slotProps={{ inputLabel: { shrink: true } }} />
                <TextField fullWidth label={translate('Son geçerlilik')} type="date" value={edit.expiresOn ?? ''} onChange={(e) => setEdit({ ...edit, expiresOn: e.target.value })} slotProps={{ inputLabel: { shrink: true } }} />
                <TextField fullWidth label={translate('Kaç gün önce hatırlat')} value={edit.warnDays ?? 30} onChange={(e) => setEdit({ ...edit, warnDays: Number(e.target.value) || 0 })} inputMode="numeric" />
              </Stack>
              <TextField label={translate('Not')} value={edit.note ?? ''} onChange={(e) => setEdit({ ...edit, note: e.target.value })} multiline minRows={2} />
            </Stack>
          </DialogContent>
          <DialogActions>
            <Button disabled={save.isPending} onClick={() => setEdit(null)}>{translate('Vazgeç')}</Button>
            <Button type="submit" variant="contained" disabled={save.isPending}>{translate('Kaydet')}</Button>
          </DialogActions>
        </Dialog>
      )}
    </Stack>
  );
}

function DocActions({ d, onEdit, onRemove, onUpload, onDownload }: { d: BranchDoc; onEdit(): void; onRemove(): void; onUpload(): void; onDownload(): void }) {
  return (
    <Stack direction="row" spacing={0.5} justifyContent="flex-end">
      {d.hasFile && <Button size="small" onClick={onDownload}>{translate('Dosya')}</Button>}
      {d.canEdit && <Tooltip title={translate('Dosya yükle (PDF ya da görsel)')}><IconButton size="small" aria-label={translate('{title} dosya yükle', { title: d.title })} onClick={onUpload}><AttachFileIcon fontSize="small" /></IconButton></Tooltip>}
      {d.canEdit && <Button size="small" onClick={onEdit}>{translate('Düzenle')}</Button>}
      {d.canEdit && <IconButton size="small" aria-label={translate('{title} sil', { title: d.title })} onClick={onRemove}><DeleteIcon fontSize="small" /></IconButton>}
    </Stack>
  );
}

// ---------------------------------------------------------------------------
// Ürün lansmanı
// ---------------------------------------------------------------------------

export function LaunchesTab({ data }: { data: NetworkOverview }) {
  const q = useLaunches();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ name: '', launchOn: shiftDay(todayKey(), 14), itemId: '', description: '', checklist: translate('Personel eğitimi\nAfiş ve menü kartı\nİlk malzeme sevkiyatı'), autoLive: true });
  const [target, setTarget] = useState<Target>({});
  const items = useLaunchItems(open);
  const create = useAccountMutation((api, body: unknown) => api.post('/network/launches', body), NETWORK_KEYS);
  return (
    <Stack spacing={2} data-tour="ag-lansman">
      <Stack direction="row" justifyContent="flex-end">
        {data.canManageNetwork && <Button variant="contained" startIcon={<AddIcon />} onClick={() => setOpen(true)}>{translate('Lansman planla')}</Button>}
      </Stack>
      {q.isLoading ? <Loading /> : q.error ? <ErrorAlert error={q.error} onRetry={() => q.refetch()} /> : !q.data?.length ? (
        <EmptyState title={translate('Lansman yok')} text={translate('Yeni ürünü şubelerde planlı açın: fiyat, reçete ve görsel hazırlığı otomatik denetlenir; şubeler kendi maddelerini işaretler.')} />
      ) : q.data.map((l) => <LaunchCard key={l.id} l={l} />)}
      {open && (
        <Dialog open onClose={create.isPending ? undefined : () => setOpen(false)} fullWidth maxWidth="sm" component="form" onSubmit={(e: FormEvent) => {
          e.preventDefault();
          create.mutate({ ...target, name: form.name, launchOn: form.launchOn, itemId: form.itemId || null, autoLive: !!form.itemId && form.autoLive, description: form.description || null, checklist: form.checklist.split('\n').map((s) => s.trim()).filter(Boolean) }, { onSuccess: () => setOpen(false) });
        }}>
          <DialogTitle>{translate('Ürün lansmanı')}</DialogTitle>
          <DialogContent>
            <Stack spacing={2} sx={{ mt: 1 }}>
              {create.error && <ErrorAlert error={create.error} />}
              <TextField required label={translate('Lansman adı')} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
              <TextField required label={translate('Lansman günü')} type="date" value={form.launchOn} onChange={(e) => setForm({ ...form, launchOn: e.target.value })} slotProps={{ inputLabel: { shrink: true } }} />
              <TextField select label={translate('Kasa ürünü')} value={form.itemId} onChange={(e) => setForm({ ...form, itemId: e.target.value })} helperText={translate('Seçerseniz şubede fiyat, reçete ve görsel hazırlığı otomatik denetlenir.')} slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}>
                <MenuItem value="">{translate('Bağlama|boş')}</MenuItem>
                {(items.data ?? []).map((i) => <MenuItem key={i.id} value={i.id}>{i.name} · {i.businessName}</MenuItem>)}
              </TextField>
              {form.itemId && (
                <FormControlLabel control={<Switch checked={form.autoLive} onChange={(e) => setForm({ ...form, autoLive: e.target.checked })} />} label={translate('Lansman günü ürünü hedef şubelerde kasada kendiliğinden satışa aç')} />
              )}
              <TextField label={translate('Açıklama')} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
              <TextField label={translate('Şube hazırlık maddeleri (her satıra bir madde)')} value={form.checklist} onChange={(e) => setForm({ ...form, checklist: e.target.value })} multiline minRows={3} />
              <TargetPicker data={data} value={target} onChange={setTarget} />
            </Stack>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setOpen(false)} disabled={create.isPending}>{translate('Vazgeç')}</Button>
            <Button type="submit" variant="contained" disabled={create.isPending || emptyTarget(target)}>{translate('Planla')}</Button>
          </DialogActions>
        </Dialog>
      )}
    </Stack>
  );
}

function LaunchCard({ l }: { l: Launch }) {
  const mark = useAccountMutation((api, v: { branchId: string; item: string; done: boolean }) => api.put(`/network/launches/${l.id}/branches/${v.branchId}/checks`, { item: v.item, done: v.done }), NETWORK_KEYS);
  const status = useAccountMutation((api, s: string) => api.patch(`/network/launches/${l.id}`, { status: s }), NETWORK_KEYS);
  const live = useAccountMutation((api, action: 'live' | 'revert') => api.post(`/network/launches/${l.id}/${action}`), NETWORK_KEYS);
  const [confirm, setConfirm] = useState<'live' | 'revert' | null>(null);
  return (
    <Card sx={{ p: 2 }}>
      <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" spacing={1}>
        <Box>
          <Typography variant="h6" component="h2">{l.name}</Typography>
          <Typography variant="body2" color="text.secondary">
            {fmtDate(l.launchOn)} ({l.daysLeft >= 0 ? translate('{daysLeft} gün kaldı', { daysLeft: l.daysLeft }) : translate('{n} gün önce', { n: -l.daysLeft })}){l.itemName ? ` · ${l.itemName}` : ''} · {translate('{hazir}/{toplam} şube hazır', { hazir: l.readyCount, toplam: l.branchCount })}
          </Typography>
        </Box>
        <Stack direction="row" spacing={1} alignItems="center">
          <StatusBadge status={l.status === 'LIVE' ? 'ahead' : l.status === 'CANCELLED' ? 'locked' : 'info'} label={l.status === 'LIVE' ? translate('Satışta') : l.status === 'CANCELLED' ? translate('İptal|durum') : translate('Planlandı')} />
          {l.canManage && l.status === 'PLANNED' && l.itemId && <Button size="small" variant="outlined" disabled={live.isPending} onClick={() => setConfirm('live')}>{translate('Kasada satışa aç')}</Button>}
          {l.canManage && l.status === 'PLANNED' && !l.itemId && <Button size="small" onClick={() => status.mutate('LIVE')}>{translate('Satışta say')}</Button>}
          {l.canManage && l.status === 'LIVE' && l.liveAt && <Button size="small" color="inherit" disabled={live.isPending} onClick={() => setConfirm('revert')}>{translate('Satışı geri al')}</Button>}
          {l.canManage && l.status === 'PLANNED' && <Button size="small" color="inherit" onClick={() => status.mutate('CANCELLED')}>{translate('İptal|eylem')}</Button>}
        </Stack>
      </Stack>
      {l.status === 'PLANNED' && l.itemId && l.autoLive && <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>{translate('Lansman günü ürün hedef şubelerde kasada kendiliğinden satışa açılır.')}</Typography>}
      {l.liveAt && <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>{translate('Kasada satışa açıldı:')}{' '}{fmtDateTime(l.liveAt)}{l.liveByName ? ` · ${l.liveByName}` : ''}</Typography>}
      {l.atRisk.length > 0 && <Typography variant="body2" color="error" sx={{ mt: 1 }}>{translate('Hazır olmayan şubeler:')}{' '}{l.atRisk.join(', ')}</Typography>}
      {(mark.error || status.error || live.error) && <ErrorAlert error={mark.error ?? status.error ?? live.error} />}
      <ConfirmDialog
        open={!!confirm}
        title={confirm === 'revert' ? translate('Satışı geri al') : translate('Kasada satışa aç')}
        text={confirm === 'revert'
          ? translate('Ürünün hedef şubelerdeki satış durumu, tükendi işaretleri ve işletmedeki açıklığı satışa açmadan önceki hâline döner. Lansman planlanmış olarak kalır ve kendiliğinden açılmaz.')
          : translate('{urun} {n} hedef şubede kasada satışa açılır; tükendi işareti kalkar. Ürün işletmede kapalıysa açılır, hedef dışındaki şubelerde kapalı tutulur. Geri alabilirsiniz.', { urun: l.itemName ?? translate('Ürün'), n: l.branchCount })}
        confirmLabel={confirm === 'revert' ? translate('Geri al') : translate('Satışa aç')}
        busy={live.isPending}
        error={live.error}
        onClose={() => setConfirm(null)}
        onConfirm={() => { if (confirm) live.mutate(confirm, { onSuccess: () => setConfirm(null) }); }}
      />
      <Stack spacing={1} sx={{ mt: 1.5 }}>
        {l.branches.map((b) => (
          <Card key={b.branchId} variant="outlined" sx={{ p: 1.5 }}>
            <Stack direction="row" alignItems="center" spacing={1}>
              <Typography fontWeight={600} sx={{ flex: 1 }}>{b.branchName}</Typography>
              <Typography variant="body2">{fmtPct(b.percent, 2)}</Typography>
              {b.ready && <StatusBadge status="ahead" label={translate('Hazır')} />}
            </Stack>
            <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mt: 1 }}>
              {b.auto.map((c) => <Tooltip key={c.key} title={c.hint ?? translate('Otomatik denetim')}><Chip size="small" color={c.ok ? 'success' : 'warning'} variant="outlined" label={c.label} /></Tooltip>)}
              {b.manual.map((m) => (
                <FormControlLabel key={m.item} sx={{ mr: 1 }}
                  control={<Checkbox size="small" checked={m.done} disabled={!b.canMark || l.status === 'CANCELLED'} onChange={(e) => mark.mutate({ branchId: b.branchId, item: m.item, done: e.target.checked })} />}
                  label={<Typography variant="body2">{m.item}{m.by ? ` · ${m.by}` : ''}</Typography>} />
              ))}
            </Stack>
          </Card>
        ))}
      </Stack>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Toplu görev
// ---------------------------------------------------------------------------

export function DispatchTab({ data }: { data: NetworkOverview }) {
  const q = useDispatches();
  // Sunucu merkez onayını destekliyorsa ve kişi merkez yöneticisiyse sorulur.
  const { data: access } = useAccess();
  const hq = isTaskHq(access);
  const features = useTaskDay({}, hq);
  const canApproval = hq && !!features.data?.acceptsApproval;
  const [target, setTarget] = useState<Target>({});
  const [form, setForm] = useState({ title: '', description: '', checklist: '', dueAt: '', urgent: false, photoRequired: false, approvalRequired: false });
  const [result, setResult] = useState<string | null>(null);
  // Dağıtılmış görev varken önce onlar görünür; form istenince açılır.
  const [open, setOpen] = useState(false);
  const showForm = open || (!q.isLoading && !q.data?.length);
  const send = useAccountMutation((api, body: unknown) => api.post<{ created: number; skipped: { branchName: string }[] }>('/network/dispatches', body), ['network-dispatches', 'tasks']);
  const remind = useAccountMutation((api, id: string) => api.post<{ reminded: number }>(`/network/dispatches/${id}/remind`), ['network-dispatches']);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    send.mutate(
      { ...target, title: form.title, description: form.description || undefined, checklist: form.checklist.split('\n').map((s) => s.trim()).filter(Boolean), dueAt: form.dueAt ? new Date(form.dueAt).toISOString() : undefined, urgent: form.urgent, photoRequired: form.photoRequired, ...(canApproval && form.approvalRequired ? { approvalRequired: true } : {}) },
      {
        onSuccess: (r) => {
          setResult(translate('{n} şubeye görev açıldı.', { n: r.created }) + (r.skipped.length ? ' ' + translate('Kapalı olduğu için atlananlar: {subeler}.', { subeler: r.skipped.map((s) => s.branchName).join(', ') }) : ''));
          setForm({ title: '', description: '', checklist: '', dueAt: '', urgent: false, photoRequired: false, approvalRequired: false });
          setTarget({});
          setOpen(false);
        },
      },
    );
  };
  return (
    <Stack spacing={2} data-tour="ag-gorev">
      {result && <Alert severity="success" onClose={() => setResult(null)}>{result}</Alert>}
      {!!q.data?.length && !open && (
        <Box><Button variant="contained" startIcon={<AddIcon />} onClick={() => { send.reset(); setResult(null); setOpen(true); }} sx={{ width: { xs: '100%', sm: 'auto' } }}>{translate('Yeni görev')}</Button></Box>
      )}
      {showForm && <Card sx={{ p: 2 }} component="form" onSubmit={submit}>
        <Typography variant="h6" component="h2" sx={{ mb: 1 }}>{translate('Şubelere görev dağıt')}</Typography>
        <Stack spacing={2}>
          {send.error && <ErrorAlert error={send.error} />}
          <TextField required label={translate('Görev')} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
          <TextField label={translate('Açıklama')} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} multiline minRows={2} />
          <TextField label={translate('Kontrol listesi (her satıra bir madde)')} value={form.checklist} onChange={(e) => setForm({ ...form, checklist: e.target.value })} multiline minRows={2} />
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'center' }}>
            <TextField label={translate('Son zaman')} type="datetime-local" value={form.dueAt} onChange={(e) => setForm({ ...form, dueAt: e.target.value })} slotProps={{ inputLabel: { shrink: true } }} />
            <FormControlLabel control={<Switch checked={form.urgent} onChange={(e) => setForm({ ...form, urgent: e.target.checked })} />} label={translate('Acil (şubelere hemen bildirim)')} />
            <FormControlLabel control={<Switch checked={form.photoRequired} onChange={(e) => setForm({ ...form, photoRequired: e.target.checked })} />} label={translate('Fotoğraf zorunlu')} />
            {canApproval && <FormControlLabel control={<Switch checked={form.approvalRequired} onChange={(e) => setForm({ ...form, approvalRequired: e.target.checked })} />} label={translate('Bitince merkez onaylasın')} />}
          </Stack>
          <TargetPicker data={data} value={target} onChange={setTarget} />
          {emptyTarget(target) && <Typography variant="body2" color="text.secondary">{translate('Dağıtmak için bölge, format ya da şube seçin.')}</Typography>}
          <Stack direction="row" spacing={1}>
            <Button type="submit" variant="contained" disabled={send.isPending || emptyTarget(target)}>{translate('Dağıt')}</Button>
            {!!q.data?.length && <Button disabled={send.isPending} onClick={() => setOpen(false)}>{translate('Vazgeç')}</Button>}
          </Stack>
        </Stack>
      </Card>}
      {remind.data && <Typography color="text.secondary">{translate('{n} şubeye hatırlatma gitti.', { n: remind.data.reminded })}</Typography>}
      {q.isLoading ? <Loading /> : q.error ? <ErrorAlert error={q.error} onRetry={() => q.refetch()} /> : !q.data?.length ? (
        <EmptyState title={translate('Dağıtılmış görev yok')} text={translate('Bir görevi bölgeye, formata ya da seçtiğiniz şubelere tek seferde verin; tamamlanmayı şube şube izleyin.')} />
      ) : q.data.map((d) => (
        <Card key={d.id} sx={{ p: 2 }}>
          <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" spacing={1}>
            <Box>
              <Typography fontWeight={600}>{d.title}</Typography>
              <Typography variant="body2" color="text.secondary">{d.targetLabel} · {fmtDateTime(d.createdAt)}{d.createdByName ? ` · ${d.createdByName}` : ''}{d.dueAt ? ` · ${translate('Son: {tarih}', { tarih: fmtDateTime(d.dueAt) })}` : ''}</Typography>
            </Box>
            <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
              <Typography variant="body2">{translate('{yapilan}/{toplam} tamam', { yapilan: d.done, toplam: d.visible })}{d.awaitingApproval ? ` · ${translate('{n} onay bekliyor', { n: d.awaitingApproval })}` : ''}{d.late ? ` · ${translate('{n} gecikti', { n: d.late })}` : ''}</Typography>
              {!!d.awaitingApproval && hq && <Button size="small" component={RouterLink} to="/panel/gorevler?durum=onay">{translate('Onayları aç')}</Button>}
              {d.done < d.visible && <Button size="small" onClick={() => remind.mutate(d.id)}>{translate('Hatırlat')}</Button>}
            </Stack>
          </Stack>
          <LinearProgress variant="determinate" value={d.percent} sx={{ my: 1 }} aria-label={translate('{title} tamamlanma', { title: d.title })} />
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
            {d.branches.map((b) => <Chip key={b.taskId} size="small" color={b.status === 'DONE' ? 'success' : b.awaitingApproval ? 'info' : b.late ? 'error' : 'default'} label={`${b.branchName}${b.status === 'DONE' ? ' ✓' : b.awaitingApproval ? ` · ${translate('onay bekliyor')}` : ''}`} />)}
          </Stack>
        </Card>
      ))}
    </Stack>
  );
}

