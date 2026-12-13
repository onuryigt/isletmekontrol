import type React from 'react';
import { Box, Button, Card, CardContent, Checkbox, Chip, FormControlLabel, Stack, Typography } from '@mui/material';

import type { Task } from '../../api/types';
import { EmptyState, ErrorAlert, Loading } from '../../components/common';
import { Meter } from '../../components/ui';
import { fmtDateTime } from '../../lib/format';
import { useAccountMutation, useTasks } from '../../lib/queries';
import { StaffShell } from './StaffShell';
import { dueText, sortByUrgency, taskCounts, urgencyOf } from './myTaskInsights';
import { TaskPhotos } from './TaskPhotos';

export function TaskCard({ task, actions }: { task: Task; actions?: React.ReactNode }) {
  const toggleItem = useAccountMutation(
    (api, v: { index: number; done: boolean }) => api.post<Task>(`/tasks/${task.id}/checklist/${v.index}`, { done: v.done }),
    ['tasks'],
  );
  const complete = useAccountMutation((api, done: boolean) => api.post<Task>(`/tasks/${task.id}/complete`, { done }), ['tasks']);
  const done = task.status === 'DONE';
  const overdue = !done && task.dueAt && new Date(task.dueAt) < new Date();
  const needsPhoto = !done && task.photoRequired && task.photos.length === 0;

  return (
    <Card component="section" aria-label={task.title} sx={{ opacity: done ? 0.7 : 1 }}>
      <CardContent>
        <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
          <Typography fontWeight={700} sx={{ textDecoration: done ? 'line-through' : 'none', flex: 1 }}>
            {task.title}
          </Typography>
          {done && <Chip size="small" color="success" label="Tamamlandı" />}
          {overdue && <Chip size="small" color="error" label="Gecikti" />}
          {task.photoRequired && !done && <Chip size="small" color={needsPhoto ? 'warning' : 'default'} variant="outlined" label="Fotoğraf gerekli" />}
          {task.recurrenceLabel && <Chip size="small" variant="outlined" label={`Tekrarlı · ${task.recurrenceLabel}`} />}
          {actions}
        </Stack>
        <Typography variant="body2" color="text.secondary">
          {task.branchName}
          {task.dueAt && ` · son: ${fmtDateTime(task.dueAt)}`}
          {task.dueAt && !done && (
            <Typography component="span" variant="body2" color={overdue ? 'error.main' : urgencyOf(task) === 'today' ? 'warning.main' : 'text.secondary'} fontWeight={600}>
              {` (${dueText(task.dueAt)})`}
            </Typography>
          )}
          {task.assigneeName ? ` · ${task.assigneeName}` : ' · şubedeki herkes'}
        </Typography>
        {task.description && <Typography sx={{ mt: 1, whiteSpace: 'pre-line' }}>{task.description}</Typography>}
        {task.checklist.length > 0 && !done && (
          <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 1 }}>
            <Box sx={{ flex: 1 }}>
              <Meter value={task.checklist.filter((c) => c.done).length} max={task.checklist.length} label={`${task.title} kontrol listesi`} height={6} />
            </Box>
            <Typography variant="caption" color="text.secondary">
              Kontrol listesi: {task.checklist.filter((c) => c.done).length} / {task.checklist.length}
            </Typography>
          </Stack>
        )}
        {task.checklist.length > 0 && (
          <Box sx={{ mt: 1 }}>
            {task.checklist.map((item, index) => (
              <FormControlLabel
                key={index}
                sx={{ display: 'flex' }}
                control={
                  <Checkbox
                    checked={item.done}
                    disabled={!task.canComplete || toggleItem.isPending}
                    onChange={(e) => toggleItem.mutate({ index, done: e.target.checked })}
                  />
                }
                label={item.text}
              />
            ))}
          </Box>
        )}
        <TaskPhotos task={task} />
        <ErrorAlert error={toggleItem.error ?? complete.error} />
        {task.canComplete && (
          <Box sx={{ mt: 1 }}>
            {needsPhoto && (
              <Typography variant="caption" color="text.secondary" component="p" sx={{ mb: 0.5 }}>
                Tamamlamak için önce fotoğraf ekleyin.
              </Typography>
            )}
            {done ? (
              <Button size="small" onClick={() => complete.mutate(false)} disabled={complete.isPending}>
                Yeniden aç
              </Button>
            ) : (
              <Button variant="contained" onClick={() => complete.mutate(true)} disabled={complete.isPending || needsPhoto}>
                Tamamladım
              </Button>
            )}
          </Box>
        )}
        {done && task.completedByName && (
          <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 1 }}>
            {task.completedByName} · {task.completedAt && fmtDateTime(task.completedAt)}
          </Typography>
        )}
      </CardContent>
    </Card>
  );
}

export function MyTasksPage() {
  const tasks = useTasks();
  const open = sortByUrgency((tasks.data ?? []).filter((t) => t.status === 'OPEN'));
  const done = (tasks.data ?? []).filter((t) => t.status === 'DONE');
  const counts = taskCounts(tasks.data ?? []);
  return (
    <StaffShell title="Görevlerim">
      <ErrorAlert error={tasks.error} />
      {tasks.isPending ? (
        <Loading />
      ) : open.length === 0 && done.length === 0 ? (
        <EmptyState title="Açık görev yok" text="Size ya da şubenize görev verilince burada görünür." />
      ) : (
        <Stack spacing={1.5}>
          {open.length > 0 && (
            <Typography aria-label="Görev özeti" component="p" fontWeight={600}>
              {[
                `${counts.open} açık görev`,
                counts.overdue && `${counts.overdue} gecikmiş`,
                counts.today && `${counts.today} bugün bitmeli`,
                counts.doneToday && `bugün ${counts.doneToday} tamamlandı`,
              ]
                .filter(Boolean)
                .join(' · ')}
            </Typography>
          )}
          {open.length === 0 && <Typography color="text.secondary">Açık görev kalmadı.</Typography>}
          {open.map((t) => (
            <TaskCard key={t.id} task={t} />
          ))}
          {done.length > 0 && (
            <Typography variant="subtitle1" fontWeight={700} sx={{ pt: 1 }}>
              Son tamamlananlar
            </Typography>
          )}
          {done.map((t) => (
            <TaskCard key={t.id} task={t} />
          ))}
        </Stack>
      )}
    </StaffShell>
  );
}
