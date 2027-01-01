/**
 * Stok genel bakış: stok değeri, kritik seviyedeki ürünler, bu haftanın
 * zayisi, bu ayın girişleri ve son hareketler. Her kutu ilgili ekrana gider.
 */
import { Alert, Box, Button, Grid, Link, Stack, Typography } from '@mui/material';
import { Link as RouterLink } from 'react-router-dom';

import { EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { Meter, SectionCard, StatTile, StatusBadge } from '../../../components/ui';
import { fmtDate, fmtDateTime, fmtMoney } from '../../../lib/format';
import { fmtQty, productPath, STOCK_PATHS, stockQs, useStockOverview } from '../../../lib/stock';
import { useLots } from '../../../lib/stock-lots';
import { coverageState, EmptyCriticalInline, missingNote } from './criticalCoverage';
import { BranchSelect, Filters, numCell, useStockScope } from './common';
import { outlookText } from './outlook';
import { StockToday } from './StockToday';
import { signedQty } from './MovementsPage';
import { t, withSign } from '../../../i18n';

export function StockOverviewPage() {
  const scope = useStockScope();
  const overview = useStockOverview({ branchId: scope.branchId });
  // Son kullanma uyarısı: yalnız parti takibi kullanan işletmelerde görünür; okunamazsa sessizce gizlenir.
  const lots = useLots({ branchId: scope.branchId || undefined, state: 'SOON' });
  const expiry = lots.data?.summary;
  const data = overview.data;
  // Seviyesi eksik ürün varken "hepsi yeterli" denmez.
  const allEnough = !!data && ['full', 'unknown'].includes(coverageState(data));
  const branchQs = stockQs({ sube: scope.branchId });
  const wasteTrend = data ? data.wasteWeek.cost - data.wasteWeek.previousCost : 0;
  const maxBranchValue = Math.max(1, ...(data?.branches ?? []).map((b) => b.stockValue));
  const maxReasonCost = Math.max(1, ...(data?.wasteWeek.byReason ?? []).map((r) => r.cost));

  return (
    <>
      <PageHeader
        title={t('Stok')}
        subtitle={t('Depolardaki ürünlerin değeri, kritik seviyedekiler, zayi ve son hareketler.')}
        action={
          data && (data.can.entry || data.can.waste) ? (
            <Stack data-tour="stok-genel-islemler" direction="row" spacing={1}>
              {data.can.waste && (
                <Button variant="outlined" component={RouterLink} to={STOCK_PATHS.wastes}>
                  {t('Zayi kaydet')}
                </Button>
              )}
              {data.can.entry && (
                <Button variant="contained" component={RouterLink} to={STOCK_PATHS.entries}>
                  {t('Stok girişi yap')}
                </Button>
              )}
            </Stack>
          ) : undefined
        }
      />
      <Filters>
        <BranchSelect branches={scope.branches} value={scope.branchId} onChange={scope.setBranchId} allLabel={t('Bütün şubeler')} />
      </Filters>
      {(overview.isPending || scope.list.isPending) && <Loading />}
      <ErrorAlert error={overview.error ?? scope.list.error} />
      <StockToday branchId={scope.branchId} />

      {data && data.productCount === 0 && (
        <EmptyState
          title={t('Stok takibine başlayın')}
          text={t('Üç adım: ürün kartlarını ekleyin (ya da Excel\'den içe aktarın), açılış miktarlarını yükleyin, alımlarınızı stok girişi olarak kaydedin.')}
          action={
            data.can.manage && (
              <Button variant="contained" component={RouterLink} to={STOCK_PATHS.products}>
                {t('Ürün kartlarına git')}
              </Button>
            )
          }
        />
      )}

      {data && data.productCount > 0 && expiry && (expiry.expired > 0 || expiry.soon > 0 || expiry.recalled > 0) && (
        <Alert
          severity={expiry.expired > 0 || expiry.recalled > 0 ? 'warning' : 'info'}
          sx={{ mb: 2 }}
          action={
            <Button size="small" color="inherit" component={RouterLink} to={`${STOCK_PATHS.lots}${stockQs({ sube: scope.branchId, durum: expiry.expired > 0 ? 'EXPIRED' : 'SOON' })}`}>
              {t('Partileri gör')}
            </Button>
          }
        >
          {[
            expiry.expired > 0 ? t('{expired} partinin son kullanma tarihi geçti ({tutar})', { expired: expiry.expired, tutar: fmtMoney(expiry.expiredValue) }) : null,
            expiry.soon > 0 ? t('{soon} parti {soonDays} gün içinde bitecek ({tutar})', { soon: expiry.soon, soonDays: lots.data!.soonDays, tutar: fmtMoney(expiry.soonValue) }) : null,
            expiry.recalled > 0 ? t('{recalled} parti geri çağrıldı', { recalled: expiry.recalled }) : null,
          ]
            .filter(Boolean)
            .join(' · ')}
          .
        </Alert>
      )}

      {data && data.productCount > 0 && (
        <>
          <Grid data-tour="stok-genel-ozet" container spacing={2} sx={{ mb: 2 }}>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label={t('Stok değeri')} value={fmtMoney(data.stockValue)} note={data.unpricedCount > 0 ? t('{unpricedCount} ürünün alış fiyatı yok', { unpricedCount: data.unpricedCount }) : t('Son alış fiyatıyla')} />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label={t('Kritik seviyede')} value={data.criticalCount} trend={data.criticalCount > 0 ? 'bad' : allEnough ? 'good' : 'neutral'} change={data.criticalCount > 0 ? t('Sipariş gerekli') : allEnough ? t('Hepsi yeterli') : undefined} note={missingNote(data)} />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile
                label={t('Bu hafta zayi')}
                value={fmtMoney(data.wasteWeek.cost)}
                note={t('{count} kayıt · geçen hafta {tutar}', { count: data.wasteWeek.count, tutar: fmtMoney(data.wasteWeek.previousCost) })}
                trend={wasteTrend > 0 ? 'bad' : wasteTrend < 0 ? 'good' : 'neutral'}
                change={wasteTrend === 0 ? undefined : withSign(wasteTrend > 0 ? '+' : '−', fmtMoney(Math.abs(wasteTrend)))}
              />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label={t('Bu ay giriş')} value={fmtMoney(data.entryMonth.total)} note={t('{count} giriş · {productCount} ürün, {warehouseCount} depo', { count: data.entryMonth.count, productCount: data.productCount, warehouseCount: data.warehouseCount })} />
            </Grid>
          </Grid>

          <Grid container spacing={2}>
            <Grid data-tour="stok-genel-kritik" size={{ xs: 12, md: 6 }}>
              <SectionCard
                title={t('Kritik seviyedeki ürünler')}
                action={
                  <Link component={RouterLink} to={`${STOCK_PATHS.levels}${stockQs({ sube: scope.branchId, kritik: 1 })}`} underline="hover" variant="body2">
                    {t('Tümünü gör')}
                  </Link>
                }
              >
                {data.critical.length === 0 ? (
                  <EmptyCriticalInline coverage={data} />
                ) : (
                  <Stack spacing={1.25}>
                    {data.critical.map((c) => (
                      <div key={`${c.productId}-${c.branchId}`}>
                        <Stack direction="row" justifyContent="space-between" spacing={2} alignItems="baseline">
                          <Link component={RouterLink} to={productPath(c.productId)} underline="hover" color="inherit" variant="body2">
                            {c.name}
                            {scope.branches.length > 1 && !scope.branchId ? ` · ${c.branchName}` : ''}
                          </Link>
                          <Typography variant="body2" sx={{ ...numCell, color: c.quantity <= 0 ? 'error.main' : undefined }}>
                            {fmtQty(c.quantity)} / {fmtQty(c.criticalLevel)} {c.unit}
                          </Typography>
                        </Stack>
                        <Meter value={Math.max(0, c.quantity)} max={c.criticalLevel || 1} label={t('{name}: kritik seviye {miktar} {unit}, eldeki {fmtQty2} {unit2}', { name: c.name, miktar: fmtQty(c.criticalLevel), unit: c.unit, fmtQty2: fmtQty(c.quantity), unit2: c.unit })} height={6} />
                        {c.outlook && <Typography variant="caption" component="p" color="text.secondary" sx={{ mt: 0.5 }}>{outlookText(c.outlook, c.unit)}</Typography>}
                      </div>
                    ))}
                    {data.criticalCount > data.critical.length && (
                      <Typography variant="caption" color="text.secondary">
                        {t('{n} ürün daha var.', { n: data.criticalCount - data.critical.length })}
                      </Typography>
                    )}
                  </Stack>
                )}
              </SectionCard>
            </Grid>

            <Grid size={{ xs: 12, md: 6 }}>
              <SectionCard
                title={t('Haftanın zayisi: nedene göre')}
                subtitle={`${fmtDate(data.wasteWeek.from)} – ${fmtDate(data.wasteWeek.to)}`}
                action={
                  <Link component={RouterLink} to={`${STOCK_PATHS.wastes}${stockQs({ sube: scope.branchId, bas: data.wasteWeek.from, bit: data.wasteWeek.to })}`} underline="hover" variant="body2">
                    {t('Zayi kayıtları')}
                  </Link>
                }
              >
                {data.wasteWeek.byReason.length === 0 ? (
                  <Typography variant="body2" color="text.secondary">
                    {t('Bu hafta zayi kaydı yok.')}
                  </Typography>
                ) : (
                  <Stack spacing={1.25}>
                    {data.wasteWeek.byReason.map((r) => (
                      <div key={r.reasonId}>
                        <Stack direction="row" justifyContent="space-between" spacing={2}>
                          <Typography variant="body2">{r.name}</Typography>
                          <Typography variant="body2" sx={numCell}>
                            {t('{n} kayıt · {tutar}', { n: r.count, tutar: fmtMoney(r.cost) })}
                          </Typography>
                        </Stack>
                        <Meter value={r.cost} max={maxReasonCost} label={`${r.name}: ${fmtMoney(r.cost)}`} height={6} />
                      </div>
                    ))}
                  </Stack>
                )}
              </SectionCard>
            </Grid>

            <Grid data-tour="stok-genel-hareketler" size={{ xs: 12, md: data.branches.length > 1 ? 7 : 12 }}>
              <SectionCard
                title={t('Son hareketler')}
                action={
                  <Link component={RouterLink} to={`${STOCK_PATHS.movements}${branchQs}`} underline="hover" variant="body2">
                    {t('Bütün hareketler')}
                  </Link>
                }
              >
                {data.recentMovements.length === 0 ? (
                  <Typography variant="body2" color="text.secondary">
                    {t('Henüz hareket yok. İlk hareket bir stok girişi ya da açılış miktarıyla oluşur.')}
                  </Typography>
                ) : (
                  <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0 }} aria-label={t('Son hareketler')}>
                    {data.recentMovements.map((m) => (
                      <Stack component="li" key={m.id} direction="row" justifyContent="space-between" spacing={2} sx={{ py: 0.75, borderBottom: 1, borderColor: 'divider', '&:last-of-type': { borderBottom: 0 } }}>
                        <Box sx={{ minWidth: 0 }}>
                          <Typography variant="body2" noWrap>
                            <Link component={RouterLink} to={productPath(m.productId, 'hareketler')} underline="hover" color="inherit">
                              {m.productName}
                            </Link>{' '}
                            · {m.typeLabel}
                          </Typography>
                          <Typography variant="caption" color="text.secondary" noWrap display="block">
                            {fmtDateTime(m.createdAt)} · {m.warehouseName}
                            {scope.branches.length > 1 ? ` (${m.branchName})` : ''} · {m.createdByName}
                          </Typography>
                        </Box>
                        <Typography variant="body2" sx={{ ...numCell, color: m.quantity < 0 ? 'error.main' : undefined }}>
                          {signedQty(m.quantity, m.unit)}
                        </Typography>
                      </Stack>
                    ))}
                  </Box>
                )}
              </SectionCard>
            </Grid>

            {data.branches.length > 1 && (
              <Grid size={{ xs: 12, md: 5 }}>
                <SectionCard title={t('Şubelere göre stok değeri')}>
                  <Stack spacing={1.25}>
                    {data.branches.map((b) => (
                      <div key={b.id}>
                        <Stack direction="row" justifyContent="space-between" spacing={2}>
                          <Typography variant="body2">{b.name}</Typography>
                          <Typography variant="body2" sx={numCell}>
                            {fmtMoney(b.stockValue)}
                          </Typography>
                        </Stack>
                        <Meter value={b.stockValue} max={maxBranchValue} label={`${b.name}: ${fmtMoney(b.stockValue)}`} height={6} />
                      </div>
                    ))}
                  </Stack>
                </SectionCard>
              </Grid>
            )}
          </Grid>
          {data.criticalCount > 0 && (
            <Box sx={{ mt: 2 }}>
              <StatusBadge status="critical" label={t('{criticalCount} ürün kritik seviyede', { criticalCount: data.criticalCount })} />
            </Box>
          )}
        </>
      )}
    </>
  );
}
