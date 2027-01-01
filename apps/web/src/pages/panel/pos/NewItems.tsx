/**
 * Yeni ürünler tuttu mu: son aylarda satışına başlanan ürünlerin son iki haftası, ilk iki haftası ve kategorisindeki yeri
 * (docs/sozlesme/yeni-urun.md). Söylenecek bir şey yoksa ya da sunucu eskiyse görünmez.
 */
import { Box, Button, Card, Stack, Typography } from '@mui/material';
import { useId, useState } from 'react';

import { ErrorAlert } from '../../../components/common';
import { t } from '../../../i18n';
import { isOldServer } from '../../../lib/accountCollection';
import { fmtDate, fmtMoneyWhole, fmtNumber, fmtPct } from '../../../lib/format';
import { can } from '../../../lib/permissions';
import { useAccountQuery } from '../../../lib/queries';
import { useAccess } from '../../../lib/session';

/** İlk bakışta gösterilen satır sayısı: kart her gün açılan ürün listesinin üstündedir, listeyi aşağı itmesin. */
const FIRST = 1;

export interface NewItemRow {
  menuItemId: string;
  name: string;
  saleUnit: string;
  categoryName: string | null;
  start: string;
  verdict: 'FADING' | 'SLOW' | 'GOOD' | 'OK';
  perDay: number;
  firstPerDay: number | null;
  /** İlk iki haftası bilinen şubelerde son iki haftada günde satılan. */
  sameShopsPerDay: number | null;
  change: number | null;
  /** Aynı şubelerde günlük adisyon sayısının değişimi, yüzde; eski sunucuda yoktur. */
  tickets?: number | null;
  monthly: number;
  rank: number | null;
  of: number;
  taken: boolean;
}
export interface NewItemList { currency: string; items: NewItemRow[] }

/** Adisyon sayısındaki artış bu yüzdeyi bulduysa söylenir. */
const BUSIER = 10;

const verdictText = (v: NewItemRow['verdict']) => ({ FADING: t('İlgi azaldı.'), SLOW: t('Kategorisine göre az satıyor.'), GOOD: t('Tuttu.'), OK: '' })[v];

export function NewItems({ businessId }: { businessId: string }) {
  const id = useId();
  const { data: access } = useAccess();
  const [all, setAll] = useState(false);
  const q = useAccountQuery<NewItemList>('pos-new-items', `/pos/menu/new-items?businessId=${businessId}`, can(access, 'SALES_VIEW'), [businessId]);
  if (q.error) return isOldServer(q.error) ? null : <ErrorAlert error={q.error} onRetry={() => void q.refetch()} />;
  const d = q.data;
  if (!d?.items?.length) return null;
  const qty = (i: NewItemRow, n: number) => (i.saleUnit === 'KG' ? t('{n} kg', { n: fmtNumber(n, 1) }) : t('{n} adet', { n: fmtNumber(n, 1) }));
  return (
    <Card component="section" aria-labelledby={id} sx={{ p: 2, mb: 2 }}>
      <Typography id={id} variant="subtitle1" component="h2">{t('Yeni ürünler tuttu mu')}</Typography>
      <Typography variant="body2" color="text.secondary">{t('Son üç ayda satışına başlanan ürünler. Son iki hafta, ilk iki haftayla ve aynı kategorideki ürünlerle karşılaştırılır.')}</Typography>
      <Box component="ul" sx={{ listStyle: 'none', p: 0, m: 0, mt: 1 }}>
        {(all ? d.items : d.items.slice(0, FIRST)).map((i) => (
          <Box component="li" key={i.menuItemId} sx={{ py: 1, borderTop: 1, borderColor: 'divider' }}>
            <Stack direction="row" justifyContent="space-between" alignItems="baseline" useFlexGap flexWrap="wrap" sx={{ columnGap: 2 }}>
              <Typography sx={{ fontWeight: 600, minWidth: 0, overflowWrap: 'anywhere' }}><bdi>{i.name}</bdi></Typography>
              <Typography sx={{ fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>{t('Ayda {tutar} ciro', { tutar: fmtMoneyWhole(i.monthly, d.currency) })}</Typography>
            </Stack>
            <Typography variant="body2">
              {i.verdict !== 'OK' && <><Box component="strong" sx={{ color: i.verdict === 'GOOD' ? 'success.main' : 'error.main' }}>{verdictText(i.verdict)}</Box>{' '}</>}
              {i.firstPerDay === null
                ? t('Günde {adet} satılıyor.', { adet: qty(i, i.perDay) })
                : i.sameShopsPerDay !== null && i.sameShopsPerDay !== i.perDay
                  ? `${t('Günde {adet} satılıyor.', { adet: qty(i, i.perDay) })} ${t('En az dört haftadır satıldığı şubelerde günde {simdi}; ilk iki haftada {ilk} satılıyordu.', { simdi: qty(i, i.sameShopsPerDay), ilk: qty(i, i.firstPerDay) })}`
                  : t('Günde {adet} satılıyor; ilk iki haftada {ilk} satılıyordu.', { adet: qty(i, i.perDay), ilk: qty(i, i.firstPerDay) })}
              {i.verdict === 'FADING' && (i.tickets ?? 0) >= BUSIER && ` ${t('Günlük adisyon sayısı {oran} arttı, ürünün satışı o kadar artmadı.', { oran: fmtPct(i.tickets!, 0) })}`}
              {i.taken && ` ${t('Aynı kategorideki öteki ürünlerin satışı düştü; satışının bir bölümü onlardan gelmiş olabilir.')}`}
            </Typography>
            <Typography variant="body2" color="text.secondary">
              {t('Satışı {gun} günü başladı.', { gun: fmtDate(i.start) })}
              {i.rank !== null && <> {t('Kategorisindeki {n} ürün içinde {sira}. sırada.', { n: i.of, sira: i.rank })}</>}
              {i.rank !== null && i.categoryName && <> <bdi>({i.categoryName})</bdi></>}
            </Typography>
          </Box>
        ))}
      </Box>
      {d.items.length > FIRST && <Button onClick={() => setAll(!all)} sx={{ minHeight: 44, ml: -1 }}>{all ? t('Daha az göster') : t('Tümünü göster ({n})', { n: d.items.length })}</Button>}
    </Card>
  );
}
