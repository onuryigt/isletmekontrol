/**
 * Üretimde malzeme yetmeyince ne yapılabilir: eldekiyle çıkan miktar ve her
 * eksik için başka depo, yoldaki sevkiyat, bekleyen sipariş ya da yarı mamulün
 * kendi üretimi (docs/sozlesme/uretimde-eksik-malzeme.md).
 */
import { Box, Button, Link, Stack, Typography } from '@mui/material';
import { Link as RouterLink } from 'react-router-dom';

import { t } from '../../../i18n';
import { fmtDate, fmtDateTime } from '../../../lib/format';
import { can } from '../../../lib/permissions';
import type { Requirement, Shortage } from '../../../lib/production';
import { useAccess } from '../../../lib/session';
import { fmtQty } from '../../../lib/stock';

const PURCHASING = '/panel/stok/satin-alma?sekme=siparisler';

export interface ShortageHelpProps {
  data: Requirement;
  /** Malzemenin düşeceği depo; hazırlanan transferin hedefi. */
  target: { warehouseId: string; branchId: string };
  /** Üretilen ürünün birimi. */
  unit: string;
  onQuantity(n: number): void;
  /** Yarı mamulün kendi reçetesiyle eksik kadar iş emri. */
  onProduce?(recipeId: string, quantity: number): void;
}

function Source({ s, item, searched, target, onProduce }: { s: Shortage['sources'][number]; item: Requirement['items'][number]; searched: boolean } & Pick<ShortageHelpProps, 'target' | 'onProduce'>) {
  const access = useAccess().data;
  const qty = (n: number) => `${fmtQty(n)} ${item.unit}`;
  const none = searched && !s.warehouse && !s.transfer && !s.order && !s.recipeId;
  return (
    <Box component="li" sx={{ py: 0.75, borderTop: 1, borderColor: 'divider' }}>
      <Typography variant="body2" sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{t('{urun}: {miktar} eksik', { urun: item.productName, miktar: qty(item.shortage) })}</Typography>
      {s.warehouse && (
        <Stack direction="row" useFlexGap flexWrap="wrap" alignItems="center" sx={{ columnGap: 1 }}>
          <Typography variant="body2">
            {s.warehouse.branchId === target.branchId
              ? t('{depo} deposu {miktar} verebilir.', { depo: s.warehouse.name, miktar: qty(s.warehouse.quantity) })
              : t('{sube} şubesi ({depo}) kritik seviyesine inmeden {miktar} verebilir.', { sube: s.warehouse.branchName, depo: s.warehouse.name, miktar: qty(s.warehouse.quantity) })}
          </Typography>
          {can(access, 'STOCK_TRANSFER') && (
            <Button
              component={RouterLink}
              to="/panel/stok/transfer"
              state={{ transfer: { warehouseId: s.warehouse.id, branchId: target.branchId, targetWarehouseId: target.warehouseId, productId: s.productId, unitId: s.unitId, quantity: s.warehouse.quantity } }}
              sx={{ minHeight: 44 }}
            >
              {t('Transferi hazırla')}
            </Button>
          )}
        </Stack>
      )}
      {s.transfer && (
        <Typography variant="body2">
          {s.transfer.plannedDate ? t('Bu şubeye {miktar} sevkiyat bekleniyor: {zaman}.', { miktar: qty(s.transfer.quantity), zaman: fmtDateTime(s.transfer.plannedDate) }) : t('Bu şubeye {miktar} sevkiyat bekleniyor.', { miktar: qty(s.transfer.quantity) })}
        </Typography>
      )}
      {s.order && (
        <Link component={RouterLink} to={`${PURCHASING}&siparis=${s.order.id}`} variant="body2" sx={{ display: 'inline-flex', alignItems: 'center', minHeight: 44, overflowWrap: 'anywhere' }}>
          {s.order.expectedDate
            ? t('{no} siparişi bekleniyor: {tedarikci}, {miktar}, {gun}.', { no: s.order.no, tedarikci: s.order.supplierName, miktar: qty(s.order.quantity), gun: fmtDate(s.order.expectedDate) })
            : t('{no} siparişi bekleniyor: {tedarikci}, {miktar}. Günü yazılmamış.', { no: s.order.no, tedarikci: s.order.supplierName, miktar: qty(s.order.quantity) })}
        </Link>
      )}
      {s.recipeId && (
        onProduce ? (
          <Button onClick={() => onProduce(s.recipeId!, item.shortage)} sx={{ minHeight: 44 }}>{t('Önce {miktar} {urun} üret', { miktar: qty(item.shortage), urun: item.productName })}</Button>
        ) : (
          <Typography variant="body2">{t('Kendi reçetesi var; önce bunu üretebilirsiniz.')}</Typography>
        )
      )}
      {none && (
        <Stack direction="row" useFlexGap flexWrap="wrap" alignItems="center" sx={{ columnGap: 1 }}>
          <Typography variant="body2">{t('Başka depoda fazlası, yolda sevkiyatı ya da bekleyen siparişi yok.')}</Typography>
          {can(access, 'STOCK_MANAGE') && <Button component={RouterLink} to={PURCHASING} sx={{ minHeight: 44 }}>{t('Sipariş ver')}</Button>}
        </Stack>
      )}
    </Box>
  );
}

export function ShortageHelp({ data, target, unit, onQuantity, onProduce }: ShortageHelpProps) {
  const s = data.shortage;
  if (!s) return null;
  const limit = data.items.find((i) => i.productId === s.limitedBy)?.productName ?? '';
  return (
    <Box component="section" aria-label={t('Eksik malzeme için')}>
      <Stack direction="row" useFlexGap flexWrap="wrap" alignItems="center" sx={{ columnGap: 1, mb: 0.5 }}>
        <Typography role="status" sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>
          {s.canMake > 0 ? t('Eldeki malzemeyle en çok {miktar} üretilir; {malzeme} sınırlıyor.', { miktar: `${fmtQty(s.canMake)} ${unit}`.trim(), malzeme: limit }) : t('Eldeki malzemeyle üretim yapılamaz; {malzeme} yetmiyor.', { malzeme: limit })}
        </Typography>
        {s.canMake > 0 && <Button onClick={() => onQuantity(s.canMake)} sx={{ minHeight: 44 }}>{t('Miktarı {miktar} yap', { miktar: `${fmtQty(s.canMake)} ${unit}`.trim() })}</Button>}
      </Stack>
      <Box component="ul" sx={{ listStyle: 'none', p: 0, m: 0 }}>
        {s.sources.map((x) => {
          const item = data.items.find((i) => i.productId === x.productId);
          return item && <Source key={x.productId} s={x} item={item} searched={s.searched} target={target} onProduce={onProduce} />;
        })}
      </Box>
    </Box>
  );
}
