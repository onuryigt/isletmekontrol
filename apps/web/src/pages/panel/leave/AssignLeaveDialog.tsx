import {
  Alert,
  Button,
  Checkbox,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  MenuItem,
  Radio,
  RadioGroup,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { useMemo, useState } from 'react';

import type { LeaveType } from '../../../api/types';
import { ErrorAlert } from '../../../components/common';
import { addDays, dayKey, fmtDate, LEAVE_TYPE_LABEL, timeOf } from '../../../lib/format';
import { fmtDays, LEAVE_KEYS, leaveShiftConflict, nextWeekRange, OFF_REASON_LABEL, typeTags, useLeavePreview, useLeaveSettings } from '../../../lib/leaveTerms';
import { useAccountMutation, useMembers } from '../../../lib/queries';
import { useDebounced } from '../../../lib/useDebounced';

const TYPES = Object.keys(LEAVE_TYPE_LABEL) as LeaveType[];

const one = (d: Date) => ({ from: dayKey(d), to: dayKey(d) });
/** Tarih kısayolları: bugün, yarın, gelecek 7 gün, gelecek hafta (pazartesi-pazar), gelecek ay. */
const DATE_PRESETS: { label: string; range(): { from: string; to: string } }[] = [
  { label: 'Bugün', range: () => one(new Date()) },
  { label: 'Yarın', range: () => one(addDays(new Date(), 1)) },
  { label: 'Gelecek 7 gün', range: () => ({ from: dayKey(new Date()), to: dayKey(addDays(new Date(), 6)) }) },
  { label: 'Gelecek hafta', range: () => nextWeekRange() },
  {
    label: 'Gelecek ay',
    range: () => {
      const n = new Date();
      return { from: dayKey(new Date(n.getFullYear(), n.getMonth() + 1, 1)), to: dayKey(new Date(n.getFullYear(), n.getMonth() + 2, 0)) };
    },
  },
];

export interface AssignLeaveDialogProps {
  open: boolean;
  onClose(): void;
  /** Vardiya planı hücresinden ya da kişi kartından açılınca seçili kişi ve gün. */
  membershipId?: string;
  personName?: string;
  day?: string;
  onDone?(message: string): void;
}

/**
 * Yönetici adına izin ekleme (P30): kişi, tür, tarih (ya da saat), canlı iş
 * günü ve bakiye ön izlemesi; aynı günlerdeki vardiyalar için seçim ister.
 */
export function AssignLeaveDialog(props: AssignLeaveDialogProps) {
  if (!props.open) return null;
  return <AssignLeaveForm {...props} />;
}

function AssignLeaveForm({ onClose, membershipId: fixedPerson, personName, day, onDone }: AssignLeaveDialogProps) {
  const today = dayKey(new Date());
  const [membershipId, setMembershipId] = useState(fixedPerson ?? '');
  const [type, setType] = useState<LeaveType>('ANNUAL');
  const [startDate, setStartDate] = useState(day ?? today);
  const [endDate, setEndDate] = useState(day ?? today);
  const [hourly, setHourly] = useState(false);
  const [startTime, setStartTime] = useState('09:00');
  const [endTime, setEndTime] = useState('12:00');
  const [note, setNote] = useState('');
  const [shiftChoice, setShiftChoice] = useState<'' | 'remove' | 'keep'>('');
  const settings = useLeaveSettings();
  const members = useMembers(!fixedPerson);
  const people = useMemo(
    () => (members.data ?? []).filter((m) => m.status === 'ACTIVE').sort((a, b) => a.user.fullName.localeCompare(b.user.fullName, 'tr')),
    [members.data],
  );
  const span = hourly ? { startDate, endDate: startDate, startTime, endTime } : { startDate, endDate };
  const params = useDebounced({ membershipId: membershipId || undefined, type, ...span }, 300);
  const preview = useLeavePreview(params, !!params.membershipId);
  const assign = useAccountMutation((api, body: object) => api.post<{ removedShifts: number; keptShifts: number }>('/leaves/assign', body), LEAVE_KEYS);
  const conflict = leaveShiftConflict(assign.error);
  const p = preview.data;
  const shifts = p?.shifts ?? conflict?.shifts ?? [];
  const needsChoice = shifts.length > 0 && !shiftChoice;
  const setting = settings.data?.types.find((t) => t.type === type);
  const invalid = !membershipId || !startDate || (!hourly && endDate < startDate) || (hourly && endTime <= startTime);

  const submit = () =>
    assign.mutate(
      {
        membershipId,
        type,
        ...span,
        note: note.trim() || undefined,
        shifts: shifts.length ? shiftChoice || undefined : undefined,
      },
      {
        onSuccess: (res) => {
          const extra = res.removedShifts ? `, ${res.removedShifts} vardiya kaldırıldı` : res.keptShifts ? `, ${res.keptShifts} vardiya bırakıldı` : '';
          onDone?.(`İzin atandı${extra}.`);
          onClose();
        },
      },
    );

  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth aria-labelledby="assign-leave-title">
      <DialogTitle id="assign-leave-title">İzin ata</DialogTitle>
      <DialogContent>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          İzin onaylı olarak eklenir ve kişiye bildirim gider. Personel kendi talebini uygulamadan açar.
        </Typography>
        {!conflict && <ErrorAlert error={assign.error} />}
        <Stack spacing={2}>
          {fixedPerson ? (
            <TextField label="Kişi" value={personName ?? ''} slotProps={{ input: { readOnly: true } }} />
          ) : (
            <TextField select label="Kişi" value={membershipId} onChange={(e) => setMembershipId(e.target.value)} required>
              {people.map((m) => (
                <MenuItem key={m.id} value={m.id}>
                  {m.user.fullName}
                </MenuItem>
              ))}
            </TextField>
          )}
          <TextField select label="İzin türü" value={type} onChange={(e) => setType(e.target.value as LeaveType)}>
            {TYPES.map((t) => {
              const s = settings.data?.types.find((x) => x.type === t);
              return (
                <MenuItem key={t} value={t}>
                  {LEAVE_TYPE_LABEL[t]}
                  {s && <Typography component="span" variant="body2" color="text.secondary" sx={{ ml: 1 }}>{s.paid ? 'Ücretli' : 'Ücretsiz'}</Typography>}
                </MenuItem>
              );
            })}
          </TextField>
          {setting && (
            <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
              {typeTags(setting).map((t) => (
                <Chip key={t} size="small" label={t} variant="outlined" />
              ))}
            </Stack>
          )}
          <FormControlLabel control={<Checkbox checked={hourly} onChange={(e) => setHourly(e.target.checked)} />} label="Saatlik izin (günün bir bölümü)" />
          {hourly ? (
            <Stack direction="row" spacing={1.5}>
              <TextField type="date" label="Gün" value={startDate} onChange={(e) => setStartDate(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} fullWidth />
              <TextField type="time" label="Başlangıç" value={startTime} onChange={(e) => setStartTime(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
              <TextField type="time" label="Bitiş" value={endTime} onChange={(e) => setEndTime(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
            </Stack>
          ) : (
            <>
              <Stack direction="row" spacing={1.5}>
                <TextField type="date" label="Başlangıç" value={startDate} onChange={(e) => setStartDate(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} fullWidth />
                <TextField type="date" label="Bitiş" value={endDate} onChange={(e) => setEndDate(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} fullWidth />
              </Stack>
              <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
                {DATE_PRESETS.map((p) => (
                  <Chip
                    key={p.label}
                    size="small"
                    label={p.label}
                    onClick={() => {
                      const r = p.range();
                      setStartDate(r.from);
                      setEndDate(r.to);
                    }}
                  />
                ))}
              </Stack>
            </>
          )}
          <TextField label="Not (kişiye gider)" value={note} onChange={(e) => setNote(e.target.value)} multiline minRows={2} />
        </Stack>
        {p && (
          <Alert severity={p.overlap ? 'error' : 'info'} sx={{ mt: 2 }} aria-label="İzin özeti">
            {p.overlap ? (
              <>Bu günlerde zaten {p.overlap.status === 'PENDING' ? 'bekleyen bir talep' : 'onaylı izin'} var ({fmtDate(p.overlap.startDate)} – {fmtDate(p.overlap.endDate)}).</>
            ) : (
              <>
                <strong>{p.hourly ? `${fmtDays(p.workDays)} (günün bir bölümü)` : `${fmtDays(p.workDays)} iş günü`}</strong>
                {!p.hourly && ` · ${p.calendarDays} takvim günü`}
                {p.paid !== null && ` · ${p.paid ? 'ücretli' : 'ücretsiz'}`}
                {!!p.offDays.length && (
                  <Typography variant="body2" sx={{ mt: 0.5 }}>
                    Sayılmayan günler: {p.offDays.map((o) => `${fmtDate(o.day)} (${o.name ?? OFF_REASON_LABEL[o.reason]})`).join(', ')}
                  </Typography>
                )}
                {p.balance && (
                  <Typography variant="body2" sx={{ mt: 0.5 }}>
                    {p.balance.status !== 'OK'
                      ? 'İşe giriş tarihi girilmemiş; bakiye hesaplanamıyor.'
                      : `Yıllık izin bakiyesi: ${fmtDays(p.balance.remaining)} kalan, bu izinden sonra ${fmtDays(p.balance.afterThis)}.`}
                  </Typography>
                )}
                {p.balance?.afterThis !== null && p.balance?.afterThis !== undefined && p.balance.afterThis < 0 && (
                  <Typography variant="body2" color="error" sx={{ mt: 0.5 }}>
                    Bakiye eksiye düşer (avans izin).
                  </Typography>
                )}
              </>
            )}
          </Alert>
        )}
        {shifts.length > 0 && (
          <Alert severity="warning" sx={{ mt: 2 }}>
            <Typography variant="body2" sx={{ mb: 1 }}>
              Bu saatlerde {shifts.length} vardiyası var: {shifts.map((s) => `${fmtDate(dayKey(new Date(s.startsAt)))} ${timeOf(s.startsAt)}–${timeOf(s.endsAt)} · ${s.branchName}`).join('; ')}.
            </Typography>
            <RadioGroup value={shiftChoice} onChange={(e) => setShiftChoice(e.target.value as 'remove' | 'keep')}>
              <FormControlLabel value="remove" control={<Radio size="small" />} label="Vardiyaları kaldır" />
              <FormControlLabel value="keep" control={<Radio size="small" />} label="Vardiyaları bırak (planı sonra düzenleyeceğim)" />
            </RadioGroup>
          </Alert>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Vazgeç</Button>
        <Button variant="contained" onClick={submit} disabled={invalid || needsChoice || assign.isPending || !!p?.overlap}>
          İzni ata
        </Button>
      </DialogActions>
    </Dialog>
  );
}
