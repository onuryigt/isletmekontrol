/**
 * Yeni başlayanlar: deneme süresi bitmek ya da birinci yılı dolmak üzere olanlar
 * ve bugüne kadarki kayıtları (docs/sozlesme/yeni-baslayanlar.md). Söylenecek
 * kişi yoksa ya da sunucu eskiyse görünmez. Kararı kişi verir; burası puan vermez.
 */
import { Alert, Box, Button, Card, Link, Stack, Typography } from '@mui/material';
import { useId, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { ErrorAlert } from '../../../components/common';
import { t } from '../../../i18n';
import { isOldServer } from '../../../lib/accountCollection';
import { fmtDate } from '../../../lib/format';
import { useAccountQuery } from '../../../lib/queries';

/** Açılmadan gösterilen kişi sayısı. */
const FIRST = 2;
const touch = { minHeight: 44 };

export interface StarterRow {
  membershipId: string;
  personName: string;
  roleName: string;
  branchNames: string[];
  hiredOn: string;
  kind: 'PROBATION' | 'YEAR';
  /** Deneme süresinin son günü ya da yılın dolduğu gün. */
  day: string;
  daysLeft: number;
  attendance: { shifts: number; late: number; absent: number } | null;
  tasks: { due: number; onTime: number } | null;
  warnings: number;
  commendations: number;
  rehired: boolean;
  canDepart: boolean;
}
export interface StarterList {
  today: string;
  rows: StarterRow[];
  noDate: { membershipId: string; personName: string }[];
}

function factsText(r: StarterRow): string {
  const a = r.attendance;
  return [
    a && (a.shifts === 0
      ? t('Yazılmış vardiyası yok.')
      : a.late + a.absent === 0
        ? t('{n} vardiyanın hepsine vaktinde geldi.', { n: a.shifts })
        : t('{n} vardiyadan {gec} tanesine geç geldi, {yok} tanesine gelmedi.', { n: a.shifts, gec: a.late, yok: a.absent })),
    !!r.tasks?.due && t('{n} görevin {m} tanesini zamanında bitirdi.', { n: r.tasks.due, m: r.tasks.onTime }),
    r.warnings > 0 && t('{n} uyarısı var.', { n: r.warnings }),
    r.commendations > 0 && t('{n} teşekkürü var.', { n: r.commendations }),
  ]
    .filter(Boolean)
    .join(' ');
}

function Person({ r }: { r: StarterRow }) {
  const trial = r.kind === 'PROBATION';
  const urgent = trial && r.daysLeft <= 3;
  return (
    <Box component="li" sx={{ py: 1, borderTop: 1, borderColor: 'divider' }}>
      <Stack direction="row" justifyContent="space-between" alignItems="center" useFlexGap flexWrap="wrap" sx={{ columnGap: 2 }}>
        <Link component={RouterLink} to={`/panel/kisiler/${r.membershipId}`} sx={{ fontWeight: 600, display: 'inline-flex', alignItems: 'center', overflowWrap: 'anywhere', ...touch }}><bdi>{r.personName}</bdi></Link>
        <Typography sx={{ fontWeight: 600 }} color={urgent ? 'error' : undefined}>{r.daysLeft === 0 ? t('Bugün') : t('{n} gün kaldı', { n: r.daysLeft })}</Typography>
      </Stack>
      <Typography variant="body2">
        {trial ? t('İki aylık deneme süresinin son günü {tarih}.', { tarih: fmtDate(r.day) }) : r.rehired
            ? t('Son işe girişinin üstünden {tarih} günü bir yıl geçiyor. Daha önce de burada çalıştığı için yıllık izin ve kıdem hakkı daha önce doğmuş olabilir; muhasebecinize sorun.', { tarih: fmtDate(r.day) })
            : t('{tarih} günü bir yılı doluyor; yıllık izin ve kıdem tazminatı hakkı doğar.', { tarih: fmtDate(r.day) })}
        {' '}{factsText(r)}
      </Typography>
      {trial && r.rehired && <Typography variant="body2" color="text.secondary">{t('Daha önce de burada çalışmış; yeni deneme süresi geçerli olmayabilir, muhasebecinize sorun.')}</Typography>}
      {trial && r.canDepart && (
        <Button component={RouterLink} to={`/panel/kisiler/${r.membershipId}?sekme=hesap`} aria-label={t('{ad} devam etmeyecekse ayrılışını kaydet', { ad: r.personName })} sx={{ ...touch, ml: -2 }}>{t('Devam etmeyecekse ayrılışını kaydet')}</Button>
      )}
    </Box>
  );
}

export function StarterDecisions({ branchId }: { branchId?: string }) {
  const id = useId();
  const [all, setAll] = useState(false);
  const q = useAccountQuery<StarterList>('personnel-people', `/personnel/starters${branchId ? `?branchId=${branchId}` : ''}`, true, ['starters', branchId]);
  if (q.error) return isOldServer(q.error) ? null : <ErrorAlert error={q.error} onRetry={() => void q.refetch()} />;
  const rows = q.data?.rows ?? [];
  const noDate = q.data?.noDate ?? [];
  if (!rows.length && !noDate.length) return null;
  return (
    <Card component="section" aria-labelledby={id} sx={{ p: 2, mb: 2 }}>
      <Typography id={id} variant="subtitle1" component="h2">{t('Yeni başlayanlar')}</Typography>
      {rows.length > 0 && (
        <Box component="ul" sx={{ listStyle: 'none', p: 0, m: 0, mt: 1 }}>
          {(all ? rows : rows.slice(0, FIRST)).map((r) => <Person key={r.membershipId} r={r} />)}
        </Box>
      )}
      {rows.length > FIRST && <Button onClick={() => setAll(!all)} aria-expanded={all} sx={touch}>{all ? t('Daha az göster') : t('Hepsini göster ({n})', { n: rows.length })}</Button>}
      {rows.some((r) => r.kind === 'PROBATION') && (
        <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>{t('Deneme süresi yalnız sözleşmede yazıyorsa vardır ve kanuna göre en çok iki aydır. Bu sürede iki taraf da ihbar süresi beklemeden ayrılabilir; sonrasında ihbar süresi işler.')}</Typography>
      )}
      {noDate.length > 0 && (
        <Alert severity="info" sx={{ mt: 1 }}>
          <Typography variant="body2">{t('{n} yeni kişinin işe giriş tarihi boş; deneme süresi ve izin hakkı hesaplanamıyor.', { n: noDate.length })}</Typography>
          <Stack direction="row" useFlexGap flexWrap="wrap" sx={{ columnGap: 2 }}>
            {(all ? noDate : noDate.slice(0, FIRST)).map((p) => (
              <Link key={p.membershipId} component={RouterLink} to={`/panel/kisiler/${p.membershipId}?sekme=hesap`} sx={{ display: 'inline-flex', alignItems: 'center', ...touch }}><bdi>{p.personName}</bdi></Link>
            ))}
            {noDate.length > FIRST && rows.length <= FIRST && <Button onClick={() => setAll(!all)} aria-expanded={all} sx={touch}>{all ? t('Daha az göster') : t('{n} kişi daha', { n: noDate.length - FIRST })}</Button>}
          </Stack>
        </Alert>
      )}
    </Card>
  );
}
