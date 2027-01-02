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
import { t } from '../../../i18n';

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
        title={t('Öneri ve geri bildirim')}
        subtitle={t('Ürün ekibine fikrinizi yazın. Ekibin verdiği durum ve not burada görünür; durum değişince bildirim gelir.')}
        action={
          <Button variant="contained" startIcon={<AddIcon />} onClick={() => setParams({ yeni: '1' }, { replace: true })}>
            {t('Öneri gönder')}
          </Button>
        }
      />
      {list.data?.seesAll && (
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
          {t('Hesaptaki herkesin gönderdiklerini görüyorsunuz.')}
        </Typography>
      )}
      <ResponsiveTable
        label={t('Gönderilen öneriler')}
        rows={rows}
        rowKey={(f) => f.id}
        loading={list.isPending}
        error={list.error}
        onRetry={() => list.refetch()}
        empty={t('Henüz öneri göndermediniz.')}
        card={(f) => ({
          title: f.title,
          subtitle: `${f.kindLabel} · ${fmtDateTime(f.createdAt)}`,
          badge: <Chip size="small" color={FEEDBACK_STATUS_COLOR[f.status]} label={f.statusLabel} />,
          fields: [
            { label: t('Açıklama'), value: f.body },
            f.teamNote ? { label: t('Ekibin notu'), value: f.teamNote } : null,
            list.data?.seesAll ? { label: t('Gönderen'), value: f.createdByName } : null,
          ],
        })}
      >
        <Card>
          <Table size="small" aria-label={t('Gönderilen öneriler')}>
            <TableHead>
              <TableRow>
                <TableCell>{t('Öneri')}</TableCell>
                <TableCell>{t('Tür')}</TableCell>
                <TableCell>{t('Durum')}</TableCell>
                <TableCell>{t('Ekibin notu')}</TableCell>
                <TableCell>{t('Tarih')}</TableCell>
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
    networkMode: 'always',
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
    <Dialog open onClose={create.isPending ? undefined : onClose} fullWidth maxWidth="sm">
      <form onSubmit={submit} noValidate>
        <DialogTitle>{t('Öneri gönder')}</DialogTitle>
        <DialogContent>
          <ErrorAlert error={create.error} />
          <Stack spacing={2} sx={{ pt: 1 }}>
            <TextField select label={t('Tür')} value={kind} onChange={(e) => setKind(e.target.value)} helperText={t(FEEDBACK_KINDS.find((k) => k.value === kind)?.hint ?? '')}>
              {FEEDBACK_KINDS.map((k) => (
                <MenuItem key={k.value} value={k.value}>
                  {t(k.label)}
                </MenuItem>
              ))}
            </TextField>
            <TextField label={t('Başlık')} value={title} onChange={(e) => setTitle(e.target.value)} error={touched && !titleOk} helperText={touched && !titleOk ? t('Başlık 3 ile 150 karakter arasında olmalı.') : undefined} />
            <TextField
              label={t('Açıklama')}
              multiline
              minRows={4}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              error={touched && !bodyOk}
              helperText={touched && !bodyOk ? t('Birkaç kelimeyle anlatın.') : t('Ne istediğinizi ve neden işinize yarayacağını yazın.')}
            />
            <Stack direction="row" spacing={1} alignItems="center">
              <Typography variant="body2" id="memnuniyet">
                {t('Genel memnuniyetiniz (isteğe bağlı)')}
              </Typography>
              <Rating value={rating} onChange={(_, v) => setRating(v)} aria-labelledby="memnuniyet" />
            </Stack>
            {fromPage && (
              <Typography variant="body2" color="text.secondary">
                {t('Gönderildiği sayfa öneriye eklenecek:')}{' '}{fromPage}
              </Typography>
            )}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} disabled={create.isPending}>{t('Vazgeç')}</Button>
          <Button type="submit" variant="contained" disabled={create.isPending}>
            {t('Gönder')}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
