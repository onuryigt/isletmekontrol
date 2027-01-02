import AddIcon from '@mui/icons-material/Add';
import type React from 'react';
import NotesIcon from '@mui/icons-material/NotesOutlined';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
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
import { TaskApproval, TaskReturned, TaskTimes } from './TaskFlow';
import { TaskFiles } from './TaskFiles';
import { TaskPhotos } from './TaskPhotos';
import { t as translate } from '../../i18n';

/** 1 ile 5 arası puanı yıldızla gösterir. */
export function Stars({ rating, size = 'small' }: { rating: number; size?: 'small' | 'medium' }) {
  return (
    <Box component="span" role="img" aria-label={translate('5 üzerinden {rating} puan', { rating })} sx={{ display: 'inline-flex', color: 'warning.main', verticalAlign: 'middle' }}>
      {[1, 2, 3, 4, 5].map((n) => (n <= rating ? <StarIcon key={n} fontSize={size} /> : <StarBorderIcon key={n} fontSize={size} />))}
    </Box>
  );
}

/** Kimin göreceğini anlatan kısa metin. Eski sunucu yanıtında hedef türü yoktur. */
export function targetText(task: Pick<Task, 'targetKind' | 'roleNames' | 'assigneeName'>): string {
  if (task.targetKind === 'ROLE') return task.roleNames?.length ? translate('rol: {ad}', { ad: task.roleNames.join(', ') }) : translate('rol tabanlı');
  return task.assigneeName ?? translate('şubedeki herkes');
}

/** Kontrol listesi satırı: işaret, (istenirse) fotoğraf ve not. */
function ChecklistRow({ task, item, index, extras }: { task: Task; item: ChecklistItem; index: number; /** İstenmeyen fotoğraf düğmesi de görünsün mü. */ extras: boolean }) {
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
        {item.photoRequired && open && <Chip size="small" variant="outlined" color={needsPhoto ? 'warning' : 'default'} label={needsPhoto ? translate('Fotoğraf gerekli') : translate('Fotoğraflı')} />}
        {editable && (
          <Tooltip title={item.note ? translate('Notu düzenle') : translate('Not ekle')}>
            <IconButton size="small" aria-label={item.note ? translate('{text} not düzenle', { text: item.text }) : translate('{text} not ekle', { text: item.text })} onClick={() => setNoteOpen((v) => !v)}>
              <NotesIcon fontSize="small" color={item.note ? 'primary' : 'inherit'} />
            </IconButton>
          </Tooltip>
        )}
      </Stack>
      <Box sx={{ pl: 4 }}>
        {item.note && !noteOpen && (
          <Typography variant="body2" color="text.secondary" sx={{ whiteSpace: 'pre-line' }}>
            {translate('Not:')}{' '}{item.note}
          </Typography>
        )}
        {noteOpen && (
          <Stack direction="row" spacing={1} alignItems="flex-start" sx={{ my: 0.5 }}>
            <TextField
              size="small"
              fullWidth
              multiline
              label={translate('{text} notu', { text: item.text })}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              slotProps={{ htmlInput: { maxLength: 500 } }}
            />
            <Button size="small" variant="outlined" disabled={save.isPending} onClick={() => save.mutate({ note: note.trim() || null }, { onSuccess: () => setNoteOpen(false) })}>
              {translate('Kaydet')}
            </Button>
          </Stack>
        )}
        {item.id && (extras || item.photoRequired || photoCount > 0) && <TaskPhotos task={task} item={{ id: item.id, text: item.text }} />}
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

/**
 * `compact`: yöneticinin telefon listesi. Açık görevde yapılacak adımlar, fotoğraf ve
 * tamamlama kutusu düğmeyle açılır; durum, son zaman ve kimde olduğu hep görünür.
 * `tidy`: personelin kendi listesi. İstenmeyen fotoğraf, dosya ve not tek düğmenin
 * ardındadır; zorunlu olan ve eklenmiş olan hep görünür.
 */
export function TaskCard({ task, actions, compact, tidy }: { task: Task; actions?: React.ReactNode; compact?: boolean; tidy?: boolean }) {
  const [open, setOpen] = useState(false);
  const complete = useAccountMutation((api, v: { done: boolean; note?: string }) => api.post<Task>(`/tasks/${task.id}/complete`, v), ['tasks']);
  const [note, setNote] = useState(task.completionNote ?? '');
  const done = task.status === 'DONE';
  const overdue = !done && !task.awaitingApproval && task.dueAt && new Date(task.dueAt) < new Date();
  const waiting = !!task.awaitingApproval;
  const needsPhoto = !done && !waiting && task.photoRequired && task.photos.length === 0;
  const gap = done ? null : completionGap(task, note);
  // Değerlendirilmiş görevi yalnızca yönetici yeniden açar.
  const canReopen = task.canComplete && (!task.review || task.canManage);
  const doneItems = task.checklist.filter((c) => c.done).length;
  const foldable = !!compact && !done;
  const folded = foldable && !open;
  const [adding, setAdding] = useState(false);
  const extras = !tidy || done || waiting || !task.canComplete || adding;
  const showPhotos = extras || task.photoRequired || task.photos.some((p) => !p.itemId);
  const showFiles = extras || !!task.files?.length;
  const showNote = extras || !!task.noteRequired || !!task.completionNote;

  return (
    <Card component="section" aria-label={task.title} sx={{ opacity: done ? 0.88 : 1 }}>
      <CardContent>
        <Stack direction="row" spacing={1} alignItems="center">
          <Typography fontWeight={700} sx={{ textDecoration: done ? 'line-through' : 'none', flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>
            {task.title}
          </Typography>
          {actions}
        </Stack>
        {/* Etiketler kendi satırında: dar ekranda başlığı sıkıştırmasın. Boşsa yer tutmaz. */}
        <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap sx={{ my: 0.5, '&:empty': { display: 'none' } }}>
          {task.urgent && !done && <Chip size="small" color="error" label={translate('Acil')} />}
          {done && <Chip size="small" color="success" label={translate('Tamamlandı')} />}
          {waiting && <Chip size="small" color="info" label={translate('Merkez onayında')} />}
          {task.approvalRequired && !waiting && !done && <Chip size="small" variant="outlined" label={translate('Merkez onayı ister')} />}
          {overdue && <Chip size="small" color="error" variant={task.urgent ? 'outlined' : 'filled'} label={translate('Gecikti')} />}
          {task.photoRequired && !done && !waiting && <Chip size="small" color={needsPhoto ? 'warning' : 'default'} variant="outlined" label={translate('Fotoğraf gerekli')} />}
          {task.noteRequired && !done && !waiting && <Chip size="small" variant="outlined" label={translate('Açıklama gerekli')} />}
          {task.recurrenceLabel && <Chip size="small" variant="outlined" label={translate('Tekrarlı · {recurrenceLabel}', { recurrenceLabel: task.recurrenceLabel })} />}
        </Stack>
        <Typography variant="body2" color="text.secondary">
          {task.branchName}
          {task.dueAt && ` · ${translate('son: {zaman}', { zaman: fmtDateTime(task.dueAt) })}`}
          {task.dueAt && !done && !waiting && (
            <Typography component="span" variant="body2" color={overdue ? 'error.main' : urgencyOf(task) === 'today' ? 'warning.main' : 'text.secondary'} fontWeight={600}>
              {` (${dueText(task.dueAt)})`}
            </Typography>
          )}
          {` · ${targetText(task)}`}
        </Typography>
        <TaskReturned task={task} />
        {task.description && !folded && <Typography sx={{ mt: 1, whiteSpace: 'pre-line' }}>{task.description}</Typography>}
        {task.checklist.length > 0 && !done && (
          <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 1 }}>
            <Box sx={{ flex: 1 }}>
              <Meter value={doneItems} max={task.checklist.length} label={translate('{title} kontrol listesi', { title: task.title })} height={6} />
            </Box>
            <Typography variant="caption" color="text.secondary">
              {translate('Kontrol listesi:')}{' '}{doneItems} / {task.checklist.length}
            </Typography>
          </Stack>
        )}
        {foldable && (
          <Button size="small" onClick={() => setOpen((v) => !v)} aria-expanded={open} aria-label={open ? translate('{title}: ayrıntıyı kapat', { title: task.title }) : translate('{name}: ayrıntıyı aç', { name: task.title })} endIcon={<ExpandMoreIcon sx={{ transform: open ? 'rotate(180deg)' : 'none' }} />} sx={{ mt: 0.5, marginInlineStart: -0.5, minHeight: 44 }}>
            {open ? translate('Ayrıntıyı kapat') : translate('Ayrıntıyı aç')}
          </Button>
        )}
        {!folded && (
          <>
            {task.checklist.length > 0 && (
              <Box sx={{ mt: 1 }}>
                {task.checklist.map((item, index) => (
                  <ChecklistRow key={item.id ?? index} task={task} item={item} index={index} extras={extras} />
                ))}
              </Box>
            )}
            {showPhotos && <TaskPhotos task={task} />}
            {showFiles && <TaskFiles task={task} />}
            <TaskTimes task={task} />
            {(done || waiting) && task.completionNote && (
              <Typography variant="body2" sx={{ mt: 1, whiteSpace: 'pre-line' }}>
                <Typography component="span" variant="body2" color="text.secondary">
                  {translate('Açıklama:')}{' '}
                </Typography>
                {task.completionNote}
              </Typography>
            )}
            <ErrorAlert error={complete.error} />
            {task.canComplete && (
              <Box sx={{ mt: 1 }}>
                {!done && showNote && (task.noteRequired || task.completionNote !== undefined) && (
                  <TextField
                    size="small"
                    fullWidth
                    multiline
                    minRows={task.noteRequired ? 2 : 1}
                    required={!!task.noteRequired}
                    label={task.noteRequired ? translate('Açıklama (zorunlu)') : translate('Açıklama (isteğe bağlı)')}
                    placeholder={task.noteRequired ? translate('Ne yaptığınızı kısaca yazın') : undefined}
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    slotProps={{ htmlInput: { maxLength: 2000, 'aria-label': translate('{title} açıklaması', { title: task.title }) } }}
                    sx={{ mb: 1 }}
                  />
                )}
                {!extras && (
                  <Button size="small" startIcon={<AddIcon />} onClick={() => setAdding(true)} aria-label={translate('{gorev}: fotoğraf ya da not ekle', { gorev: task.title })} sx={{ mb: 1, minHeight: 44, marginInlineStart: -0.5 }}>
                    {translate('Fotoğraf ya da not ekle')}
                  </Button>
                )}
                {gap && (
                  <Typography variant="caption" color="text.secondary" component="p" sx={{ mb: 0.5 }}>
                    {gap}
                  </Typography>
                )}
                {done ? (
                  canReopen && (
                    <Button size="small" onClick={() => complete.mutate({ done: false })} disabled={complete.isPending}>
                      {translate('Yeniden aç')}
                    </Button>
                  )
                ) : (
                  <Button
                    variant="contained"
                    color={task.urgent ? 'error' : 'primary'}
                    fullWidth={tidy}
                    onClick={() => complete.mutate(note.trim() ? { done: true, note: note.trim() } : { done: true })}
                    disabled={complete.isPending || !!gap}
                  >
                    {task.approvalRequired ? translate('Onaya gönder') : translate('Tamamladım')}
                  </Button>
                )}
              </Box>
            )}
          </>
        )}
        <TaskApproval task={task} />
        {done && task.completedByName && (
          <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 1 }}>
            {task.completedByName} · {task.completedAt && fmtDateTime(task.completedAt)}
          </Typography>
        )}
        {done && task.review && (
          <Box role="group" aria-label={translate('{title} değerlendirmesi', { title: task.title })} sx={{ mt: 1, p: 1.25, borderRadius: 1, bgcolor: 'action.hover' }}>
            <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
              <Stars rating={task.review.rating} />
              <Typography variant="body2" fontWeight={600}>
                {task.review.rating} / 5
              </Typography>
              <Typography variant="caption" color="text.secondary">
                {translate('{kisi} değerlendirdi', { kisi: task.review.reviewedByName ?? translate('Yönetici') })}{task.review.reviewedAt && ` · ${fmtDateTime(task.review.reviewedAt)}`}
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
            {translate('Yönetici değerlendirmesi bekleniyor.')}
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
    <StaffShell title={translate('Görevlerim')}>
      <ErrorAlert error={tasks.error} />
      {tasks.isPending ? (
        <Loading />
      ) : open.length === 0 && done.length === 0 ? (
        <EmptyState title={translate('Açık görev yok')} text={translate('Size, rolünüze ya da şubenize görev verilince burada görünür.')} />
      ) : (
        <Stack spacing={1.5}>
          {open.length > 0 && (
            <Typography aria-label={translate('Görev özeti')} component="p" fontWeight={600}>
              {[
                translate('{open} açık görev', { open: counts.open }),
                urgent && translate('{n} acil', { n: urgent }),
                counts.overdue && translate('{overdue} gecikmiş', { overdue: counts.overdue }),
                counts.today && translate('{today} bugün bitmeli', { today: counts.today }),
                counts.doneToday && translate('bugün {doneToday} tamamlandı', { doneToday: counts.doneToday }),
              ]
                .filter(Boolean)
                .join(' · ')}
            </Typography>
          )}
          {open.length === 0 && <Typography color="text.secondary">{translate('Açık görev kalmadı.')}</Typography>}
          {open.map((t) => (
            <TaskCard key={t.id} task={t} tidy />
          ))}
          {done.length > 0 && (
            <Typography variant="subtitle1" fontWeight={700} sx={{ pt: 1 }}>
              {translate('Son tamamlananlar')}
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
