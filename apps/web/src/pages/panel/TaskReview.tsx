/** Yönetici değerlendirmesi (43. aşama): 1 ile 5 arası puan ve yorum. */
import StarIcon from '@mui/icons-material/Star';
import StarBorderIcon from '@mui/icons-material/StarBorder';
import { Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, IconButton, Stack, TextField, Typography } from '@mui/material';
import { FormEvent, useState } from 'react';

import type { Task } from '../../api/types';
import { ErrorAlert } from '../../components/common';
import { fmtDateTime } from '../../lib/format';
import { useAccountMutation } from '../../lib/queries';
import { TaskPhotos } from '../staff/TaskPhotos';

const RATING_TEXT = ['', 'Yetersiz', 'Eksik', 'Yeterli', 'İyi', 'Çok iyi'];

/** Tıklanabilir yıldızlar. */
export function RatingInput({ value, onChange }: { value: number; onChange(v: number): void }) {
  return (
    <Stack direction="row" alignItems="center" role="radiogroup" aria-label="Puan">
      {[1, 2, 3, 4, 5].map((n) => (
        <IconButton key={n} role="radio" aria-checked={value === n} aria-label={`${n} puan`} onClick={() => onChange(n)} sx={{ color: 'warning.main' }}>
          {n <= value ? <StarIcon fontSize="large" /> : <StarBorderIcon fontSize="large" />}
        </IconButton>
      ))}
      <Typography sx={{ ml: 1 }} color="text.secondary">
        {value ? `${value} / 5 · ${RATING_TEXT[value]}` : 'Puan seçin'}
      </Typography>
    </Stack>
  );
}

/** Tamamlanan görevi değerlendirme penceresi: görevin kanıtı (not, fotoğraf, maddeler) ve puan. */
export function ReviewDialog({ task, onClose }: { task: Task; onClose(): void }) {
  const [rating, setRating] = useState(task.review?.rating ?? 0);
  const [comment, setComment] = useState(task.review?.comment ?? '');
  const save = useAccountMutation((api, body: object) => api.post<Task>(`/tasks/${task.id}/review`, body), ['tasks']);
  const clear = useAccountMutation((api) => api.delete<Task>(`/tasks/${task.id}/review`), ['tasks']);
  const [confirmClear, setConfirmClear] = useState(false);
  const notes = task.checklist.filter((i) => i.note);

  function submit(e: FormEvent) {
    e.preventDefault();
    save.mutate(comment.trim() ? { rating, comment: comment.trim() } : { rating }, { onSuccess: onClose });
  }

  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <form onSubmit={submit} noValidate>
        <DialogTitle>{task.review ? 'Değerlendirmeyi düzenle' : 'Görevi değerlendir'}</DialogTitle>
        <DialogContent>
          <ErrorAlert error={save.error ?? clear.error} />
          <Typography fontWeight={700}>{task.title}</Typography>
          <Typography variant="body2" color="text.secondary">
            {task.completedByName ?? 'Bir kişi'} tamamladı{task.completedAt && ` · ${fmtDateTime(task.completedAt)}`} · {task.branchName}
            {task.onTime === false && ' · son zamanından sonra'}
          </Typography>
          {task.completionNote && (
            <Typography variant="body2" sx={{ mt: 1, whiteSpace: 'pre-line' }}>
              <Typography component="span" variant="body2" color="text.secondary">
                Açıklama:{' '}
              </Typography>
              {task.completionNote}
            </Typography>
          )}
          {task.checklist.length > 0 && (
            <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
              Kontrol listesi: {task.checklist.filter((i) => i.done).length} / {task.checklist.length} madde işaretli
            </Typography>
          )}
          {notes.map((i) => (
            <Typography key={i.id ?? i.text} variant="body2">
              {i.text}: {i.note}
            </Typography>
          ))}
          {task.photos.length > 0 && (
            <Box sx={{ mt: 1 }}>
              <Typography variant="body2" color="text.secondary">
                Fotoğraflar ({task.photos.length})
              </Typography>
              <TaskPhotos task={{ ...task, photos: task.photos.map((p) => ({ ...p, itemId: null })) }} />
            </Box>
          )}
          <Box sx={{ mt: 2 }}>
            <RatingInput value={rating} onChange={setRating} />
          </Box>
          <TextField
            label="Yorum"
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            multiline
            minRows={2}
            fullWidth
            sx={{ mt: 1 }}
            helperText="Kişi puanı ve yorumu kendi görev ekranında görür, bildirim alır."
            slotProps={{ htmlInput: { maxLength: 1000 } }}
          />
        </DialogContent>
        <DialogActions>
          {task.review && (
            <Button
              color="error"
              disabled={clear.isPending}
              onClick={() => (confirmClear ? clear.mutate(undefined, { onSuccess: onClose }) : setConfirmClear(true))}
              sx={{ mr: 'auto' }}
            >
              {confirmClear ? 'Geri almayı onayla' : 'Değerlendirmeyi geri al'}
            </Button>
          )}
          <Button onClick={onClose}>Vazgeç</Button>
          <Button type="submit" variant="contained" disabled={save.isPending || rating < 1}>
            Kaydet
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
