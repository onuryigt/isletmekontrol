/** Destek talebinin ayrıntısı ve yazışması (54. aşama). */
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import { Alert, Box, Button, Card, Chip, Grid, Stack, Typography } from '@mui/material';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link as RouterLink, useParams } from 'react-router-dom';

import type { SupportTicketDetail } from '../../../api/phase54';
import { ConfirmDialog, ErrorAlert, Loading } from '../../../components/common';
import { fmtDateTime } from '../../../lib/format';
import { SUPPORT_KEYS, SUPPORT_STATUS_LABEL, timingText, useSupportLimitMb, useSupportTicket } from '../../../lib/phase54';
import { useSession } from '../../../lib/session';
import { STATUS_COLOR } from './SupportPage';
import { ContextFacts, MessageList, ReplyBox, saveDownload } from './SupportThread';

export function SupportTicketPage() {
  const { id } = useParams();
  const ticket = useSupportTicket(id);
  const maxMb = useSupportLimitMb();
  const { api } = useSession();
  const qc = useQueryClient();
  const [closing, setClosing] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const refresh = () => Promise.all(SUPPORT_KEYS.map((k) => qc.invalidateQueries({ queryKey: [k] })));
  const close = useMutation({
    mutationFn: () => api.post(`/support/tickets/${id}/close`, {}),
    onSuccess: async () => {
      setClosing(false);
      await refresh();
    },
  });
  const cancel = useMutation({
    mutationFn: () => api.post(`/support/tickets/${id}/cancel`, {}),
    onSuccess: async () => {
      setCancelling(false);
      await refresh();
    },
  });
  const t = ticket.data;

  async function send(body: string, file: File | null) {
    const form = new FormData();
    form.append('body', body);
    if (file) form.append('file', file);
    const r = await api.upload<SupportTicketDetail>(`/support/tickets/${id}/messages`, form);
    await refresh();
    return r;
  }

  return (
    <Box sx={{ maxWidth: 1000 }}>
      <Button component={RouterLink} to="/panel/destek" size="small" startIcon={<ArrowBackIcon />} sx={{ mb: 1, ml: -0.5 }}>
        Destek talepleri
      </Button>
      <ErrorAlert error={ticket.error} />
      {ticket.isPending ? (
        <Loading />
      ) : (
        t && (
          <Grid container spacing={2}>
            <Grid size={{ xs: 12, md: 8 }}>
              <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mb: 2 }}>
                <Typography variant="h5" component="h1">
                  #{t.number} {t.subject}
                </Typography>
                <Chip size="small" color={STATUS_COLOR[t.status]} label={SUPPORT_STATUS_LABEL[t.status]} />
                {timingText(t.timing) && <Chip size="small" variant="outlined" color={t.timing?.overdue ? 'error' : 'default'} label={timingText(t.timing)} />}
              </Stack>
              <MessageList messages={t.messages} download={(aid) => saveDownload(api.download(`/support/attachments/${aid}`, 'ek'))} />
              <Box sx={{ mt: 2 }}>
                {(t.status === 'CLOSED' || t.status === 'CANCELLED') && (
                  <Alert severity="info" sx={{ mb: 1 }}>
                    {t.status === 'CANCELLED' ? 'Bu talebi iptal ettiniz.' : 'Bu talep kapandı.'} Yazarsanız yeniden açılır.
                  </Alert>
                )}
                <ReplyBox maxMb={maxMb} label="Mesajınız" submitLabel={t.status === 'CLOSED' || t.status === 'CANCELLED' ? 'Yaz ve yeniden aç' : 'Gönder'} send={send} />
              </Box>
            </Grid>
            <Grid size={{ xs: 12, md: 4 }}>
              <Card sx={{ p: 2 }}>
                <Typography variant="h6" component="h2" gutterBottom>
                  Talep
                </Typography>
                <Stack spacing={0.5} sx={{ mb: 1.5 }}>
                  <Typography variant="body2">Tür: {t.categoryLabel}</Typography>
                  <Typography variant="body2">Açan: {t.createdByName}</Typography>
                  {t.phone && <Typography variant="body2">Telefon: {t.phone}</Typography>}
                  <Typography variant="body2">Açılış: {fmtDateTime(t.createdAt)}</Typography>
                  {t.cancelledAt && t.status === 'CANCELLED' && <Typography variant="body2">İptal: {fmtDateTime(t.cancelledAt)}</Typography>}
                  {t.closedAt && t.status !== 'CANCELLED' && (
                    <Typography variant="body2">
                      Kapanış: {fmtDateTime(t.closedAt)}
                      {t.closedBySupport ? ' (destek ekibi)' : ''}
                    </Typography>
                  )}
                </Stack>
                <ContextFacts context={t.context} />
                {t.status !== 'CLOSED' && t.status !== 'CANCELLED' && (
                  <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mt: 2 }}>
                    {t.cancellable && (
                      <Button variant="outlined" color="error" onClick={() => setCancelling(true)}>
                        Talebi iptal et
                      </Button>
                    )}
                    <Button variant="outlined" onClick={() => setClosing(true)}>
                      Talebi kapat
                    </Button>
                  </Stack>
                )}
                {t.cancellable && (
                  <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
                    Destek ekibi henüz yanıt vermediği için talebi iptal edebilirsiniz.
                  </Typography>
                )}
              </Card>
            </Grid>
          </Grid>
        )
      )}
      <ConfirmDialog
        open={closing}
        title="Talep kapatılsın mı?"
        text="Sorununuz çözüldüyse talebi kapatın. Sonradan yazarsanız talep yeniden açılır."
        confirmLabel="Kapat"
        busy={close.isPending}
        error={close.error}
        onConfirm={() => close.mutate()}
        onClose={() => setClosing(false)}
      />
      <ConfirmDialog
        open={cancelling}
        title="Talep iptal edilsin mi?"
        text="Talep kapanır ve destek ekibine iptal edildiği yazılır. Sonradan yazarsanız talep yeniden açılır."
        confirmLabel="İptal et"
        danger
        busy={cancel.isPending}
        error={cancel.error}
        onConfirm={() => cancel.mutate()}
        onClose={() => setCancelling(false)}
      />
    </Box>
  );
}
