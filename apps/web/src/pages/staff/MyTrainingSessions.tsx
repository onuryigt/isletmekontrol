/**
 * Eğitimlerim › yüz yüze oturumlar ve eğitim ihtiyacım (kapanış turu,
 * k-egitim). Kişi davetlere yanıt verir, oturumda eğitmenin kodunu yazarak
 * yoklamaya girer, sertifikasını indirir, oturumu değerlendirir ve kendi
 * eğitim ihtiyacını bildirir.
 */
import { Alert, Box, Button, Card, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, Rating, Stack, TextField, Typography } from '@mui/material';
import { FormEvent, useState } from 'react';

import { ErrorAlert } from '../../components/common';
import { StatusBadge } from '../../components/ui';
import { saveBlob } from '../../lib/download';
import { useSession } from '../../lib/session';
import {
  type MySession,
  NEED_PRIORITY_LABEL,
  type NeedPriority,
  needTone,
  RSVP_LABEL,
  rsvpTone,
  SESSION_STATUS_LABEL,
  sessionWhen,
  useMyTrainingNeeds,
  useMyTrainingSessions,
  useSessionMutation,
} from '../../lib/trainingSessions';
import { t } from '../../i18n';

export function CheckInCard() {
  const [code, setCode] = useState('');
  const [done, setDone] = useState<string | null>(null);
  const checkIn = useSessionMutation<string, { title: string; already: boolean }>((api, c) => api.post('/training-sessions/my/check-in', { code: c }));
  function submit(e: FormEvent) {
    e.preventDefault();
    setDone(null);
    checkIn.mutate(code.trim(), {
      onSuccess: (r) => {
        setDone(r.already ? t('{title}: yoklamada zaten varsınız.', { title: r.title }) : t('{title}: yoklamaya yazıldınız.', { title: r.title }));
        setCode('');
      },
    });
  }
  return (
    <Card variant="outlined" sx={{ p: 2 }} component="section" aria-label={t('Oturum yoklaması')}>
      <Typography fontWeight={600} sx={{ mb: 1 }}>
        {t('Oturumdayım')}
      </Typography>
      <Stack direction="row" spacing={1} component="form" onSubmit={submit}>
        <TextField
          size="small"
          label={t('Eğitmenin verdiği kod')}
          value={code}
          onChange={(e) => setCode(e.target.value.toUpperCase())}
          inputProps={{ maxLength: 12, autoCapitalize: 'characters', autoComplete: 'off' }}
          sx={{ flex: 1 }}
        />
        <Button type="submit" variant="contained" disabled={code.trim().length < 4 || checkIn.isPending}>
          {t('Yoklamaya yaz')}
        </Button>
      </Stack>
      {done && (
        <Alert severity="success" sx={{ mt: 1 }}>
          {done}
        </Alert>
      )}
      <ErrorAlert error={checkIn.error} />
    </Card>
  );
}

export function MySessionsSection() {
  const q = useMyTrainingSessions();
  const items = q.data?.items ?? [];
  if (q.isError) return <ErrorAlert error={q.error} />;
  if (!items.length) return null;
  return (
    <Box component="section" aria-label={t('Oturumlarım')}>
      <Typography variant="subtitle1" fontWeight={600} sx={{ mb: 1 }}>
        {t('Yüz yüze oturumlar')}
      </Typography>
      <Stack spacing={1.5}>
        {items.map((s) => (
          <MySessionCard key={s.id} s={s} />
        ))}
      </Stack>
    </Box>
  );
}

function MySessionCard({ s }: { s: MySession }) {
  const { api } = useSession();
  const [rating, setRating] = useState(false);
  const [declining, setDeclining] = useState(false);
  const [reason, setReason] = useState('');
  const [pdfError, setPdfError] = useState<unknown>(null);
  const respond = useSessionMutation<{ answer: 'ACCEPT' | 'DECLINE'; reason?: string }>((a, v) => a.post(`/training-sessions/my/${s.id}/respond`, v));
  const badge =
    s.status === 'PLANNED' ? (
      <StatusBadge status={s.checkedInAt ? 'ontrack' : s.attendance === 'ABSENT' ? 'locked' : rsvpTone(s.rsvp)} label={s.checkedInAt ? t('Yoklamada') : s.attendance === 'ABSENT' ? t('Katılmadınız') : s.waitlistPosition ? t('Bekleme listesi {waitlistPosition}. sıra', { waitlistPosition: s.waitlistPosition }) : t(RSVP_LABEL[s.rsvp])} />
    ) : (
      <StatusBadge status={s.status === 'DONE' && s.completedAt ? 'ontrack' : 'locked'} label={s.status === 'DONE' ? (s.completedAt ? t('Tamamladınız') : t('Katılmadınız')) : t(SESSION_STATUS_LABEL[s.status])} />
    );
  // u-personel: oturumu telefon takvimine ekleme (.ics; bir gün ve bir saat önce uyarır).
  async function addToCalendar() {
    setPdfError(null);
    try {
      const out = await api.download(`/training-sessions/my/${s.id}/ics`, 'egitim.ics');
      saveBlob(out.blob, out.filename);
    } catch (e) {
      setPdfError(e);
    }
  }
  async function download() {
    setPdfError(null);
    try {
      const out = await api.download(`/training/my/certificates/${s.certificateId}/pdf`, 'sertifika.pdf');
      saveBlob(out.blob, out.filename);
    } catch (e) {
      setPdfError(e);
    }
  }
  return (
    <Card variant="outlined" sx={{ p: 2 }} aria-label={s.title}>
      <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 0.5 }}>
        <Typography fontWeight={600} sx={{ flex: 1 }}>
          {s.title}
        </Typography>
        {badge}
      </Stack>
      <Typography variant="body2" color="text.secondary">
        {sessionWhen(s)} · {s.location} · {s.trainerName}
        {s.seatsLeft != null && s.status === 'PLANNED' ? t(' · {seatsLeft} yer kaldı', { seatsLeft: s.seatsLeft }) : ''}
      </Typography>
      {s.cancelReason && (
        <Typography variant="body2" color="text.secondary">
          {t('İptal nedeni:')}{' '}{s.cancelReason}
        </Typography>
      )}
      <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mt: 1 }}>
        {s.canRespond && s.rsvp !== 'ACCEPTED' && s.rsvp !== 'WAITLIST' && (
          <Button size="small" variant="contained" onClick={() => respond.mutate({ answer: 'ACCEPT' })} disabled={respond.isPending}>
            {t('Katılacağım')}
          </Button>
        )}
        {s.canRespond && s.rsvp !== 'DECLINED' && (
          <Button size="small" onClick={() => setDeclining(true)} disabled={respond.isPending}>
            {t('Katılamayacağım')}
          </Button>
        )}
        {s.status === 'PLANNED' && s.rsvp !== 'DECLINED' && new Date(s.endsAt).getTime() > Date.now() && (
          <Button size="small" variant="outlined" onClick={addToCalendar} aria-label={t('{title} oturumunu takvime ekle', { title: s.title })}>
            {t('Takvime ekle')}
          </Button>
        )}
        {s.certificateId && (
          <Button size="small" variant="outlined" onClick={download}>
            {t('Sertifika (PDF)')}
          </Button>
        )}
        {s.canRate && (
          <Button size="small" variant="outlined" onClick={() => setRating(true)}>
            {t('Değerlendir')}
          </Button>
        )}
        {s.score != null && (
          <Typography variant="body2" sx={{ alignSelf: 'center', fontWeight: 600 }}>
            {t('Eğitim puanınız: {puan}/100', { puan: s.score })}
          </Typography>
        )}
        {s.rating != null && (
          <Typography variant="body2" color="text.secondary" sx={{ alignSelf: 'center' }}>
            {t('Verdiğiniz puan: {puan}/5', { puan: s.rating ?? '' })}
          </Typography>
        )}
      </Stack>
      <ErrorAlert error={respond.error ?? pdfError} />
      {rating && <FeedbackDialog sessionId={s.id} title={s.title} onClose={() => setRating(false)} />}
      <Dialog open={declining} onClose={respond.isPending ? undefined : () => setDeclining(false)} maxWidth="xs" fullWidth>
        <DialogTitle>{t('Katılamayacağım')}</DialogTitle>
        <DialogContent>
          <TextField label={t('Neden (isteğe bağlı)')} value={reason} onChange={(e) => setReason(e.target.value)} fullWidth sx={{ mt: 1 }} inputProps={{ maxLength: 300 }} />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDeclining(false)} disabled={respond.isPending}>{t('Vazgeç')}</Button>
          <Button variant="contained" onClick={() => respond.mutate({ answer: 'DECLINE', reason: reason.trim() || undefined }, { onSuccess: () => setDeclining(false) })}>
            {t('Bildir')}
          </Button>
        </DialogActions>
      </Dialog>
    </Card>
  );
}

function FeedbackDialog({ sessionId, title, onClose }: { sessionId: string; title: string; onClose(): void }) {
  const [value, setValue] = useState<number | null>(null);
  const [comment, setComment] = useState('');
  const send = useSessionMutation<void>((api) => api.post(`/training-sessions/my/${sessionId}/feedback`, { rating: value, comment: comment.trim() || undefined }));
  return (
    <Dialog open onClose={send.isPending ? undefined : onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{title}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <Typography variant="body2">{t('Oturum işinize yaradı mı? Değerlendirmeniz adınız olmadan gösterilir.')}</Typography>
          <Rating value={value} onChange={(_, v) => setValue(v)} size="large" aria-label={t('Puan|skor')} />
          <TextField label={t('Kısa yorum (isteğe bağlı)')} value={comment} onChange={(e) => setComment(e.target.value)} multiline minRows={2} inputProps={{ maxLength: 1000 }} />
          <ErrorAlert error={send.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={send.isPending}>{t('Vazgeç')}</Button>
        <Button variant="contained" disabled={!value || send.isPending} onClick={() => send.mutate(undefined, { onSuccess: onClose })}>
          {t('Gönder')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

export function MyNeedsSection() {
  const q = useMyTrainingNeeds();
  const [open, setOpen] = useState(false);
  const items = q.data?.items ?? [];
  return (
    <Box component="section" aria-label={t('Eğitim ihtiyacım')}>
      <Stack direction="row" alignItems="center" sx={{ mb: 1 }}>
        <Typography variant="subtitle1" fontWeight={600} sx={{ flex: 1 }}>
          {t('Eğitim ihtiyacım')}
        </Typography>
        <Button size="small" onClick={() => setOpen(true)}>
          {t('Bildir')}
        </Button>
      </Stack>
      <ErrorAlert error={q.error} />
      {items.length === 0 ? (
        <Typography variant="body2" color="text.secondary">
          {t('Bir konuda eğitime ihtiyacınız varsa bildirin; yöneticiniz kursa ya da oturuma bağlar.')}
        </Typography>
      ) : (
        <Stack spacing={1}>
          {items.map((n) => (
            <Card key={n.id} variant="outlined" sx={{ p: 1.5 }}>
              <Stack direction="row" spacing={1} alignItems="center">
                <Typography fontWeight={600} sx={{ flex: 1 }}>
                  {n.subject}
                </Typography>
                <StatusBadge status={needTone(n)} label={n.statusLabel} />
              </Stack>
              {(n.sessionTitle || n.courseTitle) && (
                <Typography variant="body2" color="text.secondary">
                  {n.sessionTitle ? t('Oturum: {baslik}', { baslik: n.sessionTitle }) : t('Kurs: {baslik}', { baslik: n.courseTitle ?? '' })}
                </Typography>
              )}
              {n.note && (
                <Typography variant="body2" color="text.secondary">
                  {t('Not:')}{' '}{n.note}
                </Typography>
              )}
            </Card>
          ))}
        </Stack>
      )}
      {open && <MyNeedDialog onClose={() => setOpen(false)} />}
    </Box>
  );
}

function MyNeedDialog({ onClose }: { onClose(): void }) {
  const [subject, setSubject] = useState('');
  const [reason, setReason] = useState('');
  const [priority, setPriority] = useState<NeedPriority>('MEDIUM');
  const save = useSessionMutation<void>((api) => api.post('/training-needs/my', { subject: subject.trim(), reason: reason.trim(), priority }));
  function submit(e: FormEvent) {
    e.preventDefault();
    save.mutate(undefined, { onSuccess: onClose });
  }
  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="xs" fullWidth component="form" onSubmit={submit}>
      <DialogTitle>{t('Eğitim ihtiyacı bildir')}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField label={t('Konu')} value={subject} onChange={(e) => setSubject(e.target.value)} required autoFocus inputProps={{ maxLength: 160 }} placeholder={t('Yeni kahve makinesi, kasa kapanışı…')} />
          <TextField label={t('Neden gerekli?')} value={reason} onChange={(e) => setReason(e.target.value)} required multiline minRows={2} inputProps={{ maxLength: 1000 }} />
          <TextField select label={t('Öncelik')} value={priority} onChange={(e) => setPriority(e.target.value as NeedPriority)}>
            {(Object.keys(NEED_PRIORITY_LABEL) as NeedPriority[]).map((k) => (
              <MenuItem key={k} value={k}>
                {t(NEED_PRIORITY_LABEL[k])}
              </MenuItem>
            ))}
          </TextField>
          <ErrorAlert error={save.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={save.isPending}>{t('Vazgeç')}</Button>
        <Button type="submit" variant="contained" disabled={subject.trim().length < 3 || reason.trim().length < 3 || save.isPending}>
          {t('Bildir')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
