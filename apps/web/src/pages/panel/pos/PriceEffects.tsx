/**
 * Fiyatı artan ürünlerin satışı: zamdan önceki ve sonraki haftalar, şubenin adisyon sayısındaki değişim ayrılarak
 * (docs/sozlesme/fiyat-artisi-etkisi.md). Söylenecek bir şey yoksa ya da sunucu eskiyse görünmez.
 */
import { Box, Button, Card, Stack, Typography } from '@mui/material';
import { useId, useState } from 'react';

import { ErrorAlert } from '../../../components/common';
import { t, withSign } from '../../../i18n';
import { isOldServer } from '../../../lib/accountCollection';
import { fmtDate, fmtMoney, fmtMoneyWhole, fmtNumber, fmtPct } from '../../../lib/format';
import { can } from '../../../lib/permissions';
import { useAccountQuery } from '../../../lib/queries';
import { useAccess } from '../../../lib/session';

/** İlk bakışta gösterilen satır sayısı. */
const FIRST = 3;

export interface PriceEffectItem {
  menuItemId: string;
  name: string;
  saleUnit: string;
  day: string;
  oldPrice: number;
  newPrice: number;
  branchNames: string[];
  verdict: 'HELD' | 'BETTER' | 'SAME' | 'WORSE';
  change: number;
  expectedPerDay: number;
  perDay: number;
  monthly: number;
  basis: 'PROFIT' | 'REVENUE';
  /** Aynı kategoride fiyatı değişmeyen ürünlerin değişimi, yüzde; kıyaslanacak ürün yoksa null. */
  category: number | null;
  /** Düşüşünün bir bölümü kategoriye sayıldı; eski sunucuda yoktur. */
  excused?: boolean;
  /** Günlük adisyon sayısının değişimi, yüzde. */
  tickets: number;
}
export interface PriceEffectList { currency: string; costKnown: boolean; items: PriceEffectItem[] }

/** Bu orandan küçük değişim söylenmez. */
const SAID = -10;

function resultText(i: PriceEffectItem): string {
  const category = i.category !== null && i.category <= SAID && i.excused !== false ? t('Aynı kategorideki öteki ürünler de {oran} düştü; o kadarı zamdan sayılmadı.', { oran: fmtPct(-i.category, 0) }) : '';
  if (i.verdict === 'HELD') {
    const held = i.tickets <= SAID ? t('Zamdan dolayı belirgin bir düşüş yok; günlük adisyon sayısı {oran} azaldı.', { oran: fmtPct(-i.tickets, 0) }) : t('Satışında zamdan dolayı belirgin bir düşüş yok.');
    return `${held} ${category}`.trim();
  }
  const qty = (n: number) => (i.saleUnit === 'KG' ? t('{n} kg', { n: fmtNumber(n, 1) }) : t('{n} adet', { n: fmtNumber(n, 1) }));
  const fall = t('Satışı {oran} düştü: günde {beklenen} beklenirken {satilan} satıldı.', { oran: fmtPct(-i.change, 0), beklenen: qty(i.expectedPerDay), satilan: qty(i.perDay) });
  const profit = i.basis === 'PROFIT';
  const money = {
    WORSE: profit ? (i.category === null ? t('Kazancı da azaldı.') : t('Kazancı da azaldı; fiyatı yeniden düşünün.')) : t('Cirosu da azaldı. Maliyeti bilinmediği için kâr söylenemiyor.'),
    SAME: profit ? t('Kazancı aşağı yukarı aynı kaldı.') : t('Cirosu aşağı yukarı aynı kaldı.'),
    BETTER: profit ? t('Yine de daha çok kazandırıyor.') : t('Yine de cirosu arttı.'),
  }[i.verdict];
  const note = i.category === null ? t('Kategorisinde kıyaslanacak kadar satış yok: düşüş mevsimden de olabilir.') : category;
  return `${fall} ${money} ${note}`.trim();
}

export function PriceEffects({ businessId }: { businessId: string }) {
  const id = useId();
  const { data: access } = useAccess();
  const [all, setAll] = useState(false);
  const q = useAccountQuery<PriceEffectList>('pos-price-effects', `/pos/menu/price-effects?businessId=${businessId}`, can(access, 'SALES_VIEW'), [businessId]);
  // Yan bilgidir: satışını göremeyen kişide ve eski sunucuda yoktur.
  if (q.error) return isOldServer(q.error) ? null : <ErrorAlert error={q.error} onRetry={() => void q.refetch()} />;
  const d = q.data;
  if (!d?.items?.length) return null;
  const monthly = (i: PriceEffectItem) => {
    const tutar = withSign(i.monthly > 0 ? '+' : '', fmtMoneyWhole(i.monthly, d.currency));
    return i.basis === 'PROFIT' ? t('Ayda {tutar} kâr farkı', { tutar }) : t('Ayda {tutar} ciro farkı', { tutar });
  };
  return (
    <Card component="section" aria-labelledby={id} sx={{ p: 2, mb: 2 }}>
      <Typography id={id} variant="subtitle1" component="h2">{t('Fiyatı artan ürünlerin satışı')}</Typography>
      <Typography variant="body2" color="text.secondary">{t('Zamdan önceki ve sonraki en çok dört hafta karşılaştırılır; adisyon sayısındaki ve kategorinin tamamındaki değişim ayrılır.')}</Typography>
      <Box component="ul" sx={{ listStyle: 'none', p: 0, m: 0, mt: 1 }}>
        {(all ? d.items : d.items.slice(0, FIRST)).map((i) => (
          <Box component="li" key={`${i.menuItemId}:${i.day}:${i.oldPrice}:${i.newPrice}`} sx={{ py: 1, borderTop: 1, borderColor: 'divider' }}>
            <Stack direction="row" justifyContent="space-between" alignItems="baseline" useFlexGap flexWrap="wrap" sx={{ columnGap: 2 }}>
              <Typography sx={{ fontWeight: 600, minWidth: 0, overflowWrap: 'anywhere' }}><bdi>{i.name}</bdi></Typography>
              {/* Zamdan düşüş yokken eksi yazmak çelişir. */}
              {(i.verdict !== 'HELD' || i.monthly >= 0) && <Typography sx={{ fontWeight: 600, fontVariantNumeric: 'tabular-nums', color: i.verdict === 'WORSE' ? 'error.main' : undefined }}>{monthly(i)}</Typography>}
            </Stack>
            <Typography variant="body2" color="text.secondary">
              {t('{gun} günü {eski} iken {yeni} oldu.', { gun: fmtDate(i.day), eski: fmtMoney(i.oldPrice, d.currency), yeni: fmtMoney(i.newPrice, d.currency) })}
              {i.branchNames.length > 0 && <> <bdi>{i.branchNames.join(', ')}</bdi></>}
            </Typography>
            <Typography variant="body2">{resultText(i)}</Typography>
          </Box>
        ))}
      </Box>
      {d.items.length > FIRST && <Button onClick={() => setAll(!all)} sx={{ minHeight: 44, ml: -1 }}>{all ? t('Daha az göster') : t('Tümünü göster ({n})', { n: d.items.length })}</Button>}
    </Card>
  );
}
