/**
 * Her hafta aynı gün atılan ürünler: hangi gün, dört haftanın kaçında, genelde
 * ne kadar (docs/sozlesme/zayi-ayni-gun.md). Fazlalıktan atılıyorsa o gün için
 * azaltılabilecek miktarı söyler; kaydı ve kararı kişi verir.
 */
import { Box, Button, Collapse, Stack, Typography } from '@mui/material';
import { useId, useState } from 'react';

import { ErrorAlert } from '../../../components/common';
import { QuickTaskButton, type QuickTaskProps } from '../../../components/QuickTask';
import { dateFormat, t } from '../../../i18n';
import { isOldServer } from '../../../lib/accountCollection';
import { fmtMoney } from '../../../lib/format';
import { useAccountQuery } from '../../../lib/queries';
import { showQty, stockQs, type UnitRef } from '../../../lib/stock';

export interface WeekdayWaste {
  productId: string;
  productName: string;
  branchId: string;
  branchName: string;
  unit: UnitRef;
  displayUnit: UnitRef | null;
  days: { weekday: number; hits: number; usual: number; least: number; /** Günün en çok yazılan nedeni; eski sunucuda yok. */ reasonName?: string; surplus?: boolean }[];
  weeklyCost: number | null;
  reasonId: string;
  reasonName: string;
  surplus: boolean;
  canAssign: boolean;
}
export interface WeekdayWastes { from: string; to: string; weeks: number; more: number; items: WeekdayWaste[] }

/** 1 Pazartesi … 7 Pazar; 5 Ocak 2026 pazartesidir. */
const dayName = (weekday: number) => dateFormat({ weekday: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2026, 0, 4 + weekday)));
const qty = (r: WeekdayWaste, n: number) => showQty(n, r.unit, r.displayUnit);
const dayLine = (r: WeekdayWaste, d: WeekdayWaste['days'][number], weeks: number) =>
  t('{gun}: {hafta} haftanın {n} tanesinde, genelde {miktar}', { gun: dayName(d.weekday), hafta: weeks, n: d.hits, miktar: qty(r, d.usual) });
const leastLine = (r: WeekdayWaste, d: WeekdayWaste['days'][number]) => t('{gun}: atıldığı her hafta en az {miktar}', { gun: dayName(d.weekday), miktar: qty(r, d.least) });
/** Azaltma yalnız fazlalıktan atılan günlere önerilir; ötekilerde önce nedene bakılır. */
const adviceLines = (r: WeekdayWaste) => {
  const extra = r.days.filter((d) => d.surplus ?? r.surplus);
  const other = r.days.filter((d) => !extra.includes(d));
  const names = (list: WeekdayWaste['days']) => list.map((d) => dayName(d.weekday)).join(', ');
  return [
    ...(new Set(r.days.map((d) => d.reasonName)).size > 1
      ? r.days.map((d) => t('{gun}: en çok yazılan neden {neden}', { gun: dayName(d.weekday), neden: d.reasonName ?? '' }))
      : [t('En çok yazılan neden: {neden}', { neden: r.reasonName })]),
    ...extra.map((d) => leastLine(r, d)),
    ...(!extra.length
      ? [t('Neden fazlalık değil; önce bu günlerde ne olduğuna bakın.')]
      : !other.length
        ? [t('Bu günlere kalan miktar fazla. Hazırlığı ya da siparişi en az bu kadar azaltmayı deneyin.')]
        : [t('Fazla kalan günler: {gunler}. Hazırlığı ya da siparişi o günlerde en az bu kadar azaltmayı deneyin.', { gunler: names(extra) }), t('Neden fazlalık değil, önce ne olduğuna bakın: {gunler}.', { gunler: names(other) })]),
  ];
};

const taskOf = (r: WeekdayWaste, weeks: number): QuickTaskProps => ({
  branchId: r.branchId,
  title: t('Her hafta aynı gün atılan ürün: {urun}', { urun: r.productName }),
  about: `${r.productName}, ${r.branchName}`,
  // Maliyeti görevde yazmaz: görevi alan kişi görmeyebilir.
  description: [...r.days.map((d) => dayLine(r, d, weeks)), ...adviceLines(r)].join('\n'),
});

function Row({ r, weeks, branch, onShow }: { r: WeekdayWaste; weeks: number; branch: boolean; onShow(r: WeekdayWaste): void }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  return (
    <Box component="li" sx={{ py: 1, borderTop: 1, borderColor: 'divider', overflowWrap: 'anywhere' }}>
      <Typography variant="body2" fontWeight={600}>
        <bdi>{r.productName}</bdi>
        {branch && <> · <bdi>{r.branchName}</bdi></>}
      </Typography>
      {r.days.map((d) => <Typography key={d.weekday} variant="body2">{dayLine(r, d, weeks)}</Typography>)}
      {!!r.weeklyCost && <Typography variant="body2" color="text.secondary">{t('Haftada yaklaşık {tutar}', { tutar: fmtMoney(r.weeklyCost) })}</Typography>}
      <Stack direction="row" alignItems="center" flexWrap="wrap" columnGap={1.5}>
        {r.canAssign && <QuickTaskButton {...taskOf(r, weeks)} />}
        <Button size="small" color="inherit" aria-expanded={open} aria-controls={id} aria-label={t('Ayrıntı: {is}', { is: `${r.productName}, ${r.branchName}` })} onClick={() => setOpen(!open)} sx={{ minHeight: 44 }}>{open ? t('Ayrıntıyı gizle') : t('Ayrıntı')}</Button>
      </Stack>
      <Collapse in={open} id={id} unmountOnExit>
        <Stack spacing={0.5} alignItems="flex-start" sx={{ typography: 'body2', color: 'text.secondary' }}>
          {adviceLines(r).map((line) => <span key={line}>{line}</span>)}
          <Button size="small" onClick={() => onShow(r)} sx={{ minHeight: 44, marginInlineStart: -1.5 }}>{t('Bu ürünün kayıtlarını göster')}</Button>
        </Stack>
      </Collapse>
    </Box>
  );
}

export function WasteWeekdays({ filter, onShow }: { filter: { branchId?: string; warehouseId?: string; reasonId?: string; q?: string }; onShow(r: WeekdayWaste, range: { from: string; to: string }): void }) {
  const id = useId();
  const [all, setAll] = useState(false);
  const qs = stockQs(filter);
  const q = useAccountQuery<WeekdayWastes>('stock-wastes', `/stock/wastes/weekdays${qs}`, true, ['weekdays', qs]);
  // Eski sunucuda adres yoktur: bölüm hiç çizilmez.
  if (q.error) return isOldServer(q.error) ? null : <ErrorAlert error={q.error} onRetry={() => void q.refetch()} />;
  const data = q.data;
  if (!data?.items.length) return null;
  const branch = new Set(data.items.map((r) => r.branchId)).size > 1;
  return (
    <Box component="section" aria-labelledby={id} sx={{ mb: 2 }}>
      <Typography id={id} variant="subtitle1" component="h2" fontWeight={600}>{t('Her hafta aynı gün atılanlar')}</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 0.5 }}>{t('Son {hafta} haftada aynı gün en az üç kez zayi yazılan ürünler. Tarih ve durum süzgecinden etkilenmez.', { hafta: data.weeks })}</Typography>
      <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0 }}>
        {(all ? data.items : data.items.slice(0, 3)).map((r) => <Row key={`${r.productId}-${r.branchId}`} r={r} weeks={data.weeks} branch={branch} onShow={(x) => onShow(x, data)} />)}
      </Box>
      {data.items.length > 3 && <Button size="small" onClick={() => setAll(!all)} sx={{ minHeight: 44 }}>{all ? t('Daha az göster') : t('Hepsini göster ({n})', { n: data.items.length })}</Button>}
      {all && data.more > 0 && <Typography variant="body2" color="text.secondary">{t('{n} ürün daha var; şube ya da depo seçerek daraltın.', { n: data.more })}</Typography>}
    </Box>
  );
}
