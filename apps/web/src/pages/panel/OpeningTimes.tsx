/**
 * Yazılı saatinden geç açılan ya da erken kapanan şubeler (docs/sozlesme/acilis-saati.md).
 * Sorun yoksa görünmez; saati ve planı kendisi değiştirmez.
 */
import { Box, Button, Typography } from '@mui/material';
import { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { ErrorAlert } from '../../components/common';
import { SectionCard } from '../../components/ui';
import { t } from '../../i18n';
import { isOldServer } from '../../lib/accountCollection';
import { fmtDate, fmtMoney } from '../../lib/format';
import { WEEKDAYS } from '../../lib/phase41';
import { minuteToTime } from '../../lib/phase54';
import { useAccountQuery } from '../../lib/queries';
import { WorkingHoursDialog } from './settings/WorkingHoursDialog';

const touch = { minHeight: 44 };
/** Açılmadan gösterilen şube. */
const FIRST = 2;

export interface EdgeIssue {
  side: 'OPEN' | 'CLOSE';
  days: number;
  times: number;
  minutes: number;
  /** Pazartesi 0. */
  weekdays: number[];
  always: boolean;
  planned: number;
  uncovered: number;
  recent: { day: string; minutes: number }[];
  lost: { amount: number; days: number } | null;
}
export interface OpeningBranch { branchId: string; branchName: string; currency: string | null; canEditHours: boolean; /** Haftalık saat yazılmamış, ciro hedefindeki saate bakılmış. */ targetHours?: { open: number; close: number } | null; issues: EdgeIssue[] }
export interface OpeningReport { days: number; items: OpeningBranch[] }

function Issue({ i, currency }: { i: EdgeIssue; currency: string | null }) {
  const open = i.side === 'OPEN';
  const n = { n: i.times, toplam: i.days, dk: i.minutes };
  const kept = i.planned - i.uncovered;
  return (
    <Box sx={{ py: 0.5 }}>
      <Typography variant="body2" sx={{ fontWeight: 600 }}>
        {open ? t('Bakılan {toplam} günün {n} gününde geç açıldı, genelde {dk} dakika.', n) : t('Bakılan {toplam} günün {n} gününde erken kapandı, genelde {dk} dakika.', n)}
        {i.weekdays.length > 0 && <>{' '}{t('En çok: {gunler}.', { gunler: i.weekdays.map((d) => t(WEEKDAYS[d])).join(', ') })}</>}
      </Typography>
      <Typography variant="body2">
        {i.always && <>{t('Neredeyse her gün böyle. Yazılı saat yanlışsa düzeltin; müşteri o saate güvenip gelir.')}{' '}</>}
        {i.uncovered > 0 && <>{open ? t('{n} günde açılış saatine vardiya yazılmamıştı.', { n: i.uncovered }) : t('{n} günde kapanış saatine kadar vardiya yazılmamıştı.', { n: i.uncovered })}{' '}</>}
        {kept > 0 && <>{open ? t('{n} günde açılışa vardiya yazılmıştı ama ilk giriş geç oldu.', { n: kept }) : t('{n} günde kapanışa kadar vardiya yazılmıştı ama son çıkış erken oldu.', { n: kept })}{' '}</>}
        {i.lost && currency && <b>{t('Aynı saatte açık olduğu günlere bakılırsa {n} günde toplam {tutar} satış kaçmış olabilir.', { n: i.lost.days, tutar: fmtMoney(i.lost.amount, currency) })}</b>}
      </Typography>
      <Typography variant="body2" color="text.secondary">{t('Son günler: {gunler}.', { gunler: i.recent.map((r) => t('{gun} ({dk} dk)', { gun: fmtDate(r.day), dk: r.minutes })).join(', ') })}</Typography>
    </Box>
  );
}

export function OpeningTimes({ branchId, canPlan }: { branchId: string; canPlan: boolean }) {
  const [all, setAll] = useState(false);
  const [hoursOf, setHoursOf] = useState<string | null>(null);
  const q = useAccountQuery<OpeningReport>('attendance', `/attendance/opening-times${branchId ? `?branchId=${branchId}` : ''}`, true, ['opening-times', branchId]);
  if (q.error) return isOldServer(q.error) ? null : <ErrorAlert error={q.error} onRetry={() => void q.refetch()} />;
  const items = q.data?.items ?? [];
  if (!items.length && !hoursOf) return null;
  return (
    <Box sx={{ mb: 2 }}>
      <SectionCard title={t('Yazılı saatine uymayan şubeler')} subtitle={t('Son dört haftada çalışma saatinden geç açılan ya da erken kapanan şubeler.')}>
        <Box component="ul" sx={{ listStyle: 'none', p: 0, m: 0 }}>
          {(all ? items : items.slice(0, FIRST)).map((b) => (
            <Box component="li" key={b.branchId} sx={{ py: 1, borderBottom: 1, borderColor: 'divider', overflowWrap: 'anywhere' }}>
              <Typography variant="subtitle2" component="h3"><bdi>{b.branchName}</bdi></Typography>
              {b.issues.map((i) => <Issue key={i.side} i={i} currency={b.currency} />)}
              {b.targetHours && <Typography variant="body2">{t('Haftalık çalışma saati yazılmamış; ciro hedefindeki saate bakıldı ({bas} ile {bit} arası). Doğru değilse çalışma saatini yazın.', { bas: minuteToTime(b.targetHours.open), bit: minuteToTime(b.targetHours.close) })}</Typography>}
              {b.canEditHours && <Button onClick={() => setHoursOf(b.branchId)} aria-label={t('{sube}: çalışma saatlerini aç', { sube: b.branchName })} sx={{ ...touch, ml: -1 }}>{t('Çalışma saatlerini aç')}</Button>}
            </Box>
          ))}
        </Box>
        {items.length > FIRST && <Button onClick={() => setAll(!all)} aria-expanded={all} sx={{ ...touch, ml: -1 }}>{all ? t('Daha az göster') : t('Hepsini göster ({n})', { n: items.length })}</Button>}
        {canPlan && items.some((b) => b.issues.some((i) => i.uncovered > 0)) && <Button component={RouterLink} to="/panel/vardiya" sx={touch}>{t('Vardiya planını aç')}</Button>}
        <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>{t('İlk giriş ve son çıkış kaydına, kasanın açılıp kapanmasına ve fiş saatlerine bakılır. On dakikaya kadar fark, kaydı eksik olan gün ve çalışma saatinin değiştiği günden öncesi sayılmaz.')}</Typography>
      </SectionCard>
      {hoursOf && <WorkingHoursDialog branchId={hoursOf} onClose={() => { setHoursOf(null); void q.refetch(); }} />}
    </Box>
  );
}
