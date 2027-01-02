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
import { t as translate, tx } from '../../../i18n';

const TYPES = Object.keys(LEAVE_TYPE_LABEL) as LeaveType[];

const one = (d: Date) => ({ from: dayKey(d), to: dayKey(d) });
/** Tarih kısayolları: bugün, yarın, gelecek 7 gün, gelecek hafta (pazartesi-pazar), gelecek ay. */
const DATE_PRESETS: { label: string; range(): { from: string; to: string } }[] = [
  { label: tx('Bugün'), range: () => one(new Date()) },
  { label: tx('Yarın'), range: () => one(addDays(new Date(), 1)) },
  { label: tx('Gelecek 7 gün'), range: () => ({ from: dayKey(new Date()), to: dayKey(addDays(new Date(), 6)) }) },
  { label: tx('Gelecek hafta'), range: () => nextWeekRange() },
  {
    label: tx('Gelecek ay'),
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
  /** Önerilen iznin son günü; verilmezse tek gün. */
  until?: string;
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

function AssignLeaveForm({ onClose, membershipId: fixedPerson, personName, day, until, onDone }: AssignLeaveDialogProps) {
  const today = dayKey(new Date());
  const [membershipId, setMembershipId] = useState(fixedPerson ?? '');
  const [type, setType] = useState<LeaveType>('ANNUAL');
  const [startDate, setStartDate] = useState(day ?? today);
  const [endDate, setEndDate] = useState(until ?? day ?? today);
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
          onDone?.(res.removedShifts
            ? translate('İzin atandı, {n} vardiya kaldırıldı.', { n: res.removedShifts })
            : res.keptShifts
              ? translate('İzin atandı, {n} vardiya bırakıldı.', { n: res.keptShifts })
              : translate('İzin atandı.'));
          onClose();
        },
      },
    );

  return (
    <Dialog open onClose={assign.isPending ? undefined : onClose} maxWidth="sm" fullWidth aria-labelledby="assign-leave-title">
      <DialogTitle id="assign-leave-title">{translate('İzin ata')}</DialogTitle>
      <DialogContent>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          {translate('İzin onaylı olarak eklenir ve kişiye bildirim gider. Personel kendi talebini uygulamadan açar.')}
        </Typography>
        {!conflict && <ErrorAlert error={assign.error} />}
        <Stack spacing={2}>
          {fixedPerson ? (
            <TextField label={translate('Kişi')} value={personName ?? ''} slotProps={{ input: { readOnly: true } }} />
          ) : (
            <TextField select label={translate('Kişi')} value={membershipId} onChange={(e) => setMembershipId(e.target.value)} required>
              {people.map((m) => (
                <MenuItem key={m.id} value={m.id}>
                  {m.user.fullName}
                </MenuItem>
              ))}
            </TextField>
          )}
          <TextField select label={translate('İzin türü')} value={type} onChange={(e) => setType(e.target.value as LeaveType)}>
            {TYPES.map((t) => {
              const s = settings.data?.types.find((x) => x.type === t);
              return (
                <MenuItem key={t} value={t}>
                  {translate(LEAVE_TYPE_LABEL[t])}
                  {s && <Typography component="span" variant="body2" color="text.secondary" sx={{ ml: 1 }}>{s.paid ? translate('Ücretli') : translate('Ücretsiz')}</Typography>}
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
          <FormControlLabel control={<Checkbox checked={hourly} onChange={(e) => setHourly(e.target.checked)} />} label={translate('Saatlik izin (günün bir bölümü)')} />
          {hourly ? (
            <Stack direction="row" spacing={1.5}>
              <TextField type="date" label={translate('Gün')} value={startDate} onChange={(e) => setStartDate(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} fullWidth />
              <TextField type="time" label={translate('Başlangıç')} value={startTime} onChange={(e) => setStartTime(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
              <TextField type="time" label={translate('Bitiş')} value={endTime} onChange={(e) => setEndTime(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
            </Stack>
          ) : (
            <>
              <Stack direction="row" spacing={1.5}>
                <TextField type="date" label={translate('Başlangıç')} value={startDate} onChange={(e) => setStartDate(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} fullWidth />
                <TextField type="date" label={translate('Bitiş')} value={endDate} onChange={(e) => setEndDate(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} fullWidth />
              </Stack>
              <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
                {DATE_PRESETS.map((p) => (
                  <Chip
                    key={p.label}
                    size="small"
                    label={translate(p.label)}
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
          <TextField label={translate('Not (kişiye gider)')} value={note} onChange={(e) => setNote(e.target.value)} multiline minRows={2} />
        </Stack>
        {p && (
          <Alert severity={p.overlap ? 'error' : 'info'} sx={{ mt: 2 }} aria-label={translate('İzin özeti')}>
            {p.overlap ? (
              <>{p.overlap.status === 'PENDING' ? translate('Bu günlerde zaten bekleyen bir talep var ({aralik}).', { aralik: `${fmtDate(p.overlap.startDate)} – ${fmtDate(p.overlap.endDate)}` }) : translate('Bu günlerde zaten onaylı izin var ({aralik}).', { aralik: `${fmtDate(p.overlap.startDate)} – ${fmtDate(p.overlap.endDate)}` })}</>
            ) : (
              <>
                <strong>{p.hourly ? translate('{fmtDays} (günün bir bölümü)', { fmtDays: fmtDays(p.workDays) }) : translate('{fmtDays} iş günü', { fmtDays: fmtDays(p.workDays) })}</strong>
                {!p.hourly && ' · ' + translate('{calendarDays} takvim günü', { calendarDays: p.calendarDays })}
                {p.paid !== null && ` · ${p.paid ? translate('ücretli') : translate('ücretsiz')}`}
                {!!p.offDays.length && (
                  <Typography variant="body2" sx={{ mt: 0.5 }}>
                    {translate('Sayılmayan günler:')}{' '}{p.offDays.map((o) => `${fmtDate(o.day)} (${o.name ?? translate(OFF_REASON_LABEL[o.reason])})`).join(', ')}
                  </Typography>
                )}
                {p.balance && (
                  <Typography variant="body2" sx={{ mt: 0.5 }}>
                    {p.balance.status !== 'OK'
                      ? translate('İşe giriş tarihi girilmemiş; bakiye hesaplanamıyor.')
                      : translate('Yıllık izin bakiyesi: {fmtDays} kalan, bu izinden sonra {fmtDays2}.', { fmtDays: fmtDays(p.balance.remaining), fmtDays2: fmtDays(p.balance.afterThis) })}
                  </Typography>
                )}
                {p.balance?.afterThis !== null && p.balance?.afterThis !== undefined && p.balance.afterThis < 0 && (
                  <Typography variant="body2" color="error" sx={{ mt: 0.5 }}>
                    {translate('Bakiye eksiye düşer (avans izin).')}
                  </Typography>
                )}
              </>
            )}
          </Alert>
        )}
        {shifts.length > 0 && (
          <Alert severity="warning" sx={{ mt: 2 }}>
            <Typography variant="body2" sx={{ mb: 1 }}>
              {translate('Bu saatlerde {n} vardiyası var: {liste}.', { n: shifts.length, liste: shifts.map((s) => `${fmtDate(dayKey(new Date(s.startsAt)))} ${timeOf(s.startsAt)}–${timeOf(s.endsAt)} · ${s.branchName}`).join('; ') })}
            </Typography>
            <RadioGroup value={shiftChoice} onChange={(e) => setShiftChoice(e.target.value as 'remove' | 'keep')}>
              <FormControlLabel value="remove" control={<Radio size="small" />} label={translate('Vardiyaları kaldır')} />
              <FormControlLabel value="keep" control={<Radio size="small" />} label={translate('Vardiyaları bırak (planı sonra düzenleyeceğim)')} />
            </RadioGroup>
          </Alert>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={assign.isPending}>{translate('Vazgeç')}</Button>
        <Button variant="contained" onClick={submit} disabled={invalid || needsChoice || assign.isPending || !!p?.overlap}>
          {translate('İzni ata')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
