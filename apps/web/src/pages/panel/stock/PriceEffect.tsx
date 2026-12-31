/**
 * Alış kaydedilmeden önce yazılan fiyatın etkisi: hangi menü ürününün kârı ne
 * kadar değişir, aynı mal nerede daha ucuz (docs/sozlesme/alis-fiyati-etkisi.md).
 * Mal kabul ve sipariş teslimi ortak kullanır. Hiçbir şey kaydetmez.
 */
import { Alert, Box, Button, Stack, Typography } from '@mui/material';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useState } from 'react';

import { ApiError } from '../../../api/client';
import { ErrorAlert, Loading } from '../../../components/common';
import { ShortList } from '../../../components/ShortList';
import { currentLocale, t } from '../../../i18n';
import { fmtMoney } from '../../../lib/format';
import { useSession } from '../../../lib/session';
import { fmtQty, fmtUnitCost } from '../../../lib/stock';
import { useDebounced } from '../../../lib/useDebounced';

export interface PriceEffectResult {
  soldDays: number;
  materials: { productId: string; name: string; unit: string; before: number; after: number; pct: number; products: number; older: boolean; agreed: number | null; cheaper: { supplierName: string; price: number } | null }[];
  items: { recipeId: string; name: string; costBefore: number; costNow: number; price: number; marginBefore: number; marginNow: number; diff: number; sold: number; monthly: number; loss: boolean }[];
  count: number;
  monthly: number;
  losing: number;
  unknown: number;
  /** Kayıtlı alış fiyatı olmayan malzemeler. */
  first?: string[];
}
export interface PriceEffectQuery {
  businessId: string;
  entryDate: string;
  supplierId?: string;
  supplierName?: string;
  lines: { productId: string; unitId: string; unitPrice: number }[];
}

const pct = (v: number) => `%${v.toLocaleString(currentLocale())}`;
const perUnit = (kurus: number, unit: string) => `${fmtUnitCost(kurus)}/${unit}`;

function itemLine(r: PriceEffectResult['items'][number]): string {
  const v = { urun: r.name, once: fmtMoney(r.costBefore), sonra: fmtMoney(r.costNow), tutar: fmtMoney(Math.abs(r.diff)), eski: pct(r.marginBefore), yeni: pct(r.marginNow) };
  const change = r.diff < 0 ? t('{urun}: maliyeti {once} yerine {sonra}. Adette {tutar} az kâr, marj {eski} yerine {yeni}.', v) : t('{urun}: maliyeti {once} yerine {sonra}. Adette {tutar} fazla kâr, marj {eski} yerine {yeni}.', v);
  const month = r.sold > 0 ? t('30 günde {n} adet satıldı', { n: fmtQty(r.sold) }) : t('Son 30 günde satılmadı');
  return `${change} ${month}.`;
}

function headline(e: PriceEffectResult): string {
  if (!e.materials.length && e.first?.length) return t('Kıyaslanacak eski alış fiyatı yok; ilk fiyat bu girişle yazılır.');
  if (!e.materials.length) return t('Yazılan fiyatlar son alış fiyatıyla aynı; ürünlerin kârı değişmez.');
  if (!e.count) return e.unknown ? t('Bu fiyatların kârı nasıl değiştireceği hesaplanamadı.') : t('Bu fiyatlar menü ürünlerinin kârını değiştirmez.');
  const v = { n: e.count, tutar: fmtMoney(Math.abs(e.monthly)) };
  if (e.monthly < 0) return t('{n} ürünün kârı değişir. Son 30 günün satışıyla ayda yaklaşık {tutar} az kazanırsınız.', v);
  if (e.monthly > 0) return t('{n} ürünün kârı değişir. Son 30 günün satışıyla ayda yaklaşık {tutar} fazla kazanırsınız.', v);
  return t('{n} ürünün kârı değişir. Bu ürünler son 30 günde satılmadı.', v);
}

function Result({ e }: { e: PriceEffectResult }) {
  const offers = e.materials.flatMap((m) => [
    ...(m.agreed !== null ? [t('{urun}: bu tedarikçinin fiyat listesinde {fiyat} yazıyor.', { urun: m.name, fiyat: perUnit(m.agreed, m.unit) })] : []),
    ...(m.cheaper ? [t('{urun}: {tedarikci} listesinde {fiyat} yazıyor.', { urun: m.name, tedarikci: m.cheaper.supplierName, fiyat: perUnit(m.cheaper.price, m.unit) })] : []),
  ]);
  const older = e.materials.filter((m) => m.older);
  return (
    <Stack spacing={1.5}>
      <Typography role="status" sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{headline(e)}</Typography>
      {e.losing > 0 && <Alert severity="warning">{t('{n} ürün bu fiyatla zararına satılır.', { n: e.losing })}</Alert>}
      <ShortList title={t('Daha düşük liste fiyatı')} items={offers} />
      <ShortList title={t('Kârı değişen ürünler')} items={e.items.map(itemLine)} />
      {e.count > e.items.length && <Typography variant="body2" color="text.secondary">{t('Etkisi en büyük {n} ürün yazıldı.', { n: e.items.length })}</Typography>}
      {older.length > 0 && <Typography variant="body2" color="text.secondary">{t('{urunler}: daha yeni tarihli bir alış var, bu giriş ürünün maliyetini değiştirmez.', { urunler: older.map((m) => m.name).join(', ') })}</Typography>}
      {!!e.first?.length && e.materials.length > 0 && <Typography variant="body2" color="text.secondary">{t('{urunler}: ilk alış, kıyaslanacak fiyat yok.', { urunler: e.first.join(', ') })}</Typography>}
      {e.unknown > 0 && <Typography variant="body2" color="text.secondary">{t('{n} ürünün maliyeti, satış fiyatı ya da KDV oranı eksik, hesaplanamadı.', { n: e.unknown })}</Typography>}
    </Stack>
  );
}

/** Açılınca bağlanır: ilk soru o an yazılı fiyatlarla gider, sonrakiler yazma durunca. */
function Asked({ query, onDenied }: { query: PriceEffectQuery; onDenied(): void }) {
  const { api, accountId } = useSession();
  // Metin olarak beklenir: her çizimde yeni nesne gelir.
  const current = JSON.stringify(query);
  const settled = useDebounced(current, 400);
  const effect = useQuery({
    queryKey: ['stock-price-effect', accountId, settled],
    queryFn: () => api.post<PriceEffectResult>('/stock/costs/price-effect', JSON.parse(settled)),
    enabled: !!accountId,
    placeholderData: keepPreviousData,
    retry: false,
    gcTime: 0,
    staleTime: 0,
    refetchOnWindowFocus: false,
  });
  const denied = effect.error instanceof ApiError && effect.error.status === 403;
  useEffect(() => {
    if (denied) onDenied();
  }, [denied, onDenied]);
  if (denied) return null;
  const busy = effect.isPlaceholderData || settled !== current;
  return (
    <Box component="section" aria-label={t('Fiyatın kâra etkisi')} aria-busy={busy} sx={{ opacity: busy && effect.data ? 0.6 : 1 }}>
      {effect.isPending && <Loading rows={2} />}
      <ErrorAlert error={effect.error} onRetry={() => void effect.refetch()} />
      {effect.data && !effect.error && <Result e={effect.data} />}
    </Box>
  );
}

/** `show`: baştan açık (sunucu fiyatı sorduğunda). Yetkisi olmayana hiç çizilmez. */
export function PriceEffect({ query, show = false }: { query: PriceEffectQuery; show?: boolean }) {
  const [open, setOpen] = useState(show);
  const [denied, setDenied] = useState(false);
  const deny = useCallback(() => setDenied(true), []);
  if (!query.lines.length || denied) return null;
  return (
    <Box>
      {!show && (
        <Button onClick={() => setOpen(!open)} aria-expanded={open} sx={{ minHeight: 44 }}>
          {t('Bu fiyatlar kârı nasıl değiştirir?')}
        </Button>
      )}
      {open && <Asked query={query} onDenied={deny} />}
    </Box>
  );
}
