import { Alert, Button, Stack, Typography } from '@mui/material';
import { useState } from 'react';

import { ConfirmDialog, ErrorAlert } from '../../../components/common';
import { t } from '../../../i18n';
import { fmtMoney, fmtNumber } from '../../../lib/format';
import { type SteadyPrice, useSteadyPrices } from '../../../lib/posD1b';
import { POS_MENU_INVALIDATE } from '../../../lib/posPanel';
import { useAccountMutation } from '../../../lib/queries';

const FEW = 3;

/** Fiyatı satışta sorulan ama hep aynı yazılan ürünler: tek onayla fiyatı sabitlenir. Öneri yoksa hiçbir şey çizilmez. */
export function SteadyPrices({ businessId }: { businessId: string }) {
  const { data } = useSteadyPrices(businessId);
  const [all, setAll] = useState(false);
  const [asking, setAsking] = useState<SteadyPrice | null>(null);
  const [done, setDone] = useState<{ text: string; kept?: SteadyPrice } | null>(null);
  const fix = useAccountMutation((api, x: SteadyPrice) => api.patch(`/pos/menu/items/${x.itemId}`, { openPrice: false, price: x.price }), POS_MENU_INVALIDATE);
  const keep = useAccountMutation((api, v: { itemId: string; price: number | null }) => api.post('/pos/menu/steady-prices/keep', { businessId, ...v }), ['pos-steady-prices']);
  const found = data?.items ?? [];
  if (!found.length && !done) return null;
  const rows = all ? found : found.slice(0, FEW);
  return (
    <>
      <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: done ? 2 : 0 }}>
        <Typography role="status" variant="body2">{done?.text}</Typography>
        {done?.kept && <Button size="small" disabled={keep.isPending} onClick={() => keep.mutate({ itemId: done.kept!.itemId, price: null }, { onSuccess: () => setDone(null) })}>{t('Geri al')}</Button>}
      </Stack>
      <ErrorAlert error={keep.error} />
      {!!found.length && (
        <Alert severity="info" icon={false} sx={{ mb: 2, '& .MuiAlert-message': { width: '100%' } }}>
          <Typography component="h2" variant="subtitle1" sx={{ fontWeight: 600 }}>{t('Fiyatı hep aynı yazılan ürünler')}</Typography>
          <Typography variant="body2">{t('Bu ürünlerin fiyatı her satışta soruluyor ama son {n} günde neredeyse hep aynı yazıldı. Fiyatı sabitlerseniz kasada tek dokunuşla eklenir.', { n: data!.days })}</Typography>
          <Stack component="ul" spacing={1} sx={{ listStyle: 'none', p: 0, m: 0, mt: 1 }}>
            {rows.map((x) => (
              <Stack component="li" key={x.itemId} direction="row" spacing={1} useFlexGap flexWrap="wrap" alignItems="center" justifyContent="space-between">
                <Typography variant="body2">
                  <strong dir="auto">{x.name}</strong>
                  {' · '}
                  {x.others
                    ? t('{days} günde {sales} satışın {n} tanesi {price}', { days: fmtNumber(x.days), sales: fmtNumber(x.sales), n: fmtNumber(x.sales - x.others), price: fmtMoney(x.price) })
                    : t('{days} günde {sales} satışın hepsi {price}', { days: fmtNumber(x.days), sales: fmtNumber(x.sales), price: fmtMoney(x.price) })}
                </Typography>
                <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
                  <Button size="small" disabled={keep.isPending} aria-label={t('{ad} fiyatı sorulmaya devam etsin', { ad: x.name })} onClick={() => keep.mutate({ itemId: x.itemId, price: x.price }, { onSuccess: () => setDone({ text: t('{ad} için fiyat sorulmaya devam edecek.', { ad: x.name }), kept: x }) })}>{t('Sorulmaya devam etsin')}</Button>
                  <Button size="small" variant="outlined" aria-label={t('{ad} fiyatını sabitle', { ad: x.name })} onClick={() => { fix.reset(); setAsking(x); }}>{t('Fiyatı sabitle')}</Button>
                </Stack>
              </Stack>
            ))}
          </Stack>
          {found.length > FEW && <Button size="small" onClick={() => setAll(!all)}>{all ? t('Daha az göster') : t('{n} ürün daha', { n: found.length - FEW })}</Button>}
        </Alert>
      )}
      <ConfirmDialog
        open={!!asking} title={t('Fiyat sabitlensin mi?')} confirmLabel={t('Fiyatı sabitle')} busy={fix.isPending} error={fix.error}
        text={asking ? t('{ad} bundan sonra {price} fiyatıyla eklenir, kasada fiyat sorulmaz. Ürün, gizlemediyseniz QR menüde ve kioskta da görünür. İstediğinizde ürün penceresinden geri açarsınız.', { ad: asking.name, price: fmtMoney(asking.price) }) : ''}
        onConfirm={() => asking && fix.mutate(asking, { onSuccess: () => { setDone({ text: t('{ad} artık {price}; kasada fiyat sorulmaz.', { ad: asking.name, price: fmtMoney(asking.price) }) }); setAsking(null); } })}
        onClose={() => setAsking(null)}
      />
    </>
  );
}
