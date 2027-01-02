import { Button, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle, Typography } from '@mui/material';
import { useState } from 'react';
import { ErrorAlert, Loading } from '../../../components/common';
import { useAccountMutation } from '../../../lib/queries';
import { POS_MENU_INVALIDATE } from '../../../lib/posPanel';
import { useProductLookup } from '../../../lib/stock';
import { STOCK2_INVALIDATE } from '../../../lib/stock2';
import { ProductPicker } from '../stock/common';
import { t } from '../../../i18n';

/**
 * "Stoğa ekle" (Kardo'nun ürün formundaki anahtarın karşılığı): hazır satılan
 * ürün (şişe su, paketli kek) bir stok kartına 1'e 1 bağlanır; satışta o
 * karttan 1 birim düşülür, maliyeti kartın son alış fiyatıdır. Arkada tek
 * satırlı bir menü reçetesi açılır.
 */
export function StockLinkDialog({ businessId, item, onClose }: { businessId: string; item: { name: string; productKey: string }; onClose(): void }) {
  const lookup = useProductLookup(businessId);
  const [productId, setProductId] = useState('');
  const products = lookup.data?.items ?? [];
  const picked = products.find((p) => p.id === productId);
  const save = useAccountMutation(
    (api) =>
      api.post('/stock/recipes', {
        businessId,
        kind: 'MENU',
        productKey: item.productKey,
        name: item.name,
        lines: [{ productId, quantity: 1, unitId: picked!.displayUnitId ?? picked!.unitId }],
      }),
    [...POS_MENU_INVALIDATE, ...STOCK2_INVALIDATE],
  );
  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="xs" fullWidth aria-labelledby="pos-stock-link-title">
      <DialogTitle id="pos-stock-link-title">{t('Stoğa ekle')}</DialogTitle>
      <DialogContent>
        <DialogContentText sx={{ mb: 2 }}>
          "{item.name}{t('" her satışta seçtiğiniz stok kartından 1 birim düşsün. Maliyet ve kâr marjı kartın son alış fiyatından hesaplanır.')}
        </DialogContentText>
        {lookup.isPending ? <Loading rows={1} /> : <ProductPicker products={products} value={productId} onChange={(p) => setProductId(p?.id ?? '')} label={t('Stok kartı')} fullWidth autoFocus />}
        {!lookup.isPending && products.length === 0 && (
          <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
            {t('Bu işletmede stok kartı yok; önce Stok › Ürünler sayfasından ekleyin.')}
          </Typography>
        )}
        <ErrorAlert error={lookup.error ?? save.error} />
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={save.isPending}>{t('Vazgeç')}</Button>
        <Button variant="contained" disabled={!picked || save.isPending} onClick={() => save.mutate(undefined, { onSuccess: onClose })}>
          {t('Stoğa ekle')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
