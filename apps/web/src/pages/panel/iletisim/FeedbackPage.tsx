/**
 * Öneri ve geri bildirim: ürün ekibine öneri, hata bildirimi ya da beğeni
 * gönderme ve gönderilenlerin durumu (ekibin notuyla). Yardım balonundan
 * açılınca bulunulan sayfa öneriye eklenir.
 */
import AddIcon from '@mui/icons-material/Add';
import {
  Box,
  Button,
  Card,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  MenuItem,
  Rating,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { FormEvent, useState } from 'react';
import { useSearchParams } from 'react-router-dom';

import { ErrorAlert, PageHeader } from '../../../components/common';
import { ResponsiveTable } from '../../../components/ResponsiveTable';
import { fmtDateTime } from '../../../lib/format';
import { Feedback, FEEDBACK_KEYS, FEEDBACK_KINDS, FEEDBACK_STATUS_COLOR, useFeedback } from '../../../lib/iletisim';
import { useSession } from '../../../lib/session';

export function FeedbackPage() {
  const [params, setParams] = useSearchParams();
  const list = useFeedback();
  const rows = list.data?.items ?? [];
  const creating = params.get('yeni') === '1';
  const fromPage = params.get('sayfa');
  const close = () => {
    const next = new URLSearchParams(params);
    next.delete('yeni');
    next.delete('sayfa');
    setParams(next, { replace: true });
  };

  return (
    <Box sx={{ maxWidth: 1000 }}>
      <PageHeader
        title="Öneri ve geri bildirim"
        subtitle="Ürün ekibine fikrinizi yazın. Ekibin verdiği durum ve not burada görünür; durum değişince bildirim gelir."
        action={
          <Button variant="contained" startIcon={<AddIcon />} onClick={() => setParams({ yeni: '1' }, { replace: true })}>
            Öneri gönder
          </Button>
        }
      />
      {list.data?.seesAll && (
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
          Hesaptaki herkesin gönderdiklerini görüyorsunuz.
        </Typography>
      )}
      <ResponsiveTable
        label="Gönderilen öneriler"
        rows={rows}
        rowKey={(f) => f.id}
        loading={list.isPending}
        error={list.error}
        onRetry={() => list.refetch()}
        empty="Henüz öneri göndermediniz."
        card={(f) => ({
          title: f.title,
          subtitle: `${f.kindLabel} · ${fmtDateTime(f.createdAt)}`,
          badge: <Chip size="small" color={FEEDBACK_STATUS_COLOR[f.status]} label={f.statusLabel} />,
          fields: [
            { label: 'Açıklama', value: f.body },
            f.teamNote ? { label: 'Ekibin notu', value: f.teamNote } : null,
            list.data?.seesAll ? { label: 'Gönderen', value: f.createdByName } : null,
          ],
        })}
      >
        <Card>
          <Table size="small" aria-label="Gönderilen öneriler">
            <TableHead>
              <TableRow>
                <TableCell>Öneri</TableCell>
                <TableCell>Tür</TableCell>
                <TableCell>Durum</TableCell>
                <TableCell>Ekibin notu</TableCell>
                <TableCell>Tarih</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((f) => (
                <TableRow key={f.id}>
                  <TableCell sx={{ maxWidth: 360 }}>
                    <Typography variant="body2" fontWeight={600}>
                      {f.title}
                    </Typography>
                    <Typography variant="caption" color="text.secondary" component="div" sx={{ whiteSpace: 'pre-wrap' }}>
                      {f.body}
                    </Typography>
                    {list.data?.seesAll && (
                      <Typography variant="caption" color="text.secondary">
                        {f.createdByName}
                      </Typography>
                    )}
                  </TableCell>
                  <TableCell>{f.kindLabel}</TableCell>
                  <TableCell>
                    <Chip size="small" color={FEEDBACK_STATUS_COLOR[f.status]} label={f.statusLabel} />
                  </TableCell>
                  <TableCell>{f.teamNote ?? '—'}</TableCell>
                  <TableCell>{fmtDateTime(f.createdAt)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Card>
      </ResponsiveTable>
      {creating && <NewFeedbackDialog fromPage={fromPage} onClose={close} />}
    </Box>
  );
}

function NewFeedbackDialog({ fromPage, onClose }: { fromPage: string | null; onClose(): void }) {
  const { api } = useSession();
  const qc = useQueryClient();
  const [kind, setKind] = useState('IDEA');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [rating, setRating] = useState<number | null>(null);
  const [touched, setTouched] = useState(false);
  const create = useMutation({
    mutationFn: () => api.post<Feedback>('/feedback', { kind, title: title.trim(), body: body.trim(), ...(fromPage ? { page: fromPage } : {}), ...(rating ? { rating } : {}) }),
    onSuccess: async () => {
      await Promise.all(FEEDBACK_KEYS.map((k) => qc.invalidateQueries({ queryKey: [k] })));
      onClose();
    },
  });
  const titleOk = title.trim().length >= 3 && title.trim().length <= 150;
  const bodyOk = body.trim().length >= 5;
  function submit(e: FormEvent) {
    e.preventDefault();
    setTouched(true);
    if (titleOk && bodyOk) create.mutate();
  }
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm">
      <form onSubmit={submit} noValidate>
        <DialogTitle>Öneri gönder</DialogTitle>
        <DialogContent>
          <ErrorAlert error={create.error} />
          <Stack spacing={2} sx={{ pt: 1 }}>
            <TextField select label="Tür" value={kind} onChange={(e) => setKind(e.target.value)} helperText={FEEDBACK_KINDS.find((k) => k.value === kind)?.hint}>
              {FEEDBACK_KINDS.map((k) => (
                <MenuItem key={k.value} value={k.value}>
                  {k.label}
                </MenuItem>
              ))}
            </TextField>
            <TextField label="Başlık" value={title} onChange={(e) => setTitle(e.target.value)} error={touched && !titleOk} helperText={touched && !titleOk ? 'Başlık 3 ile 150 karakter arasında olmalı.' : undefined} />
            <TextField
              label="Açıklama"
              multiline
              minRows={4}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              error={touched && !bodyOk}
              helperText={touched && !bodyOk ? 'Birkaç kelimeyle anlatın.' : 'Ne istediğinizi ve neden işinize yarayacağını yazın.'}
            />
            <Stack direction="row" spacing={1} alignItems="center">
              <Typography variant="body2" id="memnuniyet">
                Genel memnuniyetiniz (isteğe bağlı)
              </Typography>
              <Rating value={rating} onChange={(_, v) => setRating(v)} aria-labelledby="memnuniyet" />
            </Stack>
            {fromPage && (
              <Typography variant="body2" color="text.secondary">
                Gönderildiği sayfa öneriye eklenecek: {fromPage}
              </Typography>
            )}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose}>Vazgeç</Button>
          <Button type="submit" variant="contained" disabled={create.isPending}>
            Gönder
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
