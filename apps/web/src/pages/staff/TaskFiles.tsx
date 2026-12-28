/** Görev kartındaki dosyalar (docs/sozlesme/gorev-dosyalari.md): PDF ve görseller açılır, açık göreve yenisi eklenir. */
import AttachIcon from '@mui/icons-material/AttachFile';
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import FileIcon from '@mui/icons-material/InsertDriveFileOutlined';
import { Alert, Box, Button, CircularProgress, IconButton, Stack, Typography } from '@mui/material';
import { type ChangeEvent, useRef, useState } from 'react';

import type { Task, TaskFile } from '../../api/types';
import { ConfirmDialog, ErrorAlert } from '../../components/common';
import { t } from '../../i18n';
import { fmtBytes } from '../../lib/ackDocuments';
import { saveBlob } from '../../lib/download';
import { fmtDateTime } from '../../lib/format';
import { useAccountMutation } from '../../lib/queries';
import { useSession } from '../../lib/session';

/** Sunucunun `GET /tasks/day` içinde bildirdiği sınırlar; son söz sunucunundur. */
export const TASK_FILES = { max: 5, maxBytes: 10 * 1024 * 1024, types: ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'] };

function FileRow({ task, file }: { task: Task; file: TaskFile }) {
  const { api } = useSession();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [asking, setAsking] = useState(false);
  const remove = useAccountMutation((a, id: string) => a.delete<Task>(`/tasks/${task.id}/files/${id}`), ['tasks']);

  async function open() {
    setBusy(true);
    setError(null);
    // Sekme dokunuşla birlikte açılır; indirme bitince açılsaydı telefon engellerdi.
    const viewable = TASK_FILES.types.includes(file.mimeType);
    const tab = viewable ? window.open('', '_blank') : null;
    try {
      const { blob } = await api.download(`/tasks/${task.id}/files/${file.id}`, file.name);
      const typed = new Blob([blob], { type: file.mimeType });
      if (tab && typeof URL.createObjectURL === 'function') {
        const url = URL.createObjectURL(typed);
        tab.opener = null;
        tab.location.replace(url);
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
      } else saveBlob(typed, file.name);
    } catch (e) {
      tab?.close();
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Box component="li">
      <Stack direction="row" spacing={0.5} alignItems="center">
        <Button
          onClick={() => void open()}
          disabled={busy}
          startIcon={busy ? <CircularProgress size={16} /> : <FileIcon />}
          aria-label={t('Dosyayı aç: {ad}', { ad: file.name })}
          sx={{ flex: 1, minWidth: 0, minHeight: 44, justifyContent: 'flex-start', textAlign: 'start' }}
        >
          <Box component="span" sx={{ minWidth: 0 }}>
            <Box component="span" dir="auto" sx={{ display: 'block', overflowWrap: 'anywhere' }}>
              {file.name}
            </Box>
            <Typography component="span" variant="caption" color="text.secondary" sx={{ display: 'block' }}>
              {[fmtBytes(file.sizeBytes), file.uploadedByName, fmtDateTime(file.createdAt)].filter(Boolean).join(' · ')}
            </Typography>
          </Box>
        </Button>
        {file.canRemove && task.status === 'OPEN' && (
          <IconButton aria-label={t('Dosyayı kaldır: {ad}', { ad: file.name })} onClick={() => setAsking(true)}>
            <DeleteIcon fontSize="small" />
          </IconButton>
        )}
      </Stack>
      <ErrorAlert error={error} />
      <ConfirmDialog
        open={asking}
        danger
        title={t('Dosya kaldırılsın mı?')}
        text={t('{ad} görevden silinir, geri alınamaz.', { ad: file.name })}
        confirmLabel={t('Kaldır')}
        busy={remove.isPending}
        error={remove.error}
        onConfirm={() => remove.mutate(file.id, { onSuccess: () => setAsking(false) })}
        onClose={() => setAsking(false)}
      />
    </Box>
  );
}

export function TaskFiles({ task }: { task: Task }) {
  const input = useRef<HTMLInputElement>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const upload = useAccountMutation((api, file: File) => {
    const form = new FormData();
    form.append('file', file, file.name || 'dosya');
    return api.upload<Task>(`/tasks/${task.id}/files`, form);
  }, ['tasks']);
  if (!task.files) return null;
  const canAdd = task.status === 'OPEN' && task.canComplete && task.files.length < TASK_FILES.max;
  if (!task.files.length && !canAdd) return null;

  function onPick(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    upload.reset();
    const tooBig = file.size > TASK_FILES.maxBytes;
    setProblem(tooBig ? t('Dosya en çok {boyut} olabilir.', { boyut: fmtBytes(TASK_FILES.maxBytes) }) : null);
    if (!tooBig) upload.mutate(file);
  }

  return (
    <Box sx={{ mt: 1 }}>
      {task.files.length > 0 && (
        <Box component="ul" aria-label={t('Görevin dosyaları')} sx={{ listStyle: 'none', m: 0, p: 0 }}>
          {task.files.map((f) => (
            <FileRow key={f.id} task={task} file={f} />
          ))}
        </Box>
      )}
      {canAdd && (
        <>
          <Button size="small" variant="outlined" startIcon={upload.isPending ? <CircularProgress size={16} /> : <AttachIcon />} disabled={upload.isPending} onClick={() => input.current?.click()}>
            {upload.isPending ? t('Yükleniyor…') : t('PDF ya da görsel ekle')}
          </Button>
          <input ref={input} type="file" hidden accept={TASK_FILES.types.join(',')} data-testid={`dosya-${task.id}`} onChange={onPick} />
        </>
      )}
      {problem && (
        <Alert severity="error" sx={{ mt: 1 }}>
          {problem}
        </Alert>
      )}
      <Box sx={{ mt: 1, '&:empty': { display: 'none' } }}>
        <ErrorAlert error={upload.error} />
      </Box>
    </Box>
  );
}
