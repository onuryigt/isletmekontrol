/**
 * Platform paneli: destek talepleri kutusu (54. aşama). Bütün hesapların
 * talepleri; acil ve açık olanlar üstte. Talepte yanıt yazılır (hesapta
 * bildirim ve e-posta olur), talep kapatılır ya da yeniden açılır. Her
 * görüntüleme ve yanıt platform işlem kaydına yazılır.
 */
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import { Alert, Box, Button, Card, Chip, Grid, Link, MenuItem, Stack, TableCell, TableRow, TextField, Typography } from '@mui/material';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link as RouterLink, useParams, useSearchParams } from 'react-router-dom';

import type { PlatformSupportList, SupportTicketDetail } from '../../api/phase54';
import { ErrorAlert, Loading, PageHeader } from '../../components/common';
import { fmtDateTime } from '../../lib/format';
import { qs, SUPPORT_STATUS_LABEL } from '../../lib/phase54';
import { useSession } from '../../lib/session';
import { STATUS_COLOR } from '../panel/support/SupportPage';
import { ContextFacts, MessageList, ReplyBox, saveDownload } from '../panel/support/SupportThread';
import { QuickAssistGuide } from './QuickAssistGuide';
import { usePlatform, usePlatformQuery } from './platformApi';

const STATUS_FILTERS = [
  { key: 'active', label: 'Süren' },
  { key: 'open', label: 'Yanıt bekleyen' },
  { key: 'answered', label: 'Yanıtlanan' },
  { key: 'closed', label: 'Kapanan' },
  { key: 'all', label: 'Hepsi' },
];

export function PlatformSupportPage() {
  const [params, setParams] = useSearchParams();
  const status = STATUS_FILTERS.find((f) => f.key === params.get('durum'))?.key ?? 'active';
  const q = params.get('ara') ?? '';
  const list = usePlatformQuery<PlatformSupportList>(['support', status, q], `/platform/support/tickets${qs({ status, q: q.trim() || undefined, limit: '100' })}`);
  const set = (k: string, v: string) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    setParams(next, { replace: true });
  };
  return (
    <>
      <PageHeader title="Destek talepleri" subtitle="Hesapların açtığı talepler. Acil ve yanıt bekleyenler üstte." />
      {list.data && (
        <Stack direction="row" spacing={1} sx={{ mb: 2 }}>
          <Chip color={list.data.openCount ? 'warning' : 'default'} label={`${list.data.openCount} yanıt bekliyor`} />
          {list.data.urgentOpenCount > 0 && <Chip color="error" label={`${list.data.urgentOpenCount} acil`} />}
        </Stack>
      )}
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ mb: 2 }}>
        <TextField select size="small" label="Durum" value={status} onChange={(e) => set('durum', e.target.value === 'active' ? '' : e.target.value)} sx={{ minWidth: 180 }}>
          {STATUS_FILTERS.map((f) => (
            <MenuItem key={f.key} value={f.key}>
              {f.label}
            </MenuItem>
          ))}
        </TextField>
        <TextField size="small" label="Ara (konu, hesap, kişi)" value={q} onChange={(e) => set('ara', e.target.value)} sx={{ minWidth: 260 }} />
      </Stack>
      <ErrorAlert error={list.error} />
      {list.isPending ? (
        <Loading />
      ) : (
        <Card sx={{ overflowX: 'auto' }}>
          <Box component="table" sx={{ width: '100%', borderCollapse: 'collapse' }} aria-label="Destek talepleri">
            <thead>
              <TableRow>
                <TableCell>No</TableCell>
                <TableCell>Konu</TableCell>
                <TableCell>Hesap</TableCell>
                <TableCell>Açan</TableCell>
                <TableCell>Durum</TableCell>
                <TableCell>Son mesaj</TableCell>
              </TableRow>
            </thead>
            <tbody>
              {(list.data?.items ?? []).map((t) => (
                <TableRow key={t.id} hover>
                  <TableCell>#{t.number}</TableCell>
                  <TableCell>
                    <Link component={RouterLink} to={`/yonetim/destek/${t.id}`}>
                      {t.subject}
                    </Link>
                    {t.category === 'URGENT' && <Chip size="small" color="error" variant="outlined" label="Acil" sx={{ ml: 1 }} />}
                  </TableCell>
                  <TableCell>{t.account_name}</TableCell>
                  <TableCell>
                    <Typography variant="body2">{t.created_by_name}</Typography>
                    {t.created_by_email && (
                      <Typography variant="caption" color="text.secondary">
                        {t.created_by_email}
                      </Typography>
                    )}
                  </TableCell>
                  <TableCell>
                    <Chip size="small" color={STATUS_COLOR[t.status]} label={SUPPORT_STATUS_LABEL[t.status]} />
                  </TableCell>
                  <TableCell>{fmtDateTime(t.last_message_at)}</TableCell>
                </TableRow>
              ))}
              {list.data?.items.length === 0 && (
                <TableRow>
                  <TableCell colSpan={6}>Bu süzgece uyan talep yok.</TableCell>
                </TableRow>
              )}
            </tbody>
          </Box>
        </Card>
      )}
    </>
  );
}

export function PlatformSupportTicketPage() {
  const { id } = useParams();
  const p = usePlatform();
  const { api } = useSession();
  const qc = useQueryClient();
  const ticket = usePlatformQuery<SupportTicketDetail>(['support-ticket', id], `/platform/support/tickets/${id}`, !!id);
  const refresh = () => qc.invalidateQueries({ queryKey: ['platform', 'support'] }).then(() => qc.invalidateQueries({ queryKey: ['platform', 'support-ticket', id] }));
  const setStatus = useMutation({
    mutationFn: (status: 'OPEN' | 'CLOSED') => p.post(`/platform/support/tickets/${id}/status`, { status }),
    onSuccess: refresh,
  });
  const [sent, setSent] = useState(false);
  const t = ticket.data;
  const headers = (): Record<string, string> => (p.session ? { 'X-Platform-Session': p.session.token } : {});

  return (
    <>
      <Button component={RouterLink} to="/yonetim/destek" size="small" startIcon={<ArrowBackIcon />} sx={{ mb: 1, ml: -0.5 }}>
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
                {t.category === 'URGENT' && <Chip size="small" color="error" label="Acil" />}
              </Stack>
              <MessageList
                messages={t.messages}
                download={(aid) => saveDownload(api.download(`/platform/support/tickets/${t.id}/attachments/${aid}`, 'ek', { account: false, headers: headers() }))}
              />
              <Box sx={{ mt: 2 }}>
                {sent && (
                  <Alert severity="success" sx={{ mb: 1 }} onClose={() => setSent(false)}>
                    Yanıt gönderildi; talebi açan kişiye bildirim ve e-posta gider.
                  </Alert>
                )}
                <ReplyBox
                  label="Yanıt"
                  submitLabel="Yanıtla"
                  allowFile={false}
                  note="Yanıt bildirim ve e-postayla iletilir. Parola veya Hızlı Yardım kodu yazmayın."
                  send={async (body) => {
                    await p.post(`/platform/support/tickets/${t.id}/reply`, { body });
                    setSent(true);
                    await refresh();
                  }}
                />
              </Box>
            </Grid>
            <Grid size={{ xs: 12, md: 4 }}>
              <Card sx={{ p: 2 }}>
                <Typography variant="h6" component="h2" gutterBottom>
                  Talep
                </Typography>
                <Stack spacing={0.5} sx={{ mb: 1.5 }}>
                  {t.account && (
                    <Typography variant="body2">
                      Hesap:{' '}
                      <Link component={RouterLink} to={`/yonetim/hesaplar/${t.account.id}`}>
                        {t.account.name}
                      </Link>
                    </Typography>
                  )}
                  <Typography variant="body2">Tür: {t.categoryLabel}</Typography>
                  <Typography variant="body2">Açan: {t.createdByName}</Typography>
                  {t.createdByEmail && <Typography variant="body2">E-posta: {t.createdByEmail}</Typography>}
                  {t.phone && <Typography variant="body2">Telefon: {t.phone}</Typography>}
                  <Typography variant="body2">Açılış: {fmtDateTime(t.createdAt)}</Typography>
                </Stack>
                <ContextFacts context={t.context} />
                <ErrorAlert error={setStatus.error} />
                <Box sx={{ mt: 2 }}>
                  {t.status === 'CLOSED' ? (
                    <Button variant="outlined" onClick={() => setStatus.mutate('OPEN')} disabled={setStatus.isPending}>
                      Yeniden aç
                    </Button>
                  ) : (
                    <Button variant="outlined" onClick={() => setStatus.mutate('CLOSED')} disabled={setStatus.isPending}>
                      Talebi kapat
                    </Button>
                  )}
                </Box>
              </Card>
              {!ticket.isError && !setStatus.isPending && <QuickAssistGuide key={t.id} ticket={t} />}
            </Grid>
          </Grid>
        )
      )}
    </>
  );
}
