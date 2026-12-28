/** Yazışmada dosya seçimi, yanıt kutusu ve mesajın dosyaları. Yeni sunucu mesaja en çok beş dosya alır, eskisi bir. */
import AttachFileIcon from '@mui/icons-material/AttachFile';
import { Alert, Box, Button, Chip, Link, Stack, TextField, Typography } from '@mui/material';
import { useMutation } from '@tanstack/react-query';
import { type FormEvent, useRef, useState } from 'react';

import { ErrorAlert } from '../../../components/common';
import { t } from '../../../i18n';
import type { HqMessage } from '../../../lib/iletisim';
import { fileSizeText, SUPPORT_FILE_ACCEPT } from '../../../lib/phase54';
import { useSession } from '../../../lib/session';
import { saveDownload } from '../support/SupportThread';

export const HQ_MAX_FILES = 5;

/** Dosyaları sunucunun beklediği adla forma ekler: yeni sunucuda `files`, eskisinde `file`. */
export const appendFiles = (form: FormData, files: File[], modern: boolean) => files.forEach((f) => form.append(modern ? 'files' : 'file', f));

export function FilePicker({ files, onChange, max, maxMb }: { files: File[]; onChange(files: File[]): void; max: number; maxMb: number }) {
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const pick = (picked: File[]) => {
    const ok = picked.filter((f) => f.size <= maxMb * 1024 ** 2);
    // Tek dosyada yeni seçim eskisinin yerine geçer; çok dosyada listeye eklenir.
    const next = max === 1 ? ok.slice(-1) : [...files, ...ok];
    setError(ok.length < picked.length ? t('Dosya en fazla {mb} MB olabilir.', { mb: maxMb }) : next.length > max ? t('Bir mesaja en çok {n} dosya eklenir.', { n: max }) : null);
    if (next.length) onChange(next.slice(0, max));
  };
  return (
    <Stack spacing={1}>
      <Stack direction="row" spacing={1} alignItems="center" useFlexGap flexWrap="wrap">
        <Button startIcon={<AttachFileIcon />} onClick={() => input.current?.click()} disabled={max > 1 && files.length >= max}>
          {max === 1 && files.length ? t('Dosyayı değiştir') : t('Dosya ekle')}
        </Button>
        <Typography variant="caption" color="text.secondary">
          {max > 1 ? t('En çok {n} dosya, her biri {mb} MB', { n: max, mb: maxMb }) : t('En fazla {mb} MB', { mb: maxMb })}
        </Typography>
        <input
          ref={input}
          type="file"
          accept={SUPPORT_FILE_ACCEPT}
          multiple={max > 1}
          hidden
          data-testid="hq-file"
          onChange={(e) => {
            const picked = [...(e.target.files ?? [])];
            e.target.value = '';
            if (picked.length) pick(picked);
          }}
        />
      </Stack>
      {files.length > 0 && (
        <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
          {files.map((f, i) => (
            <Chip key={`${f.name}-${i}`} label={`${f.name} (${fileSizeText(f.size)})`} onDelete={() => onChange(files.filter((_, k) => k !== i))} sx={{ maxWidth: '100%' }} />
          ))}
        </Stack>
      )}
      {error && <Alert severity="error">{error}</Alert>}
    </Stack>
  );
}

export function HqReplyBox({ submitLabel, note, max, maxMb, send }: { submitLabel: string; note?: string; max: number; maxMb: number; send(body: string, files: File[]): Promise<unknown> }) {
  const [body, setBody] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const m = useMutation({
    mutationFn: () => send(body.trim(), files),
    onSuccess: () => {
      setBody('');
      setFiles([]);
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (body.trim() && !m.isPending) m.mutate();
  };
  return (
    <Box component="form" onSubmit={submit} noValidate inert={m.isPending}>
      <Stack spacing={1}>
        <ErrorAlert error={m.error} />
        <TextField label={t('Mesajınız')} multiline minRows={3} fullWidth value={body} onChange={(e) => setBody(e.target.value)} helperText={note} slotProps={{ htmlInput: { maxLength: 5000 } }} />
        <FilePicker files={files} onChange={setFiles} max={max} maxMb={maxMb} />
        <Box>
          <Button type="submit" variant="contained" disabled={m.isPending || !body.trim()}>
            {submitLabel}
          </Button>
        </Box>
      </Stack>
    </Box>
  );
}

export function MessageFiles({ message }: { message: HqMessage }) {
  const { api } = useSession();
  const [error, setError] = useState<unknown>(null);
  // Eski sunucuda tek dosya mesajın kimliğiyle iner.
  const files = message.files ?? (message.file ? [{ id: message.id, ...message.file }] : []);
  if (!files.length) return null;
  return (
    <Stack component="ul" spacing={0.5} sx={{ m: 0, mt: 0.5, p: 0, listStyle: 'none' }} aria-label={t('Dosyalar')}>
      {files.map((f) => (
        <li key={f.id}>
          <Link
            component="button"
            type="button"
            variant="body2"
            sx={{ textAlign: 'start', overflowWrap: 'anywhere' }}
            onClick={() => {
              setError(null);
              saveDownload(api.download(`/hq-messages/attachments/${f.id}`, f.name)).catch(setError);
            }}
          >
            {f.name} ({fileSizeText(f.size)})
          </Link>
        </li>
      ))}
      <ErrorAlert error={error} />
    </Stack>
  );
}
