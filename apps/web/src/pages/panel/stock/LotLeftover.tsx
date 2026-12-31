/**
 * Son gününe kadar bitmeyecek partiler: bugünkü kullanım hızıyla ne kadarı
 * kalır, tutarı, nedeni ve kalanı bitirebilecek şubeye transfer.
 * Söylenecek parti yoksa, sunucu eskiyse ya da hesap okunamazsa hiç görünmez.
 */
import { Alert, Box, Button, Card, Link, Stack, Typography } from '@mui/material';
import { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { t } from '../../../i18n';
import { fmtDate, fmtMoney, fmtNumber } from '../../../lib/format';
import { can } from '../../../lib/permissions';
import { useAccess } from '../../../lib/session';
import { fmtQty } from '../../../lib/stock';
import { type LeftoverLot, useLotLeftover } from '../../../lib/stock-lots';

/** İlk bakışta gösterilen parti sayısı. */
const FIRST = 3;

const rate = (n: number) => fmtNumber(n, n < 1 ? 3 : 1);

function why(l: LeftoverLot) {
  if (!l.perDay) return t('Son haftalarda hiç kullanılmadı.');
  return t('Günde {hiz} {birim} gidiyor. Yetişmesi için günde {gereken} {birim} gitmeli.', { hiz: rate(l.perDay), gereken: rate(l.neededPerDay), birim: l.product.unit });
}

function LeftoverRow({ lot, canTransfer, onOpen }: { lot: LeftoverLot; canTransfer: boolean; onOpen(id: string): void }) {
  const unit = lot.product.unit;
  return (
    <Box component="li" sx={{ py: 1.25, borderTop: 1, borderColor: 'divider' }}>
      <Stack direction="row" spacing={2} justifyContent="space-between" alignItems="flex-start">
        <Box sx={{ minWidth: 0 }}>
          <Link component="button" type="button" underline="hover" onClick={() => onOpen(lot.id)} sx={{ fontWeight: 600, textAlign: 'start', minHeight: 44, overflowWrap: 'anywhere' }}>
            {lot.product.name} · {lot.lotNo}
          </Link>
          <Typography variant="body2" color="text.secondary">
            {lot.branch.name} · {lot.warehouse.name} · {t('Son gün {tarih}', { tarih: fmtDate(lot.expiryDate) })} ({lot.daysLeft === 0 ? t('Bugün bitiyor') : t('{n} gün kaldı', { n: lot.daysLeft })})
          </Typography>
        </Box>
        <Box sx={{ textAlign: 'end', flexShrink: 0 }}>
          <Typography sx={{ fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>{t('{miktar} {birim} kalır', { miktar: fmtQty(lot.leftover), birim: unit })}</Typography>
          {lot.value !== null && (
            <Typography variant="body2" color="error.main" sx={{ fontVariantNumeric: 'tabular-nums' }}>
              {fmtMoney(lot.value)}
            </Typography>
          )}
        </Box>
      </Stack>
      <Typography variant="body2" sx={{ mt: 0.5 }}>
        {t('Elde {miktar} {birim} var.', { miktar: fmtQty(lot.remaining), birim: unit })} {why(lot)}
      </Typography>
      {lot.moveTo && (
        <Stack direction="row" useFlexGap flexWrap="wrap" alignItems="center" sx={{ columnGap: 1 }}>
          <Typography variant="body2">
            {t('{sube} şubesi bunun {miktar} {birim} kadarını son gününden önce bitirebilir.', { sube: lot.moveTo.branch.name, miktar: fmtQty(lot.moveTo.quantity), birim: unit })}
          </Typography>
          {canTransfer && (
            <Button
              component={RouterLink}
              to="/panel/stok/transfer"
              state={{ transfer: { warehouseId: lot.warehouse.id, branchId: lot.moveTo.branch.id, productId: lot.product.id, unitId: lot.product.unitId, quantity: lot.moveTo.quantity, lotId: lot.id, lotNo: lot.lotNo } }}
              sx={{ minHeight: 44 }}
            >
              {t('Transferi hazırla')}
            </Button>
          )}
        </Stack>
      )}
    </Box>
  );
}

export function LotLeftover({ businessId, branchId, onOpen }: { businessId?: string; branchId?: string; onOpen(id: string): void }) {
  const access = useAccess();
  const [all, setAll] = useState(false);
  const d = useLotLeftover({ businessId, branchId }).data;
  if (!d?.items?.length) return null;
  const rows = all ? d.items : d.items.slice(0, FIRST);
  return (
    <Card component="section" aria-label={t('Son gününe kadar bitmeyecek partiler')} sx={{ p: 2, mb: 2 }}>
      <Stack direction="row" spacing={2} justifyContent="space-between" alignItems="baseline">
        <Typography variant="subtitle1" component="h2">
          {t('Bugünkü hızla {n} parti son gününe kadar bitmeyecek', { n: d.items.length })}
        </Typography>
        {d.value > 0 && <Typography sx={{ fontWeight: 600, fontVariantNumeric: 'tabular-nums', flexShrink: 0 }}>{fmtMoney(d.value)}</Typography>}
      </Stack>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
        {t('Kalacak miktarı üretimde kullanın, menüde öne çıkarın ya da çok satan şubeye gönderin; sıradaki siparişi azaltın.')}
      </Typography>
      <Box component="ul" sx={{ listStyle: 'none', p: 0, m: 0 }}>
        {rows.map((l) => (
          <LeftoverRow key={l.id} lot={l} canTransfer={can(access.data, 'STOCK_TRANSFER')} onOpen={onOpen} />
        ))}
      </Box>
      {d.items.length > FIRST && (
        <Button onClick={() => setAll(!all)} aria-expanded={all} sx={{ minHeight: 44 }}>
          {all ? t('Daha az göster') : t('Hepsini göster ({n})', { n: d.items.length })}
        </Button>
      )}
      {d.unknown > 0 && (
        <Alert severity="info" sx={{ mt: 1 }}>
          {t('{n} üründe kullanım hızı bilinmediği için hesap yapılmadı: kayıt az, üretimde kullanılıyor ya da bazı satışlar stoktan düşmedi.', { n: d.unknown })}
        </Alert>
      )}
    </Card>
  );
}
