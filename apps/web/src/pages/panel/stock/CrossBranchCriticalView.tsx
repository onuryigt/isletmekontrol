/**
 * Şubeler geneli kritik liste: her şubede etkin kritik seviyenin (şubeye
 * özel ya da kart) altındaki ürünler; eksik miktar ve azamiye tamamlama
 * önerisi, son alış fiyatıyla tahmini tutar. Excel dışa aktarma.
 */
import { Box, Card, Chip, Link, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Typography } from '@mui/material';
import { Link as RouterLink } from 'react-router-dom';

import { ErrorAlert, Loading } from '../../../components/common';
import { StatTile } from '../../../components/ui';
import { fmtMoney } from '../../../lib/format';
import { productPath, showQty, stockQs } from '../../../lib/stock';
import { ExportButtons, Money, numCell } from './common';
import { type CriticalFilter, useCrossBranchCritical } from './levels2';
import { LevelAdvice } from './LevelAdvice';
import { EmptyCritical, missingNote } from './criticalCoverage';
import { t } from '../../../i18n';

export function CrossBranchCriticalView({ filter, filtered }: { filter: CriticalFilter; filtered: boolean }) {
  const q = useCrossBranchCritical(filter, !!filter.businessId);
  const data = q.data;
  if (q.isPending && filter.businessId) return <Loading />;
  if (q.error) return <ErrorAlert error={q.error} />;
  if (!data) return null;

  return (
    <>
      <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(4, 1fr)' }, mb: 2 }}>
        <StatTile label={t('Kritik satır')} value={data.total.count} trend={data.total.count > 0 ? 'bad' : 'neutral'} note={t('Ürün × şube')} />
        <StatTile label={t('Ürün')} value={data.total.productCount} note={missingNote(data.total)} />
        <StatTile label={t('Şube')} value={data.total.branchCount} />
        <StatTile label={t('Tahmini sipariş tutarı')} value={fmtMoney(data.total.suggestionValue)} note={data.total.unpricedCount > 0 ? t('{unpricedCount} satırın alış fiyatı yok', { unpricedCount: data.total.unpricedCount }) : t('Son alış fiyatıyla')} />
      </Box>
      <LevelAdvice filter={filter} />
      <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ xs: 'flex-start', sm: 'center' }} spacing={1} sx={{ mb: 1 }}>
        <Typography variant="body2" color="text.secondary">
          {t('En çok açığı olan üstte. Öneri azami seviyeye (azami yoksa kritik seviyeye) tamamlar.')}
        </Typography>
        <ExportButtons path={`/stock/levels/critical/export${stockQs(filter)}`} name="subeler-kritik-stok" disabled={data.items.length === 0} />
      </Stack>
      {data.items.length === 0 ? (
        <EmptyCritical
          coverage={data.total}
          filtered={filtered}
          fallback={{ title: t('Kritik seviyenin altında ürün yok'), text: filtered ? t('Süzgeçleri değiştirin ya da aramayı temizleyin.') : t('Bütün şubelerde stoklar kritik seviyenin üstünde.') }}
        />
      ) : (
        <TableContainer component={Card}>
          <Table size="small" aria-label={t('Şubeler geneli kritik stok')}>
            <TableHead>
              <TableRow>
                <TableCell>{t('Ürün')}</TableCell>
                <TableCell>{t('Şube')}</TableCell>
                <TableCell align="right">{t('Miktar')}</TableCell>
                <TableCell align="right" sx={{ display: { xs: 'none', sm: 'table-cell' } }}>
                  {t('Kritik seviye')}
                </TableCell>
                <TableCell align="right" sx={{ display: { xs: 'none', md: 'table-cell' } }}>
                  {t('Eksik|miktar')}
                </TableCell>
                <TableCell align="right">{t('Önerilen')}</TableCell>
                <TableCell align="right" sx={{ display: { xs: 'none', md: 'table-cell' } }}>
                  {t('Tahmini tutar')}
                </TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {data.items.map((r) => (
                <TableRow key={`${r.productId}-${r.branchId}`} hover>
                  <TableCell>
                    <Link component={RouterLink} to={productPath(r.productId)} underline="hover" color="inherit" sx={{ fontWeight: 500 }}>
                      {r.name}
                    </Link>
                    <Typography variant="caption" color="text.secondary" display="block">
                      {r.code}
                    </Typography>
                  </TableCell>
                  <TableCell>
                    {r.branchName}
                    {r.warehouses?.map((w) => (
                      <Typography key={w.id} variant="caption" color="text.secondary" display="block">
                        {r.warehouses!.length > 1 ? `${w.name}: ${showQty(w.quantity, r.unit, r.displayUnit)}` : w.name}
                      </Typography>
                    ))}
                  </TableCell>
                  <TableCell align="right" sx={{ ...numCell, color: 'error.main', fontWeight: 500 }}>
                    {showQty(r.quantity, r.unit, r.displayUnit)}
                  </TableCell>
                  <TableCell align="right" sx={{ ...numCell, display: { xs: 'none', sm: 'table-cell' } }}>
                    {showQty(r.criticalLevel, r.unit, r.displayUnit)}
                    {r.criticalSource === 'BRANCH' && <Chip size="small" variant="outlined" label={t('Şubeye özel')} sx={{ ml: 0.5 }} />}
                  </TableCell>
                  <TableCell align="right" sx={{ ...numCell, display: { xs: 'none', md: 'table-cell' } }}>
                    {showQty(r.shortage, r.unit, r.displayUnit)}
                  </TableCell>
                  <TableCell align="right" sx={numCell}>
                    {showQty(r.suggestion, r.unit, r.displayUnit)}
                    <Typography variant="caption" color="text.secondary" display="block">
                      {r.suggestionBasis === 'MAX' ? t('azamiye') : t('kritiğe')}
                    </Typography>
                  </TableCell>
                  <TableCell align="right" sx={{ ...numCell, display: { xs: 'none', md: 'table-cell' } }}>
                    <Money v={r.suggestionValue} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}
    </>
  );
}
