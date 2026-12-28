import { Alert, Box, Link, Stack, Typography } from '@mui/material';
import { Link as RouterLink } from 'react-router-dom';

import { currentLanguage, t } from '../../../i18n';
import { useBusinesses } from '../../../lib/queries';
import { cellsForCurrency, type ProductCostInfo } from '../../../lib/salesReports';

function reasonLabel(reason: string) {
  switch (reason) {
    case 'NO_RECIPE': return t('Reçete yok');
    case 'NO_PRICE': return t('Fiyatı olmayan malzeme var');
    case 'NO_TAX_RATE': return t('KDV oranı yok');
    case 'IGNORED': return t('Reçetesi izlenmiyor');
    case 'NO_PRODUCT_KEY': return t('Ürün eşleşmemiş');
    case 'OTHER_CURRENCY': return t('Para birimi farklı');
    default: return t('Maliyet hesaplanamadı');
  }
}

function summaryText(info: ProductCostInfo) {
  if (currentLanguage() === 'tr' && info.text) return info.text;
  switch (info.state) {
    case 'NO_PERMISSION': return t('Maliyet sütunları gösterilmedi: raporun bütün şubelerinde stok değerini görme yetkisi gerekir.');
    case 'STOCK_OFF': return t('Maliyet için stok modülü açık olmalıdır.');
    case 'MIXED_CURRENCY': return t('Şubelerin para birimi farklı. Maliyet ve kârı görmek için tek işletme seçin.');
    case 'OK': {
      const vars = { bilinen: info.coveredLines, toplam: info.totalLines, yedek: info.fallbackIngredients ?? '—' };
      if (info.method === 'MIXED' || info.byBranch === null)
        return t('Tahmini maliyet: her işletmenin kendi maliyet yöntemi ve bugünkü reçete. Ortalaması olmayan malzeme: {yedek}. Maliyeti bilinen kalem {bilinen}/{toplam}.', vars);
      if (info.method === 'AVERAGE')
        return info.byBranch
          ? t('Tahmini maliyet: satış günündeki ağırlıklı ortalama (şubenin kendi alışları) ve bugünkü reçete. Ortalaması olmayan malzeme: {yedek}. Maliyeti bilinen kalem {bilinen}/{toplam}.', vars)
          : t('Tahmini maliyet: satış günündeki ağırlıklı ortalama ve bugünkü reçete. Ortalaması olmayan malzeme: {yedek}. Maliyeti bilinen kalem {bilinen}/{toplam}.', vars);
      if (info.method === 'LAST')
        return info.byBranch
          ? t('Tahmini maliyet: satış günündeki son alış fiyatı (şubenin kendi alışları) ve bugünkü reçete. Maliyeti bilinen kalem {bilinen}/{toplam}.', vars)
          : t('Tahmini maliyet: satış günündeki son alış fiyatı ve bugünkü reçete. Maliyeti bilinen kalem {bilinen}/{toplam}.', vars);
      return t('Maliyet bilgisi bu raporda sunulmuyor.');
    }
    default: return t('Maliyet bilgisi bu raporda sunulmuyor.');
  }
}

type Props = { info?: ProductCostInfo; currency?: string | null };

export function ProductCostSummary({ info, currency }: Props) {
  const businesses = useBusinesses(!!info?.missing?.length);
  if (!info) return <Alert sx={{ mb: 2 }} severity="warning">{t('Maliyet bilgisi bu raporda sunulmuyor.')}</Alert>;
  if (info.state !== 'OK') return <Alert role="status" severity="info" sx={{ mb: 2 }}>{summaryText(info)}</Alert>;

  const format = cellsForCurrency(currency);
  const incomplete = info.coveredLines < info.totalLines || info.uncoveredRevenue !== 0;
  return (
    <Box sx={{ mb: 2, overflowWrap: 'anywhere' }}>
      <Alert role="status" severity={incomplete ? 'warning' : 'info'}>
        {summaryText(info)}
        <Typography variant="body2">{t('Brüt kâr, maliyeti bilinen satışların KDV hariç tutarından hesaplanır.')}</Typography>
        {incomplete && (
          <Typography variant="body2" fontWeight={600}>
            {t('Kâr hesabına yalnızca maliyeti bilinen satışlar girer.')}
            {info.uncoveredRevenue !== 0 && <> {t('Hesap dışı ciro {tutar}', { tutar: format('money', info.uncoveredRevenue) })}</>}
          </Typography>
        )}
      </Alert>
      {info.missing.length > 0 && (
        <Box component="details" className="no-print" sx={{ mt: 0.5 }}>
          <Typography component="summary" variant="subtitle2" sx={{ cursor: 'pointer', py: 1.5, minHeight: 44, display: 'list-item' }}>
            {t('Eksik ürünleri incele ({gosterilen}/{toplam})', { gosterilen: info.missing.length, toplam: info.missingCount })}
          </Typography>
          <Box component="ul" sx={{ m: 0, p: 0, listStyle: 'none' }}>
            {info.missing.map((row, index) => {
              const business = businesses.data?.find((b) => b.id === row.businessId);
              const query = new URLSearchParams({ isletme: row.businessId, ara: row.name });
              const canOpen = row.businessId && row.link && (row.reason === 'NO_RECIPE' || row.reason === 'NO_PRICE');
              return (
                <Stack component="li" key={index} direction={{ xs: 'column', sm: 'row' }} spacing={1}
                  sx={{ borderTop: 1, borderColor: 'divider', py: 1.25, alignItems: { sm: 'center' } }}>
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography variant="body2" fontWeight={600}>
                      <bdi>{row.name}</bdi>{business && <> · <bdi>{business.name}</bdi></>}
                    </Typography>
                    <Typography variant="body2" color="text.secondary">
                      {reasonLabel(row.reason)}{row.ingredients.length > 0 && <> · <bdi>{row.ingredients.join(', ')}</bdi></>}
                    </Typography>
                  </Box>
                  <Typography variant="body2" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                    {t('Hesap dışı ciro {tutar}', { tutar: format('money', row.revenue) })}
                  </Typography>
                  {canOpen && (
                    <Link component={RouterLink} to={'/panel/stok/receteler?' + query.toString()}
                      sx={{ display: 'inline-flex', alignItems: 'center', minHeight: 44, px: 1, fontWeight: 600 }} variant="body2" underline="hover">
                      {t('Reçeteye git')}
                    </Link>
                  )}
                </Stack>
              );
            })}
          </Box>
        </Box>
      )}
    </Box>
  );
}
