import type React from 'react';
import NotesIcon from '@mui/icons-material/NotesOutlined';
import StarIcon from '@mui/icons-material/Star';
import StarBorderIcon from '@mui/icons-material/StarBorder';
import { Box, Button, Card, CardContent, Checkbox, Chip, FormControlLabel, IconButton, Stack, TextField, Tooltip, Typography } from '@mui/material';
import { useState } from 'react';

import type { ChecklistItem, Task } from '../../api/types';
import { EmptyState, ErrorAlert, Loading } from '../../components/common';
import { Meter } from '../../components/ui';
import { fmtDateTime } from '../../lib/format';
import { useAccountMutation, useTasks } from '../../lib/queries';
import { StaffShell } from './StaffShell';
import { completionGap, dueText, sortByUrgency, taskCounts, urgencyOf } from './myTaskInsights';
import { TaskPhotos } from './TaskPhotos';

/** 1 ile 5 arası puanı yıldızla gösterir. */
export function Stars({ rating, size = 'small' }: { rating: number; size?: 'small' | 'medium' }) {
  return (
    <Box component="span" role="img" aria-label={`5 üzerinden ${rating} puan`} sx={{ display: 'inline-flex', color: 'warning.main', verticalAlign: 'middle' }}>
      {[1, 2, 3, 4, 5].map((n) => (n <= rating ? <StarIcon key={n} fontSize={size} /> : <StarBorderIcon key={n} fontSize={size} />))}
    </Box>
  );
}

/** Kimin göreceğini anlatan kısa metin. Eski sunucu yanıtında hedef türü yoktur. */
export function targetText(task: Pick<Task, 'targetKind' | 'roleNames' | 'assigneeName'>): string {
  if (task.targetKind === 'ROLE') return task.roleNames?.length ? `rol: ${task.roleNames.join(', ')}` : 'rol tabanlı';
  return task.assigneeName ?? 'şubedeki herkes';
}

/** Kontrol listesi satırı: işaret, (istenirse) fotoğraf ve not. */
function ChecklistRow({ task, item, index }: { task: Task; item: ChecklistItem; index: number }) {
  const save = useAccountMutation(
    (api, v: { done?: boolean; note?: string | null }) => api.post<Task>(`/tasks/${task.id}/checklist/${index}`, v),
    ['tasks'],
  );
  const [noteOpen, setNoteOpen] = useState(false);
  const [note, setNote] = useState(item.note ?? '');
  const open = task.status === 'OPEN';
  const photoCount = item.id ? task.photos.filter((p) => p.itemId === item.id).length : 0;
  const needsPhoto = !!item.photoRequired && photoCount === 0;
  const editable = open && task.canComplete;

  return (
    <Box sx={{ py: 0.25 }}>
      <Stack direction="row" alignItems="center" spacing={0.5}>
        <FormControlLabel
          sx={{ flex: 1, mr: 0 }}
          control={
            <Checkbox
              checked={item.done}
              disabled={!task.canComplete || save.isPending || (!item.done && needsPhoto)}
              onChange={(e) => save.mutate({ done: e.target.checked })}
            />
          }
          label={item.text}
        />
        {item.photoRequired && open && <Chip size="small" variant="outlined" color={needsPhoto ? 'warning' : 'default'} label={needsPhoto ? 'Fotoğraf gerekli' : 'Fotoğraflı'} />}
        {editable && (
          <Tooltip title={item.note ? 'Notu düzenle' : 'Not ekle'}>
            <IconButton size="small" aria-label={`${item.text} not ${item.note ? 'düzenle' : 'ekle'}`} onClick={() => setNoteOpen((v) => !v)}>
              <NotesIcon fontSize="small" color={item.note ? 'primary' : 'inherit'} />
            </IconButton>
          </Tooltip>
        )}
      </Stack>
      <Box sx={{ pl: 4 }}>
        {item.note && !noteOpen && (
          <Typography variant="body2" color="text.secondary" sx={{ whiteSpace: 'pre-line' }}>
            Not: {item.note}
          </Typography>
        )}
        {noteOpen && (
          <Stack direction="row" spacing={1} alignItems="flex-start" sx={{ my: 0.5 }}>
            <TextField
              size="small"
              fullWidth
              multiline
              label={`${item.text} notu`}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              slotProps={{ htmlInput: { maxLength: 500 } }}
            />
            <Button size="small" variant="outlined" disabled={save.isPending} onClick={() => save.mutate({ note: note.trim() || null }, { onSuccess: () => setNoteOpen(false) })}>
              Kaydet
            </Button>
          </Stack>
        )}
        {item.id && <TaskPhotos task={task} item={{ id: item.id, text: item.text }} />}
        {item.done && item.doneByName && task.canManage && (
          <Typography variant="caption" color="text.secondary">
            {item.doneByName}
            {item.doneAt && ` · ${fmtDateTime(item.doneAt)}`}
          </Typography>
        )}
        <ErrorAlert error={save.error} />
      </Box>
    </Box>
  );
}

export function TaskCard({ task, actions }: { task: Task; actions?: React.ReactNode }) {
  const complete = useAccountMutation((api, v: { done: boolean; note?: string }) => api.post<Task>(`/tasks/${task.id}/complete`, v), ['tasks']);
  const [note, setNote] = useState(task.completionNote ?? '');
  const done = task.status === 'DONE';
  const overdue = !done && task.dueAt && new Date(task.dueAt) < new Date();
  const needsPhoto = !done && task.photoRequired && task.photos.length === 0;
  const gap = done ? null : completionGap(task, note);
  // Değerlendirilmiş görevi yalnızca yönetici yeniden açar.
  const canReopen = task.canComplete && (!task.review || task.canManage);
  const doneItems = task.checklist.filter((c) => c.done).length;

  return (
    <Card component="section" aria-label={task.title} sx={{ opacity: done ? 0.7 : 1, ...(task.urgent && !done ? { borderLeft: 4, borderColor: 'error.main' } : {}) }}>
      <CardContent>
        <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
          <Typography fontWeight={700} sx={{ textDecoration: done ? 'line-through' : 'none', flex: 1 }}>
            {task.title}
          </Typography>
          {task.urgent && !done && <Chip size="small" color="error" label="Acil" />}
          {done && <Chip size="small" color="success" label="Tamamlandı" />}
          {overdue && <Chip size="small" color="error" variant={task.urgent ? 'outlined' : 'filled'} label="Gecikti" />}
          {task.photoRequired && !done && <Chip size="small" color={needsPhoto ? 'warning' : 'default'} variant="outlined" label="Fotoğraf gerekli" />}
          {task.noteRequired && !done && <Chip size="small" variant="outlined" label="Açıklama gerekli" />}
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
          {` · ${targetText(task)}`}
        </Typography>
        {task.description && <Typography sx={{ mt: 1, whiteSpace: 'pre-line' }}>{task.description}</Typography>}
        {task.checklist.length > 0 && !done && (
          <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 1 }}>
            <Box sx={{ flex: 1 }}>
              <Meter value={doneItems} max={task.checklist.length} label={`${task.title} kontrol listesi`} height={6} />
            </Box>
            <Typography variant="caption" color="text.secondary">
              Kontrol listesi: {doneItems} / {task.checklist.length}
            </Typography>
          </Stack>
        )}
        {task.checklist.length > 0 && (
          <Box sx={{ mt: 1 }}>
            {task.checklist.map((item, index) => (
              <ChecklistRow key={item.id ?? index} task={task} item={item} index={index} />
            ))}
          </Box>
        )}
        <TaskPhotos task={task} />
        {done && task.completionNote && (
          <Typography variant="body2" sx={{ mt: 1, whiteSpace: 'pre-line' }}>
            <Typography component="span" variant="body2" color="text.secondary">
              Açıklama:{' '}
            </Typography>
            {task.completionNote}
          </Typography>
        )}
        <ErrorAlert error={complete.error} />
        {task.canComplete && (
          <Box sx={{ mt: 1 }}>
            {!done && (task.noteRequired || task.completionNote !== undefined) && (
              <TextField
                size="small"
                fullWidth
                multiline
                minRows={task.noteRequired ? 2 : 1}
                required={!!task.noteRequired}
                label={task.noteRequired ? 'Açıklama (zorunlu)' : 'Açıklama (isteğe bağlı)'}
                placeholder={task.noteRequired ? 'Ne yaptığınızı kısaca yazın' : undefined}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                slotProps={{ htmlInput: { maxLength: 1000, 'aria-label': `${task.title} açıklaması` } }}
                sx={{ mb: 1 }}
              />
            )}
            {gap && (
              <Typography variant="caption" color="text.secondary" component="p" sx={{ mb: 0.5 }}>
                {gap}
              </Typography>
            )}
            {done ? (
              canReopen && (
                <Button size="small" onClick={() => complete.mutate({ done: false })} disabled={complete.isPending}>
                  Yeniden aç
                </Button>
              )
            ) : (
              <Button
                variant="contained"
                color={task.urgent ? 'error' : 'primary'}
                onClick={() => complete.mutate(note.trim() ? { done: true, note: note.trim() } : { done: true })}
                disabled={complete.isPending || !!gap}
              >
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
        {done && task.review && (
          <Box role="group" aria-label={`${task.title} değerlendirmesi`} sx={{ mt: 1, p: 1.25, borderRadius: 1, bgcolor: 'action.hover' }}>
            <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
              <Stars rating={task.review.rating} />
              <Typography variant="body2" fontWeight={600}>
                {task.review.rating} / 5
              </Typography>
              <Typography variant="caption" color="text.secondary">
                {task.review.reviewedByName ?? 'Yönetici'} değerlendirdi{task.review.reviewedAt && ` · ${fmtDateTime(task.review.reviewedAt)}`}
              </Typography>
            </Stack>
            {task.review.comment && (
              <Typography variant="body2" sx={{ mt: 0.5, whiteSpace: 'pre-line' }}>
                {task.review.comment}
              </Typography>
            )}
          </Box>
        )}
        {done && !task.review && task.reviewPending && task.completedByMe && (
          <Typography variant="caption" color="text.secondary" component="p">
            Yönetici değerlendirmesi bekleniyor.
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
  const urgent = open.filter((t) => t.urgent).length;
  return (
    <StaffShell title="Görevlerim">
      <ErrorAlert error={tasks.error} />
      {tasks.isPending ? (
        <Loading />
      ) : open.length === 0 && done.length === 0 ? (
        <EmptyState title="Açık görev yok" text="Size, rolünüze ya da şubenize görev verilince burada görünür." />
      ) : (
        <Stack spacing={1.5}>
          {open.length > 0 && (
            <Typography aria-label="Görev özeti" component="p" fontWeight={600}>
              {[
                `${counts.open} açık görev`,
                urgent && `${urgent} acil`,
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
