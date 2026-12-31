/**
 * "Daha ucuza alabilirdiniz": son 90 günün mal girişleri, o gün başka
 * tedarikçiden alınabilecek fiyatla kıyaslanır
 * (docs/sozlesme/daha-ucuza-alabilirdiniz.md). Kıyaslanacak ikinci fiyat hiç
 * yoksa kart görünmez.
 */
import { Box, Button, Card, Typography } from '@mui/material';
import { useState } from 'react';

import { ErrorAlert } from '../../../components/common';
import { WhyRow } from '../../../components/WhyDialog';
import { t as translate, tx } from '../../../i18n';
import { fmtDate, fmtMoney } from '../../../lib/format';
import { type PurchaseSavings, usePurchaseSavings } from '../../../lib/purchasing';
import { fmtUnitCost, STOCK_PATHS } from '../../../lib/stock';

const FIRST = 5;

function rowNote(r: PurchaseSavings['items'][number]): string {
  const { example: e, unit } = r;
  const price = (cost: number) => `${fmtUnitCost(cost)} / ${unit}`;
  return [
    translate('{tedarikci} {fiyat} ({tarih})', { tedarikci: e.supplierName, fiyat: price(e.cost), tarih: fmtDate(e.day) }),
    translate(e.alternative.source === 'OFFER' ? tx('{tedarikci} o gün {fiyat} veriyordu') : tx('{tedarikci} firmasına {tarih} günü {fiyat} ödenmişti'), { tedarikci: e.alternative.supplierName, fiyat: price(e.alternative.cost), tarih: fmtDate(e.alternative.day) }),
    ...(r.lines > 1 ? [translate('{n} alışın toplamı', { n: r.lines })] : []),
  ].join(' · ');
}

export function SavingsCard({ businessId, branchId }: { businessId?: string; branchId?: string }) {
  const q = usePurchaseSavings({ businessId, branchId });
  const [all, setAll] = useState(false);
  if (q.isError) return <ErrorAlert error={q.error} onRetry={() => void q.refetch()} />;
  const s = q.isPlaceholderData ? undefined : q.data;
  if (!s || !s.compared) return null;
  const shown = all ? s.items : s.items.slice(0, FIRST);
  const title = translate('Daha ucuza alabilirdiniz');
  return (
    <Card variant="outlined" component="section" aria-label={title} sx={{ p: 2 }}>
      <Typography variant="subtitle1" component="h2" sx={{ fontWeight: 600 }}>{title}</Typography>
      {s.saving > 0 ? (
        <>
          <Typography component="p" sx={{ fontSize: 26, fontWeight: 650, fontVariantNumeric: 'tabular-nums' }}>{fmtMoney(s.saving, s.currency)}</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
            {translate('{tarih} tarihinden bugüne {tutar} tutarındaki alışınız başka tedarikçi fiyatıyla kıyaslandı.', { tarih: fmtDate(s.range.from), tutar: fmtMoney(s.compared, s.currency) })}
          </Typography>
          {shown.map((r) => <WhyRow key={r.product.id} label={r.product.name} to={`${STOCK_PATHS.products}/${r.product.id}`} note={rowNote(r)} value={fmtMoney(r.saving, s.currency)} />)}
          {all && s.rest.count > 0 && <WhyRow label={translate('Diğer {n} ürün', { n: s.rest.count })} value={fmtMoney(s.rest.saving, s.currency)} />}
          {s.items.length > FIRST && <Button onClick={() => setAll(!all)} sx={{ minHeight: 44 }}>{all ? translate('Daha az göster') : translate('Tümünü göster')}</Button>}
        </>
      ) : (
        <Typography color="text.secondary">{translate('{tarih} tarihinden beri kıyaslanan alışlarınızda daha ucuz bir seçenek yoktu.', { tarih: fmtDate(s.range.from) })}</Typography>
      )}
      <Box sx={{ mt: 1 }}>
        <Typography variant="caption" color="text.secondary">
          {translate('Kalite, teslim ve en az sipariş farkı hesaba katılmaz.')}
          {s.unknownSupplier > 0 && ` ${translate('{n} alış satırında tedarikçi yazılmadığı için kıyaslanmadı.', { n: s.unknownSupplier })}`}
        </Typography>
      </Box>
    </Card>
  );
}
