/**
 * "Zamdan etkilenenler": alış fiyatı arttığı için kârı düşen menü ürünleri,
 * nedeni, aylık tahmini kayıp ve kaybı kapatan fiyat
 * (docs/sozlesme/zamdan-etkilenenler.md). Seçilenler fiyat versiyonu taslağına
 * yazılır; fiyat ancak orada yayınlanınca değişir.
 */
import { Alert, Box, Button, Card, Checkbox, Chip, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { EmptyState, ErrorAlert, Loading } from '../../../components/common';
import { currentLocale, t } from '../../../i18n';
import { fmtDate, fmtMoney } from '../../../lib/format';
import { PRICE_VERSIONS_INVALIDATE, priceVersionPath } from '../../../lib/posPriceVersions';
import { useAccountMutation } from '../../../lib/queries';
import { fmtQty, fmtUnitCost, productPath } from '../../../lib/stock';
import { type PriceRiseRow, STOCK2_INVALIDATE, usePriceRises } from '../../../lib/stock2';
import { useUrlParam } from './common';

const PICK = { width: { xs: '100%', sm: 220 }, '& .MuiSelect-select.MuiSelect-select': { minHeight: 44, boxSizing: 'border-box', display: 'flex', alignItems: 'center' } };
const DAYS = ['7', '30', '90', '180'];
const pct = (v: number) => `%${v.toLocaleString(currentLocale())}`;
const perUnit = (kurus: number, unit: string) => `${fmtUnitCost(kurus)}/${unit}`;
/** Taslağa yazılabilen satır: kasada karşılığı var ve önerilen fiyat bugünkünden yüksek. */
const ready = (r: PriceRiseRow) => !!r.itemId && r.suggestedPrice > r.priceNow;
/** Taslakta zaten fiyat yazıyorsa seçili gelmez: başkasının yazdığı bilmeden ezilmesin. */
const wanted = (r: PriceRiseRow, flipped: ReadonlySet<string>) => ready(r) && (r.draftPrice == null) !== flipped.has(r.recipeId);

function RiseCard({ r, checked, onCheck }: { r: PriceRiseRow; checked?: boolean; onCheck?(): void }) {
  return (
    <Card component="li" sx={{ display: 'flex', gap: 1, p: { xs: 1.5, sm: 2 }, pl: onCheck ? { xs: 0.5, sm: 1 } : undefined, alignItems: 'flex-start' }}>
      {onCheck && <Checkbox checked={!!checked} disabled={!ready(r)} onChange={onCheck} slotProps={{ input: { 'aria-label': t('{urun}: taslağa ekle', { urun: r.name }) } }} sx={{ minWidth: 44, minHeight: 44 }} />}
      <Box sx={{ flex: 1, minWidth: 0, display: 'grid', columnGap: 3, rowGap: 1, gridTemplateColumns: { xs: 'minmax(0, 1fr)', md: 'minmax(0, 2fr) minmax(0, 1fr) minmax(0, 1fr)' }, pt: onCheck ? { xs: 1, sm: 1.25 } : 0 }}>
        <Box sx={{ minWidth: 0 }}>
          <Typography fontWeight={600} sx={{ overflowWrap: 'anywhere' }}>{r.name}</Typography>
          {r.causes.map((c) => (
            <Typography key={c.productId} variant="body2" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>
              {t('{malzeme}: {eski} idi, {yeni} oldu', { malzeme: c.name, eski: perUnit(c.before, c.unit), yeni: perUnit(c.after, c.unit) })}
            </Typography>
          ))}
        </Box>
        <Box>
          <Typography sx={{ fontVariantNumeric: 'tabular-nums' }}>{r.loss > 0 ? t('Ayda yaklaşık {tutar} kayıp', { tutar: fmtMoney(r.loss) }) : t('Son 30 günde satılmadı')}</Typography>
          <Typography variant="body2" color="text.secondary">{t('Adette {tutar} az kâr, marj {eski} idi, {yeni} oldu', { tutar: fmtMoney(r.drop), eski: pct(r.marginBefore), yeni: pct(r.marginNow) })}</Typography>
          {r.sold > 0 && <Typography variant="body2" color="text.secondary">{t('30 günde {n} adet satıldı', { n: fmtQty(r.sold) })}</Typography>}
        </Box>
        <Box>
          <Typography variant="body2" color="text.secondary">{t('Bugünkü fiyat {tutar}', { tutar: fmtMoney(r.priceNow) })}</Typography>
          <Typography fontWeight={600} sx={{ fontVariantNumeric: 'tabular-nums' }}>{t('Kaybı kapatan fiyat {tutar}', { tutar: fmtMoney(r.suggestedPrice) })}</Typography>
          {r.marginPrice !== null && r.marginPrice > r.suggestedPrice && <Typography variant="body2" color="text.secondary">{t('Eski marj için {tutar}', { tutar: fmtMoney(r.marginPrice) })}</Typography>}
          {r.draftPrice != null && <Typography variant="body2" color="warning.main">{t('Taslakta {tutar} yazıyor. Seçerseniz üzerine yazılır.', { tutar: fmtMoney(r.draftPrice) })}</Typography>}
          {!r.itemId && <Typography variant="body2" color="text.secondary">{t('Kasa menüsünde yok, fiyatı buradan değişmez.')}</Typography>}
          {r.branchPrices > 0 && <Typography variant="body2" color="text.secondary">{t('{n} şubede ayrı fiyat var, o değişmez.', { n: r.branchPrices })}</Typography>}
        </Box>
      </Box>
    </Card>
  );
}

export function PriceRises({ businessId, roundTo, roundOptions, onRound }: { businessId: string; roundTo: number; roundOptions: number[]; onRound(n: number): void }) {
  const navigate = useNavigate();
  const [daysText, setDays] = useUrlParam('gun', '30');
  const days = DAYS.includes(daysText) ? daysText : '30';
  const [flipped, setFlipped] = useState<ReadonlySet<string>>(new Set());
  const query = usePriceRises({ businessId, days, roundTo });
  const data = query.data;
  const draft = useAccountMutation(async (api, rows: PriceRiseRow[]) => {
    const v = await api.post<{ id: string }>('/pos/price-versions', { businessId });
    // Sırayla: yarıda kalırsa yeniden denemek aynı satırların üzerine yazar.
    for (const r of rows) await api.put(`/pos/price-versions/${v.id}/items`, { itemId: r.itemId, price: r.suggestedPrice });
    return v;
  }, [...PRICE_VERSIONS_INVALIDATE, ...STOCK2_INVALIDATE]);
  const picked = data?.items.filter((r) => wanted(r, flipped)) ?? [];
  const busy = draft.isPending || query.isPlaceholderData;

  return (
    <Stack spacing={2}>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
        <TextField select size="small" label={t('Karşılaştırma')} value={days} onChange={(e) => setDays(e.target.value)} sx={PICK}>
          {DAYS.map((d) => <MenuItem key={d} value={d}>{t('{n} gün önceye göre', { n: d })}</MenuItem>)}
        </TextField>
        <TextField select size="small" label={t('Fiyatı yukarı yuvarla')} value={roundTo} onChange={(e) => onRound(Number(e.target.value))} sx={PICK}>
          {roundOptions.map((n) => <MenuItem key={n} value={n}>{n === 1 ? t('Yuvarlama') : t('{tutar} katına', { tutar: fmtMoney(n) })}</MenuItem>)}
        </TextField>
      </Stack>
      {query.isPending && <Loading />}
      <ErrorAlert error={query.error} onRetry={() => void query.refetch()} />
      {data && (data.items.length === 0 ? (
        <EmptyState
          title={data.covered ? t('Zam gelen ürünlerin fiyatı güncel') : t('Zamdan kârı düşen ürün yok')}
          text={data.covered ? t('{n} ürünün maliyeti arttı ama satış fiyatı bunu karşılıyor.', { n: data.covered }) : t('Alış fiyatı artan malzeme girince, onu kullanan ürünlerin kârı burada görünür.')}
        />
      ) : (
        <>
          <Box>
            <Typography variant="h6" component="h2">{t('{n} ürünün kârı düştü', { n: data.items.length })}</Typography>
            <Typography color="text.secondary">
              {data.loss > 0 ? t('Son 30 gündeki satışla ayda yaklaşık {tutar} az kazanırsınız.', { tutar: fmtMoney(data.loss) }) : t('Bu ürünler son 30 günde satılmadı.')}{' '}
              {t('Alış fiyatları {tarih} gününe göre.', { tarih: fmtDate(data.from) })}
            </Typography>
          </Box>
          <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" aria-label={t('Zam gelen malzemeler')} role="group">
            {data.materials.slice(0, 8).map((m) => <Chip key={m.productId} variant="outlined" sx={{ minHeight: 44, maxWidth: '100%' }} onClick={() => navigate(productPath(m.productId, 'maliyet'))} label={t('{malzeme} {oran} arttı', { malzeme: m.name, oran: pct(m.pct) })} />)}
          </Stack>
          <Stack component="ul" spacing={1} sx={{ listStyle: 'none', p: 0, m: 0 }} aria-label={t('Kârı düşen ürünler')}>
            {data.items.map((r) => (
              <RiseCard key={r.recipeId} r={r} checked={wanted(r, flipped)} onCheck={data.canDraft ? () => setFlipped((s) => { const next = new Set(s); if (!next.delete(r.recipeId)) next.add(r.recipeId); return next; }) : undefined} />
            ))}
          </Stack>
          {(data.covered > 0 || data.unknown > 0) && (
            <Typography variant="body2" color="text.secondary">
              {[data.covered ? t('{n} ürünün maliyeti arttı ama satış fiyatı bunu karşılıyor.', { n: data.covered }) : null, data.unknown ? t('{n} ürünün maliyeti ya da satış fiyatı eksik, hesaplanamadı.', { n: data.unknown }) : null].filter(Boolean).join(' ')}
            </Typography>
          )}
          <ErrorAlert error={draft.error} />
          {data.canDraft ? (
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ alignItems: { sm: 'center' } }}>
              <Button variant="contained" disabled={!picked.length || busy} onClick={() => draft.mutate(picked, { onSuccess: (v) => navigate(priceVersionPath(v.id)) })} sx={{ minHeight: 44, flexShrink: 0 }}>
                {draft.isPending ? t('Taslağa yazılıyor…') : t('{n} fiyatı taslağa yaz', { n: picked.length })}
              </Button>
              <Typography variant="body2" color="text.secondary">{t('Kasadaki fiyat hemen değişmez. Taslağı açıp bakarsınız, yayınlayınca değişir.')}</Typography>
            </Stack>
          ) : (
            <Alert severity="info">{t('Fiyatı, menüyü yönetme izni olan kişi değiştirir.')}</Alert>
          )}
        </>
      ))}
    </Stack>
  );
}
