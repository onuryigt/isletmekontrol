/**
 * Stok neden eksiye düştü: kayıtta sıfırın altında görünen malzemeler, olası
 * nedeni ve düzeltilecek yer (docs/sozlesme/eksi-stok-nedeni.md). Eksi malzeme
 * yoksa ya da sunucu eskiyse hiç görünmez; kendisi kayıt değiştirmez, yalnız sayım açar.
 */
import { Box, Button, Card, Stack, Typography } from '@mui/material';
import { useId, useState } from 'react';
import { Link as RouterLink, useNavigate } from 'react-router-dom';

import { ErrorAlert } from '../../../components/common';
import { t } from '../../../i18n';
import { isOldServer } from '../../../lib/accountCollection';
import { fmtDate, fmtMoney } from '../../../lib/format';
import { canAny, type PermissionKey } from '../../../lib/permissions';
import { PURCHASING_PATH } from '../../../lib/purchasing';
import { useAccountMutation, useAccountQuery } from '../../../lib/queries';
import { useAccess } from '../../../lib/session';
import { fmtQty, stockQs } from '../../../lib/stock';
import { STOCK2_INVALIDATE } from '../../../lib/stock2';

/** İlk bakışta gösterilen malzeme sayısı. */
const FIRST = 3;

export type NegativeReason =
  | { kind: 'recipe'; id: string; name: string; perPortion: number; usualEntry: number }
  | { kind: 'order'; covers: boolean; more: number; id: string; no: string; supplierName: string; quantity: number; expectedDate: string | null }
  | { kind: 'transfer'; covers: boolean; more: number; id: string; no: string; from: string; quantity: number; day: string }
  | { kind: 'production' }
  | { kind: 'warehouse'; covers: boolean; id: string; name: string; quantity: number }
  | { kind: 'neverIn' };
export interface NegativeItem {
  product: { id: string; name: string; unitId: string; unit: string };
  warehouse: { id: string; name: string };
  branch: { id: string; name: string; businessId: string };
  quantity: number;
  value: number | null;
  since: string | null;
  lastIn: { day: string; quantity: number } | null;
  lastCount: string | null;
  countId: string | null;
  reasons: NegativeReason[];
}
export interface NegativeList { count: number; items: NegativeItem[] }

interface Fix { label: string; to: string; state?: unknown; anyOf: readonly PermissionKey[] }

const notEnough = (r: { covers: boolean }) => (r.covers ? '' : ` ${t('Yazılsa da eksiği tek başına kapatmaz.')}`);
const more = (n: number) => (n > 0 ? ` ${t('Böyle {n} kayıt daha var.', { n })}` : '');

function reasonText(r: NegativeReason, i: NegativeItem): string {
  const qty = (n: number) => `${fmtQty(n)} ${i.product.unit}`;
  switch (r.kind) {
    case 'recipe':
      return t('"{recete}" reçetesinde bir porsiyon {miktar} harcıyor; genelde bir alışta {alis} geliyor. Birim yanlış yazılmış olabilir.', { recete: r.name, miktar: qty(r.perPortion), alis: qty(r.usualEntry) });
    case 'order':
      return (r.expectedDate
        ? t('{no} siparişi teslim alınmamış görünüyor: {tedarikci}, {miktar}, beklenen gün {gun}.', { no: r.no, tedarikci: r.supplierName, miktar: qty(r.quantity), gun: fmtDate(r.expectedDate) })
        : t('{no} siparişi teslim alınmamış görünüyor: {tedarikci}, {miktar}.', { no: r.no, tedarikci: r.supplierName, miktar: qty(r.quantity) })) + more(r.more) + notEnough(r);
    case 'transfer':
      return t('{no} sevkiyatı {gun} günü yola çıkmış, teslim alınmamış: {yer}, {miktar}.', { no: r.no, gun: fmtDate(r.day), yer: r.from, miktar: qty(r.quantity) }) + more(r.more) + notEnough(r);
    case 'production':
      return t('Bu ürün mutfakta yapılıyor ama eksiye düştüğünden beri üretimi yazılmamış.');
    case 'warehouse':
      return t('Mal başka depoda duruyor: {depo}, {miktar}. Taşındıysa transferi yazılmamış.', { depo: r.name, miktar: qty(r.quantity) }) + notEnough(r);
    case 'neverIn':
      return t('Bu depoya hiç giriş yazılmamış.');
  }
}

function fixOf(r: NegativeReason, i: NegativeItem): Fix {
  switch (r.kind) {
    case 'recipe':
      return { label: t('Reçeteyi kontrol et'), to: `/panel/stok/receteler?${new URLSearchParams({ isletme: i.branch.businessId, malzeme: i.product.id })}`, anyOf: ['STOCK_MANAGE'] };
    case 'order':
      return { label: t('Siparişten teslim al'), to: `${PURCHASING_PATH}?${new URLSearchParams({ sekme: 'teslim', siparis: r.id })}`, anyOf: ['STOCK_ENTRY', 'STOCK_MANAGE'] };
    case 'transfer':
      return { label: t('Sevkiyatı aç'), to: `/panel/stok/transfer?${new URLSearchParams({ sube: i.branch.id, durum: 'IN_TRANSIT', bas: r.day, bit: r.day, ara: r.no })}`, anyOf: ['STOCK_TRANSFER'] };
    case 'production':
      return { label: t('Üretimi yaz'), to: `/panel/stok/uretim?${new URLSearchParams({ sube: i.branch.id })}`, anyOf: ['PRODUCTION_MANAGE'] };
    case 'warehouse':
      return {
        label: t('Transferi hazırla'),
        to: '/panel/stok/transfer',
        state: { transfer: { warehouseId: r.id, branchId: i.branch.id, targetWarehouseId: i.warehouse.id, productId: i.product.id, unitId: i.product.unitId, quantity: Math.min(r.quantity, -i.quantity) } },
        anyOf: ['STOCK_TRANSFER'],
      };
    case 'neverIn':
      return { label: t('Girişi yaz'), to: `/panel/stok/giris?${new URLSearchParams({ sube: i.branch.id, depo: i.warehouse.id })}`, anyOf: ['STOCK_ENTRY'] };
  }
}

function Row({ i, places, count }: { i: NegativeItem; places: boolean; count: { can: boolean; pending: boolean; start(i: NegativeItem): void } }) {
  const access = useAccess().data;
  const qty = (n: number) => `${fmtQty(n)} ${i.product.unit}`;
  const [main, ...rest] = i.reasons;
  const known = [
    i.since && t('{gun} gününden beri eksi.', { gun: fmtDate(i.since) }),
    i.lastIn ? t('Son giriş {gun}: {miktar}.', { gun: fmtDate(i.lastIn.day), miktar: qty(i.lastIn.quantity) }) : main?.kind !== 'neverIn' && t('Bu depoya hiç giriş yazılmamış.'),
    i.lastCount ? t('Son sayım {gun}.', { gun: fmtDate(i.lastCount) }) : t('Hiç sayılmadı.'),
  ].filter(Boolean).join(' ');
  const button = (r: NegativeReason, strong: boolean) => {
    const fix = fixOf(r, i);
    return canAny(access, fix.anyOf) && (
      <Button component={RouterLink} to={fix.to} state={fix.state} variant={strong ? 'outlined' : 'text'} aria-label={`${fix.label}: ${i.product.name}`} sx={{ minHeight: 44 }}>{fix.label}</Button>
    );
  };
  return (
    <Box component="li" sx={{ py: 1.25, borderTop: 1, borderColor: 'divider', overflowWrap: 'anywhere' }}>
      <Stack direction="row" justifyContent="space-between" columnGap={2} flexWrap="wrap">
        <Typography sx={{ fontWeight: 600, minWidth: 0 }}>
          <bdi>{i.product.name}</bdi>
          {places && <Typography component="span" variant="body2" color="text.secondary"> · <bdi>{i.branch.name}</bdi> · <bdi>{i.warehouse.name}</bdi></Typography>}
        </Typography>
        <Typography sx={{ fontWeight: 600, fontVariantNumeric: 'tabular-nums' }} color="error">
          <bdi>{qty(i.quantity)}</bdi>
          {!!i.value && <Typography component="span" variant="body2" color="text.secondary"> (<bdi>{fmtMoney(i.value)}</bdi>)</Typography>}
        </Typography>
      </Stack>
      <Typography variant="body2">{main ? reasonText(main, i) : t('Kayıtlarda nedeni görünmüyor. Yazılmamış giriş ya da fazla yazılmış çıkış olabilir; sayım doğrusunu yazar.')}</Typography>
      {rest.map((r) => <Typography key={r.kind} variant="body2" color="text.secondary">{t('Ayrıca: {neden}', { neden: reasonText(r, i) })}</Typography>)}
      <Typography variant="body2" color="text.secondary">{known}</Typography>
      <Stack direction="row" flexWrap="wrap" useFlexGap sx={{ gap: 1, mt: 0.5 }}>
        {main && button(main, true)}
        {rest.map((r) => <Box key={r.kind}>{button(r, false)}</Box>)}
        {count.can && (i.countId
          ? <Button component={RouterLink} to={`/panel/stok/sayim/${i.countId}`} variant={main ? 'text' : 'outlined'} aria-label={t('Süren sayımı aç: {urun}', { urun: i.product.name })} sx={{ minHeight: 44 }}>{t('Süren sayımı aç')}</Button>
          : <Button variant={main ? 'text' : 'outlined'} disabled={count.pending} onClick={() => count.start(i)} aria-label={t('Bunu say: {urun}', { urun: i.product.name })} sx={{ minHeight: 44 }}>{t('Bunu say')}</Button>)}
      </Stack>
    </Box>
  );
}

export function NegativeStock({ filter }: { filter: { businessId?: string; branchId?: string; warehouseId?: string } }) {
  const id = useId();
  const navigate = useNavigate();
  const access = useAccess().data;
  const [all, setAll] = useState(false);
  const qs = stockQs(filter);
  const q = useAccountQuery<NegativeList>('stock-levels', `/stock/levels/negative${qs}`, true, ['negative', qs]);
  const count = useAccountMutation((api, body: { warehouseIds: string[]; productIds: string[] }) => api.post<{ results: { countId: string }[] }>('/stock/counts', body), STOCK2_INVALIDATE);
  if (q.error) return isOldServer(q.error) ? null : <ErrorAlert error={q.error} onRetry={() => void q.refetch()} />;
  const data = q.data;
  if (!data?.items.length) return null;
  const start = (i: NegativeItem) => count.mutate({ warehouseIds: [i.warehouse.id], productIds: [i.product.id] }, { onSuccess: (r) => void navigate(`/panel/stok/sayim/${r.results[0].countId}`) });
  const places = new Set(data.items.map((i) => i.warehouse.id)).size > 1;
  return (
    <Card component="section" aria-labelledby={id} sx={{ p: 2, mb: 2 }}>
      <Typography id={id} variant="subtitle1" component="h2">{t('Eksiye düşen {n} malzeme', { n: data.count })}</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>{t('Depoda eksi mal olmaz; bir kayıt eksik ya da yanlıştır. Olası nedeni ve düzeltilecek yeri aşağıda.')}</Typography>
      <Box component="ul" sx={{ listStyle: 'none', p: 0, m: 0 }}>
        {(all ? data.items : data.items.slice(0, FIRST)).map((i) => (
          <Row key={`${i.warehouse.id}-${i.product.id}`} i={i} places={places} count={{ can: canAny(access, ['STOCK_COUNT']), pending: count.isPending, start }} />
        ))}
      </Box>
      <ErrorAlert error={count.error} />
      {data.items.length > FIRST && <Button onClick={() => setAll(!all)} aria-expanded={all} sx={{ minHeight: 44 }}>{all ? t('Daha az göster') : t('Hepsini göster ({n})', { n: data.items.length })}</Button>}
      {all && data.count > data.items.length && <Typography variant="body2" color="text.secondary">{t('{n} ürün daha var; şube ya da depo seçerek daraltın.', { n: data.count - data.items.length })}</Typography>}
    </Card>
  );
}
