/**
 * Tükendiği için kaçan satış: son dört haftada ürün satışa kapalıyken, aynı
 * saatlerdeki olağan satışına göre yaklaşık ne kadar satılamadı
 * (docs/sozlesme/kacan-satis.md). Söylenecek bir şey yoksa görünmez.
 */
import { Box, Button, Card, Stack, Typography } from '@mui/material';
import { useId, useState } from 'react';

import { ErrorAlert } from '../../../components/common';
import { t } from '../../../i18n';
import { isOldServer } from '../../../lib/accountCollection';
import { fmtMoneyWhole, fmtNumber } from '../../../lib/format';
import { can } from '../../../lib/permissions';
import { useAccountQuery } from '../../../lib/queries';
import { useAccess } from '../../../lib/session';

/** İlk bakışta gösterilen satır sayısı. */
const FIRST = 3;

export interface LostSalesItem {
  menuItemId: string;
  name: string;
  saleUnit: string;
  days: number;
  quantity: number;
  perDay: number;
  amount: number;
  usualStart: string | null;
}
export interface LostSalesList {
  from: string;
  to: string;
  currency: string;
  amount: number;
  count: number;
  items: LostSalesItem[];
}

export function LostSales({ branchId }: { branchId: string }) {
  const id = useId();
  const { data: access } = useAccess();
  const [all, setAll] = useState(false);
  const q = useAccountQuery<LostSalesList>('pos-stock-out-board', `/pos/stock-outs/lost-sales?branchId=${branchId}`, can(access, 'SALES_VIEW'), ['lost', branchId]);
  if (q.error) return isOldServer(q.error) ? null : <ErrorAlert error={q.error} onRetry={() => void q.refetch()} />;
  const d = q.data;
  if (!d?.items?.length) return null;
  const qty = (i: LostSalesItem, n: number) => (i.saleUnit === 'KG' ? t('{n} kg', { n: fmtNumber(n, 1) }) : t('{n} adet', { n: fmtNumber(n, 0) }));
  return (
    <Card component="section" aria-labelledby={id} sx={{ p: 2, mb: 2 }}>
      <Typography id={id} variant="subtitle1" component="h2">{t('Tükendiği için kaçan satış: yaklaşık {tutar}', { tutar: fmtMoneyWhole(d.amount, d.currency) })}</Typography>
      <Typography variant="body2" color="text.secondary">{t('Son dört haftada, ürün kapalıyken aynı gün ve saatlerdeki olağan satışına göre. Müşteri yerine başka ürün aldıysa gerçek kayıp daha azdır.')}</Typography>
      <Box component="ul" sx={{ listStyle: 'none', p: 0, m: 0, mt: 1 }}>
        {(all ? d.items : d.items.slice(0, FIRST)).map((i) => (
          <Box component="li" key={i.menuItemId} sx={{ py: 1, borderTop: 1, borderColor: 'divider' }}>
            <Stack direction="row" justifyContent="space-between" alignItems="baseline" useFlexGap sx={{ columnGap: 2 }}>
              <Typography sx={{ fontWeight: 600, minWidth: 0, overflowWrap: 'anywhere' }}><bdi>{i.name}</bdi></Typography>
              <Typography sx={{ fontWeight: 600, flexShrink: 0, fontVariantNumeric: 'tabular-nums' }}>{fmtMoneyWhole(i.amount, d.currency)}</Typography>
            </Stack>
            <Typography variant="body2">
              {i.perDay === 0 && i.days > 1
                ? t('{n} gün tükendi, yaklaşık {miktar} satılamadı.', { n: i.days, miktar: qty(i, i.quantity) })
                : i.days === 1
                ? t('1 gün tükendi, yaklaşık {miktar} satılamadı.', { miktar: qty(i, i.quantity) })
                : t('{n} gün tükendi, yaklaşık {miktar} satılamadı. Tükendiği günlerde {gunluk} daha hazırlansa yeterdi.', { n: i.days, miktar: qty(i, i.quantity), gunluk: qty(i, i.perDay) })}
              {i.usualStart && ` ${t('Genelde {saat} civarında bitiyor.', { saat: i.usualStart })}`}
            </Typography>
          </Box>
        ))}
      </Box>
      {d.items.length > FIRST && <Button onClick={() => setAll(!all)} sx={{ minHeight: 44, ml: -1 }}>{all ? t('Daha az göster') : t('Tümünü göster ({n})', { n: d.items.length })}</Button>}
    </Card>
  );
}
