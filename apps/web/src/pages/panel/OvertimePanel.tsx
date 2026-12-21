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
import { useAccess } from '../../lib/session';
import { BranchSelect, initialRecordBranch } from './BranchFilter';

export type OvertimePreset = 'this-week' | 'this-month' | 'last-month' | 'last-90';
export const OVERTIME_PRESETS: { value: OvertimePreset; label: string }[] = [
  { value: 'this-week', label: 'Bu hafta' },
  { value: 'this-month', label: 'Bu ay' },
  { value: 'last-month', label: 'Geçen ay' },
  { value: 'last-90', label: 'Son 90 gün' },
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
  const head = ['Tarih', 'Kişi', 'Şube', 'Bildirilen (dk)', 'Onaylanan (dk)', 'Durum', 'Kaynak', 'Çalışan notu', 'Karar notu', 'Karar veren', 'Karar zamanı'];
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
      <Stack direction="row" spacing={1} sx={{ mb: 1.5 }} useFlexGap flexWrap="wrap" role="group" aria-label="Hazır aralıklar" data-tour="c-fazla-mesai-donem">
        {OVERTIME_PRESETS.map((p) => (
          <Chip
            key={p.value}
            label={p.label}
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
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} sx={{ mb: 2 }} alignItems={{ md: 'center' }}>
        <TextField size="small" type="date" label="Başlangıç" value={from} onChange={(e) => set({ bas: e.target.value })} slotProps={{ inputLabel: { shrink: true } }} />
        <TextField size="small" type="date" label="Bitiş" value={to} onChange={(e) => set({ bit: e.target.value })} slotProps={{ inputLabel: { shrink: true } }} />
        <BranchSelect branches={branches.data ?? []} businesses={businesses.data ?? []} value={branchId} onChange={(v) => set({ sube: v })} allLabel="Tüm şubeler" />
        {!pendingOnly && (
          <TextField select size="small" label="Durum" value={status} onChange={(e) => set({ durum: e.target.value })} sx={{ minWidth: 170 }}>
            <MenuItem value="">Tümü</MenuItem>
            <MenuItem value="PENDING">Onay bekliyor</MenuItem>
            <MenuItem value="APPROVED">Onaylandı</MenuItem>
            <MenuItem value="REJECTED">Reddedildi</MenuItem>
            <MenuItem value="CANCELLED">Geri çekildi</MenuItem>
          </TextField>
        )}
        <TextField size="small" label="Kişi ara" value={params.get('ara') ?? ''} onChange={(e) => set({ ara: e.target.value })} />
        <Box sx={{ flexGrow: 1 }} />
        {rows.length > 0 && (
          <Button size="small" startIcon={<DownloadIcon />} onClick={() => saveBlob(new Blob([overtimeCsv(rows)], { type: 'text/csv;charset=utf-8' }), `fazla-mesai_${from}_${to}.csv`)}>
            CSV indir
          </Button>
        )}
        {canManage && (
          <Button data-tour="c-fazla-mesai-ekle" size="small" variant="contained" startIcon={<AddIcon />} onClick={() => setAdding(true)}>
            Fazla mesai ekle
          </Button>
        )}
      </Stack>
      <ErrorAlert error={list.error} />
      {s && !pendingOnly && (
        <Grid container spacing={2} sx={{ mb: 2 }} data-tour="c-fazla-mesai-ozet">
          <Grid size={{ xs: 6, md: 3 }}>
            <StatTile label="Onay bekleyen" value={s.pending.count} note={s.pending.count ? minutesLabel(s.pending.minutes) : 'Bekleyen yok'} trend={s.pending.count ? 'bad' : 'good'} />
          </Grid>
          <Grid size={{ xs: 6, md: 3 }}>
            <StatTile label="Onaylanan süre" value={minutesLabel(s.approved.minutes)} note={`${s.approved.count} kayıt`} />
          </Grid>
          <Grid size={{ xs: 6, md: 3 }}>
            <StatTile label="Süresi düzeltilen" value={s.approved.adjusted} note="bildirilenden farklı onay" />
          </Grid>
          <Grid size={{ xs: 6, md: 3 }}>
            <StatTile label="Reddedilen" value={s.rejected.count} note={s.rejected.count ? minutesLabel(s.rejected.minutes) : 'Ret yok'} />
          </Grid>
        </Grid>
      )}
      {bulkResult && (
        <Alert severity={bulkResult.failed ? 'warning' : 'success'} onClose={() => setBulkResult(null)} sx={{ mb: 2 }}>
          {bulkResult.done} kayıt sonuçlandı.
          {bulkResult.failed > 0 && ` ${bulkResult.failed} kayıt sonuçlanamadı: ${[...new Set(bulkResult.results.filter((r) => !r.ok).map((r) => r.message))].join(' ')}`}
        </Alert>
      )}
      {canManage && chosen.length > 0 && (
        <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1.5 }} role="toolbar" aria-label="Toplu işlem">
          <Typography variant="body2">
            {chosen.length} kayıt seçili · {minutesLabel(chosen.reduce((t, r) => t + r.declaredMinutes, 0))}
          </Typography>
          <Button size="small" variant="contained" onClick={() => setBulk('APPROVED')}>
            Seçilenleri onayla
          </Button>
          <Button size="small" color="error" onClick={() => setBulk('REJECTED')}>
            Seçilenleri reddet
          </Button>
        </Stack>
      )}
      {list.isPending ? (
        <Loading />
      ) : rows.length === 0 ? (
        <EmptyState
          title={pendingOnly ? 'Onay bekleyen fazla mesai yok' : 'Bu aralıkta fazla mesai kaydı yok'}
          text={pendingOnly ? 'Çalışanlar geç çıkışta fazla mesai bildirdiğinde burada görünür.' : 'Süzgeçleri değiştirin ya da fazla mesaiyi elle ekleyin. Geç çıkış bildirimi için ikinci onayı Mola ve mesai kuralları sayfasından açın.'}
        />
      ) : (
        <Table size="small" aria-label="Fazla mesai kayıtları">
          <TableHead>
            <TableRow>
              {canManage && (
                <TableCell padding="checkbox">
                  <Checkbox
                    slotProps={{ input: { 'aria-label': 'Bekleyenlerin tümünü seç' } }}
                    disabled={selectable.length === 0}
                    checked={selectable.length > 0 && chosen.length === selectable.length}
                    indeterminate={chosen.length > 0 && chosen.length < selectable.length}
                    onChange={(e) => setSelected(e.target.checked ? new Set(selectable.map((r) => r.id)) : new Set())}
                  />
                </TableCell>
              )}
              <TableCell>Tarih</TableCell>
              <TableCell>Kişi</TableCell>
              <TableCell>Şube</TableCell>
              <TableCell align="right">Bildirilen</TableCell>
              <TableCell align="right">Onaylanan</TableCell>
              <TableCell>Durum</TableCell>
              <TableCell>Not</TableCell>
              {canManage && <TableCell align="right">İşlem</TableCell>}
            </TableRow>
          </TableHead>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.id} selected={selected.has(r.id)}>
                {canManage && (
                  <TableCell padding="checkbox">
                    {r.status === 'PENDING' && r.canDecide && (
                      <Checkbox
                        slotProps={{ input: { 'aria-label': `${r.personName} ${fmtDate(r.workDate)} kaydını seç` } }}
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
                  <StatusBadge status={STATUS_BADGE[r.status]} label={r.adjusted ? 'Düzeltilerek onaylandı' : r.statusLabel} />
                  <Typography variant="caption" color="text.secondary" component="div">
                    {r.sourceLabel}
                    {r.decidedByName ? ` · ${r.decidedByName}` : ''}
                  </Typography>
                </TableCell>
                <TableCell sx={{ maxWidth: 240 }}>
                  {r.note && <Typography variant="body2">{r.note}</Typography>}
                  {r.decisionNote && (
                    <Typography variant="body2" color="text.secondary">
                      Karar: {r.decisionNote}
                    </Typography>
                  )}
                </TableCell>
                {canManage && (
                  <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                    {r.canDecide && r.status === 'PENDING' && (
                      <>
                        <Button size="small" onClick={() => setDeciding({ row: r, mode: 'approve' })}>
                          Onayla
                        </Button>
                        <Button size="small" onClick={() => setDeciding({ row: r, mode: 'adjust' })}>
                          Düzelt
                        </Button>
                        <Button size="small" color="error" onClick={() => setDeciding({ row: r, mode: 'reject' })}>
                          Reddet
                        </Button>
                      </>
                    )}
                    {r.canDecide && (r.status === 'APPROVED' || r.status === 'REJECTED') && (
                      <Button size="small" onClick={() => setDeciding({ row: r, mode: 'adjust' })}>
                        Kararı değiştir
                      </Button>
                    )}
                  </TableCell>
                )}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {!pendingOnly && (list.data?.people.length ?? 0) > 0 && (
        <Box sx={{ mt: 3 }}>
          <Typography variant="h6" component="h2" sx={{ mb: 1 }}>
            Kişi bazında toplam
          </Typography>
          <Table size="small" aria-label="Kişi bazında fazla mesai">
            <TableHead>
              <TableRow>
                <TableCell>Kişi</TableCell>
                <TableCell align="right">Kayıt</TableCell>
                <TableCell align="right">Onaylanan</TableCell>
                <TableCell align="right">Onay bekleyen</TableCell>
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
                <TableCell sx={{ fontWeight: 600 }}>Toplam</TableCell>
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
  const title = redecide ? 'Kararı değiştir' : mode === 'approve' ? 'Fazla mesaiyi onayla' : mode === 'adjust' ? 'Süreyi düzelterek onayla' : 'Fazla mesaiyi reddet';
  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth>
      <form onSubmit={submit} noValidate>
        <DialogTitle>{title}</DialogTitle>
        <DialogContent>
          <ErrorAlert error={save.error} />
          <Typography sx={{ mb: 2 }}>
            {row.personName} · {fmtDate(row.workDate)} · bildirilen {minutesLabel(row.declaredMinutes)}
            {row.note ? ` · “${row.note}”` : ''}
          </Typography>
          <Stack spacing={2}>
            {redecide && (
              <TextField select label="Yeni karar" value={decision} onChange={(e) => setDecision(e.target.value as 'APPROVED' | 'REJECTED')}>
                <MenuItem value="APPROVED">Onayla</MenuItem>
                <MenuItem value="REJECTED">Reddet</MenuItem>
              </TextField>
            )}
            {mode === 'adjust' && decision === 'APPROVED' && (
              <TextField label="Onaylanan süre (dk)" value={minutes} onChange={(e) => setMinutes(e.target.value)} error={!minutesOk} helperText={minutesOk ? 'Bildirilen süre kayıtta kalır.' : '1 ile 960 arasında bir sayı girin.'} slotProps={{ htmlInput: { inputMode: 'numeric' } }} />
            )}
            <TextField
              label={decision === 'REJECTED' ? 'Reddetme nedeni' : 'Not'}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              required={noteNeeded}
              multiline
              minRows={2}
              helperText={noteNeeded ? 'Zorunlu. Çalışana bildirimle iletilir.' : 'İsteğe bağlı. Çalışana bildirimle iletilir.'}
              slotProps={{ htmlInput: { maxLength: 300 } }}
            />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose}>Vazgeç</Button>
          <Button type="submit" variant="contained" color={decision === 'REJECTED' ? 'error' : 'primary'} disabled={save.isPending || !ready}>
            {decision === 'REJECTED' ? 'Reddet' : 'Onayla'}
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
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{reject ? `${rows.length} fazla mesaiyi reddet` : `${rows.length} fazla mesaiyi onayla`}</DialogTitle>
      <DialogContent>
        <ErrorAlert error={save.error} />
        <Typography sx={{ mb: 2 }}>
          {rows.length} kayıt, toplam {minutesLabel(rows.reduce((t, r) => t + r.declaredMinutes, 0))}. {reject ? 'Hepsi reddedilecek ve çalışanlara bildirilecek.' : 'Hepsi bildirilen süreyle onaylanacak ve puantaja işlenecek.'}
        </Typography>
        <TextField fullWidth label={reject ? 'Reddetme nedeni' : 'Not'} required={reject} value={note} onChange={(e) => setNote(e.target.value)} helperText={reject ? 'Zorunlu.' : 'İsteğe bağlı.'} slotProps={{ htmlInput: { maxLength: 300 } }} />
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Vazgeç</Button>
        <Button
          variant="contained"
          color={reject ? 'error' : 'primary'}
          disabled={save.isPending || (reject && note.trim().length < 3)}
          onClick={() => save.mutate({ ids: rows.map((r) => r.id), decision, note: note.trim() || undefined }, { onSuccess: onDone })}
        >
          {reject ? 'Hepsini reddet' : 'Hepsini onayla'}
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
  const save = useAccountMutation((api, body: object) => api.post('/overtime', body), OVERTIME_KEYS);
  const minutesOk = /^\d+$/.test(minutes) && Number(minutes) >= 1 && Number(minutes) <= 960;
  function submit(e: FormEvent) {
    e.preventDefault();
    if (!membershipId || !branches.data?.some(b => b.id === branchId)) return;
    save.mutate({ branchId, membershipId, workDate: day, minutes: Number(minutes), note: note.trim(), approve }, { onSuccess: onClose });
  }
  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth>
      <form onSubmit={submit} noValidate>
        <DialogTitle>Fazla mesai ekle</DialogTitle>
        <DialogContent>
          <ErrorAlert error={save.error ?? staff.error} />
          <Stack spacing={2} sx={{ mt: 1 }}>
            <BranchSelect branches={branches.data ?? []} businesses={businesses.data ?? []} value={branchId} onChange={(v) => { setBranchId(v); setMember(''); }} fullWidth required />
            <TextField select required label="Kişi" disabled={!branchId || staff.isPending} value={membershipId} onChange={(e) => setMember(e.target.value)}>
              {(staff.data ?? []).map((p) => (
                <MenuItem key={p.membershipId} value={p.membershipId}>
                  {p.fullName}
                </MenuItem>
              ))}
            </TextField>
            <Stack direction="row" spacing={2}>
              <TextField fullWidth type="date" label="Gün" value={day} onChange={(e) => setDay(e.target.value)} slotProps={{ inputLabel: { shrink: true }, htmlInput: { max: dayKey(new Date()) } }} />
              <TextField fullWidth label="Süre (dk)" value={minutes} onChange={(e) => setMinutes(e.target.value)} error={!minutesOk} slotProps={{ htmlInput: { inputMode: 'numeric' } }} />
            </Stack>
            <TextField required label="Açıklama" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Örn. sayım gecesi" helperText="Çalışana bildirimle iletilir." slotProps={{ htmlInput: { maxLength: 300 } }} />
            <FormControlLabel control={<Switch checked={approve} onChange={(e) => setApprove(e.target.checked)} />} label="Onaylanmış olarak ekle (puantaja hemen işlenir)" />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose}>Vazgeç</Button>
          <Button type="submit" variant="contained" disabled={save.isPending || !branchId || !membershipId || !minutesOk || note.trim().length < 3}>
            Ekle
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
