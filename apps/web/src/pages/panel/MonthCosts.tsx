/**
 * Ana sayfada bu ayın masrafı: ne kadarı çıktı, günde ne kadar ciro gerekiyor
 * (docs/sozlesme/basabas-ciro.md). Hesap ağırdır ve gün içinde az oynar; yarım
 * saatte birden sık istenmez. Hesaplanamıyorsa ana sayfada yer tutmaz.
 */
import { Box, Card, Link, Stack, Typography } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { Link as RouterLink } from 'react-router-dom';

import { Meter } from '../../components/ui';
import { useDs } from '../../design/ds';
import { t as translate, tx } from '../../i18n';
import type { BreakEvenReport } from '../../lib/finance';
import { fmtDate, fmtMoneyWhole, fmtPct } from '../../lib/format';
import { can } from '../../lib/permissions';
import { useAccess, useSession } from '../../lib/session';

const HALF_HOUR = 30 * 60_000;

export function MonthCosts({ branchId }: { branchId: string }) {
  const { api, accountId } = useSession();
  const { data: access } = useAccess();
  const ds = useDs();
  const path = `/finance/reports/break-even${branchId ? `?branchId=${branchId}` : ''}`;
  const { data: d } = useQuery({
    queryKey: ['finance-reports', accountId, path],
    queryFn: () => api.get<BreakEvenReport>(path),
    enabled: !!accountId && can(access, 'FINANCE_VIEW'),
    staleTime: HALF_HOUR, refetchInterval: HALF_HOUR,
  });
  const r = d?.result;
  if (!d || !r) return null;
  const money = (n: number) => fmtMoneyWhole(n, d.currency);
  const done = Math.max(0, Math.round((d.revenue / r.breakEven) * 100));
  return (
    <Card component="section" aria-label={translate('Bu ayın masrafı')} sx={{ p: 2, mt: 2 }}>
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={{ xs: 1, md: 3 }} alignItems={{ md: 'center' }}>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography component="h2" sx={{ fontSize: 14, fontWeight: 500, color: 'text.secondary', m: 0 }}>{translate('Bu ayın masrafı')}</Typography>
          <Typography sx={{ fontWeight: 600, color: r.day ? undefined : ds.crit }}>
            {r.reached ? translate('{gun} günü çıktı', { gun: fmtDate(r.day!) }) : r.day ? translate('Bu gidişle {gun} günü çıkar', { gun: fmtDate(r.day) }) : translate('Bu gidişle bu ay çıkmıyor')}
          </Typography>
          {!r.reached && <Typography variant="body2" color="text.secondary">{translate('Günde {gereken} ciro gerekiyor, son dört haftanın ortalaması {ortalama}', { gereken: money(r.perDay), ortalama: money(r.pace) })}</Typography>}
          {d.staffStatus !== 'OK' && <Typography variant="body2" color="text.secondary">{translate(d.staffStatus === 'NONE' ? tx('Personel maliyeti girilmemiş; çalışanınız varsa gerçekte daha çok ciro gerekir.') : tx('Personel maliyeti eksik; gerçekte daha çok ciro gerekebilir.'))}</Typography>}
        </Box>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Meter value={d.revenue} max={r.breakEven} label={translate('Masrafın çıkan kısmı')} />
          <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={1}>
            <Typography variant="body2" sx={{ fontVariantNumeric: 'tabular-nums' }}>{money(d.revenue)} / {money(r.breakEven)} · <b>{fmtPct(done, 0)}</b></Typography>
            <Link component={RouterLink} to="/panel/finans/raporlar?sekme=kar" sx={{ display: 'inline-flex', alignItems: 'center', minHeight: 44, flexShrink: 0 }}>{translate('Ayrıntı')}</Link>
          </Stack>
        </Box>
      </Stack>
    </Card>
  );
}
