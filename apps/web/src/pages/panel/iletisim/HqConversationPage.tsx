/**
 * Tek yazışma: mesajlar (yan, yazan, zaman, dosya, karşı yanın gördüğü),
 * yanıt kutusu, kapatma ve yeniden açma, yanıt beklenen zaman; genel merkez
 * için göreve çevirme, iki yan için destek talebine çevirme. Sayfa açılınca
 * kişinin yanı için "okundu" yazılır.
 */
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import DoneAllIcon from '@mui/icons-material/DoneAll';
import {
  Alert,
  Box,
  Button,
  Card,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Grid,
  Link,
  MenuItem,
  Paper,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link as RouterLink, useParams } from 'react-router-dom';

import { ErrorAlert, Loading } from '../../../components/common';
import { fmtDateTime } from '../../../lib/format';
import { HQ_KEYS, HQ_PATH, HqConversationDetail, sideName, useHqConversation, waitText } from '../../../lib/iletisim';
import { can } from '../../../lib/permissions';
import { SUPPORT_CATEGORY_OPTIONS, useSupportLimitMb } from '../../../lib/phase54';
import { useAccess, useSession } from '../../../lib/session';
import { appendFiles, HQ_MAX_FILES, HqReplyBox, MessageFiles } from './HqFiles';
import { HqTracking } from './HqTracking';
import { t } from '../../../i18n';

export function HqConversationPage() {
  const { id } = useParams();
  const { api } = useSession();
  const qc = useQueryClient();
  const conv = useHqConversation(id);
  const { data: access } = useAccess();
  const maxMb = useSupportLimitMb(can(access, 'SUPPORT_CREATE'));
  const [dialog, setDialog] = useState<'task' | 'ticket' | null>(null);
  const refresh = () => Promise.all(HQ_KEYS.map((k) => qc.invalidateQueries({ queryKey: [k] })));
  const last = conv.data?.lastMessageAt;
  const readOnly = conv.data?.readOnly;

  // Açılınca ve yeni mesaj geldikçe kişinin yanı için okundu yazılır.
  useEffect(() => {
    if (!id || !last || readOnly) return;
    api.post(`/hq-messages/${id}/read`, {}).then(() => qc.invalidateQueries({ queryKey: ['hq-messages'] })).catch(() => undefined);
  }, [api, id, last, qc, readOnly]);

  const status = useMutation({
    networkMode: 'always',
    mutationFn: (open: boolean) => api.post(`/hq-messages/${id}/${open ? 'reopen' : 'close'}`, {}),
    onSuccess: refresh,
  });
  const send = async (body: string, files: File[]) => {
    const form = new FormData();
    form.append('body', body);
    appendFiles(form, files, !!conv.data?.firstReply);
    await api.upload(`/hq-messages/${id}/messages`, form);
    await refresh();
  };

  if (conv.isPending) return <Loading />;
  if (conv.error || !conv.data) return <ErrorAlert error={conv.error} />;
  const c = conv.data;
  const wait = waitText(c);
  const other = sideName(c, c.mySide === 'HQ' ? 'BRANCH' : 'HQ');
  const modern = !!c.firstReply;

  return (
    <Box sx={{ maxWidth: 1100 }}>
      <Button component={RouterLink} to={HQ_PATH} size="small" startIcon={<ArrowBackIcon />} sx={{ mb: 1, ml: -0.5 }}>
        {t('Şube yazışmaları')}
      </Button>
      <Grid container spacing={2}>
        <Grid size={{ xs: 12, md: 8 }}>
          <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mb: 2 }}>
            <Typography variant="h5" component="h1">
              #{c.number} {c.subject}
            </Typography>
            {c.urgent && <Chip size="small" color="error" variant="outlined" label={t('Acil')} />}
            <Chip size="small" color={c.status === 'OPEN' ? 'warning' : 'default'} label={c.status === 'OPEN' ? t('Süren') : t('Kapandı')} />
            {c.readOnly && <Chip size="small" variant="outlined" label={t('Yalnız okuma')} />}
            {c.resolveOverdue && <Chip size="small" color="error" variant="outlined" label={t('Çözüm hedefi geçti')} />}
            {wait && <Chip sx={{ height: 'auto', minHeight: 24, '& .MuiChip-label': { whiteSpace: 'normal' } }} size="small" variant="outlined" color={c.overdue ? 'error' : 'default'} label={wait} />}
          </Stack>
          <Stack spacing={1.5} aria-label={t('Mesajlar')} component="section" data-tour="k-hq-mesajlar">
            {c.messages.map((m) => (
              <Paper
                key={m.id}
                variant="outlined"
                sx={{ p: 1.5, ml: m.mine ? { xs: 2, sm: 6 } : 0, mr: m.mine ? 0 : { xs: 2, sm: 6 }, bgcolor: m.mine ? 'action.hover' : 'background.paper' }}
              >
                <Stack direction="row" spacing={1} alignItems="baseline" flexWrap="wrap" useFlexGap>
                  <Typography variant="subtitle2">{m.authorName}</Typography>
                  <Typography variant="caption" color="text.secondary">
                    {m.sideLabel} · {fmtDateTime(m.createdAt)}
                  </Typography>
                </Stack>
                <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', mt: 0.5 }}>
                  {m.body}
                </Typography>
                <MessageFiles message={m} />
                {m.mine && (
                  <Typography variant="caption" color={m.seenAt ? 'success.main' : 'text.secondary'} component="div" sx={{ mt: 0.5, display: 'flex', alignItems: 'center', gap: 0.5 }}>
                    {m.seenAt ? (
                      <>
                        <DoneAllIcon sx={{ fontSize: 14 }} /> {m.seenBy ? t('{taraf} gördü ({kisi})', { taraf: other, kisi: m.seenBy }) : t('{taraf} gördü', { taraf: other })} · {fmtDateTime(m.seenAt)}
                      </>
                    ) : (
                      t('{other} henüz görmedi', { other })
                    )}
                  </Typography>
                )}
              </Paper>
            ))}
          </Stack>
          <Box sx={{ mt: 2 }}>
            {c.status === 'CLOSED' && (
              <Alert severity="info" sx={{ mb: 1 }}>
                {c.readOnly ? t('Bu yazışma kapandı.') : t('Bu yazışma kapandı. Yazarsanız yeniden açılır.')}
              </Alert>
            )}
            {c.readOnly ? (
              <Alert severity="info">{t('Bu yazışmayı yalnız okuyabilirsiniz.')}</Alert>
            ) : (
              <HqReplyBox
                max={modern ? HQ_MAX_FILES : 1}
                maxMb={maxMb}
                submitLabel={c.status === 'CLOSED' ? t('Yaz ve yeniden aç') : t('Gönder')}
                note={c.peerBranchId && c.mySide ? t('{sube} şubesi adına yazıyorsunuz.', { sube: sideName(c, c.mySide) }) : undefined}
                send={send}
              />
            )}
          </Box>
        </Grid>
        <Grid size={{ xs: 12, md: 4 }}>
          <Card sx={{ p: 2 }} data-tour="k-hq-islemler">
            <Typography variant="h6" component="h2" gutterBottom>
              {t('Yazışma')}
            </Typography>
            <Stack spacing={0.5} sx={{ mb: 1.5 }}>
              <Typography variant="body2">{t('Şube:')}{' '}{c.peerBranchName ? `${c.branchName} ↔ ${c.peerBranchName}` : c.branchName}</Typography>
              <Typography variant="body2">{t('Tür:')}{' '}{t(c.categoryLabel)}</Typography>
              <Typography variant="body2">
                {t('Açan:')}{' '}{c.createdByName} ({sideName(c, c.startedBy)})
              </Typography>
              <Typography variant="body2">{t('Açılış:')}{' '}{fmtDateTime(c.createdAt)}</Typography>
              {c.replyDueAt && <Typography variant="body2">{t('Yanıt beklenen:')}{' '}{fmtDateTime(c.replyDueAt)}</Typography>}
              {c.groupId && <Typography variant="body2" color="text.secondary">{t('Aynı konu başka şubelere de gönderildi.')}</Typography>}
              {c.taskId && (
                <Link component={RouterLink} to={`/panel/gorevler?gorev=${c.taskId}`} variant="body2">
                  {t('Bu yazışmadan açılan görev')}
                </Link>
              )}
              {c.supportTicketId && (
                <Link component={RouterLink} to={`/panel/destek/${c.supportTicketId}`} variant="body2">
                  {t('Bu yazışmadan açılan destek talebi')}
                </Link>
              )}
            </Stack>
            {modern && <HqTracking c={c} />}
            <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
              {c.canConvertToTask && (
                <Button variant="outlined" onClick={() => setDialog('task')}>
                  {t('Göreve çevir')}
                </Button>
              )}
              {c.canConvertToTicket && (
                <Button variant="outlined" onClick={() => setDialog('ticket')}>
                  {t('Destek talebine çevir')}
                </Button>
              )}
              {!c.readOnly && (
                <Button variant="outlined" color="inherit" disabled={status.isPending} onClick={() => status.mutate(c.status === 'CLOSED')}>
                  {c.status === 'CLOSED' ? t('Yeniden aç') : t('Kapat')}
                </Button>
              )}
            </Stack>
            <ErrorAlert error={status.error} />
          </Card>
        </Grid>
      </Grid>
      {dialog && <ConvertDialog kind={dialog} conv={c} onClose={() => setDialog(null)} onDone={refresh} />}
    </Box>
  );
}

function ConvertDialog({ kind, conv, onClose, onDone }: { kind: 'task' | 'ticket'; conv: HqConversationDetail; onClose(): void; onDone(): Promise<unknown> }) {
  const { api } = useSession();
  const [title, setTitle] = useState(conv.subject);
  const [due, setDue] = useState('');
  const [category, setCategory] = useState('TECHNICAL');
  const m = useMutation({
    networkMode: 'always',
    mutationFn: () =>
      kind === 'task'
        ? api.post(`/hq-messages/${conv.id}/task`, { title: title.trim(), ...(due ? { dueAt: new Date(due).toISOString() } : {}) })
        : api.post(`/hq-messages/${conv.id}/support-ticket`, { category }),
    onSuccess: async () => {
      await onDone();
      onClose();
    },
  });
  return (
    <Dialog open onClose={m.isPending ? undefined : onClose} fullWidth maxWidth="xs">
      <DialogTitle>{kind === 'task' ? t('Şubeye görev aç') : t('Destek ekibine ilet')}</DialogTitle>
      <DialogContent>
        <ErrorAlert error={m.error} />
        <Stack spacing={2} sx={{ pt: 1 }}>
          {kind === 'task' ? (
            <>
              <TextField label={t('Görev')} value={title} onChange={(e) => setTitle(e.target.value)} helperText={t('Son mesajlar görevin açıklamasına eklenir; görev şubedeki ekibe açılır.')} />
              <TextField label={t('Son zaman (isteğe bağlı)')} type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} InputLabelProps={{ shrink: true }} />
            </>
          ) : (
            <TextField select label={t('Talep türü')} value={category} onChange={(e) => setCategory(e.target.value)} helperText={t('Konu ve son mesajlar talebe aktarılır.')}>
              {SUPPORT_CATEGORY_OPTIONS.map((o) => (
                <MenuItem key={o.value} value={o.value}>
                  {t(o.label)}
                </MenuItem>
              ))}
            </TextField>
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={m.isPending}>{t('Vazgeç')}</Button>
        <Button variant="contained" disabled={m.isPending || (kind === 'task' && title.trim().length < 2)} onClick={() => m.mutate()}>
          {kind === 'task' ? t('Görevi aç') : t('Talebi aç')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
