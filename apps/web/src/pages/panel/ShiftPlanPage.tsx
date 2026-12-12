import AddIcon from '@mui/icons-material/Add';
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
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
import { FormEvent, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import type { Shift, StaffPerson } from '../../api/types';
import { EmptyState, ErrorAlert, Loading, PageHeader } from '../../components/common';
import { addDays, dayKey, fmtDay, shiftTimes, startOfWeek, timeOf } from '../../lib/format';
import { can } from '../../lib/permissions';
import { useAccountMutation, useBranches, useBranchStaff, useBusinesses, useShiftRequestsToDecide, useShifts } from '../../lib/queries';
import { waitingCount } from '../../lib/shiftRequests';
import { useAccess } from '../../lib/session';
import { BranchSelect } from './BranchFilter';

type Editing = { shift?: Shift; day: string; membershipId: string };

export function ShiftPlanPage() {
  const { data: access } = useAccess();
  const branches = useBranches();
  const businesses = useBusinesses(can(access, 'BUSINESS_VIEW'));
  const [branchId, setBranchId] = useState('');
  const [week, setWeek] = useState(() => startOfWeek(new Date()));
  const [editing, setEditing] = useState<Editing | null>(null);
  const navigate = useNavigate();
  const canManage = can(access, 'SHIFT_MANAGE');

  useEffect(() => {
    if (!branchId && branches.data?.length) setBranchId(branches.data[0].id);
  }, [branchId, branches.data]);

  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => addDays(week, i)), [week]);
  const params = useMemo(() => ({ from: week.toISOString(), to: addDays(week, 7).toISOString(), branchId }), [week, branchId]);
  const shifts = useShifts(params, !!branchId);
  const staff = useBranchStaff(branchId || undefined, canManage);
  const requests = useShiftRequestsToDecide('OPEN', canManage && !!branchId, branchId || undefined);
  const waiting = waitingCount(requests.data);
  const openShiftIds = useMemo(() => new Set((requests.data ?? []).flatMap((r) => [r.shift.id, ...(r.targetShift ? [r.targetShift.id] : [])])), [requests.data]);

  const people: StaffPerson[] = useMemo(() => {
    const list = [...(staff.data ?? [])];
    for (const s of shifts.data ?? []) {
      if (!list.some((p) => p.membershipId === s.membershipId)) list.push({ membershipId: s.membershipId, fullName: s.personName, roleName: '' });
    }
    return list;
  }, [staff.data, shifts.data]);

  const cell = (membershipId: string, day: Date) =>
    (shifts.data ?? []).filter((s) => s.membershipId === membershipId && dayKey(new Date(s.startsAt)) === dayKey(day));
  const totalHours = (membershipId: string) =>
    (shifts.data ?? [])
      .filter((s) => s.membershipId === membershipId)
      .reduce((sum, s) => sum + (new Date(s.endsAt).getTime() - new Date(s.startsAt).getTime()) / 3_600_000, 0);

  return (
    <>
      <PageHeader title="Vardiya planı" subtitle="Haftalık çalışma saatleri. Personel kendi vardiyasını telefonundan görür." />
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'center' }} sx={{ mb: 2 }}>
        {(branches.data?.length ?? 0) > 0 && (
          <BranchSelect branches={branches.data!} businesses={businesses.data ?? []} value={branchId} onChange={setBranchId} />
        )}
        <Stack direction="row" alignItems="center" spacing={1}>
          <IconButton aria-label="Önceki hafta" onClick={() => setWeek(addDays(week, -7))}>
            <ChevronLeftIcon />
          </IconButton>
          <Typography fontWeight={600} sx={{ minWidth: 190, textAlign: 'center' }}>
            {fmtDay(days[0])} – {fmtDay(days[6])}
          </Typography>
          <IconButton aria-label="Sonraki hafta" onClick={() => setWeek(addDays(week, 7))}>
            <ChevronRightIcon />
          </IconButton>
          <Button size="small" onClick={() => setWeek(startOfWeek(new Date()))}>
            Bu hafta
          </Button>
        </Stack>
      </Stack>
      {waiting > 0 && (
        <Alert
          severity="warning"
          sx={{ mb: 2 }}
          action={
            <Button color="inherit" size="small" onClick={() => navigate('/panel/vardiya-talepleri')}>
              Talepleri aç
            </Button>
          }
        >
          Bu şubede onayınızı bekleyen {waiting} vardiya talebi var.
        </Alert>
      )}
      <ErrorAlert error={branches.error ?? shifts.error ?? staff.error} />
      {branches.isPending || (branchId && shifts.isPending) ? (
        <Loading />
      ) : !branchId ? (
        <EmptyState title="Şube yok" text="Vardiya planlamak için önce bir şube ekleyin." />
      ) : people.length === 0 ? (
        <EmptyState title="Bu şubede kimse yok" text="Kişiler sayfasından şubeye personel davet edin." />
      ) : (
        <TableContainer component={Card}>
          <Table size="small" aria-label="Haftalık vardiya planı">
            <TableHead>
              <TableRow>
                <TableCell sx={{ minWidth: 160 }}>Kişi</TableCell>
                {days.map((d) => (
                  <TableCell key={d.toISOString()} align="center" sx={{ minWidth: 110, fontWeight: dayKey(d) === dayKey(new Date()) ? 700 : 500 }}>
                    {fmtDay(d)}
                  </TableCell>
                ))}
              </TableRow>
            </TableHead>
            <TableBody>
              {people.map((p) => (
                <TableRow key={p.membershipId}>
                  <TableCell>
                    <Typography fontWeight={600} variant="body2">
                      {p.fullName}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      {[p.roleName, `${Math.round(totalHours(p.membershipId) * 10) / 10} sa`].filter(Boolean).join(' · ')}
                    </Typography>
                  </TableCell>
                  {days.map((d) => (
                    <TableCell key={d.toISOString()} align="center" sx={{ verticalAlign: 'top' }}>
                      <Stack spacing={0.5} alignItems="center">
                        {cell(p.membershipId, d).map((s) => (
                          <Tooltip key={s.id} title={[s.note, openShiftIds.has(s.id) ? 'Bu vardiya için açık talep var' : null].filter(Boolean).join(' · ')}>
                            <Chip
                              size="small"
                              color={openShiftIds.has(s.id) ? 'warning' : 'primary'}
                              variant="outlined"
                              label={`${timeOf(s.startsAt)}–${timeOf(s.endsAt)}`}
                              onClick={canManage ? () => setEditing({ shift: s, day: dayKey(new Date(s.startsAt)), membershipId: s.membershipId }) : undefined}
                            />
                          </Tooltip>
                        ))}
                        {canManage && (
                          <IconButton
                            size="small"
                            aria-label={`${p.fullName} ${fmtDay(d)} vardiya ekle`}
                            onClick={() => setEditing({ day: dayKey(d), membershipId: p.membershipId })}
                            sx={{ opacity: 0.5, '&:hover': { opacity: 1 } }}
                          >
                            <AddIcon fontSize="small" />
                          </IconButton>
                        )}
                      </Stack>
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}
      {editing && <ShiftDialog editing={editing} branchId={branchId} people={people} onClose={() => setEditing(null)} />}
    </>
  );
}

function ShiftDialog({ editing, branchId, people, onClose }: { editing: Editing; branchId: string; people: StaffPerson[]; onClose(): void }) {
  const s = editing.shift;
  const [membershipId, setMember] = useState(editing.membershipId);
  const [day, setDay] = useState(editing.day);
  const [start, setStart] = useState(s ? timeOf(s.startsAt) : '09:00');
  const [end, setEnd] = useState(s ? timeOf(s.endsAt) : '17:00');
  const [note, setNote] = useState(s?.note ?? '');
  const save = useAccountMutation(
    (api, body: object) => (s ? api.patch<Shift>(`/shifts/${s.id}`, body) : api.post<Shift>('/shifts', body)),
    ['shifts', 'attendance-me'],
  );
  const remove = useAccountMutation((api, id: string) => api.delete(`/shifts/${id}`), ['shifts', 'attendance-me']);

  function submit(e: FormEvent) {
    e.preventDefault();
    const { startsAt, endsAt } = shiftTimes(day, start, end);
    const body = { membershipId, startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString(), note: note.trim() || (s ? null : undefined) };
    save.mutate(s ? body : { ...body, branchId }, { onSuccess: onClose });
  }

  const overnight = start && end && end <= start;
  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth>
      <form onSubmit={submit} noValidate>
        <DialogTitle>{s ? 'Vardiyayı düzenle' : 'Vardiya ekle'}</DialogTitle>
        <DialogContent>
          <ErrorAlert error={save.error ?? remove.error} />
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField select label="Kişi" value={membershipId} onChange={(e) => setMember(e.target.value)}>
              {people.map((p) => (
                <MenuItem key={p.membershipId} value={p.membershipId}>
                  {p.fullName}
                </MenuItem>
              ))}
            </TextField>
            <TextField type="date" label="Gün" value={day} onChange={(e) => setDay(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
            <Stack direction="row" spacing={2}>
              <TextField fullWidth type="time" label="Başlangıç" value={start} onChange={(e) => setStart(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
              <TextField
                fullWidth
                type="time"
                label="Bitiş"
                value={end}
                onChange={(e) => setEnd(e.target.value)}
                helperText={overnight ? 'Ertesi gün biter.' : ' '}
                slotProps={{ inputLabel: { shrink: true } }}
              />
            </Stack>
            <TextField label="Not" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Örn. açılış, kasa" />
          </Stack>
        </DialogContent>
        <DialogActions>
          {s && (
            <Box sx={{ flex: 1 }}>
              <Button color="error" onClick={() => remove.mutate(s.id, { onSuccess: onClose })} disabled={remove.isPending}>
                Sil
              </Button>
            </Box>
          )}
          <Button onClick={onClose}>Vazgeç</Button>
          <Button type="submit" variant="contained" disabled={save.isPending || !membershipId || !day || !start || !end}>
            Kaydet
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
