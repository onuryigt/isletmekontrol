import AddIcon from '@mui/icons-material/Add';
import DownloadIcon from '@mui/icons-material/DownloadOutlined';
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  Grid,
  Link,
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
  Typography,
} from '@mui/material';
import { FormEvent, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';

import type { BulkResult, OvertimeRow } from '../../api/phase41';
import { EmptyState, ErrorAlert, Loading } from '../../components/common';
import { StatTile, StatusBadge } from '../../components/ui';
import { saveBlob } from '../../lib/download';
import { addDays, dayKey, fmtDate, fmtDateTime, startOfWeek } from '../../lib/format';
import { minutesLabel, OVERTIME_KEYS, useOvertime } from '../../lib/phase41';
import { can } from '../../lib/permissions';
import { useAccountMutation, useBranches, useBranchStaff, useBusinesses } from '../../lib/queries';
import { useSafePost } from '../../lib/safePost';
import { useAccess } from '../../lib/session';
import { BranchSelect, initialRecordBranch } from './BranchFilter';
import { OvertimeYear, OvertimeYearNote } from './OvertimeYear';
import { t as translate, tx } from '../../i18n';

export type OvertimePreset = 'this-week' | 'this-month' | 'last-month' | 'last-90';
export const OVERTIME_PRESETS: { value: OvertimePreset; label: string }[] = [
  { value: 'this-week', label: tx('Bu hafta') },
  { value: 'this-month', label: tx('Bu ay') },
  { value: 'last-month', label: tx('Geçen ay') },
  { value: 'last-90', label: tx('Son 90 gün') },
];

export function overtimePreset(p: OvertimePreset, now = new Date()): { from: string; to: string } {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (p === 'this-week') return { from: dayKey(startOfWeek(today)), to: dayKey(today) };
  if (p === 'this-month') return { from: dayKey(new Date(today.getFullYear(), today.getMonth(), 1)), to: dayKey(today) };
  if (p === 'last-month') return { from: dayKey(new Date(today.getFullYear(), today.getMonth() - 1, 1)), to: dayKey(new Date(today.getFullYear(), today.getMonth(), 0)) };
  return { from: dayKey(addDays(today, -89)), to: dayKey(today) };
}

const STATUS_BADGE: Record<OvertimeRow['status'], 'ahead' | 'behind' | 'critical' | 'info'> = { APPROVED: 'ahead', PENDING: 'behind', REJECTED: 'critical', CANCELLED: 'info' };

export function overtimeCsv(rows: OvertimeRow[]): string {
  const esc = (v: string | number | null) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const head = [translate('Tarih'), translate('Kişi'), translate('Şube'), translate('Bildirilen (dk)'), translate('Onaylanan (dk)'), translate('Durum'), translate('Kaynak'), translate('Çalışan notu'), translate('Karar notu'), translate('Karar veren'), translate('Karar zamanı')];
  const lines = rows.map((r) =>
    [fmtDate(r.workDate), r.personName, r.branchName, r.declaredMinutes, r.approvedMinutes, r.statusLabel, r.sourceLabel, r.note, r.decisionNote, r.decidedByName, r.decidedAt ? fmtDateTime(r.decidedAt) : ''].map(esc).join(';'),
  );
  return `﻿${[head.map(esc).join(';'), ...lines].join('\r\n')}`;
}

/**
 * Fazla mesai listesi (41. aşama). `pendingOnly`: onay kutusundaki sekme;
 * yalnızca bekleyenler ve toplu yanıt. Aksi halde süzgeçli tam liste.
 */
export function OvertimePanel({ pendingOnly = false }: { pendingOnly?: boolean }) {
  const { data: access } = useAccess();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const branches = useBranches();
  const businesses = useBusinesses();
  const initial = overtimePreset(pendingOnly ? 'last-90' : 'this-month');
  const from = params.get('bas') ?? initial.from;
  const to = params.get('bit') ?? initial.to;
  const branchId = params.get('sube') ?? '';
  const status = pendingOnly ? 'PENDING' : (params.get('durum') ?? '');
  const q = (params.get('ara') ?? '').trim().toLocaleLowerCase('tr');
  const set = (patch: Record<string, string>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) if (v) next.set(k, v);
      else next.delete(k);
    setParams(next, { replace: true });
  };
  const list = useOvertime({ from, to, branchId: branchId || undefined, status: status || undefined });
  const canManage = can(access, 'ATTENDANCE_MANAGE');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [deciding, setDeciding] = useState<{ row: OvertimeRow; mode: 'approve' | 'adjust' | 'reject' } | null>(null);
  const [bulk, setBulk] = useState<'APPROVED' | 'REJECTED' | null>(null);
  const [bulkResult, setBulkResult] = useState<BulkResult | null>(null);
  const [adding, setAdding] = useState(false);

  const rows = useMemo(() => (list.data?.rows ?? []).filter((r) => !q || r.personName.toLocaleLowerCase('tr').includes(q)), [list.data, q]);
  const selectable = rows.filter((r) => r.status === 'PENDING' && r.canDecide);
  const chosen = selectable.filter((r) => selected.has(r.id));
  const preset = OVERTIME_PRESETS.find((p) => {
    const r = overtimePreset(p.value);
    return r.from === from && r.to === to;
  })?.value;
  const s = list.data?.summary;

  return (
    <Box>
      <Stack direction="row" spacing={1} sx={{ mb: 1.5 }} useFlexGap flexWrap="wrap" role="group" aria-label={translate('Hazır aralıklar')} data-tour="c-fazla-mesai-donem">
        {OVERTIME_PRESETS.map((p) => (
          <Chip
            key={p.value}
            label={translate(p.label)}
            clickable
            aria-pressed={preset === p.value}
            color={preset === p.value ? 'primary' : 'default'}
            variant={preset === p.value ? 'filled' : 'outlined'}
            onClick={() => {
              const r = overtimePreset(p.value);
              set({ bas: r.from, bit: r.to });
            }}
          />
        ))}
      </Stack>
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} useFlexGap flexWrap={{ md: 'wrap' }} sx={{ mb: 2 }} alignItems={{ md: 'center' }}>
        <TextField size="small" type="date" label={translate('Başlangıç')} value={from} onChange={(e) => set({ bas: e.target.value })} slotProps={{ inputLabel: { shrink: true } }} />
        <TextField size="small" type="date" label={translate('Bitiş')} value={to} onChange={(e) => set({ bit: e.target.value })} slotProps={{ inputLabel: { shrink: true } }} />
        <BranchSelect branches={branches.data ?? []} businesses={businesses.data ?? []} value={branchId} onChange={(v) => set({ sube: v })} allLabel={translate('Tüm şubeler')} />
        {!pendingOnly && (
          <TextField select size="small" label={translate('Durum')} value={status} onChange={(e) => set({ durum: e.target.value })} sx={{ minWidth: 170 }}>
            <MenuItem value="">{translate('Tümü')}</MenuItem>
            <MenuItem value="PENDING">{translate('Onay bekliyor')}</MenuItem>
            <MenuItem value="APPROVED">{translate('Onaylandı')}</MenuItem>
            <MenuItem value="REJECTED">{translate('Reddedildi')}</MenuItem>
            <MenuItem value="CANCELLED">{translate('Geri çekildi')}</MenuItem>
          </TextField>
        )}
        <TextField size="small" label={translate('Kişi ara')} value={params.get('ara') ?? ''} onChange={(e) => set({ ara: e.target.value })} />
        <Box sx={{ flexGrow: 1 }} />
        {rows.length > 0 && (
          <Button size="small" startIcon={<DownloadIcon />} onClick={() => saveBlob(new Blob([overtimeCsv(rows)], { type: 'text/csv;charset=utf-8' }), `fazla-mesai_${from}_${to}.csv`)}>
            {translate('CSV indir')}
          </Button>
        )}
        {canManage && (
          <Button data-tour="c-fazla-mesai-ekle" size="small" variant="contained" startIcon={<AddIcon />} onClick={() => setAdding(true)}>
            {translate('Fazla mesai ekle')}
          </Button>
        )}
      </Stack>
      <ErrorAlert error={list.error} />
      {s && !pendingOnly && (
        <Grid container spacing={2} sx={{ mb: 2 }} data-tour="c-fazla-mesai-ozet">
          <Grid size={{ xs: 6, md: 3 }}>
            <StatTile label={translate('Onay bekleyen')} value={s.pending.count} note={s.pending.count ? minutesLabel(s.pending.minutes) : translate('Bekleyen yok')} trend={s.pending.count ? 'bad' : 'good'} />
          </Grid>
          <Grid size={{ xs: 6, md: 3 }}>
            <StatTile label={translate('Onaylanan süre')} value={minutesLabel(s.approved.minutes)} note={translate('{n} kayıt', { n: s.approved.count })} />
          </Grid>
          <Grid size={{ xs: 6, md: 3 }}>
            <StatTile label={translate('Süresi düzeltilen')} value={s.approved.adjusted} note={translate('bildirilenden farklı onay')} />
          </Grid>
          <Grid size={{ xs: 6, md: 3 }}>
            <StatTile label={translate('Reddedilen')} value={s.rejected.count} note={s.rejected.count ? minutesLabel(s.rejected.minutes) : translate('Ret yok')} />
          </Grid>
        </Grid>
      )}
      {!pendingOnly && <OvertimeYear branchId={branchId || undefined} />}
      {bulkResult && (
        <Alert severity={bulkResult.failed ? 'warning' : 'success'} onClose={() => setBulkResult(null)} sx={{ mb: 2 }}>
          {translate('{n} kayıt sonuçlandı.', { n: bulkResult.done })}
          {bulkResult.failed > 0 && ' ' + translate('{n} kayıt sonuçlanamadı: {nedenler}', { n: bulkResult.failed, nedenler: [...new Set(bulkResult.results.filter((r) => !r.ok).map((r) => r.message))].join(' ') })}
        </Alert>
      )}
      {canManage && chosen.length > 0 && (
        <Stack direction="row" spacing={1} alignItems="center" useFlexGap flexWrap="wrap" sx={{ mb: 1.5 }} role="toolbar" aria-label={translate('Toplu işlem')}>
          <Typography variant="body2">
            {translate('{n} kayıt seçili · {sure}', { n: chosen.length, sure: minutesLabel(chosen.reduce((t, r) => t + r.declaredMinutes, 0)) })}
          </Typography>
          <Button size="small" variant="contained" onClick={() => setBulk('APPROVED')}>
            {translate('Seçilenleri onayla')}
          </Button>
          <Button size="small" color="error" onClick={() => setBulk('REJECTED')}>
            {translate('Seçilenleri reddet')}
          </Button>
        </Stack>
      )}
      {list.isPending ? (
        <Loading />
      ) : rows.length === 0 ? (
        <EmptyState
          title={pendingOnly ? translate('Onay bekleyen fazla mesai yok') : translate('Bu aralıkta fazla mesai kaydı yok')}
          text={pendingOnly ? translate('Çalışanlar geç çıkışta fazla mesai bildirdiğinde burada görünür.') : translate('Süzgeçleri değiştirin ya da fazla mesaiyi elle ekleyin. Geç çıkış bildirimi için ikinci onayı Mola ve mesai kuralları sayfasından açın.')}
        />
      ) : (
        <TableContainer>
          <Table size="small" aria-label={translate('Fazla mesai kayıtları')}>
            <TableHead>
              <TableRow>
                {canManage && (
                  <TableCell padding="checkbox">
                    <Checkbox
                      slotProps={{ input: { 'aria-label': translate('Bekleyenlerin tümünü seç') } }}
                      disabled={selectable.length === 0}
                      checked={selectable.length > 0 && chosen.length === selectable.length}
                      indeterminate={chosen.length > 0 && chosen.length < selectable.length}
                      onChange={(e) => setSelected(e.target.checked ? new Set(selectable.map((r) => r.id)) : new Set())}
                    />
                  </TableCell>
                )}
                <TableCell>{translate('Tarih')}</TableCell>
                <TableCell>{translate('Kişi')}</TableCell>
                <TableCell>{translate('Şube')}</TableCell>
                <TableCell align="right">{translate('Bildirilen')}</TableCell>
                <TableCell align="right">{translate('Onaylanan')}</TableCell>
                <TableCell>{translate('Durum')}</TableCell>
                <TableCell>{translate('Not')}</TableCell>
                {canManage && <TableCell align="right">{translate('İşlem|eylem')}</TableCell>}
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.id} selected={selected.has(r.id)}>
                  {canManage && (
                    <TableCell padding="checkbox">
                      {r.status === 'PENDING' && r.canDecide && (
                        <Checkbox
                          slotProps={{ input: { 'aria-label': translate('{kisi} {tarih} kaydını seç', { kisi: r.personName, tarih: fmtDate(r.workDate) }) } }}
                          checked={selected.has(r.id)}
                          onChange={(e) => {
                            const next = new Set(selected);
                            if (e.target.checked) next.add(r.id);
                            else next.delete(r.id);
                            setSelected(next);
                          }}
                        />
                      )}
                    </TableCell>
                  )}
                  <TableCell>{fmtDate(r.workDate)}</TableCell>
                  <TableCell>
                    {can(access, 'MEMBER_VIEW') ? (
                      <Link component="button" type="button" onClick={() => navigate(`/panel/kisiler/${r.membershipId}`)} sx={{ textAlign: 'left' }}>
                        {r.personName}
                      </Link>
                    ) : (
                      r.personName
                    )}
                  </TableCell>
                  <TableCell>{r.branchName}</TableCell>
                  <TableCell align="right">{minutesLabel(r.declaredMinutes)}</TableCell>
                  <TableCell align="right" sx={{ fontWeight: r.adjusted ? 600 : undefined }}>
                    {r.approvedMinutes === null ? '—' : minutesLabel(r.approvedMinutes)}
                  </TableCell>
                  <TableCell>
                    <StatusBadge status={STATUS_BADGE[r.status]} label={r.adjusted ? translate('Düzeltilerek onaylandı') : r.statusLabel} />
                    <Typography variant="caption" color="text.secondary" component="div">
                      {r.sourceLabel}
                      {r.decidedByName ? ` · ${r.decidedByName}` : ''}
                    </Typography>
                  </TableCell>
                  <TableCell sx={{ maxWidth: 240 }}>
                    {r.note && <Typography variant="body2">{r.note}</Typography>}
                    {r.decisionNote && (
                      <Typography variant="body2" color="text.secondary">
                        {translate('Karar: {not}', { not: r.decisionNote })}
                      </Typography>
                    )}
                  </TableCell>
                  {canManage && (
                    <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                      {r.canDecide && r.status === 'PENDING' && (
                        <>
                          <Button size="small" onClick={() => setDeciding({ row: r, mode: 'approve' })}>
                            {translate('Onayla')}
                          </Button>
                          <Button size="small" onClick={() => setDeciding({ row: r, mode: 'adjust' })}>
                            {translate('Düzelt')}
                          </Button>
                          <Button size="small" color="error" onClick={() => setDeciding({ row: r, mode: 'reject' })}>
                            {translate('Reddet')}
                          </Button>
                        </>
                      )}
                      {r.canDecide && (r.status === 'APPROVED' || r.status === 'REJECTED') && (
                        <Button size="small" onClick={() => setDeciding({ row: r, mode: 'adjust' })}>
                          {translate('Kararı değiştir')}
                        </Button>
                      )}
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}
      {!pendingOnly && (list.data?.people.length ?? 0) > 0 && (
        <Box sx={{ mt: 3 }}>
          <Typography variant="h6" component="h2" sx={{ mb: 1 }}>
            {translate('Kişi bazında toplam')}
          </Typography>
          <TableContainer>
            <Table size="small" aria-label={translate('Kişi bazında fazla mesai')}>
              <TableHead>
                <TableRow>
                  <TableCell>{translate('Kişi')}</TableCell>
                  <TableCell align="right">{translate('Kayıt')}</TableCell>
                  <TableCell align="right">{translate('Onaylanan')}</TableCell>
                  <TableCell align="right">{translate('Onay bekleyen')}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {list.data!.people.map((p) => (
                  <TableRow key={p.membershipId}>
                    <TableCell>{p.personName}</TableCell>
                    <TableCell align="right">{p.count}</TableCell>
                    <TableCell align="right">{minutesLabel(p.approvedMinutes)}</TableCell>
                    <TableCell align="right">{p.pendingMinutes ? minutesLabel(p.pendingMinutes) : '—'}</TableCell>
                  </TableRow>
                ))}
                <TableRow>
                  <TableCell sx={{ fontWeight: 600 }}>{translate('Toplam')}</TableCell>
                  <TableCell align="right" sx={{ fontWeight: 600 }}>
                    {list.data!.people.reduce((t, p) => t + p.count, 0)}
                  </TableCell>
                  <TableCell align="right" sx={{ fontWeight: 600 }}>
                    {minutesLabel(list.data!.people.reduce((t, p) => t + p.approvedMinutes, 0))}
                  </TableCell>
                  <TableCell align="right" sx={{ fontWeight: 600 }}>
                    {minutesLabel(list.data!.people.reduce((t, p) => t + p.pendingMinutes, 0))}
                  </TableCell>
                </TableRow>
              </TableBody>
            </Table>
          </TableContainer>
        </Box>
      )}
      {deciding && <DecideDialog row={deciding.row} mode={deciding.mode} onClose={() => setDeciding(null)} />}
      {bulk && (
        <BulkDialog
          rows={chosen}
          decision={bulk}
          onClose={() => setBulk(null)}
          onDone={(res) => {
            setBulk(null);
            setSelected(new Set());
            setBulkResult(res);
          }}
        />
      )}
      {adding && <AddDialog defaultDay={from === to && /^\d{4}-\d{2}-\d{2}$/.test(from) && from <= dayKey(new Date()) ? from : dayKey(new Date())} defaultBranchId={initialRecordBranch(branches.data, branchId)} onClose={() => setAdding(false)} />}
    </Box>
  );
}

function DecideDialog({ row, mode, onClose }: { row: OvertimeRow; mode: 'approve' | 'adjust' | 'reject'; onClose(): void }) {
  const [minutes, setMinutes] = useState(String(row.approvedMinutes ?? row.declaredMinutes));
  const [note, setNote] = useState('');
  const [decision, setDecision] = useState<'APPROVED' | 'REJECTED'>(mode === 'reject' ? 'REJECTED' : 'APPROVED');
  const save = useAccountMutation((api, body: object) => api.post(`/overtime/${row.id}/decide`, body), OVERTIME_KEYS);
  const redecide = row.status !== 'PENDING';
  const minutesOk = /^\d+$/.test(minutes) && Number(minutes) >= 1 && Number(minutes) <= 960;
  const changed = Number(minutes) !== row.declaredMinutes;
  const noteNeeded = decision === 'REJECTED' || redecide || (mode === 'adjust' && changed);
  const ready = (decision === 'REJECTED' || minutesOk) && (!noteNeeded || note.trim().length >= 3);
  function submit(e: FormEvent) {
    e.preventDefault();
    save.mutate({ decision, approvedMinutes: decision === 'APPROVED' && mode === 'adjust' ? Number(minutes) : undefined, note: note.trim() || undefined }, { onSuccess: onClose });
  }
  const title = redecide ? translate('Kararı değiştir') : mode === 'approve' ? translate('Fazla mesaiyi onayla') : mode === 'adjust' ? translate('Süreyi düzelterek onayla') : translate('Fazla mesaiyi reddet');
  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="xs" fullWidth>
      <form onSubmit={submit} noValidate>
        <DialogTitle>{title}</DialogTitle>
        <DialogContent>
          <ErrorAlert error={save.error} />
          <Typography sx={{ mb: 2 }}>
            {row.personName} · {fmtDate(row.workDate)} · {translate('bildirilen {sure}', { sure: minutesLabel(row.declaredMinutes) })}
            {row.note ? ` · “${row.note}”` : ''}
          </Typography>
          {decision === 'APPROVED' && <OvertimeYearNote membershipIds={[row.membershipId]} days={[row.workDate]} />}
          <Stack spacing={2}>
            {redecide && (
              <TextField select label={translate('Yeni karar')} value={decision} onChange={(e) => setDecision(e.target.value as 'APPROVED' | 'REJECTED')}>
                <MenuItem value="APPROVED">{translate('Onayla')}</MenuItem>
                <MenuItem value="REJECTED">{translate('Reddet')}</MenuItem>
              </TextField>
            )}
            {mode === 'adjust' && decision === 'APPROVED' && (
              <TextField label={translate('Onaylanan süre (dk)')} value={minutes} onChange={(e) => setMinutes(e.target.value)} error={!minutesOk} helperText={minutesOk ? translate('Bildirilen süre kayıtta kalır.') : translate('1 ile 960 arasında bir sayı girin.')} slotProps={{ htmlInput: { inputMode: 'numeric' } }} />
            )}
            <TextField
              label={decision === 'REJECTED' ? translate('Reddetme nedeni') : translate('Not')}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              required={noteNeeded}
              multiline
              minRows={2}
              helperText={noteNeeded ? translate('Zorunlu. Çalışana bildirimle iletilir.') : translate('İsteğe bağlı. Çalışana bildirimle iletilir.')}
              slotProps={{ htmlInput: { maxLength: 300 } }}
            />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} disabled={save.isPending}>{translate('Vazgeç')}</Button>
          <Button type="submit" variant="contained" color={decision === 'REJECTED' ? 'error' : 'primary'} disabled={save.isPending || !ready}>
            {decision === 'REJECTED' ? translate('Reddet') : translate('Onayla')}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

function BulkDialog({ rows, decision, onClose, onDone }: { rows: OvertimeRow[]; decision: 'APPROVED' | 'REJECTED'; onClose(): void; onDone(r: BulkResult): void }) {
  const [note, setNote] = useState('');
  const save = useAccountMutation((api, body: object) => api.post<BulkResult>('/overtime/bulk', body), OVERTIME_KEYS);
  const reject = decision === 'REJECTED';
  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{reject ? translate('{n} fazla mesaiyi reddet', { n: rows.length }) : translate('{n} fazla mesaiyi onayla', { n: rows.length })}</DialogTitle>
      <DialogContent>
        <ErrorAlert error={save.error} />
        <Typography sx={{ mb: 2 }}>
          {translate('{n} kayıt, toplam {sure}.', { n: rows.length, sure: minutesLabel(rows.reduce((t, r) => t + r.declaredMinutes, 0)) })} {reject ? translate('Hepsi reddedilecek ve çalışanlara bildirilecek.') : translate('Hepsi bildirilen süreyle onaylanacak ve puantaja işlenecek.')}
        </Typography>
        {!reject && <OvertimeYearNote membershipIds={rows.map((r) => r.membershipId)} days={rows.map((r) => r.workDate)} />}
        <TextField fullWidth label={reject ? translate('Reddetme nedeni') : translate('Not')} required={reject} value={note} onChange={(e) => setNote(e.target.value)} helperText={reject ? translate('Zorunlu.') : translate('İsteğe bağlı.')} slotProps={{ htmlInput: { maxLength: 300 } }} />
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={save.isPending}>{translate('Vazgeç')}</Button>
        <Button
          variant="contained"
          color={reject ? 'error' : 'primary'}
          disabled={save.isPending || (reject && note.trim().length < 3)}
          onClick={() => save.mutate({ ids: rows.map((r) => r.id), decision, note: note.trim() || undefined }, { onSuccess: onDone })}
        >
          {reject ? translate('Hepsini reddet') : translate('Hepsini onayla')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function AddDialog({ defaultDay, defaultBranchId, onClose }: { defaultDay: string; defaultBranchId: string; onClose(): void }) {
  const branches = useBranches();
  const businesses = useBusinesses();
  const [branchId, setBranchId] = useState(defaultBranchId);
  const [membershipId, setMember] = useState('');
  const [day, setDay] = useState(defaultDay);
  const [minutes, setMinutes] = useState('60');
  const [note, setNote] = useState('');
  const [approve, setApprove] = useState(true);
  const staff = useBranchStaff(branchId || undefined);
  const safe = useSafePost();
  const save = useAccountMutation((api, body: object) => safe.post(api, '/overtime', body), OVERTIME_KEYS);
  const minutesOk = /^\d+$/.test(minutes) && Number(minutes) >= 1 && Number(minutes) <= 960;
  function submit(e: FormEvent) {
    e.preventDefault();
    if (!membershipId || !branches.data?.some(b => b.id === branchId)) return;
    save.mutate({ branchId, membershipId, workDate: day, minutes: Number(minutes), note: note.trim(), approve }, { onSuccess: onClose });
  }
  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="xs" fullWidth>
      <form onSubmit={submit} noValidate>
        <DialogTitle>{translate('Fazla mesai ekle')}</DialogTitle>
        <DialogContent>
          <ErrorAlert error={save.error ?? staff.error} />
          {membershipId && <OvertimeYearNote membershipIds={[membershipId]} days={[day]} />}
          <Stack spacing={2} sx={{ mt: 1 }}>
            <BranchSelect branches={branches.data ?? []} businesses={businesses.data ?? []} value={branchId} onChange={(v) => { setBranchId(v); setMember(''); }} fullWidth required />
            <TextField select required label={translate('Kişi')} disabled={!branchId || staff.isPending} value={membershipId} onChange={(e) => setMember(e.target.value)}>
              {(staff.data ?? []).map((p) => (
                <MenuItem key={p.membershipId} value={p.membershipId}>
                  {p.fullName}
                </MenuItem>
              ))}
            </TextField>
            <Stack direction="row" spacing={2}>
              <TextField fullWidth type="date" label={translate('Gün')} value={day} onChange={(e) => setDay(e.target.value)} slotProps={{ inputLabel: { shrink: true }, htmlInput: { max: dayKey(new Date()) } }} />
              <TextField fullWidth label={translate('Süre (dk)')} value={minutes} onChange={(e) => setMinutes(e.target.value)} error={!minutesOk} slotProps={{ htmlInput: { inputMode: 'numeric' } }} />
            </Stack>
            <TextField required label={translate('Açıklama')} value={note} onChange={(e) => setNote(e.target.value)} placeholder={translate('Örn. sayım gecesi')} helperText={translate('Çalışana bildirimle iletilir.')} slotProps={{ htmlInput: { maxLength: 300 } }} />
            <FormControlLabel control={<Switch checked={approve} onChange={(e) => setApprove(e.target.checked)} />} label={translate('Onaylanmış olarak ekle (puantaja hemen işlenir)')} />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} disabled={save.isPending}>{translate('Vazgeç')}</Button>
          <Button type="submit" variant="contained" disabled={save.isPending || !branchId || !membershipId || !minutesOk || note.trim().length < 3}>
            {translate('Ekle')}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
