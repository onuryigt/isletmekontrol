/**
 * Genel bakış: satış eğilimi. Son 7 gün, son 30 gün ya da bu ay; önceki eşit
 * dönemle fark, günlere göre ciro, en çok satan ürünler ve ödeme dağılımı.
 * Ayrıntı ve dışa aktarma Satışlar sayfasında; buradaki yalnızca özet.
 */
import { Box, Button, Grid, Stack, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import type { SalesSummary } from '../../api/types';
import { BarChart } from '../../components/charts/BarChart';
import { ErrorAlert, Loading } from '../../components/common';
import { SectionCard } from '../../components/ui';
import { useDs } from '../../design/ds';
import { fmtChange, fmtDay, fmtMoneyWhole, fmtNumber } from '../../lib/format';
import { useSession } from '../../lib/session';
import { dateFormat, t as translate, tx } from '../../i18n';
import { RevenueWhyButton } from './RevenueWhyButton';

export type PeriodKey = '7' | '30' | 'month';

const PERIOD_LABEL: Record<PeriodKey, string> = { '7': tx('Son 7 gün'), '30': tx('Son 30 gün'), month: tx('Bu ay') };

/** Seçilen güne göre dönem: o gün dahil geriye doğru. "YYYY-AA-GG" ile çalışır, saat dilimine bakmaz. */
export function periodRange(end: string, key: PeriodKey): { from: string; to: string } {
  const [y, m, d] = end.split('-').map(Number);
  const back = (n: number) => {
    const t = new Date(Date.UTC(y, m - 1, d - n));
    return t.toISOString().slice(0, 10);
  };
  if (key === 'month') return { from: `${end.slice(0, 8)}01`, to: end };
  return { from: back(Number(key) - 1), to: end };
}


export function PeriodSales({ day, branchId }: { day: string; branchId: string }) {
  const ds = useDs();
  const { api, accountId } = useSession();
  const [key, setKey] = useState<PeriodKey>('7');
  const { from, to } = periodRange(day, key);
  const p = new URLSearchParams({ from, to, compare: 'previous', top: '5' });
  if (branchId) p.set('branchId', branchId);
  const path = `/sales/summary?${p}`;
  const q = useQuery({ queryKey: ['sales-summary', accountId, path], queryFn: () => api.get<SalesSummary>(path), enabled: !!accountId });
  const s = q.isError ? undefined : q.data;
  const change = s?.compare?.change.net ?? null;
  const productTotal = s ? s.products.reduce((a, x) => a + x.revenue, 0) : 0;
  const top = s?.products.slice(0, 5) ?? [];
  const topMax = Math.max(1, ...top.map((x) => x.revenue));
  const payments = (s?.payments ?? []).filter((x) => x.amount > 0);
  const best = s?.days.length ? s.days.reduce((a, b) => (b.net > a.net ? b : a)) : null;

  return (
    <SectionCard
      title={translate('Satış eğilimi')}
      subtitle={key === 'month' ? translate('Ayın başından {gun} gününe kadar', { gun: fmtDay(to + 'T12:00:00') }) : `${fmtDay(from + 'T12:00:00')} – ${fmtDay(to + 'T12:00:00')}`}
      action={
        <Stack direction="row" spacing={1} alignItems="center">
          <ToggleButtonGroup size="small" exclusive value={key} onChange={(_, v) => v && setKey(v)} aria-label={translate('Dönem')}>
            {(Object.keys(PERIOD_LABEL) as PeriodKey[]).map((k) => (
              <ToggleButton key={k} value={k} sx={{ px: 1.25, py: 0.25, fontSize: 12.5 }}>
                {translate(PERIOD_LABEL[k])}
              </ToggleButton>
            ))}
          </ToggleButtonGroup>
          <Button component={RouterLink} to="/panel/satislar" size="small" sx={{ display: { xs: 'none', md: 'inline-flex' } }}>
            {translate('Satış raporu')}
          </Button>
        </Stack>
      }
    >
      <ErrorAlert error={q.error} />
      {q.isPending && <Loading label={translate('Satış eğilimi yükleniyor')} />}
      {s && (
        <Grid container spacing={3}>
          <Grid size={{ xs: 12, md: 7 }}>
            <Stack direction="row" spacing={{ xs: 2.5, sm: 4 }} sx={{ mb: 2, flexWrap: 'wrap', rowGap: 1.5 }}>
              <Box>
                <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>{translate('Net ciro')}</Typography>
                <Stack direction="row" spacing={1} alignItems="baseline">
                  <Typography sx={(t) => ({ fontFamily: t.typography.h1.fontFamily, fontSize: 26, fontWeight: 600, letterSpacing: '-0.02em' })}>
                    {fmtMoneyWhole(s.totals.net, s.currency)}
                  </Typography>
                  {change !== null && (
                    <Typography component="span" sx={{ fontSize: 12.5, fontWeight: 600, color: change >= 0 ? ds.good : ds.crit }}>
                      {fmtChange(change)}
                    </Typography>
                  )}
                  {!!change && <RevenueWhyButton scope={{ from, to, branchId: branchId || undefined }} compare="previous" />}
                </Stack>
                <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>
                  {s.compare ? translate('önceki dönem {tutar}', { tutar: fmtMoneyWhole(s.compare.totals.net, s.currency) }) : translate('Para birimleri farklı olduğu için dönemler karşılaştırılmadı.')}
                </Typography>
              </Box>
              <Box>
                <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>{translate('Fiş')}</Typography>
                <Typography sx={{ fontSize: 18, fontWeight: 600, mt: 0.5 }}>{fmtNumber(s.totals.receipts, 3)}</Typography>
              </Box>
              <Box>
                <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>{translate('Ortalama sepet')}</Typography>
                <Typography sx={{ fontSize: 18, fontWeight: 600, mt: 0.5 }}>{fmtMoneyWhole(s.totals.avgBasket, s.currency)}</Typography>
              </Box>
              {s.totals.discount > 0 && (
                <Box>
                  <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>{translate('İndirim')}</Typography>
                  <Typography sx={{ fontSize: 18, fontWeight: 600, mt: 0.5 }}>{fmtMoneyWhole(s.totals.discount, s.currency)}</Typography>
                </Box>
              )}
            </Stack>
            {s.days.length > 0 ? (
              <BarChart
                title={translate('Günlere göre net ciro')}
                axis={(v) => fmtMoneyWhole(v, s.currency)}
                points={s.days.map((d) => {
                  const at = d.day + 'T12:00:00';
                  return { key: d.day, label: dateFormat({ day: 'numeric' }).format(new Date(at)), value: d.net, title: fmtDay(at), detail: translate('{tutar} · {n} fiş', { tutar: fmtMoneyWhole(d.net, s.currency), n: d.receipts }) };
                })}
              />
            ) : (
              <Typography variant="body2" color="text.secondary">
                {translate('Bu dönemde satış yok.')}
              </Typography>
            )}
            {best && best.net > 0 && (
              <Typography sx={{ fontSize: 12, color: 'text.secondary', mt: 1 }}>
                {translate('En iyi gün {gun}, {tutar}.', { gun: fmtDay(best.day + 'T12:00:00'), tutar: fmtMoneyWhole(best.net, s.currency) })}
                {s.totals.returnCount > 0 && ' ' + translate('{n} iade, {tutar}.', { n: s.totals.returnCount, tutar: fmtMoneyWhole(s.totals.returns, s.currency) })}
                {s.totals.cancelledCount > 0 && ' ' + translate('{n} iptal fiş ({tutar}) ciroya katılmadı.', { n: s.totals.cancelledCount, tutar: fmtMoneyWhole(s.totals.cancelledTotal, s.currency) })}
              </Typography>
            )}
          </Grid>
          <Grid size={{ xs: 12, md: 5 }}>
            {top.length > 0 && (
              <Box component="section" aria-label={translate('En çok satanlar')}>
                <Typography component="h3" sx={{ fontSize: 13, fontWeight: 600, mb: 1 }}>
                  {translate('En çok satanlar')}
                </Typography>
                <Box component="ol" sx={{ listStyle: 'none', m: 0, p: 0 }}>
                  {top.map((x, i) => (
                    <Box component="li" key={`${x.code ?? ''}:${x.name}`} sx={{ py: 0.6 }}>
                      <Stack direction="row" justifyContent="space-between" spacing={1} sx={{ fontSize: 13 }}>
                        <Box sx={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          <Box component="span" sx={{ color: 'text.secondary', mr: 1, fontVariantNumeric: 'tabular-nums' }}>
                            {i + 1}
                          </Box>
                          {x.name}
                        </Box>
                        <Box sx={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                          {fmtMoneyWhole(x.revenue, s.currency)}
                          <Box component="span" sx={{ color: 'text.secondary', ml: 0.75, fontSize: 12 }}>
                            {translate('{n} adet', { n: fmtNumber(x.quantity, 1) })}
                          </Box>
                        </Box>
                      </Stack>
                      <Box sx={{ mt: 0.5, height: 4, borderRadius: '4px', bgcolor: ds.accentSoft }}>
                        <Box sx={{ height: 4, borderRadius: '4px', width: `${(x.revenue / topMax) * 100}%`, bgcolor: ds.series1 }} />
                      </Box>
                    </Box>
                  ))}
                </Box>
                {productTotal > 0 && s.totals.gross > 0 && (
                  <Typography sx={{ fontSize: 12, color: 'text.secondary', mt: 0.75 }}>
                    {translate('İlk {n} ürün satışların %{oran}\'i.', { n: top.length, oran: Math.min(100, Math.round((top.reduce((a, x) => a + x.revenue, 0) / s.totals.gross) * 100)) })}
                  </Typography>
                )}
              </Box>
            )}
            {payments.length > 0 && (
              <Box component="section" aria-label={translate('Ödeme dağılımı')} sx={{ mt: top.length ? 2.5 : 0 }}>
                <Typography component="h3" sx={{ fontSize: 13, fontWeight: 600, mb: 1 }}>
                  {translate('Ödeme dağılımı')}
                </Typography>
                <Stack direction="row" sx={{ height: 10, borderRadius: '4px', overflow: 'hidden', gap: '2px' }} aria-hidden>
                  {payments.map((x, i) => (
                    <Box key={x.method} sx={{ flex: x.share, bgcolor: i === 0 ? ds.series1 : i === 1 ? ds.series0 : ds.line2 }} />
                  ))}
                </Stack>
                <Stack spacing={0.4} sx={{ mt: 1 }}>
                  {payments.map((x, i) => (
                    <Stack key={x.method} direction="row" justifyContent="space-between" sx={{ fontSize: 13 }}>
                      <Stack direction="row" spacing={1} alignItems="center">
                        <Box aria-hidden sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: i === 0 ? ds.series1 : i === 1 ? ds.series0 : ds.line2 }} />
                        <span>{x.label}</span>
                      </Stack>
                      <Box sx={{ fontVariantNumeric: 'tabular-nums' }}>
                        {fmtMoneyWhole(x.amount, s.currency)}
                        <Box component="span" sx={{ color: 'text.secondary', ml: 0.75, fontSize: 12 }}>
                          %{Math.round(x.share)}
                        </Box>
                      </Box>
                    </Stack>
                  ))}
                </Stack>
              </Box>
            )}
          </Grid>
        </Grid>
      )}
    </SectionCard>
  );
}
