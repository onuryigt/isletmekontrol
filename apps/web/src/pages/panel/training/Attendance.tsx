/** Oturum yoklaması: geldi, katılmadı, puan. docs/sozlesme/egitim-puani.md; `counts.absent` yoksa sunucu eskidir. */
import { Button, Dialog, DialogActions, DialogContent, DialogTitle, Stack, TextField } from '@mui/material';
import { type FormEvent, useState } from 'react';

import { ErrorAlert } from '../../../components/common';
import { t } from '../../../i18n';
import { fmtDateTime } from '../../../lib/format';
import { type SessionAttendee, type SessionDetail, useSessionMutation } from '../../../lib/trainingSessions';

export const attendanceText = (a: SessionAttendee) => {
  if (a.checkedInAt) return `${fmtDateTime(a.checkedInAt)} · ${a.checkInMethod === 'CODE' ? t('kodla') : t('panelden')}`;
  return a.attendance === 'ABSENT' ? t('Katılmadı') : '–';
};

export function AttendeeActions({ s, a, onError }: { s: SessionDetail; a: SessionAttendee; onError(e: unknown): void }) {
  const [scoring, setScoring] = useState(false);
  const options = { onError, onSuccess: () => onError(null) };
  const checkIn = useSessionMutation<{ present: boolean; absent?: true }>((api, v) => api.post(`/training-sessions/${s.id}/check-in`, { membershipId: a.membershipId, ...v }));
  const remove = useSessionMutation<void>((api) => api.delete(`/training-sessions/${s.id}/attendees/${a.membershipId}`));
  const modern = s.counts.absent !== undefined;
  const planned = s.status === 'PLANNED';
  const canScore = modern && s.canManage && s.status !== 'CANCELLED' && !!a.checkedInAt;
  const absent = !a.checkedInAt && a.attendance === 'ABSENT';
  const busy = checkIn.isPending || remove.isPending;
  if (!s.canManage || (!planned && !canScore)) return null;
  return (
    <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" sx={{ justifyContent: { sm: 'flex-end' } }}>
      {canScore && (
        <Button size="small" onClick={() => setScoring(true)}>
          {a.score == null ? t('Puan ver') : t('Puanı değiştir')}
        </Button>
      )}
      {planned && (
        <Button size="small" variant={a.checkedInAt ? 'outlined' : 'contained'} disabled={busy} onClick={() => checkIn.mutate({ present: !a.checkedInAt }, options)}>
          {a.checkedInAt ? t('Yoklamadan çıkar') : t('Geldi')}
        </Button>
      )}
      {planned && modern && !a.checkedInAt && a.rsvp !== 'WAITLIST' && (
        <Button size="small" variant="outlined" disabled={busy} onClick={() => checkIn.mutate(absent ? { present: false } : { present: false, absent: true }, options)}>
          {absent ? t('Katılmadı işaretini kaldır') : t('Katılmadı')}
        </Button>
      )}
      {planned && !a.checkedInAt && (
        <Button size="small" color="error" disabled={busy} onClick={() => remove.mutate(undefined, options)}>
          {t('Çıkar')}
        </Button>
      )}
      {scoring && <ScoreDialog sessionId={s.id} a={a} onClose={() => setScoring(false)} />}
    </Stack>
  );
}

function ScoreDialog({ sessionId, a, onClose }: { sessionId: string; a: SessionAttendee; onClose(): void }) {
  const [text, setText] = useState(a.score == null ? '' : String(a.score));
  const save = useSessionMutation<number | null>((api, score) => api.put(`/training-sessions/${sessionId}/attendees/${a.membershipId}/score`, { score }));
  const value = /^\d{1,3}$/.test(text.trim()) && Number(text) <= 100 ? Number(text) : null;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (value !== null) save.mutate(value, { onSuccess: onClose });
  };
  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="xs" fullWidth aria-labelledby="egitim-puan-baslik">
      <form onSubmit={submit} noValidate>
        <DialogTitle id="egitim-puan-baslik">{t('{ad}: puan', { ad: a.personName })}</DialogTitle>
        <DialogContent inert={save.isPending}>
          <TextField
            autoFocus
            fullWidth
            sx={{ mt: 1 }}
            label={t('Puan (0-100)')}
            value={text}
            onChange={(e) => setText(e.target.value)}
            error={!!text.trim() && value === null}
            helperText={text.trim() && value === null ? t('0 ile 100 arasında tam sayı yazın.') : t('Puan kişinin sertifikasına yazılır.')}
            slotProps={{ htmlInput: { inputMode: 'numeric', maxLength: 3 } }}
          />
          <ErrorAlert error={save.error} />
        </DialogContent>
        <DialogActions>
          {a.score != null && (
            <Button color="error" disabled={save.isPending} onClick={() => save.mutate(null, { onSuccess: onClose })}>
              {t('Puanı sil')}
            </Button>
          )}
          <Button onClick={onClose} disabled={save.isPending}>
            {t('Vazgeç')}
          </Button>
          <Button type="submit" variant="contained" disabled={value === null || save.isPending}>
            {t('Kaydet')}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
