/**
 * Yıllık 270 saatlik yasal fazla mesai sınırı: kim aştı, kim yaklaştı, bu hızla
 * ne zaman dolar (docs/sozlesme/fazla-mesai-yil-siniri.md). Söylenecek kişi
 * yoksa ya da sunucu eskiyse hiç görünmez. Kendisi kayıt değiştirmez.
 */
import { Alert, Box, Button, Card, Link, Stack, Typography } from '@mui/material';
import { useId, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { ErrorAlert } from '../../components/common';
import { t } from '../../i18n';
import { isOldServer } from '../../lib/accountCollection';
import { fmtDate } from '../../lib/format';
import { can } from '../../lib/permissions';
import { minutesLabel } from '../../lib/phase41';
import { useAccountQuery } from '../../lib/queries';
import { useAccess } from '../../lib/session';

/** Açılmadan gösterilen kişi sayısı. */
const FIRST = 3;
const touch = { minHeight: 44 };

export interface YearPerson {
  membershipId: string;
  personName: string;
  minutes: number;
  level: 'OVER' | 'NEAR' | 'PACE';
  remainingMinutes: number;
  weeklyMinutes: number | null;
  reachesOn: string | null;
  crossedWeek: string | null;
  weeklyAllowance: number | null;
  missingClockOuts: number;
  otherPlaces: boolean;
}
export interface OvertimeYearList {
  year: number;
  currentYear: number;
  limitMinutes: number;
  people: number;
  rows: YearPerson[];
}

const useOvertimeYear = (year?: number, branchId?: string) => {
  const qs = new URLSearchParams({ ...(year ? { year: String(year) } : {}), ...(branchId ? { branchId } : {}) }).toString();
  return useAccountQuery<OvertimeYearList>('overtime', `/overtime/year${qs ? `?${qs}` : ''}`, true, ['year', qs]);
};

function Row({ p, past }: { p: YearPerson; past: boolean }) {
  const access = useAccess().data;
  return (
    <Box component="li" sx={{ py: 1, borderTop: 1, borderColor: 'divider' }}>
      <Stack direction="row" justifyContent="space-between" alignItems="center" useFlexGap flexWrap="wrap" sx={{ columnGap: 2 }}>
        {can(access, 'MEMBER_VIEW') ? (
          <Link component={RouterLink} to={`/panel/kisiler/${p.membershipId}`} sx={{ fontWeight: 600, display: 'inline-flex', alignItems: 'center', minHeight: 44, overflowWrap: 'anywhere' }}><bdi>{p.personName}</bdi></Link>
        ) : (
          <Typography sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}><bdi>{p.personName}</bdi></Typography>
        )}
        <Typography sx={{ fontWeight: 600, fontVariantNumeric: 'tabular-nums' }} color={p.level === 'OVER' ? 'error' : undefined}>{minutesLabel(p.minutes)}</Typography>
      </Stack>
      {p.level === 'OVER' ? (
        <Typography variant="body2" color="error">{t('Sınır aşıldı; {gun} haftasında doldu.', { gun: p.crossedWeek ? fmtDate(p.crossedWeek) : '–' })}</Typography>
      ) : (
        <Typography variant="body2">
          {p.remainingMinutes > 0 ? t('Sınıra {sure} kaldı.', { sure: minutesLabel(p.remainingMinutes) }) : t('Sınır doldu.')}
          {p.remainingMinutes > 0 && p.reachesOn ? ` ${t('Son haftalarda haftada ortalama {sure}; bu hızla {gun} günü dolar.', { sure: minutesLabel(p.weeklyMinutes ?? 0), gun: fmtDate(p.reachesOn) })}` : ''}
        </Typography>
      )}
      {!past && p.level !== 'OVER' && p.remainingMinutes > 0 && p.weeklyAllowance !== null && (
        <Typography variant="body2" color="text.secondary">{t('Yıl sonuna kadar haftada en çok {sure} yaparsa sınırı aşmaz.', { sure: minutesLabel(p.weeklyAllowance) })}</Typography>
      )}
      {p.otherPlaces && <Typography variant="body2" color="text.secondary">{t('Başka şubedeki çalışması da dahil.')}</Typography>}
      {p.missingClockOuts > 0 && <Typography variant="body2" color="text.secondary">{t('{n} günün çıkışı eksik; gerçek süre daha uzun olabilir.', { n: p.missingClockOuts })}</Typography>}
    </Box>
  );
}

export function OvertimeYear({ branchId }: { branchId?: string }) {
  const id = useId();
  const [past, setPast] = useState(false);
  const [all, setAll] = useState(false);
  const now = useOvertimeYear(undefined, branchId);
  const thisYear = now.data?.currentYear;
  const before = useAccountQuery<OvertimeYearList>('overtime', `/overtime/year?${new URLSearchParams({ year: String((thisYear ?? 1) - 1), ...(branchId ? { branchId } : {}) })}`, !!thisYear, ['year', thisYear ? thisYear - 1 : 0, branchId]);
  const q = past ? before : now;
  if (now.error) return isOldServer(now.error) ? null : <ErrorAlert error={now.error} onRetry={() => void now.refetch()} />;
  const hasPast = !!before.data?.rows?.length;
  if (!now.data?.rows || (!now.data.rows.length && !hasPast)) return null;
  const rows = q.data?.rows ?? [];
  const over = rows.filter((r) => r.level === 'OVER').length;
  const close = rows.length - over;
  return (
    <Card component="section" aria-labelledby={id} sx={{ p: 2, mb: 2 }}>
      <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ xs: 'flex-start', sm: 'center' }} sx={{ columnGap: 2 }}>
        <Box sx={{ minWidth: 0 }}>
          <Typography id={id} variant="subtitle1" component="h2">{t('Yıllık fazla mesai sınırı')} · <bdi>{past ? thisYear! - 1 : thisYear}</bdi></Typography>
          <Typography variant="body2" color="text.secondary">
            {[over > 0 && t('{n} kişi 270 saatlik yasal sınırı aştı.', { n: over }), close > 0 && t('{n} kişi sınıra yaklaşıyor.', { n: close }), rows.length === 0 && t('Sınırı aşan ya da yaklaşan yok.')].filter(Boolean).join(' ')}
          </Typography>
        </Box>
        {(hasPast || past) && <Button onClick={() => { setPast(!past); setAll(false); }} sx={{ ...touch, flexShrink: 0, ml: { xs: -1, sm: 0 } }}>{past ? t('Bu yılı göster') : t('Geçen yılı göster')}</Button>}
      </Stack>
      {rows.length > 0 && (
        <Box component="ul" sx={{ listStyle: 'none', p: 0, m: 0, mt: 1 }}>
          {(all ? rows : rows.slice(0, FIRST)).map((p) => <Row key={p.membershipId} p={p} past={past} />)}
        </Box>
      )}
      {rows.length > FIRST && <Button onClick={() => setAll(!all)} aria-expanded={all} sx={touch}>{all ? t('Daha az göster') : t('Hepsini göster ({n})', { n: rows.length })}</Button>}
      {rows.length > 0 && (
        <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
          {t('Haftada 45, günde 11 saati aşan süre sayılır; hafta tatili ve resmi tatil çalışması girmez. Yalnız buradaki kayıtlara bakılır. Sınırı aşan kişi haklı nedenle ayrılıp tazminat isteyebilir.')}
        </Typography>
      )}
    </Card>
  );
}

/** Onaylarken ya da eklerken: seçilen kişilerden o yılın sınırını aşan ya da yaklaşan. */
export function OvertimeYearNote({ membershipIds, days }: { membershipIds: string[]; days: string[] }) {
  const { data } = useOvertimeYear();
  const ids = new Set(membershipIds.filter((_, i) => days[i]?.startsWith(`${data?.year}-`)));
  const rows = (data?.rows ?? []).filter((r) => r.level !== 'PACE' && ids.has(r.membershipId));
  if (!rows.length) return null;
  return (
    <Alert severity="warning" sx={{ mb: 2 }}>
      {rows.map((r) => (
        <Typography key={r.membershipId} variant="body2">
          <bdi>{r.personName}</bdi>: {r.level === 'OVER' ? t('bu yıl {sure}; 270 saatlik yasal sınır aşıldı.', { sure: minutesLabel(r.minutes) }) : t('bu yıl {sure}; 270 saatlik yasal sınıra {kalan} kaldı.', { sure: minutesLabel(r.minutes), kalan: minutesLabel(r.remainingMinutes) })}
        </Typography>
      ))}
    </Alert>
  );
}
