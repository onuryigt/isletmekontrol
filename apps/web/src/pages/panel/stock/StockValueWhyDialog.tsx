/**
 * "Stok değeri neden değişti?": seçilen günden bugüne stok değerinin farkı;
 * alış, satış, zayi, sayım, transfer, üretim ve alış fiyatının değişmesi
 * (docs/sozlesme/stok-degeri-neden-degisti.md). Süzgeçler sayfanınkiyle
 * aynıdır; adres pencereyi tuttuğu için geri dönünce açık kalır.
 */
import { Box, Stack, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';

import { Loading } from '../../../components/common';
import { WhyDialog, WhyReason, WhyReasons, WhyRow, WhySection } from '../../../components/WhyDialog';
import { t as translate, tx } from '../../../i18n';
import { fmtMoney, fmtPct } from '../../../lib/format';
import { showQty, STOCK_PATHS, stockQs, type StockValueEffectKey, type StockValueProduct, useStockValueWhy } from '../../../lib/stock';
import { signedMoney, whyRange } from '../../../lib/why';

const EFFECT: Record<StockValueEffectKey, string> = {
  purchase: tx('Alış ve giriş'),
  sale: tx('Satış'),
  waste: tx('Zayi'),
  count: tx('Sayım düzeltmesi'),
  transfer: tx('Transfer'),
  production: tx('Üretim'),
  adjustment: tx('Açılış ve elle düzeltme'),
  price: tx('Alış fiyatının değişmesi'),
  costGap: tx('Fiyatı sonradan girilen ya da silinen ürünler'),
};
const NOTE: Partial<Record<StockValueEffectKey, string>> = { price: tx('Başta elinizde olan malın bugünkü fiyatla farkı'), transfer: tx('Yoldaki mal değere girmez') };

/** Hareketler sayfasında aynı türler; fiyat değişiminin hareketi yoktur. */
const TYPES: Partial<Record<StockValueEffectKey, string>> = {
  purchase: 'PURCHASE,PURCHASE_REVERSAL',
  sale: 'SALE,SALE_REVERSAL',
  waste: 'WASTE,WASTE_REVERSAL',
  count: 'COUNT_CORRECTION',
  transfer: 'TRANSFER_OUT,TRANSFER_IN,TRANSFER_REVERSAL',
  production: 'PRODUCTION_CONSUME,PRODUCTION_OUTPUT,PRODUCTION_REVERSAL',
  adjustment: 'OPENING,ADJUSTMENT,RESET',
};

export const WHY_DAYS = ['7', '30', '90'] as const;
export type WhyDays = (typeof WHY_DAYS)[number];

export interface StockValueFilter {
  businessId?: string;
  branchId?: string;
  warehouseId?: string;
  categoryId?: string;
  q?: string;
  critical?: boolean;
}

function productNote(p: StockValueProduct): string {
  const qty = (n: number) => showQty(n, p.unit, p.displayUnit);
  const parts = [p.before.quantity === p.after.quantity ? qty(p.after.quantity) : translate('{eski} idi, {yeni} oldu', { eski: qty(p.before.quantity), yeni: qty(p.after.quantity) })];
  if (p.cause === 'costGap') parts.push(translate(p.after.cost === null ? tx('alış fiyatı silindi') : tx('alış fiyatı önceden yoktu')));
  else if (p.before.cost && p.after.cost !== null && p.before.quantity !== 0) {
    const pct = (p.after.cost / p.before.cost - 1) * 100;
    if (Math.abs(pct) >= 0.1) parts.push(translate(pct > 0 ? tx('alış fiyatı {oran} arttı') : tx('alış fiyatı {oran} düştü'), { oran: fmtPct(Math.abs(pct)) }));
  }
  return parts.join(' · ');
}

/** Stok değerinin artması tek başına iyi ya da kötü değildir: tutarlar renksiz yazılır. */
export function StockValueWhyDialog({ filter, movements, days, onDays, onClose }: { filter: StockValueFilter; /** Hareketler sayfası aynı kapsamı gösterebiliyor mu? */ movements: boolean; days: WhyDays; onDays(d: WhyDays): void; onClose(): void }) {
  const why = useStockValueWhy({ ...filter, days });
  // Gün değişince önceki yanıt yeni seçimin altında durmaz.
  const w = why.isPlaceholderData ? undefined : why.data;
  // Hareketler sayfası kategori, arama ve kritik süzgecini buradaki gibi uygulamaz; bağlantı yanlış toplam gösterirdi.
  const link = (types?: string) => (w && types && movements && !filter.categoryId && !filter.q && !filter.critical ? `${STOCK_PATHS.movements}${stockQs({ sube: filter.branchId, depo: filter.warehouseId, tur: types, bas: w.firstDay, bit: w.to })}` : undefined);
  return (
    <WhyDialog title={translate('Stok değeri neden değişti?')} error={why.error} retry={() => void why.refetch()} onClose={onClose}>
      <Stack spacing={2.5} sx={{ pt: 1 }}>
        <ToggleButtonGroup exclusive fullWidth value={days} onChange={(_, v: WhyDays | null) => v && onDays(v)} aria-label={translate('Kıyaslanacak gün')}>
          {WHY_DAYS.map((d) => (
            <ToggleButton key={d} value={d} sx={{ minHeight: 44 }}>{translate('{n} gün önce', { n: Number(d) })}</ToggleButton>
          ))}
        </ToggleButtonGroup>
        {!w && !why.error && <Loading />}
        {w && (
          <>
            <Box>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>{translate('{tarih} gün sonu ile bugün kıyaslandı', { tarih: whyRange({ from: w.from, to: w.from }) })}</Typography>
              <Typography variant="h5" component="p" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                {w.diff === 0 ? translate('Stok değeri aynı') : translate(w.diff < 0 ? tx('{tutar} az') : tx('{tutar} fazla'), { tutar: fmtMoney(Math.abs(w.diff)) })}
              </Typography>
              <Typography color="text.secondary">{translate('Stok değeri {eski} idi, {yeni} oldu.', { eski: fmtMoney(w.before), yeni: fmtMoney(w.after) })}</Typography>
            </Box>
            {w.effects.length > 0 && (
              <WhySection label={translate('Fark nereden geldi')}>
                {w.effects.map((e) => (
                  <WhyRow key={e.key} label={translate(EFFECT[e.key] ?? e.key)} note={[NOTE[e.key] && translate(NOTE[e.key]!), translate('{n} ürün', { n: e.products })].filter(Boolean).join(' · ')} value={signedMoney(e.effect)} to={link(TYPES[e.key])} />
                ))}
                <WhyRow strong label={translate('Toplam fark')} value={signedMoney(w.diff)} />
                <Typography variant="caption" color="text.secondary">{translate('Giren ve çıkan mal bugünkü alış fiyatıyla yazılır; alış faturasındaki tutardan farklı olabilir.')}</Typography>
              </WhySection>
            )}
            {w.unpriced > 0 && (
              <WhySection title={translate('Bunları da dikkate alın')}>
                <WhyReasons items={[<WhyReason key="fiyat" text={translate('{n} ürünün alış fiyatı yok; elinizdeki miktarı değere katılmadı.', { n: w.unpriced })} />]} none="" />
              </WhySection>
            )}
            {w.products.items.length > 0 && (
              <WhySection title={translate('En çok değişen ürünler')}>
                {w.products.items.map((p) => <WhyRow key={p.productId} label={p.productName} note={productNote(p)} value={signedMoney(p.diff)} to={`${STOCK_PATHS.products}/${p.productId}`} />)}
                {w.products.rest.count > 0 && <WhyRow label={translate('Diğer {n} ürün', { n: w.products.rest.count })} value={signedMoney(w.products.rest.diff)} />}
              </WhySection>
            )}
          </>
        )}
      </Stack>
    </WhyDialog>
  );
}
