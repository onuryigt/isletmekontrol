/**
 * Platform paneli: destek talepleri kutusu (54. aşama). Bütün hesapların
 * talepleri; acil ve açık olanlar üstte. Talepte yanıt yazılır (hesapta
 * bildirim ve e-posta olur), talep kapatılır ya da yeniden açılır. Her
 * görüntüleme ve yanıt platform işlem kaydına yazılır.
 */
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import { Alert, Box, Button, Card, Chip, Grid, Link, MenuItem, Stack, TableCell, TableRow, TextField, Typography } from '@mui/material';
import { useIsMutating, useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link as RouterLink, useLocation, useParams, useSearchParams } from 'react-router-dom';
import { adminPath } from '../../lib/staffSite';

import type { PlatformSupportList, SupportTicketDetail } from '../../api/phase54';
import { ErrorAlert, Loading, PageHeader } from '../../components/common';
import { fmtDateTime } from '../../lib/format';
import { qs, SUPPORT_STATUS_LABEL, timingText } from '../../lib/phase54';
import { useSession } from '../../lib/session';
import { STATUS_COLOR } from '../panel/support/SupportPage';
import { ContextFacts, MessageList, ReplyBox, saveDownload } from '../panel/support/SupportThread';
import { QuickAssistGuide } from './QuickAssistGuide';
import { SupportConnect } from './SupportConnect';
import { usePlatform, usePlatformQuery } from './platformApi';

const PAGE_SIZE = 100;
const STATUS_FILTERS = [
  { key: 'active', label: 'Süren' },
  { key: 'open', label: 'Yanıt bekleyen' },
  { key: 'answered', label: 'Yanıtlanan' },
  { key: 'closed', label: 'Kapanan' },
  { key: 'cancelled', label: 'İptal edilen' },
  { key: 'all', label: 'Hepsi' },
];

export function PlatformSupportPage() {
  const [params, setParams] = useSearchParams();
  const status = STATUS_FILTERS.find((f) => f.key === params.get('durum'))?.key ?? 'active';
  const { state } = useLocation();
  // Old saved links can still specify ?ara=. New searches keep personal data out of the URL.
  const q = typeof state?.supportQuery === 'string' ? state.supportQuery : params.get('ara') ?? '';
  const [search, setSearch] = useState(q);
  useEffect(() => setSearch(q), [q]);
  const pageParam = Number(params.get('sayfa'));
  const page = Number.isInteger(pageParam) && pageParam > 0 && pageParam <= 1 + Math.floor(2147483647 / PAGE_SIZE) ? pageParam : 1;
  const offset = (page - 1) * PAGE_SIZE;
  const list = usePlatformQuery<PlatformSupportList>(['support', status, q, offset], `/platform/support/tickets${qs({
    status, q: q.trim() || undefined, limit: String(PAGE_SIZE), offset: String(offset),
  })}`);
  const set = (k: 'sayfa' | 'durum', v: string) => {
    const next = new URLSearchParams(params);
    next.delete('ara');
    if (k !== 'sayfa') next.delete('sayfa');
    if (v) next.set(k, v);
    else next.delete(k);
    setParams(next, { replace: true, state: { supportQuery: q } });
  };
  useEffect(() => {
    if (search.trim() === q) return;
    const timer = window.setTimeout(() => {
      const next = new URLSearchParams(params);
      next.delete('ara');
      next.delete('sayfa');
      setParams(next, {replace: true, state: {supportQuery: search.trim()}});
    }, 300);
    return () => window.clearTimeout(timer);
  }, [search, q, params, setParams]);
  return (
    <>
      <PageHeader action={<SupportConnect />} title="Destek talepleri" subtitle="Hesapların açtığı talepler. Acil ve yanıt bekleyenler üstte." />
      {list.data && (
        <Stack role="group" aria-label="Tüm hesaplardaki açık talepler" direction="row" flexWrap="wrap" alignItems="center" spacing={1} useFlexGap sx={{ mb: 2 }}>
          <Typography variant="body2" color="text.secondary">Tüm hesaplar</Typography>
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
        <TextField size="small" label="Ara (konu, hesap, kişi)" type="search" value={search} onChange={(e) => setSearch(e.target.value)} sx={{ minWidth: 260 }} />
      </Stack>
      <ErrorAlert error={list.error} onRetry={() => void list.refetch()} />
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
                    <Link component={RouterLink} to={`${adminPath()}/destek/${t.id}`} state={{ inbox: params.toString(), supportQuery: q }}>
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
                    {timingText(t.timing) && (
                      <Typography variant="caption" color={t.timing?.overdue ? 'error' : 'text.secondary'} component="div">
                        {timingText(t.timing)}
                      </Typography>
                    )}
                  </TableCell>
                  <TableCell>{fmtDateTime(t.last_message_at)}</TableCell>
                </TableRow>
              ))}
              {list.data?.items.length === 0 && (
                <TableRow>
                  <TableCell colSpan={6}>{offset ? 'Bu sayfada talep kalmadı.' : 'Bu süzgece uyan talep yok.'}</TableCell>
                </TableRow>
              )}
            </tbody>
          </Box>
          {(offset > 0 || (list.data?.total ?? 0) > PAGE_SIZE) && (
            <Stack component="nav" aria-label="Talep sayfaları" direction="row" alignItems="center" flexWrap="wrap" sx={{ p: 1 }}>
              <Button disabled={page === 1} onClick={() => set('sayfa', '')}>İlk sayfa</Button>
              <Button disabled={page === 1} onClick={() => set('sayfa', String(page - 1))}>Önceki</Button>
              <Typography variant="body2" sx={{ mx: 1 }}>
                {list.data?.items.length ? `${offset + 1}–${offset + list.data.items.length} / ${list.data.total}` : `Sayfa ${page}`}
              </Typography>
              <Button disabled={offset + PAGE_SIZE >= (list.data?.total ?? 0)} onClick={() => set('sayfa', String(page + 1))}>Sonraki</Button>
            </Stack>
          )}
        </Card>
      )}
    </>
  );
}

export function PlatformSupportTicketPage() {
  const { id } = useParams();
  return id ? <Ticket key={id} id={id} /> : null;
}

function Ticket({ id }: { id: string }) {
  const limits = usePlatformQuery<{ supportFileMb: number }>(['support-limits'], '/platform/support/limits', !!id);
  const { state } = useLocation();
  const inbox = typeof state?.inbox === 'string' ? state.inbox : '';
  const supportQuery = typeof state?.supportQuery === 'string' ? state.supportQuery : undefined;
  const p = usePlatform();
  const { api } = useSession();
  const qc = useQueryClient();
  const ticket = usePlatformQuery<SupportTicketDetail>(['support-ticket', id], `/platform/support/tickets/${id}`, !!id);
  const refresh = () => qc.invalidateQueries({ queryKey: ['platform', 'support'] }).then(() => qc.invalidateQueries({ queryKey: ['platform', 'support-ticket', id] }));
  // Talep yeniden açıldığında da devam eden yazma bitmeden ikinci işlem başlatma.
  const mutationKey = ['platform', 'support-ticket-write', id];
  const busy = useIsMutating({ mutationKey }) > 0;
  const setStatus = useMutation({
    mutationKey,
    mutationFn: (status: 'OPEN' | 'CLOSED') => p.post(`/platform/support/tickets/${id}/status`, { status }),
    onSuccess: refresh,
  });
  const [sent, setSent] = useState(false);
  const reply = useMutation({
    mutationKey,
    mutationFn: (body: string) => p.post(`/platform/support/tickets/${id}/reply`, { body }),
    onMutate: () => setSent(false),
    onSuccess: async () => {
      await refresh();
      setSent(true);
    },
  });
  const t = ticket.data;
  const locked = busy || ticket.isError || t?.id !== id;
  const headers = (): Record<string, string> => (p.session ? { 'X-Platform-Session': p.session.token } : {});

  return (
    <>
      <Button component={RouterLink} to={{ pathname: adminPath('/destek'), search: inbox }} state={{ supportQuery }} size="small" startIcon={<ArrowBackIcon />} sx={{ mb: 1, ml: -0.5 }}>
        Destek talepleri
      </Button>
      <ErrorAlert error={ticket.error} onRetry={() => void ticket.refetch()} />
      {t && t.id !== id && <Alert severity="error">Talep numarası doğrulanamadı. Talebi listeden yeniden açın.</Alert>}
      {ticket.isPending ? (
        <Loading />
      ) : (
        t?.id === id && (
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
                    Yanıt gönderildi.
                  </Alert>
                )}
                {limits.data && <Typography variant="caption" color="text.secondary">
                  Müşteri en fazla {limits.data.supportFileMb} MB dosya ekleyebilir.
                </Typography>}
                <ReplyBox
                  label="Yanıt"
                  submitLabel="Yanıtla"
                  allowFile={false}
                  disabled={locked || t.status === 'CLOSED' || t.status === 'CANCELLED'}
                  note={t.status === 'CLOSED' || t.status === 'CANCELLED' ? 'Yanıtlamak için önce talebi yeniden açın.' : `${t.account?.name ?? t.createdByName} · #${t.number} için yanıt yazıyorsunuz. Parola veya Hızlı Yardım kodu yazmayın.`}
                  send={(body) => reply.mutateAsync(body)}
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
                      <Link component={RouterLink} to={`${adminPath()}/hesaplar/${t.account.id}`} state={{ fromTicket: id, inbox, supportQuery }}>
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
                  {t.status === 'CLOSED' || t.status === 'CANCELLED' ? (
                    <Button variant="outlined" onClick={() => setStatus.mutate('OPEN')} disabled={locked}>
                      Yeniden aç
                    </Button>
                  ) : (
                    <Button variant="outlined" onClick={() => setStatus.mutate('CLOSED')} disabled={locked}>
                      Talebi kapat
                    </Button>
                  )}
                </Box>
              </Card>
              {!locked && t.account && t.status !== "CLOSED" && t.status !== "CANCELLED" && <Box sx={{ mt: 2 }}><SupportConnect account={t.account} ticketNumber={t.number} /></Box>}
              {!locked && <QuickAssistGuide key={t.id} ticket={t} />}
            </Grid>
          </Grid>
        )
      )}
    </>
  );
}
