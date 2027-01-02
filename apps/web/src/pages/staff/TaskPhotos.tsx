import AddAPhotoIcon from '@mui/icons-material/AddAPhotoOutlined';
import CloseIcon from '@mui/icons-material/Close';
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import { Box, Button, ButtonBase, CircularProgress, Dialog, DialogContent, IconButton, Stack, Typography } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { ChangeEvent, useEffect, useRef, useState } from 'react';

import type { Task, TaskPhoto } from '../../api/types';
import { ErrorAlert } from '../../components/common';
import { fmtDateTime } from '../../lib/format';
import { useAccountMutation } from '../../lib/queries';
import { useSession } from '../../lib/session';
import { t } from '../../i18n';

export const MAX_TASK_PHOTOS = 5;

/**
 * Telefondan çekilen fotoğraflar çok büyük olabilir: yüklemeden önce uzun
 * kenarı en fazla 1600 piksele indirip JPEG yapar. Tarayıcı resmi açamazsa
 * (ör. eski cihaz) dosya olduğu gibi gönderilir; sınırı sunucu denetler.
 */
export async function shrinkPhoto(file: File, maxSide = 1600, quality = 0.82): Promise<Blob> {
  try {
    if (typeof createImageBitmap !== 'function') return file;
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
    const w = Math.round(bitmap.width * scale);
    const h = Math.round(bitmap.height * scale);
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;
    ctx.drawImage(bitmap, 0, 0, w, h);
    bitmap.close?.();
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
    return blob && blob.size < file.size ? blob : file;
  } catch {
    return file;
  }
}

/** Fotoğraf yetkiyle (oturum başlığıyla) indirilir, sayfada geçici adresle gösterilir. */
export function usePhotoUrl(taskId: string, photoId: string) {
  const { api, accountId } = useSession();
  const blob = useQuery({
    queryKey: ['task-photo', accountId, taskId, photoId],
    queryFn: async () => (await api.download(`/tasks/${taskId}/photos/${photoId}`, 'foto.jpg')).blob,
    staleTime: Infinity,
    gcTime: 10 * 60_000,
  });
  const [preview, setPreview] = useState<{ blob: Blob; url: string } | null>(null);
  useEffect(() => {
    if (!blob.data || typeof URL.createObjectURL !== 'function') { setPreview(null); return; }
    const u = URL.createObjectURL(blob.data);
    setPreview({ blob: blob.data, url: u });
    return () => URL.revokeObjectURL(u);
  }, [blob.data]);
  const url = blob.isSuccess && preview?.blob === blob.data ? preview.url : null;
  return { url, loading: blob.isPending, error: blob.error, retry: () => void blob.refetch() };
}

function PhotoThumb({ task, photo, canRemove, small }: { task: Task; photo: TaskPhoto; canRemove: boolean; small?: boolean }) {
  const { url, loading, error, retry } = usePhotoUrl(task.id, photo.id);
  const [open, setOpen] = useState(false);
  const remove = useAccountMutation((api, id: string) => api.delete<Task>(`/tasks/${task.id}/photos/${id}`), ['tasks']);
  const label = t('Fotoğraf: {deger}, {zaman}', { deger: photo.uploadedByName ?? 'bilinmiyor', zaman: fmtDateTime(photo.createdAt) });
  return (
    <>
      <ButtonBase
        onClick={() => setOpen(true)}
        aria-label={label}
        sx={{ width: small ? 48 : 72, height: small ? 48 : 72, borderRadius: 1, overflow: 'hidden', bgcolor: 'action.hover', border: 1, borderColor: 'divider' }}
      >
        {url ? (
          <Box component="img" src={url} alt="" sx={{ width: '100%', height: '100%', objectFit: 'cover' }} />
        ) : loading ? (
          <CircularProgress size={20} />
        ) : (
          <Typography variant="caption">{t('Foto')}</Typography>
        )}
      </ButtonBase>
      <Dialog open={open} onClose={remove.isPending ? undefined : () => setOpen(false)} maxWidth="md" fullWidth slotProps={{ paper: { 'aria-label': t('Fotoğraf') } }}>
        <DialogContent sx={{ p: 1, position: 'relative' }}>
          <IconButton aria-label={t('Kapat')} onClick={() => setOpen(false)} disabled={remove.isPending} sx={{ position: 'absolute', right: 8, top: 8, bgcolor: 'background.paper' }}>
            <CloseIcon />
          </IconButton>
          {loading && <Box sx={{ p: 3, textAlign: 'center' }}><CircularProgress size={24} /></Box>}
          {error && <Box sx={{ pt: 6 }}><ErrorAlert error={error} onRetry={retry} /></Box>}
          {url && <Box component="img" src={url} alt={task.title} sx={{ width: '100%', display: 'block', borderRadius: 1 }} />}
          <Stack direction="row" alignItems="center" spacing={1} sx={{ mt: 1, px: 1 }}>
            <Typography variant="body2" color="text.secondary" sx={{ flex: 1 }}>
              {photo.uploadedByName ?? t('Bir kişi')} · {fmtDateTime(photo.createdAt)}
            </Typography>
            {canRemove && (
              <Button
                color="error"
                size="small"
                startIcon={<DeleteIcon />}
                disabled={remove.isPending}
                onClick={() => remove.mutate(photo.id, { onSuccess: () => setOpen(false) })}
              >
                {t('Fotoğrafı kaldır')}
              </Button>
            )}
          </Stack>
          <Box sx={{ px: 1 }}>
            <ErrorAlert error={remove.error} />
          </Box>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** Bir maddeye en fazla bu kadar fotoğraf eklenir (43. aşama). */
export const MAX_ITEM_PHOTOS = 3;

/**
 * Görev kartındaki fotoğraflar: küçük resimler ve (açık görevde) "Fotoğraf ekle".
 * `item` verilirse yalnızca o kontrol listesi maddesinin fotoğrafları gösterilir
 * ve yüklenen fotoğraf o maddeye bağlanır.
 */
export function TaskPhotos({ task, item }: { task: Task; item?: { id: string; text: string } }) {
  const input = useRef<HTMLInputElement>(null);
  const upload = useAccountMutation(async (api, file: File) => {
    const form = new FormData();
    const blob = await shrinkPhoto(file);
    form.append('photo', blob, blob === file ? file.name || 'foto.jpg' : 'foto.jpg');
    return api.upload<Task>(`/tasks/${task.id}/photos${item ? `?itemId=${encodeURIComponent(item.id)}` : ''}`, form);
  }, ['tasks']);
  const open = task.status === 'OPEN';
  const photos = task.photos.filter((p) => (item ? p.itemId === item.id : !p.itemId));
  const canAdd = open && task.canComplete && photos.length < (item ? MAX_ITEM_PHOTOS : MAX_TASK_PHOTOS);
  if (photos.length === 0 && !canAdd) return null;

  function onPick(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) upload.mutate(file);
  }

  return (
    <Box sx={{ mt: item ? 0.5 : 1 }}>
      <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap alignItems="center">
        {photos.map((p) => (
          <PhotoThumb key={p.id} task={task} photo={p} canRemove={open && (p.mine || task.canManage)} small={!!item} />
        ))}
        {canAdd && (
          <>
            <Button
              variant={item ? 'text' : 'outlined'}
              size="small"
              startIcon={upload.isPending ? <CircularProgress size={16} /> : <AddAPhotoIcon />}
              disabled={upload.isPending}
              onClick={() => input.current?.click()}
              aria-label={item ? t('{text} fotoğraf ekle', { text: item.text }) : undefined}
            >
              {upload.isPending ? t('Yükleniyor…') : item ? t('Fotoğraf') : t('Fotoğraf ekle')}
            </Button>
            <input
              ref={input}
              type="file"
              accept="image/jpeg,image/png,image/webp,image/*"
              capture="environment"
              hidden
              data-testid={item ? `foto-${task.id}-${item.id}` : `foto-${task.id}`}
              onChange={onPick}
            />
          </>
        )}
      </Stack>
      <ErrorAlert error={upload.error} />
    </Box>
  );
}
