/**
 * İşten ayrılanlar: son bir yılda kaç kişi, ekibin yüzde kaçı, neden ve ne
 * kadar çalışıp ayrıldı, şubelere göre (docs/sozlesme/isten-ayrilma.md).
 * Ayrılan yoksa ya da sunucu eskiyse görünmez.
 */
import { Box, Button, Card, Stack, Typography } from '@mui/material';
import { useId, useState, type ReactNode } from 'react';

import type { DepartureReason } from '../../../api/types';
import { ErrorAlert } from '../../../components/common';
import { t } from '../../../i18n';
import { isOldServer } from '../../../lib/accountCollection';
import { fmtNumber, fmtPct } from '../../../lib/format';
import { DEPARTURE_REASON_LABEL } from '../../../lib/personnel';
import { useAccountQuery } from '../../../lib/queries';

const FIRST = 4;

export interface TurnoverData {
  from: string;
  to: string;
  months: number;
  left: number;
  hired: number;
  average: number;
  /** Ekip küçükse ya da kayıt kısaysa null. */
  rate: number | null;
  reasons: { reason: DepartureReason; count: number }[];
  stay: { early: number; firstYear: number; longer: number; unknown: number };
  previous: { left: number; rate: number | null } | null;
  branches: { branchId: string; branchName: string; left: number; average: number; rate: number | null; early: number }[];
}

function Group({ title, footer, children }: { title: string; footer?: ReactNode; children: ReactNode }) {
  const id = useId();
  return (
    <Box sx={{ flex: '1 1 220px', minWidth: 0 }}>
      <Typography id={id} variant="body2" color="text.secondary">{title}</Typography>
      <Box component="ul" aria-labelledby={id} sx={{ listStyle: 'none', p: 0, m: 0 }}>{children}</Box>
      {footer}
    </Box>
  );
}

function Line({ name, value, note }: { name: ReactNode; value: string; note?: string }) {
  return (
    <Box component="li" sx={{ py: 0.75, borderTop: 1, borderColor: 'divider' }}>
      <Stack direction="row" justifyContent="space-between" spacing={2}>
        <Typography variant="body2" sx={{ overflowWrap: 'anywhere', minWidth: 0 }}>{name}</Typography>
        <Typography variant="body2" sx={{ fontWeight: 600, flexShrink: 0 }}>{value}</Typography>
      </Stack>
      {note && <Typography variant="body2" color="text.secondary">{note}</Typography>}
    </Box>
  );
}

export function Turnover({ branchId }: { branchId?: string }) {
  const id = useId();
  const [all, setAll] = useState(false);
  const q = useAccountQuery<TurnoverData>('personnel-people', `/personnel/turnover${branchId ? `?branchId=${branchId}` : ''}`, true, ['turnover', branchId]);
  if (q.error) return isOldServer(q.error) ? null : <ErrorAlert error={q.error} onRetry={() => void q.refetch()} />;
  const d = q.data;
  if (!d?.left) return null;
  const people = (n: number) => t('{n} kişi', { n });
  const known = d.left - d.stay.unknown;
  return (
    <Card component="section" aria-labelledby={id} sx={{ p: 2, mb: 2 }}>
      <Typography id={id} variant="subtitle1" component="h2">{t('Neden ve ne zaman ayrılıyorlar')}</Typography>
      <Typography sx={{ mt: 0.5 }}>
        {d.months === 12 ? t('Son 12 ayda {n} kişi ayrıldı.', { n: d.left }) : t('Kayıtların başladığı son {ay} ayda {n} kişi ayrıldı.', { ay: d.months, n: d.left })}{' '}
        {d.rate !== null && t('Ortalama {ekip} kişilik ekibe göre oran {oran}.', { ekip: fmtNumber(d.average, 1), oran: fmtPct(d.rate) })}
      </Typography>
      <Typography variant="body2" color="text.secondary">
        {d.previous && (d.previous.rate !== null && d.rate !== null ? t('Önceki yıl {n} kişi, oran {oran}.', { n: d.previous.left, oran: fmtPct(d.previous.rate) }) : t('Önceki yıl {n} kişi.', { n: d.previous.left }))}{' '}
        {t('Aynı sürede {n} kişi işe başladı.', { n: d.hired })}
      </Typography>
      {d.stay.early >= 3 && d.stay.early * 2 >= known && (
        <Typography variant="body2" sx={{ mt: 1, fontWeight: 600 }}>{t('Ayrılanların en az yarısı ilk üç ayında gitmiş. İşe alırken anlatılan işe ve ilk haftalardaki eğitime bakın.')}</Typography>
      )}
      <Stack direction="row" useFlexGap flexWrap="wrap" sx={{ gap: 3, mt: 2 }}>
        <Group title={t('Ayrılış nedeni')}>
          {d.reasons.map((r) => <Line key={r.reason} name={t(DEPARTURE_REASON_LABEL[r.reason] ?? DEPARTURE_REASON_LABEL.OTHER)} value={people(r.count)} />)}
        </Group>
        <Group title={t('Ne kadar çalışıp ayrıldılar')}>
          {d.stay.early > 0 && <Line name={t('İlk üç ayında')} value={people(d.stay.early)} />}
          {d.stay.firstYear > 0 && <Line name={t('Üç ay ile bir yıl arası')} value={people(d.stay.firstYear)} />}
          {d.stay.longer > 0 && <Line name={t('Bir yıldan uzun')} value={people(d.stay.longer)} />}
          {d.stay.unknown > 0 && <Line name={t('İşe giriş tarihi boş')} value={people(d.stay.unknown)} />}
        </Group>
        {d.branches.length > 1 && (
          <Group
            title={t('Şubelere göre')}
            footer={d.branches.length > FIRST && <Button onClick={() => setAll(!all)} aria-expanded={all} sx={{ minHeight: 44, ml: -2 }}>{all ? t('Daha az göster') : t('Hepsini göster ({n})', { n: d.branches.length })}</Button>}
          >
            {(all ? d.branches : d.branches.slice(0, FIRST)).map((b) => (
              <Line key={b.branchId} name={<bdi>{b.branchName}</bdi>} value={b.rate === null ? people(b.left) : `${people(b.left)} · ${fmtPct(b.rate)}`} note={b.early > 0 ? t('{n} kişi ilk üç ayında', { n: b.early }) : undefined} />
            ))}
          </Group>
        )}
      </Stack>
    </Card>
  );
}
