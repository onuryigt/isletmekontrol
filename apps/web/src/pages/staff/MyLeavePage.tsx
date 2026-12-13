import { Alert, Box, Button, Card, CardContent, Chip, Divider, List, ListItem, ListItemText, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { FormEvent, useState } from 'react';

import type { Leave, LeaveType } from '../../api/types';
import { ErrorAlert, Loading } from '../../components/common';
import { dayKey, fmtDate, LEAVE_STATUS, LEAVE_TYPE_LABEL } from '../../lib/format';
import { useAccountMutation, useMyLeaves } from '../../lib/queries';
import { myLeaveSummary, overlapping, rangeDays } from './myLeaveInsights';
import { StaffShell } from './StaffShell';

export function LeaveStatusChip({ leave }: { leave: Leave }) {
  const s = LEAVE_STATUS[leave.status];
  return <Chip size="small" color={s.color} label={s.label} />;
}

export const leaveRange = (l: Pick<Leave, 'startDate' | 'endDate' | 'days'>) =>
  l.startDate === l.endDate ? `${fmtDate(l.startDate)} (1 gün)` : `${fmtDate(l.startDate)} – ${fmtDate(l.endDate)} (${l.days} gün)`;

export function MyLeavePage() {
  const leaves = useMyLeaves();
  const today = dayKey(new Date());
  const [type, setType] = useState<LeaveType>('ANNUAL');
  const [startDate, setStart] = useState(today);
  const [endDate, setEnd] = useState(today);
  const [note, setNote] = useState('');
  const [sent, setSent] = useState(false);
  const create = useAccountMutation((api, body: object) => api.post<Leave>('/leaves', body), ['leaves-mine', 'leaves']);
  const cancel = useAccountMutation((api, id: string) => api.post<Leave>(`/leaves/${id}/cancel`), ['leaves-mine', 'leaves']);
  const invalid = !startDate || !endDate || endDate < startDate;
  const selectedDays = rangeDays(startDate, endDate);
  const clashes = overlapping(leaves.data ?? [], startDate, endDate);

  function submit(e: FormEvent) {
    e.preventDefault();
    setSent(false);
    create.mutate(
      { type, startDate, endDate, note: note.trim() || undefined },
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
      {(leaves.data ?? []).length > 0 && <LeaveSummary leaves={leaves.data!} today={today} />}
      <Card component="form" onSubmit={submit} noValidate>
        <CardContent>
          <Stack spacing={2}>
            <TextField select label="İzin türü" value={type} onChange={(e) => setType(e.target.value as LeaveType)}>
              {(Object.keys(LEAVE_TYPE_LABEL) as LeaveType[]).map((t) => (
                <MenuItem key={t} value={t}>
                  {LEAVE_TYPE_LABEL[t]}
                </MenuItem>
              ))}
            </TextField>
            <Stack direction="row" spacing={1.5}>
              <TextField
                fullWidth
                type="date"
                label="Başlangıç"
                value={startDate}
                onChange={(e) => {
                  setStart(e.target.value);
                  if (e.target.value > endDate) setEnd(e.target.value);
                }}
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
            {selectedDays > 0 && (
              <Typography variant="body2" color="text.secondary" aria-live="polite">
                Seçilen aralık {selectedDays} gün.
              </Typography>
            )}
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
                    secondary={`${leaveRange(l)}${l.decisionNote ? ` · ${l.decisionNote}` : ''}`}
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
