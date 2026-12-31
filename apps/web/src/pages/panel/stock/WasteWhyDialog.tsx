/**
 * Zayi neden değişti: seçili dönem hemen önceki eşit uzunluktaki dönemle
 * kıyaslanır (docs/sozlesme/zayi-neden-degisti.md). Zayinin artması kötüdür;
 * işaretin rengi cironunkinin tersidir.
 */
import { Box, Stack, Typography } from '@mui/material';

import { WhyDialog, WhyReason, WhyReasons, WhyRow, WhySection } from '../../../components/WhyDialog';
import { t } from '../../../i18n';
import { fmtDate, fmtMoney } from '../../../lib/format';
import { productPath, showQty, useWasteWhy, type WasteWhyFilter, type WasteWhyGroup, type WasteWhyProduct } from '../../../lib/stock';
import { signedMoney, whyRange } from '../../../lib/why';

const tone = (n: number) => (n > 0 ? 'error.main' : n < 0 ? 'success.main' : undefined);

function productNote(p: WasteWhyProduct) {
  const qty = (n: number) => showQty(n, p.unit, p.displayUnit);
  if (!p.before.quantity) return t('{miktar}, önceki dönemde yoktu', { miktar: qty(p.after.quantity) });
  if (!p.after.quantity) return t('{miktar} idi, bu dönem yok', { miktar: qty(p.before.quantity) });
  return p.before.quantity === p.after.quantity ? qty(p.after.quantity) : t('{eski} idi, {yeni} oldu', { eski: qty(p.before.quantity), yeni: qty(p.after.quantity) });
}

function Group<T extends WasteWhyGroup>({ title, rows, note, to }: { title: string; rows: { items: T[]; rest: { count: number; diff: number } }; note(r: T): string; to?(r: T): string }) {
  if (!rows.items.length) return null;
  return (
    <WhySection title={title}>
      {rows.items.map((r) => (
        <WhyRow key={r.key} label={r.label} note={note(r)} value={signedMoney(r.diff)} tone={tone(r.diff)} to={to?.(r)} />
      ))}
      {rows.rest.count > 0 && <WhyRow label={t('Diğer {n} satır', { n: rows.rest.count })} value={signedMoney(rows.rest.diff)} tone={tone(rows.rest.diff)} />}
    </WhySection>
  );
}

export function WasteWhyDialog({ filter, onClose }: { filter: WasteWhyFilter; onClose(): void }) {
  const q = useWasteWhy(filter);
  const w = q.data;
  const money = (r: WasteWhyGroup) => t('{eski} idi, {yeni} oldu', { eski: fmtMoney(r.before.cost), yeni: fmtMoney(r.after.cost) });
  const missing = w ? w.unpriced.before + w.unpriced.after : 0;
  return (
    <WhyDialog title={t('Zayi neden değişti?')} error={q.error} retry={() => void q.refetch()} onClose={onClose}>
      {w && (
        <Stack spacing={2.5} sx={{ pt: 1 }}>
          <Box>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
              {t('{donem} dönemi, önceki {onceki} dönemiyle kıyaslandı', { donem: whyRange(w), onceki: whyRange(w.previous) })}
            </Typography>
            <Typography variant="h5" component="p" sx={{ fontVariantNumeric: 'tabular-nums' }}>
              {w.diff === 0 ? t('Zayi maliyeti aynı') : t(w.diff > 0 ? '{tutar} fazla' : '{tutar} az', { tutar: fmtMoney(Math.abs(w.diff)) })}
            </Typography>
            <Typography color="text.secondary">{t('Zayi maliyeti {eski} idi, {yeni} oldu.', { eski: fmtMoney(w.before.cost), yeni: fmtMoney(w.after.cost) })}</Typography>
          </Box>
          {w.diff !== 0 && w.priceEffect !== 0 && (
            <WhySection label={t('Fark nereden geldi')}>
              <WhyRow label={t('Atılan miktar')} value={signedMoney(w.quantityEffect)} tone={tone(w.quantityEffect)} />
              <WhyRow label={t('Alış fiyatının değişmesi')} value={signedMoney(w.priceEffect)} tone={tone(w.priceEffect)} />
              <WhyRow strong label={t('Toplam fark')} value={signedMoney(w.diff)} tone={tone(w.diff)} />
            </WhySection>
          )}
          {(w.bigDay || missing > 0 || (!w.before.count && w.after.count > 0)) && (
            <WhySection title={t('Bunları da dikkate alın')}>
              <WhyReasons
                none=""
                items={[
                  !w.before.count && w.after.count > 0 && <WhyReason key="bos" text={t('Önceki dönemde hiç zayi kaydı yok; yazılmamış olabilir.')} />,
                  w.bigDay && <WhyReason key="gun" text={t('{gun} günü tek başına {tutar} zayi yazıldı.', { gun: fmtDate(w.bigDay.day), tutar: fmtMoney(w.bigDay.cost) })} />,
                  missing > 0 && <WhyReason key="fiyat" text={t('{n} kaydın alış fiyatı yok; tutara katılmadı.', { n: missing })} />,
                ].filter(Boolean)}
              />
            </WhySection>
          )}
          <Group title={t('Ürüne göre')} rows={w.products} note={productNote} to={(p) => productPath(p.key)} />
          <Group title={t('Nedene göre')} rows={w.reasons} note={money} />
          {w.branches.items.length > 1 && <Group title={t('Şubeye göre')} rows={w.branches} note={money} />}
        </Stack>
      )}
    </WhyDialog>
  );
}
