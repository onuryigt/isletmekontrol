/** Destek talebinin yazışması: hesap tarafı ve platform paneli aynı görünümü kullanır. */
import AttachFileIcon from '@mui/icons-material/AttachFile';
import { Alert, Box, Button, Card, Chip, Link, Stack, TextField, Typography } from '@mui/material';
import { useMutation } from '@tanstack/react-query';
import { ChangeEvent, FormEvent, useRef, useState } from 'react';

import type { SupportMessage, SupportTicketDetail } from '../../../api/phase54';
import { ErrorAlert } from '../../../components/common';
import { saveBlob } from '../../../lib/download';
import { fmtDateTime } from '../../../lib/format';
import { fileSizeText, SUPPORT_FILE_ACCEPT } from '../../../lib/phase54';
import { t, tx } from '../../../i18n';

/** Bağlamın okunur satırları (sunucunun eklediği tarayıcı ve hesap dahil). */
const CONTEXT_LABEL: Record<string, string> = {
  page: tx('Sayfa'),
  accountName: tx('Hesap'),
  role: tx('Rol'),
  userAgent: tx('Tarayıcı'),
  screen: tx('Ekran'),
  timeZone: tx('Saat dilimi'),
  appVersion: tx('Sürüm'),
  language: tx('Dil'),
};

export function ContextFacts({ context }: { context: Record<string, unknown> | null }) {
  if (!context) return null;
  const rows = Object.entries(context).filter(([k, v]) => CONTEXT_LABEL[k] && typeof v === 'string' && v);
  if (!rows.length) return null;
  return (
    <Box component="dl" sx={{ m: 0, display: 'grid', gridTemplateColumns: 'max-content 1fr', columnGap: 1.5, rowGap: 0.25 }} aria-label={t('Talep bilgileri')}>
      {rows.map(([k, v]) => (
        <Box key={k} sx={{ display: 'contents' }}>
          <Typography component="dt" variant="body2" color="text.secondary">
            {t(CONTEXT_LABEL[k])}
          </Typography>
          <Typography component="dd" variant="body2" sx={{ m: 0, wordBreak: 'break-word' }}>
            {String(v)}
          </Typography>
        </Box>
      ))}
    </Box>
  );
}

export function MessageList({ messages, download }: { messages: SupportMessage[]; download(attachmentId: string, name: string): Promise<void> }) {
  const [error, setError] = useState<unknown>(null);
  return (
    <Stack spacing={1.5} aria-label={t('Yazışma')}>
      <ErrorAlert error={error} />
      {messages.map((m) => (
        <Card
          key={m.id}
          variant="outlined"
          sx={{ p: 1.5, ml: m.fromSupport ? 0 : { sm: 6 }, mr: m.fromSupport ? { sm: 6 } : 0, bgcolor: m.fromSupport ? 'action.hover' : 'background.paper' }}
        >
          <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 0.5 }} flexWrap="wrap" useFlexGap>
            <Typography fontWeight={600}>{m.authorName}</Typography>
            {m.fromSupport && <Chip size="small" color="primary" label={t('Destek ekibi')} />}
            {m.channel === 'EMAIL' && <Chip size="small" variant="outlined" label={t('E-postayla')} />}
            <Typography variant="body2" color="text.secondary">
              {fmtDateTime(m.createdAt)}
            </Typography>
          </Stack>
          <Typography sx={{ whiteSpace: 'pre-wrap' }}>{m.body}</Typography>
          {m.attachments.map((a) => (
            <Link
              key={a.id}
              component="button"
              type="button"
              variant="body2"
              sx={{ display: 'block', mt: 0.5 }}
              onClick={() => download(a.id, a.fileName).catch(setError)}
            >
              {a.fileName} ({fileSizeText(a.sizeBytes)})
            </Link>
          ))}
        </Card>
      ))}
    </Stack>
  );
}

/** Yanıt kutusu: metin ve isteğe bağlı tek dosya. */
export function ReplyBox({
  label,
  submitLabel,
  send,
  disabled,
  note,
  allowFile = true,
  maxMb = 10,
}: {
  allowFile?: boolean;
  maxMb?: number;
  label: string;
  submitLabel: string;
  send(body: string, file: File | null): Promise<unknown>;
  disabled?: boolean;
  note?: string;
}) {
  const [body, setBody] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const m = useMutation({
    mutationFn: () => send(body.trim(), file),
    onSuccess: () => {
      setBody('');
      setFile(null);
    },
  });

  function pick(e: ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0] ?? null;
    e.target.value = '';
    if (!f) return;
    if (f.size > maxMb * 1024 ** 2) {
      setFile(null);
      return setFileError(t('Dosya en fazla {mb} MB olabilir.', { mb: maxMb }));
    }
    setFileError(null);
    setFile(f);
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!body.trim()) return;
    if (file && file.size > maxMb * 1024 ** 2) {
      setFile(null);
      return setFileError(t('Dosya en fazla {mb} MB olabilir.', { mb: maxMb }));
    }
    m.mutate();
  }

  return (
    <Box component="form" onSubmit={submit} noValidate>
      <ErrorAlert error={m.error} />
      {fileError && (
        <Alert severity="error" sx={{ mb: 1 }}>
          {fileError}
        </Alert>
      )}
      <TextField label={label} multiline minRows={3} fullWidth value={body} onChange={(e) => setBody(e.target.value)} disabled={disabled} />
      {note && (
        <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
          {note}
        </Typography>
      )}
      <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 1 }} flexWrap="wrap" useFlexGap>
        <Button type="submit" variant="contained" disabled={disabled || m.isPending || !body.trim()}>
          {submitLabel}
        </Button>
        {allowFile && (
          <Button startIcon={<AttachFileIcon />} onClick={() => input.current?.click()} disabled={disabled}>
            {file ? t('Dosyayı değiştir') : t('Dosya ekle')}
          </Button>
        )}
        {allowFile && <Typography variant="caption" color="text.secondary">{t('En fazla {mb} MB', { mb: maxMb })}</Typography>}
        {file && <Chip label={`${file.name} (${fileSizeText(file.size)})`} onDelete={() => setFile(null)} />}
        <input ref={input} type="file" accept={SUPPORT_FILE_ACCEPT} hidden onChange={pick} />
      </Stack>
    </Box>
  );
}

/** Tarayıcıda dosyayı indirir. */
export async function saveDownload(p: Promise<{ blob: Blob; filename: string }>) {
  const { blob, filename } = await p;
  saveBlob(blob, filename);
}

export type { SupportTicketDetail };
