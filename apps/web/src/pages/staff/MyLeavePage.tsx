import { Alert, Box, Button, Card, CardContent, Checkbox, Chip, Divider, FormControlLabel, List, ListItem, ListItemText, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { FormEvent, useState } from 'react';

import type { Leave, LeaveType } from '../../api/types';
import { ErrorAlert, Loading } from '../../components/common';
import { dayKey, fmtDate, LEAVE_STATUS, LEAVE_TYPE_LABEL } from '../../lib/format';
import { balanceSentence, fmtDays, LEAVE_KEYS, leaveLength, paidLabel, useLeavePreview, useLeaveSettings, usePersonLeaveBalance } from '../../lib/leaveTerms';
import { useAccountMutation, useMyLeaves } from '../../lib/queries';
import { useDebounced } from '../../lib/useDebounced';
import { myLeaveSummary, overlapping, rangeDays } from './myLeaveInsights';
import { StaffShell } from './StaffShell';

export function LeaveStatusChip({ leave }: { leave: Leave }) {
  const s = LEAVE_STATUS[leave.status];
  return <Chip size="small" color={s.color} label={s.label} />;
}

export const leaveRange = (l: Pick<Leave, 'startDate' | 'endDate' | 'days'> & Partial<Pick<Leave, 'startTime' | 'endTime'>>) =>
  l.startTime && l.endTime
    ? `${fmtDate(l.startDate)} ${l.startTime}–${l.endTime}`
    : l.startDate === l.endDate
      ? `${fmtDate(l.startDate)} (1 gün)`
      : `${fmtDate(l.startDate)} – ${fmtDate(l.endDate)} (${l.days} gün)`;

export function MyLeavePage() {
  const leaves = useMyLeaves();
  const today = dayKey(new Date());
  const [chosenType, setType] = useState<LeaveType>('ANNUAL');
  const [startDate, setStart] = useState(today);
  const [endDate, setEnd] = useState(today);
  const [note, setNote] = useState('');
  const [sent, setSent] = useState(false);
  const [hourly, setHourly] = useState(false);
  const [startTime, setStartTime] = useState('09:00');
  const [endTime, setEndTime] = useState('12:00');
  const settings = useLeaveSettings();
  const balance = usePersonLeaveBalance();
  const types = (Object.keys(LEAVE_TYPE_LABEL) as LeaveType[]).filter((t) => settings.data?.types.find((x) => x.type === t)?.requestable ?? true);
  const type = types.includes(chosenType) ? chosenType : types[0] ?? chosenType;
  const setting = settings.data?.types.find((x) => x.type === type);
  const span = hourly ? { startDate, endDate: startDate, startTime, endTime } : { startDate, endDate };
  const previewParams = useDebounced({ type, ...span }, 300);
  const preview = useLeavePreview(previewParams);
  const create = useAccountMutation((api, body: object) => api.post<Leave>('/leaves', body), LEAVE_KEYS);
  const cancel = useAccountMutation((api, id: string) => api.post<Leave>(`/leaves/${id}/cancel`), LEAVE_KEYS);
  const invalid = !types.length || !startDate || (hourly ? !startTime || !endTime || endTime <= startTime : !endDate || endDate < startDate);
  const selectedDays = rangeDays(startDate, endDate);
  const clashes = overlapping(leaves.data ?? [], startDate, span.endDate).filter(l =>
    !hourly || !l.startTime || !l.endTime || (startTime < l.endTime && endTime > l.startTime));
  function chooseStart(value: string) {
    setStart(value);
    if (value > endDate || startDate === endDate) setEnd(value);
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    if (invalid || create.isPending) return;
    setSent(false);
    create.mutate(
      { type, ...span, note: note.trim() || undefined },
      {
        onSuccess: () => {
          setSent(true);
          setNote('');
        },
      },
    );
  }

  return (
    <StaffShell title="İzin talebi">
      {balance.data && (
        <Alert severity={balance.data.current && balance.data.current.remaining < 0 ? 'warning' : 'info'} sx={{ mb: 2 }} aria-label="Yıllık izin bakiyesi">
          <strong>Yıllık izin bakiyesi.</strong> {balanceSentence(balance.data)}
        </Alert>
      )}
      {(leaves.data ?? []).length > 0 && <LeaveSummary leaves={leaves.data!} today={today} />}
      <Card component="form" onSubmit={submit} noValidate>
        <CardContent>
          <Stack spacing={2}>
            {!types.length ? <Alert severity="info">İşletmeniz şu anda izin taleplerini kapatmış.</Alert> :
            <TextField select label="İzin türü" value={type} onChange={(e) => setType(e.target.value as LeaveType)}>
              {types.map((t) => {
                const st = settings.data?.types.find((x) => x.type === t);
                return (
                  <MenuItem key={t} value={t}>
                    {LEAVE_TYPE_LABEL[t]}
                    {st && (
                      <Typography component="span" variant="body2" color="text.secondary" sx={{ ml: 1 }}>
                        {paidLabel(st.paid)}
                      </Typography>
                    )}
                  </MenuItem>
                );
              })}
            </TextField>}
            {setting && !!types.length && (
              <Typography variant="body2" color="text.secondary">
                {setting.paid ? 'Ücretli izin.' : 'Ücretsiz izin: bu günler için ücret ödenmez.'}
                {setting.deductsBalance ? ' Yıllık izin bakiyenizden düşer.' : ''}
              </Typography>
            )}
            <FormControlLabel control={<Checkbox checked={hourly} onChange={(e) => setHourly(e.target.checked)} />} label="Saatlik izin (günün bir bölümü)" />
            {hourly && (
              <Stack direction={{ xs:'column', sm:'row' }} spacing={1.5}>
                <TextField fullWidth type="date" label="Gün" value={startDate} onChange={(e) => chooseStart(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
                <TextField type="time" label="Başlangıç" value={startTime} onChange={(e) => setStartTime(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
                <TextField type="time" label="Bitiş" value={endTime} onChange={(e) => setEndTime(e.target.value)} error={endTime <= startTime} slotProps={{ inputLabel: { shrink: true } }} />
              </Stack>
            )}
            {!hourly && (
            <Stack direction="row" spacing={1.5}>
              <TextField
                fullWidth
                type="date"
                label="Başlangıç"
                value={startDate}
                onChange={(e) => chooseStart(e.target.value)}
                slotProps={{ inputLabel: { shrink: true } }}
              />
              <TextField
                fullWidth
                type="date"
                label="Bitiş"
                value={endDate}
                onChange={(e) => setEnd(e.target.value)}
                error={endDate < startDate}
                helperText={endDate < startDate ? 'Bitiş başlangıçtan önce olamaz.' : ' '}
                slotProps={{ inputLabel: { shrink: true } }}
              />
            </Stack>
            )}
            {!hourly && selectedDays > 0 && (
              <Typography variant="body2" color="text.secondary" aria-live="polite">
                Seçilen aralık {selectedDays} gün.
                {preview.data && preview.data.workDays !== selectedDays && ` İzninizden ${fmtDays(preview.data.workDays)} iş günü düşülür (hafta tatili ve resmi tatiller sayılmaz).`}
              </Typography>
            )}
            {preview.data?.balance?.status === 'OK' && preview.data.balance.afterThis !== null && (
              <Typography variant="body2" color={preview.data.balance.afterThis < 0 ? 'error' : 'text.secondary'}>
                Onaylanırsa bakiyenizde {fmtDays(preview.data.balance.afterThis)} kalır.
              </Typography>
            )}
            {!!preview.data?.shifts.length && <Alert severity="info">Bu {hourly ? 'saatlerde' : 'günlerde'} {preview.data.shifts.length} vardiyanız var; onaylanırsa yöneticiniz planı düzenler.</Alert>}
            {clashes.length > 0 && (
              <Alert severity="warning">
                Bu tarihlerde zaten {clashes.map((l) => `${l.status === 'APPROVED' ? 'onaylı' : 'onay bekleyen'} ${LEAVE_TYPE_LABEL[l.type].toLocaleLowerCase('tr')} (${leaveRange(l)})`).join(', ')} var.
              </Alert>
            )}
            <TextField label="Not (isteğe bağlı)" value={note} onChange={(e) => setNote(e.target.value)} multiline minRows={2} />
            <ErrorAlert error={create.error} />
            {sent && <Alert severity="success">Talebiniz gönderildi. Onaylanınca burada görürsünüz.</Alert>}
            <Button type="submit" variant="contained" size="large" disabled={invalid || create.isPending}>
              Talep gönder
            </Button>
          </Stack>
        </CardContent>
      </Card>

      <Typography variant="subtitle1" fontWeight={700} sx={{ mt: 3, mb: 1 }}>
        Taleplerim
      </Typography>
      <ErrorAlert error={leaves.error ?? cancel.error} />
      {leaves.isPending ? (
        <Loading />
      ) : (leaves.data ?? []).length === 0 ? (
        <Typography color="text.secondary">Henüz talep yok.</Typography>
      ) : (
        <Card>
          <List disablePadding>
            {leaves.data!.map((l, i) => (
              <Box key={l.id}>
                {i > 0 && <Divider component="li" />}
                <ListItem
                  secondaryAction={
                    l.status === 'PENDING' ? (
                      <Button size="small" onClick={() => cancel.mutate(l.id)} disabled={cancel.isPending}>
                        Geri çek
                      </Button>
                    ) : undefined
                  }
                >
                  <ListItemText
                    primary={
                      <Stack direction="row" spacing={1} alignItems="center">
                        <span>{LEAVE_TYPE_LABEL[l.type]}</span>
                        <LeaveStatusChip leave={l} />
                      </Stack>
                    }
                    secondary={[
                      leaveRange(l),
                      l.workDays !== null && l.workDays !== undefined && !l.startTime && l.workDays !== l.days ? leaveLength(l) : '',
                      paidLabel(l.paid),
                      l.assigned ? 'yöneticiniz ekledi' : '',
                      l.decisionNote ?? '',
                      l.cancelNote ? `İptal: ${l.cancelNote}` : '',
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  />
                </ListItem>
              </Box>
            ))}
          </List>
        </Card>
      )}
    </StaffShell>
  );
}

function LeaveSummary({ leaves, today }: { leaves: Leave[]; today: string }) {
  const s = myLeaveSummary(leaves, today);
  if (!s.usedDays && !s.pendingCount && !s.next) return null;
  return (
    <Card component="section" aria-label="İzin özeti" sx={{ mb: 2 }}>
      <CardContent>
        {s.next && (
          <Typography fontWeight={700} sx={{ mb: 1 }}>
            {s.next.daysUntil === 0 ? 'İzindesiniz' : `Sıradaki izniniz ${s.next.daysUntil} gün sonra`}: {LEAVE_TYPE_LABEL[s.next.leave.type]}, {leaveRange(s.next.leave)}
          </Typography>
        )}
        <Typography variant="body2">
          Bu yıl onaylanan: {s.usedDays ? s.usedByType.map((u) => `${LEAVE_TYPE_LABEL[u.type]} ${u.days} gün`).join(', ') : 'henüz yok'}
        </Typography>
        {s.pendingCount > 0 && (
          <Typography variant="body2" color="text.secondary">
            Onay bekleyen: {s.pendingCount} talep, {s.pendingDays} gün
          </Typography>
        )}
      </CardContent>
    </Card>
  );
}
