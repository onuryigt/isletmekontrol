/**
 * "Ciro neden değişti?": iki dönemin farkı önce fiş sayısı, fiş ortalaması ve
 * iadeye, sonra şube, kanal, saat ve ürüne ayrılır.
 */
import { Alert, Box, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { type ReactNode, useState } from 'react';

import { Loading } from '../../components/common';
import { WhyDialog, WhyReason, WhyReasons, WhyRow, WhySection } from '../../components/WhyDialog';
import { t as translate, tx } from '../../i18n';
import { fmtDate, fmtMoney, fmtNumber } from '../../lib/format';
import { type RevenueWhy, type RevenueWhyChange, type RevenueWhyDimension, type RevenueWhyScope, useRevenueWhy, type WhyCompare } from '../../lib/revenueWhy';

const COMPARE: Record<WhyCompare, string> = { week: tx('Haftanın aynı günleri'), previous: tx('Önceki dönem'), lastYear: tx('Geçen yıl aynı günler') };
const ORDER_TYPE: Record<string, string> = { DINE_IN: tx('Masalı'), TAKEAWAY: tx('Gel-al'), DELIVERY: tx('Paket'), '': tx('Kanal bilgisi yok') };
const tone = (n: number) => (n < 0 ? 'error.main' : n > 0 ? 'success.main' : undefined);
const range = (r: { from: string; to: string }) => (r.from === r.to ? fmtDate(r.from) : `${fmtDate(r.from)} – ${fmtDate(r.to)}`);
const hour = (key: string) => `${key.padStart(2, '0')}:00–${String((Number(key) + 1) % 24).padStart(2, '0')}:00`;

function Body({ w }: { w: RevenueWhy }) {
  const r = w.result;
  if (!r) return <Alert severity="info">{translate('Para birimleri farklı olduğu için dönemler karşılaştırılmadı.')}</Alert>;
  const { before, after, hints } = r;
  const money = (n: number) => fmtMoney(n, w.currency);
  // Artı, eksinin durduğu yere konur: Arapçada ikisi de rakamın aynı yanında kalır.
  const signed = (n: number) => (n > 0 ? money(-n).replace(/[-−]/, '+') : money(n));
  const moved = (a: string, b: string) => translate('{eski} idi, {yeni} oldu', { eski: a, yeni: b });
  if (!before.receipts && !after.receipts) return <Typography color="text.secondary">{translate('İki dönemde de satış yok.')}</Typography>;

  const days = (Date.parse(w.period.to) - Date.parse(w.period.from)) / 86_400_000 + 1;
  const reasons: ReactNode[] = [];
  if (!before.receipts) reasons.push(<WhyReason key="none" text={translate('Kıyaslanan dönemde hiç satış yok.')} />);
  if (hints.laterSales > 0) reasons.push(<WhyReason key="later" text={translate('Gün henüz bitmedi. Kıyaslanan dönemde bu saatten sonra {tutar} satılmıştı.', { tutar: money(hints.laterSales) })} />);
  if (w.compare !== 'week' && days % 7 !== 0) reasons.push(<WhyReason key="weekday" text={translate('İki dönemde haftanın günleri aynı değil. Hafta sonu farkı yanıltmasın diye haftanın aynı günleriyle de kıyaslayın.')} />);
  for (const b of hints.fewerDays) reasons.push(<WhyReason key={b.branchId} text={translate('{sube}: {yeni} gün satış var, öncekinde {eski} gün vardı.', { sube: b.name, yeni: b.after, eski: b.before })} />);
  if (after.discount > before.discount) reasons.push(<WhyReason key="discount" text={translate('İndirim {tutar} arttı.', { tutar: money(after.discount - before.discount) })} />);
  if (after.cancelled > before.cancelled) reasons.push(<WhyReason key="cancelled" text={translate('İptal edilen fişler {tutar} arttı. İptal ciroya girmez.', { tutar: money(after.cancelled - before.cancelled) })} />);

  const list = <T extends RevenueWhyChange>(title: string, d: RevenueWhyDimension<T>, name: (i: T) => string, note: (i: T) => string = (i) => moved(money(i.before), money(i.after)), min = 1) => d.items.length >= min && (
    <WhySection title={title}>
      {d.items.map((i) => <WhyRow key={i.key} label={name(i)} note={note(i)} value={signed(i.diff)} tone={tone(i.diff)} />)}
      {d.rest.count > 0 && <WhyRow label={translate('Diğer {n}', { n: d.rest.count })} value={signed(d.rest.diff)} />}
    </WhySection>
  );
  return (
    <Stack spacing={2.5}>
      <Box>
        <Typography variant="h5" component="p" sx={{ fontVariantNumeric: 'tabular-nums', color: tone(r.diff) }}>
          {r.diff === 0 ? translate('Ciro aynı') : translate(r.diff < 0 ? tx('{tutar} az') : tx('{tutar} fazla'), { tutar: money(Math.abs(r.diff)) })}
        </Typography>
        <Typography color="text.secondary">{translate('Net ciro {eski} idi, {yeni} oldu.', { eski: money(before.net), yeni: money(after.net) })}</Typography>
      </Box>
      <WhySection label={translate('Fark nereden geldi')}>
        <WhyRow label={translate('Fiş sayısı')} note={moved(fmtNumber(before.receipts), fmtNumber(after.receipts))} value={signed(r.split.receipts)} tone={tone(r.split.receipts)} />
        <WhyRow label={translate('Fiş ortalaması')} note={`${moved(money(before.avgBasket), money(after.avgBasket))}${before.receipts && after.receipts && before.itemsPerReceipt !== after.itemsPerReceipt ? ` · ${translate('fişte {eski} ürün yerine {yeni}', { eski: fmtNumber(before.itemsPerReceipt, 1), yeni: fmtNumber(after.itemsPerReceipt, 1) })}` : ''}`} value={signed(r.split.basket)} tone={tone(r.split.basket)} />
        {(before.returns > 0 || after.returns > 0) && <WhyRow label={translate('İade')} note={moved(money(before.returns), money(after.returns))} value={signed(r.split.returns)} tone={tone(r.split.returns)} />}
        <WhyRow strong label={translate('Toplam fark')} value={signed(r.diff)} />
      </WhySection>
      {reasons.length > 0 && <WhySection title={translate('Bunları da dikkate alın')}><WhyReasons items={reasons} none="" /></WhySection>}
      {list(translate('Şubeler'), r.branches, (i) => i.name ?? '–', undefined, 2)}
      {list(translate('Ürünler'), r.products, (i) => i.name ?? '–', (i) => i.beforeQty === 0 && i.afterQty === 0 ? moved(money(i.before), money(i.after)) : translate('{eski} adetten {yeni} adede', { eski: fmtNumber(i.beforeQty, 1), yeni: fmtNumber(i.afterQty, 1) }))}
      {list(translate('Saatler'), r.hours, (i) => hour(i.key))}
      {list(translate('Satış kanalı'), r.channels, (i) => i.name ?? (i.key in ORDER_TYPE ? translate(ORDER_TYPE[i.key]) : i.key), undefined, 2)}
    </Stack>
  );
}

export function RevenueWhyDialog({ scope, compare: first, onClose }: { scope: RevenueWhyScope; compare: WhyCompare; onClose(): void }) {
  const [compare, setCompare] = useState(first);
  const why = useRevenueWhy(scope, compare);
  const w = why.data;
  return (
    <WhyDialog title={translate('Ciro neden değişti?')} error={why.error} retry={() => void why.refetch()} onClose={onClose}
      task={w?.result && w.result.diff < 0 && scope.branchId ? { branchId: scope.branchId, title: translate('Ciro düşüşünü araştır'), description: `${range(w.period)} · ${fmtMoney(w.result.diff, w.currency)}` } : undefined}>
      <Box sx={{ pt: 1 }}>
        <TextField select fullWidth size="small" label={translate('Neyle kıyaslansın')} value={compare} onChange={(e) => setCompare(e.target.value as WhyCompare)} sx={{ mb: 0.5, '& .MuiSelect-select.MuiSelect-select': { minHeight: 44, boxSizing: 'border-box', display: 'flex', alignItems: 'center' } }}>
          {(Object.keys(COMPARE) as WhyCompare[]).map((k) => <MenuItem key={k} value={k}>{translate(COMPARE[k])}</MenuItem>)}
        </TextField>
        {w && <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>{translate('{donem}, {onceki} ile kıyaslandı', { donem: range(w.period), onceki: range(w.previous) })}</Typography>}
        {w ? <Body w={w} /> : !why.error && <Loading />}
      </Box>
    </WhyDialog>
  );
}
