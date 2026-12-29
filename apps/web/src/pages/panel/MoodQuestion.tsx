/** Ana sayfada ara sıra çıkan tek soruluk memnuniyet kartı; cevap ürün ekibine öneri olarak gider. */
import { Alert, Box, Button, Card, CardContent, Rating, Stack, TextField, Typography } from '@mui/material';
import { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { ErrorAlert } from '../../components/common';
import { t } from '../../i18n';
import { FEEDBACK_KEYS, FEEDBACK_PATH, useFeedback } from '../../lib/iletisim';
import { MOOD_PAGE, MOOD_REPEAT_DAYS, moodDue, moodSnooze } from '../../lib/moodQuestion';
import { useAccountMutation } from '../../lib/queries';
import { useSession } from '../../lib/session';

export function MoodQuestion() {
  const { accountId, user, view } = useSession();
  // Destek görünümünde hesabın çalışanı yerine cevap verilmesin.
  if (!accountId || !user || view) return null;
  return <Timed key={`${accountId}:${user.id}`} accountId={accountId} userId={user.id} name={user.fullName} />;
}

function Timed({ accountId, userId, name }: { accountId: string; userId: string; name: string }) {
  const [due] = useState(() => moodDue(accountId, userId));
  return due ? <Question accountId={accountId} userId={userId} name={name} /> : null;
}

function Question({ accountId, userId, name }: { accountId: string; userId: string; name: string }) {
  const sent = useFeedback();
  const [rating, setRating] = useState<number | null>(null);
  const [text, setText] = useState('');
  const [closed, setClosed] = useState(false);
  const send = useAccountMutation(
    (api, v: { rating: number; text: string }) =>
      api.post('/feedback', { kind: 'OTHER', title: t('Memnuniyet sorusu: {n}/5', { n: v.rating }), body: `${t('Memnuniyet sorusu')}: ${v.text || '–'}`, page: MOOD_PAGE, rating: v.rating }),
    FEEDBACK_KEYS,
  );
  const close = (how: 'later' | 'never') => {
    moodSnooze(accountId, userId, how);
    setClosed(true);
  };
  // Başka cihazda kısa süre önce cevapladıysa yeniden sorulmaz.
  const since = Date.now() - MOOD_REPEAT_DAYS * 86_400_000;
  const answered = sent.data?.items.some((f) => f.page === MOOD_PAGE && f.createdByName === name && Date.parse(f.createdAt) > since);
  if (send.isSuccess && !closed) {
    return (
      <Alert severity="success" sx={{ mb: 3 }} onClose={() => setClosed(true)} action={<Button component={RouterLink} to={FEEDBACK_PATH} color="inherit" size="small">{t('Gönderdiklerim')}</Button>}>
        {t('Teşekkürler, cevabınız ürün ekibine iletildi.')}
      </Alert>
    );
  }
  if (closed || !sent.data || answered) return null;
  return (
    <Card component="section" aria-labelledby="mood-title" sx={{ mb: 3 }}>
      <CardContent>
        <Typography id="mood-title" component="h2" variant="h6">
          {t('Bu program işinizi ne kadar kolaylaştırıyor?')}
        </Typography>
        <Typography variant="body2" color="text.secondary">
          {t('1 yıldız hiç, 5 yıldız çok. Cevabınız adınızla ürün ekibine gider.')}
        </Typography>
        <Rating
          size="large"
          value={rating}
          onChange={(_, v) => setRating(v)}
          disabled={send.isPending}
          aria-labelledby="mood-title"
          getLabelText={(n) => t('{n} yıldız', { n })}
          sx={{ my: 1, '& .MuiRating-icon': { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' } }}
        />
        {rating !== null && (
          <TextField fullWidth multiline minRows={2} label={t('Neyi iyileştirelim? (isteğe bağlı)')} value={text} onChange={(e) => setText(e.target.value)} disabled={send.isPending} slotProps={{ htmlInput: { maxLength: 1000 } }} sx={{ mb: 1 }} />
        )}
        <ErrorAlert error={send.error} />
        <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" alignItems="center">
          {rating !== null && (
            <Button variant="contained" disabled={send.isPending} onClick={() => send.mutate({ rating, text: text.trim() }, { onSuccess: () => moodSnooze(accountId, userId, 'answered') })} sx={{ minHeight: 44 }}>
              {t('Gönder')}
            </Button>
          )}
          <Button onClick={() => close('later')} disabled={send.isPending} sx={{ minHeight: 44 }}>{t('Sonra sor')}</Button>
          <Box sx={{ flex: 1 }} />
          <Button color="inherit" onClick={() => close('never')} disabled={send.isPending} sx={{ minHeight: 44 }}>{t('Bir daha sorma')}</Button>
        </Stack>
      </CardContent>
    </Card>
  );
}
