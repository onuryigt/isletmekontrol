/** Görev kartının akış parçaları: başlama ve süre, merkez onayı, geri gönderme nedeni. */
import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Stack, TextField, Typography } from '@mui/material';
import { useState } from 'react';

import type { Task } from '../../api/types';
import { ErrorAlert } from '../../components/common';
import { dayKey, fmtDateTime, fmtDuration, timeOf } from '../../lib/format';
import { useAccountMutation } from '../../lib/queries';
import { isReturned, tracksStart } from '../../lib/taskFlow';
import { t } from '../../i18n';

const sameDay = (a: string, b: string) => dayKey(new Date(a)) === dayKey(new Date(b));

/** Planlanan başlama, gerçek başlama ve süre. Göreve başlayan buradan işaretler. */
export function TaskTimes({ task }: { task: Task }) {
  const start = useAccountMutation((api, started: boolean) => api.post<Task>(`/tasks/${task.id}/start`, started ? {} : { started: false }), ['tasks']);
  if (!tracksStart(task)) return null;
  const open = task.status === 'OPEN' && task.canComplete;
  const diff = task.durationDifferenceMinutes;
  const lines = [
    task.plannedStartAt &&
      t('Planlanan: {zaman}', {
        zaman: task.dueAt && sameDay(task.plannedStartAt, task.dueAt) ? `${fmtDateTime(task.plannedStartAt)}–${timeOf(task.dueAt)}` : fmtDateTime(task.plannedStartAt),
      }),
    task.startedAt && t('Başladı: {zaman}', { zaman: `${fmtDateTime(task.startedAt)}${task.startedByName ? ` · ${task.startedByName}` : ''}` }),
    typeof task.actualMinutes === 'number' && t('{sure} sürdü', { sure: fmtDuration(task.actualMinutes) }),
    typeof diff === 'number' && diff !== 0 && (diff > 0 ? t('plandan {sure} uzun', { sure: fmtDuration(diff) }) : t('plandan {sure} kısa', { sure: fmtDuration(-diff) })),
  ].filter(Boolean);
  if (!lines.length && !open) return null;
  return (
    <Box sx={{ mt: 1 }}>
      {lines.length > 0 && (
        <Typography variant="body2" color="text.secondary">
          {lines.join(' · ')}
        </Typography>
      )}
      <ErrorAlert error={start.error} />
      {open && (
        <Button
          size="small"
          variant={task.startedAt ? 'text' : 'outlined'}
          disabled={start.isPending}
          onClick={() => start.mutate(!task.startedAt)}
          aria-label={task.startedAt ? t('{gorev}: başlamayı geri al', { gorev: task.title }) : t('{gorev}: göreve başla', { gorev: task.title })}
          sx={{ mt: lines.length ? 0.5 : 0 }}
        >
          {task.startedAt ? t('Başlamayı geri al') : t('Göreve başla')}
        </Button>
      )}
    </Box>
  );
}

/** Merkezin geri gönderme nedeni; yeniden gönderilince gizlenir. */
export function TaskReturned({ task }: { task: Task }) {
  if (!isReturned(task)) return null;
  const r = task.returned!;
  return (
    <Alert severity="warning" sx={{ mt: 1 }}>
      {t('Merkez geri gönderdi: {neden}', { neden: r.reason ?? '–' })}
      <Typography variant="caption" component="p" color="text.secondary">
        {[r.byName, fmtDateTime(r.at)].filter(Boolean).join(' · ')}
      </Typography>
    </Alert>
  );
}

/** Onaya gönderilen görev: şube geri çeker, merkez onaylar ya da nedeniyle geri gönderir. */
export function TaskApproval({ task }: { task: Task }) {
  const withdraw = useAccountMutation((api) => api.post<Task>(`/tasks/${task.id}/complete`, { done: false }), ['tasks']);
  const approve = useAccountMutation((api) => api.post<Task>(`/tasks/${task.id}/approve`), ['tasks', 'network-dispatches']);
  const [returning, setReturning] = useState(false);
  if (task.status === 'DONE')
    return task.approvedAt ? (
      <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 1 }}>
        {t('Merkez onayladı: {kisi}', { kisi: [task.approvedByName, fmtDateTime(task.approvedAt)].filter(Boolean).join(' · ') })}
      </Typography>
    ) : null;
  if (!task.awaitingApproval) return null;
  return (
    <Box sx={{ mt: 1 }}>
      <Typography variant="body2" color="text.secondary">
        {t('Onaya gönderdi: {kisi}', { kisi: [task.submittedByName, task.submittedAt && fmtDateTime(task.submittedAt)].filter(Boolean).join(' · ') })}
      </Typography>
      <ErrorAlert error={withdraw.error ?? approve.error} />
      <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" sx={{ mt: 1 }}>
        {task.canApprove && (
          <>
            <Button variant="contained" disabled={approve.isPending} onClick={() => approve.mutate(undefined)} aria-label={t('{gorev}: onayla', { gorev: task.title })}>
              {t('Onayla')}
            </Button>
            <Button variant="outlined" color="error" onClick={() => setReturning(true)} aria-label={t('{gorev}: geri gönder', { gorev: task.title })}>
              {t('Geri gönder')}
            </Button>
          </>
        )}
        {task.canWithdraw && (
          <Button disabled={withdraw.isPending} onClick={() => withdraw.mutate(undefined)} aria-label={t('{gorev}: onaydan geri çek', { gorev: task.title })}>
            {t('Onaydan geri çek')}
          </Button>
        )}
      </Stack>
      {returning && <ReturnDialog task={task} onClose={() => setReturning(false)} />}
    </Box>
  );
}

function ReturnDialog({ task, onClose }: { task: Task; onClose(): void }) {
  const [reason, setReason] = useState('');
  const send = useAccountMutation((api) => api.post<Task>(`/tasks/${task.id}/return`, { reason: reason.trim() }), ['tasks', 'network-dispatches']);
  return (
    <Dialog open onClose={send.isPending ? undefined : onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{t('Görevi geri gönder')}</DialogTitle>
      <DialogContent>
        <ErrorAlert error={send.error} />
        <Typography sx={{ mb: 2 }}>
          {task.title} · {task.branchName}
        </Typography>
        <TextField
          label={t('Eksik olan ne?')}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          required
          autoFocus
          fullWidth
          multiline
          minRows={2}
          helperText={t('Şube bu nedeni görevde görür ve görev yeniden açılır.')}
          slotProps={{ htmlInput: { maxLength: 1000 } }}
        />
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={send.isPending}>{t('Vazgeç')}</Button>
        <Button variant="contained" color="error" disabled={send.isPending || reason.trim().length < 3} onClick={() => send.mutate(undefined, { onSuccess: onClose })}>
          {t('Geri gönder')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
