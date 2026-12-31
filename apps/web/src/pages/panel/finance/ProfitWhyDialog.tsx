/**
 * "Kâr neden değişti?": tahmini kârın iki dönem arasındaki farkı; ciro, gider,
 * sabit maliyet ve personel maliyetinin etkisi (docs/sozlesme/kar-neden-degisti.md).
 */
import { Alert, Box, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { type ReactNode, useState } from 'react';

import { Loading } from '../../../components/common';
import { WhyDialog, WhyReason, WhyReasons, WhyRow, WhySection } from '../../../components/WhyDialog';
import { t as translate, tx } from '../../../i18n';
import { type ProfitWhy, type ProfitWhyChanges, type ProfitWhyCompare, useFinanceReport } from '../../../lib/finance';
import { fmtMoney } from '../../../lib/format';
import { signedMoney, whyRange, whyTone } from '../../../lib/why';

const COMPARE: Record<ProfitWhyCompare, string> = { previous: tx('Önceki dönem'), lastYear: tx('Geçen yıl aynı günler') };
const PART: Record<string, string> = {
  revenue: tx('Ciro'), expenses: tx('Giderler'), fixedCosts: tx('Sabit maliyetler'), staffCost: tx('Personel maliyeti'), otherPayments: tx('Diğer ödemeler'), otherCollections: tx('Diğer tahsilatlar'),
};

function Body({ w }: { w: ProfitWhy }) {
  const r = w.result;
  if (!r) return <Alert severity="info">{translate('Para birimleri farklı olduğu için dönemler karşılaştırılmadı.')}</Alert>;
  if (!r.effects.length) return <Typography color="text.secondary">{translate('İki dönemde de ciro ya da gider kaydı yok.')}</Typography>;
  const { hints } = r;
  const money = (n: number) => fmtMoney(n, w.currency);
  const signed = (n: number) => signedMoney(n, w.currency);
  const moved = (i: { before: number; after: number }) => translate('{eski} idi, {yeni} oldu', { eski: money(i.before), yeni: money(i.after) });

  const reasons: ReactNode[] = [];
  const say = (key: string, text: string) => reasons.push(<WhyReason key={key} text={text} />);
  if (hints.noRevenue.after) say('ciro', translate('Bu dönemde ciro kaydı yok.'));
  if (hints.noRevenue.before) say('eski-ciro', translate('Kıyaslanan dönemde ciro kaydı yok.'));
  if (hints.noExpenses.after) say('gider', translate('Bu dönemde hiç gider girilmemiş. Giderler girilince kâr düşer.'));
  if (hints.noExpenses.before) say('eski-gider', translate('Kıyaslanan dönemde hiç gider girilmemiş; o dönemin kârı olduğundan yüksek görünebilir.'));
  if (w.running) say('bugun', translate('Bugün henüz bitmedi; bugünün cirosu ve giderleri eksik olabilir.'));
  // Ay ortasından başlayan dönemde kira yalnız bir yana düşebilir ve bütün farkı tek başına yapar.
  if (!w.spread && !w.from.endsWith('-01') && r.effects.some((e) => e.key === 'fixedCosts' && e.effect)) say('yay', translate('Kira gibi aylık maliyetler dönemlerden yalnız birine düşmüş olabilir. Raporda günlere yayma seçeneğini açıp yeniden bakın.'));
  if (hints.pendingFixedCosts > 0) say('bekleyen', translate('Sabit maliyetlerin {tutar} kadarı henüz ödenmedi; beklenen tutarla hesaplandı.', { tutar: money(hints.pendingFixedCosts) }));
  if (hints.staff === 'EXCLUDED') say('personel', translate('Personel maliyeti kıyasa girmedi.'));
  if (hints.staff === 'INCOMPLETE') say('personel', translate('Personel maliyeti eksik olduğu için fark kesin değil.'));

  // Dökümde de kâra etkisi yazılır: artan gider eksidir, üstteki hesapla aynı yönü gösterir.
  const list = (title: string, d: ProfitWhyChanges, to?: (key: string) => string) => d.items.length > 0 && (
    <WhySection title={title}>
      {d.items.map((i) => <WhyRow key={i.key} label={i.name ?? '–'} to={to?.(i.key)} note={moved(i)} value={signed(-i.diff)} tone={whyTone(-i.diff)} />)}
      {d.rest.count > 0 && <WhyRow label={translate('Diğer {n}', { n: d.rest.count })} value={signed(-d.rest.diff)} />}
    </WhySection>
  );
  return (
    <Stack spacing={2.5}>
      <Box>
        <Typography variant="h5" component="p" sx={{ fontVariantNumeric: 'tabular-nums', color: whyTone(r.diff) }}>
          {r.diff === 0 ? translate('Kâr aynı') : translate(r.diff < 0 ? tx('{tutar} az') : tx('{tutar} fazla'), { tutar: money(Math.abs(r.diff)) })}
        </Typography>
        <Typography color="text.secondary">{translate('Tahmini kâr {eski} idi, {yeni} oldu.', { eski: money(r.before.profit), yeni: money(r.after.profit) })}</Typography>
      </Box>
      <WhySection label={translate('Fark nereden geldi')}>
        {r.effects.map((e) => <WhyRow key={e.key} label={translate(PART[e.key] ?? e.key)} note={moved(e)} value={signed(e.effect)} tone={whyTone(e.effect)} />)}
        <WhyRow strong label={translate('Kâra toplam etkisi')} value={signed(r.diff)} />
      </WhySection>
      {reasons.length > 0 && <WhySection title={translate('Bunları da dikkate alın')}><WhyReasons items={reasons} none="" /></WhySection>}
      {list(translate('Gider türleri'), r.categories)}
      {list(translate('Sabit maliyetler'), r.fixedCosts, (key) => `/panel/finans/sabit-maliyetler/${key}`)}
    </Stack>
  );
}

export function ProfitWhyDialog({ params, branchName, spread, onClose }: { params: Record<string, string>; branchName?: string; spread: boolean; onClose(): void }) {
  const [compare, setCompare] = useState<ProfitWhyCompare>('previous');
  const why = useFinanceReport<ProfitWhy>('profit-why', { ...params, spread, compare });
  const w = why.data;
  return (
    <WhyDialog title={branchName ? translate('{sube}: kâr neden değişti?', { sube: branchName }) : translate('Kâr neden değişti?')} error={why.error} retry={() => void why.refetch()} onClose={onClose}
      task={w?.result && w.result.diff < 0 && params.branchId ? { branchId: params.branchId, title: translate('Kâr düşüşünü araştır'), description: `${whyRange(w)} · ${fmtMoney(w.result.diff, w.currency)}` } : undefined}>
      <Box sx={{ pt: 1 }}>
        <TextField select fullWidth size="small" label={translate('Neyle kıyaslansın')} value={compare} onChange={(e) => setCompare(e.target.value as ProfitWhyCompare)}
          sx={{ mb: 0.5, '& .MuiSelect-select.MuiSelect-select': { minHeight: 44, boxSizing: 'border-box', display: 'flex', alignItems: 'center' } }}>
          {(Object.keys(COMPARE) as ProfitWhyCompare[]).map((k) => <MenuItem key={k} value={k}>{translate(COMPARE[k])}</MenuItem>)}
        </TextField>
        {w && <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>{translate('{donem}, {onceki} ile kıyaslandı', { donem: whyRange(w), onceki: whyRange(w.previous) })}</Typography>}
        {w ? <Body w={w} /> : !why.error && <Loading />}
      </Box>
    </WhyDialog>
  );
}
