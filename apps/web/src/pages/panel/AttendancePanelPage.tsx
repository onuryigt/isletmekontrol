import AddIcon from '@mui/icons-material/Add';
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import EditIcon from '@mui/icons-material/EditOutlined';
import BreakIcon from '@mui/icons-material/FreeBreakfastOutlined';
import QrCodeIcon from '@mui/icons-material/QrCode2';
import {
  Alert,
  Box,
  Button,
  Card,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Grid,
  IconButton,
  MenuItem,
  Stack,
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
import { FormEvent, useMemo, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import type { AttendanceRecord } from '../../api/types';
import { ConfirmDialog, EmptyState, ErrorAlert, Loading, PageHeader } from '../../components/common';
import { StatTile, StatusBadge } from '../../components/ui';
import { addDays, combine, dayKey, fmtDay, fmtDuration, shiftTimes, timeOf } from '../../lib/format';
import { can } from '../../lib/permissions';
import { useAccountMutation, useAttendance, useBranches, useBranchStaff, useBusinesses } from '../../lib/queries';
import { useSharedBranch } from '../../lib/sharedBranch';
import { useAccess } from '../../lib/session';
import { BranchSelect } from './BranchFilter';
import { BreaksSection, RecordBreaksDialog } from './BreaksPanel';

export function AttendancePanelPage() {
  const { data: access } = useAccess();
  const branches = useBranches();
  const businesses = useBusinesses(can(access, 'BUSINESS_VIEW'));
  const today = dayKey(new Date());
  const [branchId, setBranchId] = useSharedBranch(branches.data);
  const [from, setFrom] = useState(dayKey(addDays(new Date(), -6)));
  const [to, setTo] = useState(today);
  const [editing, setEditing] = useState<AttendanceRecord | 'new' | null>(null);
  const [deleting, setDeleting] = useState<AttendanceRecord | null>(null);
  const [breaksOf, setBreaksOf] = useState<string | null>(null);
  const canManage = can(access, 'ATTENDANCE_MANAGE');
  const params = useMemo(
    () => ({ from: combine(from, '00:00').toISOString(), to: addDays(combine(to, '00:00'), 1).toISOString(), branchId: branchId || undefined }),
    [from, to, branchId],
  );
  const records = useAttendance(params, !!from && !!to && to >= from);
  const remove = useAccountMutation((api, id: string) => api.delete(`/attendance/${id}`), ['attendance']);
  const list = records.data ?? [];
  const now = new Date();
  const inside = list.filter((r) => !r.clockOutAt && !isForgotten(r, now));
  const onBreak = inside.filter((r) => r.openBreak);
  const breakRecord = breaksOf ? list.find((r) => r.id === breaksOf) : undefined;
  const businessOf = (branchId: string) => branches.data?.find((b) => b.id === branchId)?.businessId;
  const editable = (r: AttendanceRecord) => canManage && (r.membershipId !== access?.membershipId || access?.role.isOwner);

  const forgotten = list.filter((r) => isForgotten(r, now));
  const totals = useMemo(() => {
    const m = new Map<string, { name: string; minutes: number; count: number }>();
    for (const r of records.data ?? []) {
      if (!r.clockOutAt || r.missingClockOut) continue;
      const t = m.get(r.membershipId) ?? { name: r.personName, minutes: 0, count: 0 };
      // Net süre: ücretsiz molalar düşülür.
      t.minutes += r.netMinutes;
      t.count += 1;
      m.set(r.membershipId, t);
    }
    return [...m.values()].sort((a, b) => a.name.localeCompare(b.name, 'tr'));
  }, [records.data]);
  const totalMinutes = totals.reduce((a, t) => a + t.minutes, 0);

  return (
    <>
      <PageHeader
        title="Giriş-çıkış"
        subtitle="Personelin telefondan yaptığı girişler. Unutulan kayıtları buradan ekleyip düzeltebilirsiniz."
        action={
          canManage && (
            <Stack direction="row" spacing={1}>
              <Button variant="outlined" startIcon={<QrCodeIcon />} component={RouterLink} to="/panel/giris-cikis/kiosk">
                Kiosk ve QR
              </Button>
              <Button variant="contained" startIcon={<AddIcon />} onClick={() => setEditing('new')}>
                Kayıt ekle
              </Button>
            </Stack>
          )
        }
      />
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} sx={{ mb: 2 }}>
        {(branches.data?.length ?? 0) > 1 && (
          <BranchSelect branches={branches.data!} businesses={businesses.data ?? []} value={branchId} onChange={setBranchId} allLabel="Bütün şubeler" />
        )}
        <TextField type="date" label="Başlangıç" value={from} onChange={(e) => setFrom(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
        <TextField type="date" label="Bitiş" value={to} onChange={(e) => setTo(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
      </Stack>
      {list.length > 0 && (
        <Grid container spacing={2} sx={{ mb: 2.5 }}>
          <Grid size={{ xs: 6, md: 3 }}>
            <StatTile label="Şu an içeride" value={`${inside.length} kişi`} note={names(inside) || 'kimse yok'} />
          </Grid>
          <Grid size={{ xs: 6, md: 3 }}>
            <StatTile label="Şu an molada" value={`${onBreak.length} kişi`} note={names(onBreak) || 'kimse yok'} />
          </Grid>
          <Grid size={{ xs: 6, md: 3 }}>
            <StatTile
              label="Çıkış yapmamış"
              value={`${forgotten.length} kayıt`}
              note={forgotten.length ? `Çıkış saati girilmeli: ${names(forgotten)}` : `${MISSING_OUT_HOURS} saatten uzun açık kayıt yok`}
            />
          </Grid>
          <Grid size={{ xs: 6, md: 3 }}>
            <StatTile label="Bu aralıkta net çalışma" value={fmtDuration(totalMinutes)} note={`${totals.length} kişi, kapanmış kayıtlar`} />
          </Grid>
        </Grid>
      )}
      <ErrorAlert error={records.error ?? remove.error} />
      {records.isPending ? (
        <Loading />
      ) : list.length === 0 ? (
        <EmptyState title="Bu aralıkta kayıt yok" />
      ) : (
        <>
          <TableContainer component={Card}>
            <Table size="small" aria-label="Giriş-çıkış kayıtları">
              <TableHead>
                <TableRow>
                  <TableCell>Kişi</TableCell>
                  <TableCell>Şube</TableCell>
                  <TableCell>Gün</TableCell>
                  <TableCell>Giriş</TableCell>
                  <TableCell>Çıkış</TableCell>
                  <TableCell>Mola</TableCell>
                  <TableCell align="right">Net süre</TableCell>
                  <TableCell />
                </TableRow>
              </TableHead>
              <TableBody>
                {list.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell>{r.personName}</TableCell>
                    <TableCell>{r.branchName}</TableCell>
                    <TableCell>{fmtDay(r.clockInAt)}</TableCell>
                    <TableCell>
                      {timeOf(r.clockInAt)}
                      {r.clockInDistanceM != null && (
                        <Typography component="span" variant="caption" color="text.secondary">
                          {' '}
                          ({r.clockInDistanceM} m)
                        </Typography>
                      )}
                    </TableCell>
                    <TableCell>
                      {isForgotten(r, now) ? (
                        <StatusBadge status="behind" label="Çıkış yok" />
                      ) : r.clockOutAt ? (
                        timeOf(r.clockOutAt)
                      ) : (
                        <StatusBadge status="ontrack" label="İçeride" />
                      )}
                    </TableCell>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>
                      <Stack direction="row" spacing={0.75} alignItems="center">
                        {r.breakMinutes > 0 && <span>{fmtDuration(r.breakMinutes)}</span>}
                        {r.openBreak && <StatusBadge status="info" label="Molada" />}
                        {r.longBreaks > 0 && <StatusBadge status="behind" label="Uzun mola" />}
                      </Stack>
                    </TableCell>
                    <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>{r.clockOutAt && !r.missingClockOut ? fmtDuration(r.netMinutes) : ''}</TableCell>
                    <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                      {(r.clockInMethod === 'QR' || r.clockOutMethod === 'QR') && (
                        <Tooltip title={qrTitle(r)}>
                          <Chip size="small" variant="outlined" label="QR" sx={{ mr: 1 }} />
                        </Tooltip>
                      )}
                      {(r.source === 'MANAGER' || r.edited) && (
                        <Tooltip title={r.note ?? ''}>
                          <Chip size="small" variant="outlined" label={r.source === 'MANAGER' ? 'Elle girildi' : 'Düzeltildi'} sx={{ mr: 1 }} />
                        </Tooltip>
                      )}
                      {editable(r) && (
                        <>
                          <IconButton size="small" aria-label={`${r.personName} molaları`} onClick={() => setBreaksOf(r.id)}>
                            <BreakIcon fontSize="small" />
                          </IconButton>
                          <IconButton size="small" aria-label={`${r.personName} kaydını düzenle`} onClick={() => setEditing(r)}>
                            <EditIcon fontSize="small" />
                          </IconButton>
                          <IconButton size="small" aria-label={`${r.personName} kaydını sil`} onClick={() => setDeleting(r)}>
                            <DeleteIcon fontSize="small" />
                          </IconButton>
                        </>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
          {totals.length > 0 && (
            <Box sx={{ mt: 3 }}>
              <Typography variant="h6" component="h2" sx={{ mb: 1 }}>
                Toplam net çalışma
              </Typography>
              <Card>
                <Table size="small" aria-label="Kişi bazında toplam">
                  <TableBody>
                    {totals.map((t) => (
                      <TableRow key={t.name}>
                        <TableCell>{t.name}</TableCell>
                        <TableCell>{t.count} gün</TableCell>
                        <TableCell align="right">{fmtDuration(t.minutes)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </Card>
            </Box>
          )}
          <BreaksSection params={params} enabled={!!from && !!to && to >= from} />
        </>
      )}
      {breakRecord && <RecordBreaksDialog record={breakRecord} businessId={businessOf(breakRecord.branchId)} onClose={() => setBreaksOf(null)} />}
      {editing && (
        <RecordDialog
          record={editing === 'new' ? null : editing}
          defaultBranchId={branchId || branches.data?.[0]?.id || ''}
          branches={branches.data ?? []}
          businesses={businesses.data ?? []}
          onClose={() => setEditing(null)}
        />
      )}
      <ConfirmDialog
        open={!!deleting}
        title="Kaydı sil"
        text={deleting ? `${deleting.personName} için ${fmtDay(deleting.clockInAt)} ${timeOf(deleting.clockInAt)} kaydı silinsin mi?` : ''}
        confirmLabel="Sil"
        danger
        busy={remove.isPending}
        error={remove.error}
        onClose={() => setDeleting(null)}
        onConfirm={() => deleting && remove.mutate(deleting.id, { onSuccess: () => setDeleting(null) })}
      />
    </>
  );
}

/** Bu kadar saattir açık kayıt büyük ihtimalle unutulmuş çıkıştır (Genel bakıştaki uyarıyla aynı sınır). */
export const MISSING_OUT_HOURS = 14;

export function isForgotten(r: AttendanceRecord, now: Date): boolean {
  if (r.missingClockOut !== undefined) return r.missingClockOut;
  return !r.clockOutAt && now.getTime() - new Date(r.clockInAt).getTime() > MISSING_OUT_HOURS * 3_600_000;
}

/** İlk üç ad, fazlası sayıyla: "Ali, Bora ve 2 kişi". */
function names(rs: AttendanceRecord[]): string {
  const list = rs.map((r) => r.personName);
  return list.length > 3 ? `${list.slice(0, 3).join(', ')} ve ${list.length - 3} kişi` : list.join(', ');
}

function qrTitle(r: AttendanceRecord) {
  if (r.clockInMethod === 'QR' && r.clockOutMethod === 'QR') return 'Giriş ve çıkış kiosk QR ile';
  return r.clockInMethod === 'QR' ? 'Giriş kiosk QR ile' : 'Çıkış kiosk QR ile';
}

function RecordDialog(props: {
  record: AttendanceRecord | null;
  defaultBranchId: string;
  branches: Parameters<typeof BranchSelect>[0]['branches'];
  businesses: Parameters<typeof BranchSelect>[0]['businesses'];
  onClose(): void;
}) {
  const r = props.record;
  const [branchId, setBranchId] = useState(r?.branchId ?? props.defaultBranchId);
  const [membershipId, setMember] = useState(r?.membershipId ?? '');
  const [day, setDay] = useState(r ? dayKey(new Date(r.clockInAt)) : dayKey(new Date()));
  const [inTime, setIn] = useState(r ? timeOf(r.clockInAt) : '09:00');
  // Çıkışı eksik kayıtta çıkış anı giriş anına eşittir; o saat önerilmez, yönetici girer.
  const missing = !!r?.missingClockOut;
  const [outTime, setOut] = useState(r?.clockOutAt && !missing ? timeOf(r.clockOutAt) : r ? '' : '17:00');
  const [note, setNote] = useState(r?.note ?? '');
  const staff = useBranchStaff(r ? undefined : branchId || undefined);
  const save = useAccountMutation(
    (api, body: object) => (r ? api.patch(`/attendance/${r.id}`, body) : api.post('/attendance', body)),
    ['attendance', 'attendance-me'],
  );

  function submit(e: FormEvent) {
    e.preventDefault();
    const { startsAt, endsAt } = shiftTimes(day, inTime, outTime || inTime);
    const body = {
      clockInAt: startsAt.toISOString(),
      clockOutAt: outTime ? endsAt.toISOString() : r ? null : undefined,
      note: note.trim() || (r ? null : undefined),
    };
    save.mutate(r ? body : { ...body, branchId, membershipId }, { onSuccess: props.onClose });
  }

  return (
    <Dialog open onClose={props.onClose} maxWidth="xs" fullWidth>
      <form onSubmit={submit} noValidate>
        <DialogTitle>{r ? `${r.personName} · kaydı düzelt` : 'Giriş-çıkış kaydı ekle'}</DialogTitle>
        <DialogContent>
          <ErrorAlert error={save.error ?? staff.error} />
          {missing && (
            <Alert severity="warning" sx={{ mb: 1 }}>
              Bu kaydın çıkışı yapılmamış; süresi puantaja girmiyor. Çıkış saatini girip kaydedin.
            </Alert>
          )}
          <Stack spacing={2} sx={{ mt: 1 }}>
            {!r && (
              <>
                <BranchSelect branches={props.branches} businesses={props.businesses} value={branchId} onChange={(v) => { setBranchId(v); setMember(''); }} fullWidth required />
                <TextField select label="Kişi" value={membershipId} onChange={(e) => setMember(e.target.value)} required>
                  {(staff.data ?? []).map((p) => (
                    <MenuItem key={p.membershipId} value={p.membershipId}>
                      {p.fullName}
                    </MenuItem>
                  ))}
                </TextField>
              </>
            )}
            <TextField type="date" label="Gün" value={day} onChange={(e) => setDay(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
            <Stack direction="row" spacing={2}>
              <TextField fullWidth type="time" label="Giriş" value={inTime} onChange={(e) => setIn(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
              <TextField
                fullWidth
                type="time"
                label="Çıkış"
                value={outTime}
                onChange={(e) => setOut(e.target.value)}
                required={missing}
                helperText={!outTime ? (missing ? 'Çıkış saatini girin.' : 'Boşsa içeride sayılır.') : outTime <= inTime ? 'Ertesi gün biter.' : ' '}
                slotProps={{ inputLabel: { shrink: true } }}
              />
            </Stack>
            <TextField label="Not" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Örn. giriş yapmayı unutmuş" />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={props.onClose}>Vazgeç</Button>
          <Button type="submit" variant="contained" disabled={save.isPending || (!r && (!branchId || !membershipId)) || !day || !inTime || (missing && !outTime)}>
            Kaydet
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
