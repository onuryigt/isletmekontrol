/** Ana ekranın başı: kişi şu an çalışıyor mu, sıradaki vardiyası ne zaman. Giriş ve çıkış tek dokunuş ötede. */
import { Button, Card, CardContent, Typography } from '@mui/material';
import { useEffect, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import type { AttendanceRecord } from '../../api/types';
import { t } from '../../i18n';
import { fmtDay, timeOf } from '../../lib/format';
import { useAttendanceMe } from '../../lib/queries';
import { nextShift, untilText } from './myShiftInsights';

/** Vardiyaya bu kadar dakika kala giriş düğmesi öne çıkar. */
const SOON_MIN = 60;

/** Bu vardiyayla kesişen kapanmış kayıtların son çıkış saati. */
function lastOut(records: Pick<AttendanceRecord, 'clockInAt' | 'clockOutAt'>[], shift: { startsAt: string; endsAt: string }): string | null {
  const outs = records.filter((r) => r.clockOutAt && new Date(r.clockOutAt) > new Date(shift.startsAt) && new Date(r.clockInAt) < new Date(shift.endsAt)).map((r) => r.clockOutAt!);
  return outs.sort().at(-1) ?? null;
}

export function MyDayCard({ membershipId, manager = false }: { membershipId: string | undefined; /** Yönetici: vardiyası yoksa kart görünmez. */ manager?: boolean }) {
  const me = useAttendanceMe().data;
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(id);
  }, []);
  if (!me) return null;
  const { open } = me;
  const next = nextShift(me.upcomingShifts ?? [], membershipId, now);
  if (!open && !next && (manager || !me.branches?.length)) return null;
  const current = next?.state === 'now' ? next.shift : null;
  // Bu vardiyada çalışıp çıkmışsa "giriş yapmadınız" denmez; arada çıkıp dönen yeniden giriş yapabilir.
  const left = current && !open ? lastOut(me.recent ?? [], current) : null;
  const leaveUntil = !open && me.hourlyLeaveUntil && new Date(me.hourlyLeaveUntil) > now ? me.hourlyLeaveUntil : null;
  const late = !open && !!current && !left && !leaveUntil;
  const soon = late || (next?.state === 'next' && next.minutesUntil <= SOON_MIN);
  const range = next ? `${timeOf(next.shift.startsAt)} – ${timeOf(next.shift.endsAt)}` : '';

  let title: string;
  let text: string;
  if (open) {
    title = open.openBreak ? t('Moladasınız') : t('Çalışıyorsunuz');
    const since = t('Giriş {saat}', { saat: timeOf(open.clockInAt) });
    text = [since, open.branchName, next?.state === 'now' && t('vardiyanızın bitmesine {sure} var', { sure: untilText(next.minutesLeft) })].filter(Boolean).join(' · ');
  } else if (leaveUntil && (!next || soon || current)) {
    title = t('Saatlik izindesiniz');
    text = [t('İzin bitişi {saat}', { saat: timeOf(leaveUntil) }), range, next?.shift.branchName].filter(Boolean).join(' · ');
  } else if (next?.state === 'now' && left) {
    title = t('Çıkışınız alındı: {saat}', { saat: timeOf(left) });
    text = [t('Vardiyanız {aralik}', { aralik: range }), next.shift.branchName].join(' · ');
  } else if (next?.state === 'now') {
    title = t('Vardiyanız başladı, giriş yapmadınız');
    text = [range, next.shift.branchName].join(' · ');
  } else if (next) {
    title = t('Sıradaki vardiyanıza {sure} var', { sure: untilText(next.minutesUntil) });
    text = [fmtDay(next.shift.startsAt), range, next.shift.branchName].join(' · ');
  } else {
    title = t('Önümüzdeki 7 günde vardiyanız yok');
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
        <Button component={RouterLink} to="/m/giris-cikis" variant={(soon && !leaveUntil) || open ? 'contained' : 'outlined'} fullWidth sx={{ mt: 1.5 }}>
          {open ? t('Mola ya da çıkış') : left ? t('Yeniden giriş yap') : t('Giriş yap')}
        </Button>
      </CardContent>
    </Card>
  );
}
