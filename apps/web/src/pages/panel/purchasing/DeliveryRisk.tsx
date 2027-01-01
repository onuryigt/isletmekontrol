/**
 * Sipariş önerisinde ürün mal gelmeden bitecekse: hangi gün biter, tedarikçi
 * genelde ne kadar gecikir ve ne yapılabilir (docs/sozlesme/teslimden-once-biten.md).
 */
import { Alert, Button, Stack, Typography } from '@mui/material';
import { Link as RouterLink } from 'react-router-dom';

import { t } from '../../../i18n';
import { fmtDate, fmtDateTime } from '../../../lib/format';
import { can } from '../../../lib/permissions';
import type { SuggestionItem } from '../../../lib/purchasing';
import { useAccess } from '../../../lib/session';
import { fmtQty, fmtUnitCost } from '../../../lib/stock';

/** Dar ekranda alta inen düğme yazının başıyla hizalı kalır. */
const BUTTON = { minHeight: 44, px: 0, textAlign: 'start' } as const;

const line = { direction: 'row', useFlexGap: true, flexWrap: 'wrap', alignItems: 'center', sx: { columnGap: 2 } } as const;

export function DeliveryRisk({ item: i, target, supplierId, canOrder, onSupplier, onOrder }: { item: SuggestionItem; target: { warehouseId: string; branchId: string }; /** Siparişin yazılacağı tedarikçi. */ supplierId: string; canOrder: boolean; onSupplier(id: string): void; onOrder(id: string): void }) {
  const access = useAccess().data;
  const r = i.risk;
  const swap = r?.faster ?? i.alternative;
  if (swap && i.supplier && supplierId === swap.supplier.id)
    return (
      <Alert severity="info" sx={{ mt: 1, mb: 1.5 }}>
        <Stack {...line}>
          <Typography variant="body2">{swap.arrival ? t('Sipariş {tedarikci} için açılacak; mal {gun} günü beklenir.', { tedarikci: swap.supplier.name, gun: fmtDate(swap.arrival) }) : t('Sipariş {tedarikci} için açılacak.', { tedarikci: swap.supplier.name })}</Typography>
          <Button color="inherit" onClick={() => onSupplier('')} sx={BUTTON}>{t('{tedarikci} olarak bırak', { tedarikci: i.supplier.name })}</Button>
        </Stack>
      </Alert>
    );
  if (!r || !i.expectedArrival || !i.supplier) return null;
  const qty = (n: number) => `${fmtQty(n)} ${i.unit.abbreviation}`;
  return (
    <Alert severity="warning" sx={{ mt: 1, mb: 1.5, '& .MuiAlert-message': { flex: 1, minWidth: 0 } }}>
      <Typography variant="body2" sx={{ fontWeight: 600 }}>
        {t('{gun} günü bitebilir; mal {beklenen} günü beklenir.', { gun: fmtDate(r.day), beklenen: fmtDate(i.expectedArrival) })}
      </Typography>
      {!!i.habit?.delayDays && (
        <Typography variant="body2">{t('{tedarikci} son {toplam} teslimin {gec} tanesinde gecikti, genelde {n} gün.', { tedarikci: i.supplier.name, toplam: i.habit.timed, gec: i.habit.late, n: i.habit.delayDays })}</Typography>
      )}
      {r.uncounted.map((o) => (
        <Stack key={o.id} {...line}>
          <Typography variant="body2">
            {o.expectedDate ? t('{no} siparişinin günü geçti ({miktar}); ne zaman geleceği belli olmadığı için sayılmadı.', { no: o.no, miktar: qty(o.quantity) }) : t('{no} siparişinin teslim günü yazılmamış ({miktar}); sayılmadı.', { no: o.no, miktar: qty(o.quantity) })}
          </Typography>
          <Button color="inherit" onClick={() => onOrder(o.id)} sx={BUTTON}>{t('{no} siparişini aç', { no: o.no })}</Button>
        </Stack>
      ))}
      {r.faster && (
        <Stack {...line}>
          <Typography variant="body2">
            {t('{tedarikci} {gun} günü getirebilir', { tedarikci: r.faster.supplier.name, gun: fmtDate(r.faster.arrival) })}
            {r.faster.unitPrice !== null && ` (${fmtUnitCost(r.faster.unitPrice)} / ${i.unit.abbreviation})`}.
          </Typography>
          {canOrder && <Button color="inherit" onClick={() => onSupplier(r.faster!.supplier.id)} sx={BUTTON}>{t('{tedarikci} firmasından al', { tedarikci: r.faster.supplier.name })}</Button>}
        </Stack>
      )}
      {r.warehouse && (
        <Stack {...line}>
          <Typography variant="body2">{t('{sube} şubesi ({depo}) kritik seviyesine inmeden {miktar} verebilir.', { sube: r.warehouse.branchName, depo: r.warehouse.name, miktar: qty(r.warehouse.quantity) })}</Typography>
          {can(access, 'STOCK_TRANSFER') && (
            <Button
              color="inherit"
              component={RouterLink}
              to="/panel/stok/transfer"
              state={{ transfer: { warehouseId: r.warehouse.id, branchId: target.branchId, targetWarehouseId: target.warehouseId, productId: i.product.id, unitId: i.unit.id, quantity: r.warehouse.quantity } }}
              sx={BUTTON}
            >
              {t('Transferi hazırla')}
            </Button>
          )}
        </Stack>
      )}
      {r.transfer && (
        <Typography variant="body2">
          {r.transfer.plannedDate ? t('Bu şubeye {miktar} sevkiyat bekleniyor: {zaman}.', { miktar: qty(r.transfer.quantity), zaman: fmtDateTime(r.transfer.plannedDate) }) : t('Bu şubeye {miktar} sevkiyat bekleniyor.', { miktar: qty(r.transfer.quantity) })}
        </Typography>
      )}
      {r.requested && <Typography variant="body2">{t('Öteki şubeden onaylanmış talebiniz var ({talepler}): {miktar} gönderilecek, günü belli değil.', { talepler: r.requested.nos.join(', '), miktar: qty(r.requested.quantity) })}</Typography>}
      {!r.faster && !i.alternative && !r.warehouse && !r.transfer && !r.requested && <Typography variant="body2">{t('Daha erken getiren tedarikçi ya da fazlası olan başka şube bulunamadı.')}</Typography>}
    </Alert>
  );
}
