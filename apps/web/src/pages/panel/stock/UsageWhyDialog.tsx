/**
 * Tüketim neden değişti: malzemenin gerçek kullanımı hemen önceki eşit
 * uzunluktaki dönemle kıyaslanır (docs/sozlesme/tuketim-neden-degisti.md).
 * Çok satış iyi, zayi ve eksik kötüdür; renk yalnız kaybı ve adet başına
 * kullanımı işaretler.
 */
import { Box, Stack, Typography } from '@mui/material';

import { WhyDialog, WhyReason, WhyReasons, WhyRow, WhySection } from '../../../components/WhyDialog';
import { t } from '../../../i18n';
import { fmtDate, fmtMoney } from '../../../lib/format';
import { fmtQty, STOCK_PATHS } from '../../../lib/stock';
import { STOCK2_PATHS, useUsageWhy, type UsageWhyItem } from '../../../lib/stock2';
import { whyRange } from '../../../lib/why';

const lossTone = (n: number) => (n > 0 ? 'error.main' : n < 0 ? 'success.main' : undefined);
const SMALL: Record<string, string> = { kg: 'g', lt: 'ml', L: 'ml', l: 'ml' };

/** Bir adetteki miktar: 0,018 lt yerine 18 ml. */
export function perItemQty(n: number, unit: string): string {
  const small = SMALL[unit];
  return small && Math.abs(n) < 1 ? `${fmtQty(Math.round(n * 10_000) / 10)} ${small}` : `${fmtQty(Math.round(n * 10_000) / 10_000)} ${unit}`;
}

export function UsageWhyDialog({ productId, filter, onClose }: { productId: string; filter: { from?: string; to?: string; branchId?: string; warehouseId?: string }; onClose(): void }) {
  const q = useUsageWhy(productId, filter);
  const w = q.data;
  const unit = w?.product.unit ?? '';
  const qty = (n: number) => `${fmtQty(n)} ${unit}`;
  const signed = (n: number) => (n > 0 ? qty(-n).replace(/[-−]/, '+') : qty(n));
  const sold = (n: number) => t('{n} adet', { n: fmtQty(n) });
  const note = (i: UsageWhyItem) => {
    const count = !i.before.soldQuantity ? t('{miktar}, önceki dönemde yoktu', { miktar: sold(i.after.soldQuantity) })
      : !i.after.soldQuantity ? t('{miktar} idi, bu dönem yok', { miktar: sold(i.before.soldQuantity) })
        : i.before.soldQuantity === i.after.soldQuantity ? sold(i.after.soldQuantity)
          : t('{eski} idi, {yeni} oldu', { eski: sold(i.before.soldQuantity), yeni: sold(i.after.soldQuantity) });
    if (!i.perItemEffect) return count;
    return `${count} · ${t('bir adette {eski} yerine {yeni}', { eski: perItemQty(i.before.quantity / i.before.soldQuantity, unit), yeni: perItemQty(i.after.quantity / i.after.soldQuantity, unit) })}`;
  };
  const rows = w
    ? [
        { key: 'sold', label: t('Satılan adet'), value: w.effects.sold },
        { key: 'perItem', label: t('Bir adette kullanılan miktar'), value: w.effects.perItem, tone: lossTone(w.effects.perItem), to: `${STOCK2_PATHS.recipes}?malzeme=${productId}` },
        { key: 'waste', label: t('Zayi'), value: w.effects.waste, tone: lossTone(w.effects.waste), to: `${STOCK_PATHS.wastes}?ara=${encodeURIComponent(w.product.name)}&bas=${w.from}&bit=${w.to}` },
        { key: 'count', label: t('Sayım farkı'), value: w.effects.count, tone: lossTone(w.effects.count), to: STOCK2_PATHS.counts },
        { key: 'unmatched', label: t('Ürüne bağlanamayan satış'), value: w.effects.unmatched },
      ].filter((r) => r.value !== 0)
    : [];
  const empty = w && !w.before.actual && !w.before.recipe && !w.before.waste && !w.before.count;
  return (
    <WhyDialog title={w ? t('{urun} kullanımı neden değişti?', { urun: w.product.name }) : t('Neden değişti?')} error={q.error} retry={() => void q.refetch()} onClose={onClose}>
      {w && (
        <Stack spacing={2.5} sx={{ pt: 1 }}>
          <Box>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
              {t('{donem} dönemi, önceki {onceki} dönemiyle kıyaslandı', { donem: whyRange(w), onceki: whyRange(w.previous) })}
            </Typography>
            <Typography variant="h5" component="p" sx={{ fontVariantNumeric: 'tabular-nums' }}>
              {w.diff === 0 ? t('Kullanım aynı') : t(w.diff > 0 ? '{tutar} fazla' : '{tutar} az', { tutar: qty(Math.abs(w.diff)) })}
            </Typography>
            <Typography color="text.secondary">
              {t('Gerçek kullanım {eski} idi, {yeni} oldu.', { eski: qty(w.before.actual), yeni: qty(w.after.actual) })}
              {w.before.value !== null && w.after.value !== null && ` ${t('Tutarı {eski} idi, {yeni} oldu.', { eski: fmtMoney(w.before.value), yeni: fmtMoney(w.after.value) })}`}
            </Typography>
          </Box>
          {(w.deductSince || empty) && (
            <WhyReasons
              none=""
              items={[
                w.deductSince ? <WhyReason key="since" text={t('Satıştan düşüm {gun} günü açıldı; önceki dönem eksik sayılmış olabilir.', { gun: fmtDate(w.deductSince) })} /> : null,
                empty && !w.deductSince ? <WhyReason key="empty" text={t('Önceki dönemde bu malzemenin kullanım kaydı yok.')} /> : null,
              ].filter(Boolean)}
            />
          )}
          {rows.length > 0 && (
            <WhySection title={t('Fark nereden geldi')}>
              {rows.map((r) => <WhyRow key={r.key} label={r.label} value={signed(r.value)} tone={r.tone} to={r.to} />)}
              {rows.length > 1 && <WhyRow strong label={t('Toplam fark')} value={signed(w.diff)} />}
            </WhySection>
          )}
          {w.items.length > 0 && (
            <WhySection title={t('Hangi ürünler etkiledi')}>
              {w.items.map((i) => <WhyRow key={i.key} label={i.name} note={note(i)} value={signed(i.diff)} />)}
              {w.rest.count > 0 && <WhyRow label={t('Diğer {n} satır', { n: w.rest.count })} value={signed(w.rest.diff)} />}
              <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
                {t('Aynı fişte bu malzemeyi kullanan birkaç ürün varsa aralarındaki pay bugünkü reçeteden hesaplanır.')}
              </Typography>
            </WhySection>
          )}
        </Stack>
      )}
    </WhyDialog>
  );
}
