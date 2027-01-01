import { Alert, Button, Stack, Typography } from '@mui/material';
import { useState } from 'react';

import { t } from '../../../i18n';
import { fmtMoney, fmtNumber } from '../../../lib/format';
import { type CustomSale, useCustomSales } from '../../../lib/posD1b';

const FEW = 3;

/** Kasada adı elle yazılıp sık satılan ürünler: tek dokunuşla menüye eklenir. Öneri yoksa hiçbir şey çizilmez. */
export function CustomSales({ businessId, onAdd, onOpen }: { businessId: string; onAdd(sale: CustomSale): void; onOpen(itemId: string): void }) {
  const { data } = useCustomSales(businessId);
  const [all, setAll] = useState(false);
  if (!data?.items.length) return null;
  const rows = all ? data.items : data.items.slice(0, FEW);
  return (
    <Alert severity="info" icon={false} sx={{ mb: 2, '& .MuiAlert-message': { width: '100%' } }}>
      <Typography component="h2" variant="subtitle1" sx={{ fontWeight: 600 }}>{t('Kasada elle yazılan ürünler')}</Typography>
      <Typography variant="body2">{t('Son {n} günde menüde bulunmadığı için adı ve fiyatı elle yazılıp satıldı. Elle yazılan ürün stoktan düşmez.', { n: data.days })}</Typography>
      <Stack component="ul" spacing={1} sx={{ listStyle: 'none', p: 0, m: 0, mt: 1 }}>
        {rows.map((x) => (
          <Stack component="li" key={x.name} direction="row" spacing={1} useFlexGap flexWrap="wrap" alignItems="center" justifyContent="space-between">
            <Typography variant="body2">
              <strong dir="auto">{x.name}</strong>
              {' · '}{t('{days} günde {sales} satış', { days: fmtNumber(x.days), sales: fmtNumber(x.sales) })}
              {' · '}{x.minPrice === x.maxPrice ? fmtMoney(x.minPrice) : x.price === null ? t('fiyatı değişiyor ({min}–{max})', { min: fmtMoney(x.minPrice), max: fmtMoney(x.maxPrice) }) : t('çoğunlukla {price} ({min}–{max})', { price: fmtMoney(x.price), min: fmtMoney(x.minPrice), max: fmtMoney(x.maxPrice) })}
              {x.itemId && <><br />{t('Bu ürün menüde var, yine de elle yazılıyor. Kasada görünüp görünmediğine bakın.')}</>}
            </Typography>
            {x.itemId
              ? <Button size="small" aria-label={t('{ad} ürününü aç', { ad: x.name })} onClick={() => onOpen(x.itemId!)}>{t('Ürünü aç')}</Button>
              : <Button size="small" variant="outlined" aria-label={t('{ad} ürününü menüye ekle', { ad: x.name })} onClick={() => onAdd(x)}>{t('Menüye ekle')}</Button>}
          </Stack>
        ))}
      </Stack>
      {data.items.length > FEW && <Button size="small" onClick={() => setAll(!all)}>{all ? t('Daha az göster') : t('{n} ürün daha', { n: data.items.length - FEW })}</Button>}
    </Alert>
  );
}
