/**
 * Elle mal girişinde teslim bekleyen sipariş (409 OPEN_ORDER_EXISTS): mal hem
 * elle girilir hem sipariş teslim alınırsa stok iki kez artar. Kişi siparişten
 * teslim almaya geçer ya da ayrı bir mal olduğunu bilerek kaydeder.
 */
import { Alert, Button, Card, Dialog, DialogActions, DialogContent, DialogTitle, Stack, Typography } from '@mui/material';
import { Link as RouterLink } from 'react-router-dom';

import { StatusBadge } from '../../../components/ui';
import { t } from '../../../i18n';
import { fmtDate, fmtNumber } from '../../../lib/format';
import type { OpenOrderWarning } from '../../../lib/ledger';
import { orderStatusText, PURCHASING_PATH } from '../../../lib/purchasing';
import { fmtQty } from '../../../lib/stock';

type Order = OpenOrderWarning['orders'][number];

const receivePath = (o: Order) => `${PURCHASING_PATH}?${new URLSearchParams({ sekme: 'teslim', siparis: o.id })}`;

export function OpenOrderDialog({ warning, onSave, onClose }: { warning: OpenOrderWarning; onSave(): void; onClose(): void }) {
  const { orders, count } = warning;
  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth aria-labelledby="acik-siparis-baslik">
      <DialogTitle id="acik-siparis-baslik">{t('Teslim bekleyen sipariş var')}</DialogTitle>
      <DialogContent>
        <Alert severity="warning" sx={{ mb: 1.5 }}>
          {t('Mal hem elle girilir hem sipariş teslim alınırsa stok iki kez artar. Bu giriş henüz kaydedilmedi.')}
        </Alert>
        <Stack component="ul" spacing={1} sx={{ m: 0, p: 0, listStyle: 'none' }} aria-label={t('Teslim bekleyen siparişler')}>
          {orders.map((o) => {
            const entering = o.lines?.filter((l) => l.entering) ?? [];
            const lines = entering.length ? entering : (o.lines ?? []);
            return (
              <Card key={o.id} component="li" variant="outlined" sx={{ p: 1.5 }}>
                <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" alignItems="center" justifyContent="space-between">
                  <Typography variant="body2" sx={{ fontWeight: 600, overflowWrap: 'anywhere', minWidth: 0 }}>
                    {o.no} · {o.supplier.name}
                  </Typography>
                  <StatusBadge status="info" label={orderStatusText(o.status, o.statusLabel)} />
                </Stack>
                <Typography variant="body2" color="text.secondary">
                  {o.expectedDate ? t('Beklenen teslim: {tarih}', { tarih: fmtDate(o.expectedDate) }) : t('Sipariş tarihi: {tarih}', { tarih: fmtDate(o.orderDate) })}
                </Typography>
                {lines.length > 0 && (
                  <Typography variant="body2" sx={{ mt: 0.5, overflowWrap: 'anywhere' }}>
                    {lines.map((l) => t('{urun}: {n} {birim} bekliyor', { urun: l.product.name, n: fmtQty(l.remaining), birim: l.unit })).join(', ')}
                  </Typography>
                )}
                {o.canReceive && (
                  <Button component={RouterLink} to={receivePath(o)} variant="contained" sx={{ mt: 1, minHeight: 44 }} aria-label={t('{no} siparişinden teslim al', { no: o.no })}>
                    {t('Siparişten teslim al')}
                  </Button>
                )}
              </Card>
            );
          })}
        </Stack>
        {count > orders.length && (
          <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
            {t('{n} sipariş daha var.', { n: fmtNumber(count - orders.length) })}
          </Typography>
        )}
        {orders.some((o) => o.canReceive) && (
          <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5 }}>
            {t('Siparişten teslim almaya geçerseniz bu pencerede yazdıklarınız silinir.')}
          </Typography>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{t('Girişe dön|stok')}</Button>
        <Button color="warning" onClick={onSave}>
          {t('Ayrı bir mal, yine de kaydet')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
