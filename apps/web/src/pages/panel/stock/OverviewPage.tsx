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
import { BranchSelect, Filters, numCell, useStockScope } from './common';
import { signedQty } from './MovementsPage';

export function StockOverviewPage() {
  const scope = useStockScope();
  const overview = useStockOverview({ branchId: scope.branchId });
  // Son kullanma uyarısı: yalnız parti takibi kullanan işletmelerde görünür; okunamazsa sessizce gizlenir.
  const lots = useLots({ branchId: scope.branchId || undefined, state: 'SOON' });
  const expiry = lots.data?.summary;
  const data = overview.data;
  const branchQs = stockQs({ sube: scope.branchId });
  const wasteTrend = data ? data.wasteWeek.cost - data.wasteWeek.previousCost : 0;
  const maxBranchValue = Math.max(1, ...(data?.branches ?? []).map((b) => b.stockValue));
  const maxReasonCost = Math.max(1, ...(data?.wasteWeek.byReason ?? []).map((r) => r.cost));

  return (
    <>
      <PageHeader
        title="Stok"
        subtitle="Depolardaki ürünlerin değeri, kritik seviyedekiler, zayi ve son hareketler."
        action={
          data && (data.can.entry || data.can.waste) ? (
            <Stack data-tour="stok-genel-islemler" direction="row" spacing={1}>
              {data.can.waste && (
                <Button variant="outlined" component={RouterLink} to={STOCK_PATHS.wastes}>
                  Zayi kaydet
                </Button>
              )}
              {data.can.entry && (
                <Button variant="contained" component={RouterLink} to={STOCK_PATHS.entries}>
                  Stok girişi yap
                </Button>
              )}
            </Stack>
          ) : undefined
        }
      />
      <Filters>
        <BranchSelect branches={scope.branches} value={scope.branchId} onChange={scope.setBranchId} allLabel="Bütün şubeler" />
      </Filters>
      {(overview.isPending || scope.list.isPending) && <Loading />}
      <ErrorAlert error={overview.error ?? scope.list.error} />

      {data && data.productCount === 0 && (
        <EmptyState
          title="Stok takibine başlayın"
          text="Üç adım: ürün kartlarını ekleyin (ya da Excel'den içe aktarın), açılış miktarlarını yükleyin, alımlarınızı stok girişi olarak kaydedin."
          action={
            data.can.manage && (
              <Button variant="contained" component={RouterLink} to={STOCK_PATHS.products}>
                Ürün kartlarına git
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
              Partileri gör
            </Button>
          }
        >
          {[
            expiry.expired > 0 ? `${expiry.expired} partinin son kullanma tarihi geçti (${fmtMoney(expiry.expiredValue)})` : null,
            expiry.soon > 0 ? `${expiry.soon} parti ${lots.data!.soonDays} gün içinde bitecek (${fmtMoney(expiry.soonValue)})` : null,
            expiry.recalled > 0 ? `${expiry.recalled} parti geri çağrıldı` : null,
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
              <StatTile label="Stok değeri" value={fmtMoney(data.stockValue)} note={data.unpricedCount > 0 ? `${data.unpricedCount} ürünün alış fiyatı yok` : 'Son alış fiyatıyla'} />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label="Kritik seviyede" value={data.criticalCount} trend={data.criticalCount > 0 ? 'bad' : 'good'} change={data.criticalCount > 0 ? 'Sipariş gerekli' : 'Hepsi yeterli'} />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile
                label="Bu hafta zayi"
                value={fmtMoney(data.wasteWeek.cost)}
                note={`${data.wasteWeek.count} kayıt · geçen hafta ${fmtMoney(data.wasteWeek.previousCost)}`}
                trend={wasteTrend > 0 ? 'bad' : wasteTrend < 0 ? 'good' : 'neutral'}
                change={wasteTrend === 0 ? undefined : `${wasteTrend > 0 ? '+' : '−'}${fmtMoney(Math.abs(wasteTrend))}`}
              />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label="Bu ay giriş" value={fmtMoney(data.entryMonth.total)} note={`${data.entryMonth.count} giriş · ${data.productCount} ürün, ${data.warehouseCount} depo`} />
            </Grid>
          </Grid>

          <Grid container spacing={2}>
            <Grid data-tour="stok-genel-kritik" size={{ xs: 12, md: 6 }}>
              <SectionCard
                title="Kritik seviyedeki ürünler"
                action={
                  <Link component={RouterLink} to={`${STOCK_PATHS.levels}${stockQs({ sube: scope.branchId, kritik: 1 })}`} underline="hover" variant="body2">
                    Tümünü gör
                  </Link>
                }
              >
                {data.critical.length === 0 ? (
                  <Typography variant="body2" color="text.secondary">
                    Kritik seviyenin altında ürün yok. Kritik seviye ürün kartında tanımlanır.
                  </Typography>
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
                        <Meter value={Math.max(0, c.quantity)} max={c.criticalLevel || 1} label={`${c.name}: kritik seviye ${fmtQty(c.criticalLevel)} ${c.unit}, eldeki ${fmtQty(c.quantity)} ${c.unit}`} height={6} />
                      </div>
                    ))}
                    {data.criticalCount > data.critical.length && (
                      <Typography variant="caption" color="text.secondary">
                        {data.criticalCount - data.critical.length} ürün daha var.
                      </Typography>
                    )}
                  </Stack>
                )}
              </SectionCard>
            </Grid>

            <Grid size={{ xs: 12, md: 6 }}>
              <SectionCard
                title="Haftanın zayisi: nedene göre"
                subtitle={`${fmtDate(data.wasteWeek.from)} – ${fmtDate(data.wasteWeek.to)}`}
                action={
                  <Link component={RouterLink} to={`${STOCK_PATHS.wastes}${stockQs({ sube: scope.branchId, bas: data.wasteWeek.from, bit: data.wasteWeek.to })}`} underline="hover" variant="body2">
                    Zayi kayıtları
                  </Link>
                }
              >
                {data.wasteWeek.byReason.length === 0 ? (
                  <Typography variant="body2" color="text.secondary">
                    Bu hafta zayi kaydı yok.
                  </Typography>
                ) : (
                  <Stack spacing={1.25}>
                    {data.wasteWeek.byReason.map((r) => (
                      <div key={r.reasonId}>
                        <Stack direction="row" justifyContent="space-between" spacing={2}>
                          <Typography variant="body2">{r.name}</Typography>
                          <Typography variant="body2" sx={numCell}>
                            {r.count} kayıt · {fmtMoney(r.cost)}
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
                title="Son hareketler"
                action={
                  <Link component={RouterLink} to={`${STOCK_PATHS.movements}${branchQs}`} underline="hover" variant="body2">
                    Bütün hareketler
                  </Link>
                }
              >
                {data.recentMovements.length === 0 ? (
                  <Typography variant="body2" color="text.secondary">
                    Henüz hareket yok. İlk hareket bir stok girişi ya da açılış miktarıyla oluşur.
                  </Typography>
                ) : (
                  <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0 }} aria-label="Son hareketler">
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
                <SectionCard title="Şubelere göre stok değeri">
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
              <StatusBadge status="critical" label={`${data.criticalCount} ürün kritik seviyede`} />
            </Box>
          )}
        </>
      )}
    </>
  );
}
