/** Ana ekranın başı: kişi şu an çalışıyor mu, sıradaki vardiyası ne zaman. Giriş ve çıkış tek dokunuş ötede. */
import { Button, Card, CardContent, Typography } from '@mui/material';
import { useEffect, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { t } from '../../i18n';
import { fmtDay, timeOf } from '../../lib/format';
import { useAttendanceMe } from '../../lib/queries';
import { nextShift, untilText } from './myShiftInsights';

/** Vardiyaya bu kadar dakika kala giriş düğmesi öne çıkar. */
const SOON_MIN = 60;

export function MyDayCard({ membershipId }: { membershipId: string | undefined }) {
  const me = useAttendanceMe().data;
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(id);
  }, []);
  if (!me) return null;
  const { open } = me;
  const next = nextShift(me.upcomingShifts ?? [], membershipId, now);
  if (!open && !next && !me.branches?.length) return null;
  const late = !open && next?.state === 'now';
  const soon = late || (next?.state === 'next' && next.minutesUntil <= SOON_MIN);
  const range = next ? `${timeOf(next.shift.startsAt)} – ${timeOf(next.shift.endsAt)}` : '';

  let title: string;
  let text: string;
  if (open) {
    title = open.openBreak ? t('Moladasınız') : t('Çalışıyorsunuz');
    const since = t('Giriş {saat}', { saat: timeOf(open.clockInAt) });
    text = [since, open.branchName, next?.state === 'now' && t('vardiyanızın bitmesine {sure} var', { sure: untilText(next.minutesLeft) })].filter(Boolean).join(' · ');
  } else if (next?.state === 'now') {
    title = t('Vardiyanız başladı, giriş yapmadınız');
    text = [range, next.shift.branchName].join(' · ');
  } else if (next) {
    title = t('Sıradaki vardiyanıza {sure} var', { sure: untilText(next.minutesUntil) });
    text = [fmtDay(next.shift.startsAt), range, next.shift.branchName].join(' · ');
  } else {
    title = t('Yazılı vardiyanız yok');
    text = t('Yöneticiniz vardiya yazınca burada görünür.');
  }

  return (
    <Card component="section" aria-label={t('Bugünüm')}>
      <CardContent sx={{ '&:last-child': { pb: 2 } }}>
        <Typography component="h2" variant="h6">
          {title}
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
          {text}
        </Typography>
        <Button component={RouterLink} to="/m/giris-cikis" variant={soon || open ? 'contained' : 'outlined'} fullWidth sx={{ mt: 1.5 }}>
          {open ? t('Mola ya da çıkış') : t('Giriş yap')}
        </Button>
      </CardContent>
    </Card>
  );
}
