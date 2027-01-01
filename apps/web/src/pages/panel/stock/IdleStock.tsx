/**
 * Rafta bekleyen para: hiç çıkmayan ya da aylarca yetecek kadar duran mal, tutarı
 * ve ne yapılabileceği (docs/sozlesme/rafta-bekleyen-para.md). Kapalı özet olarak
 * durur; söylenecek bir şey yoksa ya da sunucu eskiyse hiç görünmez. Kendisi kayıt değiştirmez.
 */
import { Box, Button, Card, Link, Stack, Typography } from '@mui/material';
import { useId, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { ErrorAlert } from '../../../components/common';
import { t } from '../../../i18n';
import { isOldServer } from '../../../lib/accountCollection';
import { fmtDate, fmtMoney, fmtNumber } from '../../../lib/format';
import { canAny } from '../../../lib/permissions';
import { PURCHASING_PATH } from '../../../lib/purchasing';
import { useAccountQuery } from '../../../lib/queries';
import { useAccess } from '../../../lib/session';
import { fmtQty, productPath, stockQs } from '../../../lib/stock';

/** Açılınca ilk gösterilen ürün sayısı. */
const FIRST = 5;
const touch = { minHeight: 44 };

export interface IdleItem {
  product: { id: string; name: string; unitId: string; unit: string };
  branch: { id: string; name: string; businessId: string };
  warehouse: { id: string; name: string };
  quantity: number;
  kind: 'NEVER' | 'STOPPED' | 'SLOW';
  perDay: number;
  lasts: number | null;
  excess: number;
  value: number;
  /** Deponun tarihi geçmiş partilerinde kalan. */
  expired?: number;
  lastOut: string | null;
  lastIn: string | null;
  inRecipe: boolean;
  onOrder: { id: string; no: string; quantity: number } | null;
  moveTo: { branch: { id: string; name: string }; quantity: number; perDay: number } | null;
}
export interface IdleList {
  windowDays: number;
  keepDays: number;
  count: number;
  value: number;
  stockValue: number;
  unknownBranches: string[];
  items: IdleItem[];
}

function why(i: IdleItem, windowDays: number): string {
  const unit = i.product.unit;
  if (i.kind === 'SLOW') return t('Elde {miktar} {birim} var, günde {hiz} {birim} çıkıyor: {n} gün yeter.', { miktar: fmtQty(i.quantity), birim: unit, hiz: fmtNumber(i.perDay, i.perDay < 1 ? 3 : 1), n: fmtNumber(i.lasts ?? 0, 0) });
  const held = t('Elde {miktar} {birim} var.', { miktar: fmtQty(i.quantity), birim: unit });
  if (i.kind === 'STOPPED') return `${held} ${t('{n} gündür çıkmıyor; son çıkış {gun}.', { n: windowDays, gun: i.lastOut ? fmtDate(i.lastOut) : '–' })}`;
  return `${held} ${t('Hiç çıkışı yazılmamış. Kullanılıyorsa stok kaydı yanlıştır, sayın.')}`;
}

function Row({ i, d, branch }: { i: IdleItem; d: IdleList; branch: boolean }) {
  const access = useAccess().data;
  const unit = i.product.unit;
  return (
    <Box component="li" sx={{ py: 1, borderTop: 1, borderColor: 'divider' }}>
      <Stack direction="row" justifyContent="space-between" alignItems="center" useFlexGap flexWrap="wrap" sx={{ columnGap: 2 }}>
        <Box sx={{ minWidth: 0 }}>
          <Link component={RouterLink} to={productPath(i.product.id)} sx={{ fontWeight: 600, display: 'inline-flex', alignItems: 'center', minHeight: 44, overflowWrap: 'anywhere' }}><bdi>{i.product.name}</bdi></Link>
          {branch && <Typography component="span" variant="body2" color="text.secondary"> · <bdi>{i.branch.name}</bdi></Typography>}
        </Box>
        <Typography sx={{ fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>{fmtMoney(i.value)}</Typography>
      </Stack>
      <Typography variant="body2">{why(i, d.windowDays)}</Typography>
      {i.kind === 'SLOW' && <Typography variant="body2" color="text.secondary">{t('{n} günlükten fazlası {miktar} {birim}.', { n: d.keepDays, miktar: fmtQty(i.excess), birim: unit })}</Typography>}
      {i.kind !== 'SLOW' && !i.inRecipe && <Typography variant="body2" color="text.secondary">{t('Hiçbir reçetede kullanılmıyor.')}</Typography>}
      {!!i.expired && <Typography variant="body2" color="error">{t('{miktar} {birim} malın son kullanma günü geçmiş; önce onu ayırıp zayi yazın.', { miktar: fmtQty(i.expired), birim: unit })}</Typography>}
      {i.onOrder && <Typography variant="body2" color="error">{t('Yolda {miktar} {birim} daha var.', { miktar: fmtQty(i.onOrder.quantity), birim: unit })}</Typography>}
      {i.moveTo && <Typography variant="body2">{t('{sube} günde {hiz} {birim} kullanıyor; {miktar} {birim} oraya gönderilebilir.', { sube: i.moveTo.branch.name, hiz: fmtNumber(i.moveTo.perDay, i.moveTo.perDay < 1 ? 3 : 1), birim: unit, miktar: fmtQty(i.moveTo.quantity) })}</Typography>}
      <Stack direction="row" useFlexGap flexWrap="wrap" sx={{ ml: -1 }}>
        {i.moveTo && canAny(access, ['STOCK_TRANSFER']) && (
          <Button
            component={RouterLink}
            to="/panel/stok/transfer"
            state={{ transfer: { warehouseId: i.warehouse.id, branchId: i.moveTo.branch.id, productId: i.product.id, unitId: i.product.unitId, quantity: i.moveTo.quantity } }}
            sx={touch}
            aria-label={`${t('Transferi hazırla')}: ${i.product.name}`}
          >
            {t('Transferi hazırla')}
          </Button>
        )}
        {i.onOrder && (
          <Button component={RouterLink} to={`${PURCHASING_PATH}?${new URLSearchParams({ sekme: 'siparisler', siparis: i.onOrder.id })}`} sx={touch} aria-label={t('{no} siparişini aç', { no: i.onOrder.no })}>{t('Siparişi aç')}</Button>
        )}
      </Stack>
    </Box>
  );
}

export function IdleStock({ filter }: { filter: { businessId?: string; branchId?: string } }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState(false);
  const qs = stockQs(filter);
  const q = useAccountQuery<IdleList>('stock-levels', `/stock/levels/idle${qs}`, true, ['idle', qs]);
  if (q.error) return isOldServer(q.error) ? null : <ErrorAlert error={q.error} onRetry={() => void q.refetch()} />;
  const d = q.data;
  if (!d?.items?.length) return null;
  const many = new Set(d.items.map((i) => i.branch.id)).size > 1;
  const share = d.stockValue > 0 ? Math.round((d.value / d.stockValue) * 100) : 0;
  return (
    <Card component="section" aria-labelledby={id} sx={{ p: 2, mb: 2 }}>
      <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ xs: 'flex-start', sm: 'center' }} sx={{ columnGap: 2 }}>
        <Box sx={{ minWidth: 0 }}>
          <Typography id={id} variant="subtitle1" component="h2">{t('Rafta bekleyen para: {tutar}', { tutar: fmtMoney(d.value) })}</Typography>
          <Typography variant="body2" color="text.secondary">
            {t('{n} ürün hiç çıkmıyor ya da üç aydan uzun yetecek kadar var.', { n: d.count })} {share > 0 && t('Stok değerinin yüzde {n} kadarı.', { n: share })}
          </Typography>
        </Box>
        <Button onClick={() => setOpen(!open)} aria-expanded={open} sx={{ ...touch, flexShrink: 0, ml: { xs: -1, sm: 0 } }}>{open ? t('Gizle') : t('Ürünleri göster')}</Button>
      </Stack>
      {open && (
        <>
          <Box component="ul" sx={{ listStyle: 'none', p: 0, m: 0, mt: 1 }}>
            {(all ? d.items : d.items.slice(0, FIRST)).map((i) => <Row key={`${i.branch.id}-${i.product.id}`} i={i} d={d} branch={many} />)}
          </Box>
          {d.items.length > FIRST && <Button onClick={() => setAll(!all)} aria-expanded={all} sx={touch}>{all ? t('Daha az göster') : t('Hepsini göster ({n})', { n: d.items.length })}</Button>}
          {all && d.count > d.items.length && <Typography variant="body2" color="text.secondary">{t('{n} ürün daha var; şube seçerek daraltın.', { n: d.count - d.items.length })}</Typography>}
          {d.unknownBranches.length > 0 && <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>{t('Bazı satışları stoktan düşmediği için bakılmayan şube: {subeler}.', { subeler: d.unknownBranches.join(', ') })}</Typography>}
        </>
      )}
    </Card>
  );
}
