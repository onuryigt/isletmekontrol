/**
 * Satın alma ekranlarının ortak parçaları: dar ekranda karta dönen tablo,
 * durum etiketleri, tedarikçi seçimi ve ürün satırı düzenleyicisi.
 */
import AddIcon from '@mui/icons-material/Add';
import ArrowDownwardIcon from '@mui/icons-material/ArrowDownward';
import ArrowUpwardIcon from '@mui/icons-material/ArrowUpward';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import { Box, Button, Card, Chip, IconButton, MenuItem, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography, useMediaQuery, useTheme } from '@mui/material';
import type { ReactNode } from 'react';

import { useAccountMutation } from '../../../lib/queries';
import {
  ORDER_STATUS_TONE,
  type ExternalOrderStatus,
  externalStatusText,
  orderStatusText,
  type OrderStatus,
  PURCHASE_INVALIDATE,
  type PurchaseSupplier,
  REQUEST_STATUS_TONE,
  requestStatusText,
  type RequestStatus,
} from '../../../lib/purchasing';
import type { ProductListLine } from '../../../lib/productLists';
import { type LookupProduct, parseQty, qtyInput, type UnitRef } from '../../../lib/stock';
import { ListFill } from '../stock/ListFill';
import { receiptPrice } from './purchasePrice';
import { isAmbiguousQuantity, readQuantity } from '../../../lib/numberInput';
import { MoneyField, ProductPicker, QtyField, unitsOfFamily } from '../stock/common';
import type { useSession } from '../../../lib/session';
import { t } from '../../../i18n';

/** 600 px altı: tablolar kart listesine döner. */
export function useNarrow() {
  const theme = useTheme();
  return useMediaQuery(theme.breakpoints.down('sm'));
}

/** Satın alma kayıtlarını değiştiren istek; başarıda satın alma ve stok listeleri yenilenir. */
export function usePurchaseMutation<TVars, TRes = unknown>(fn: (api: ReturnType<typeof useSession>['api'], vars: TVars) => Promise<TRes>) {
  return useAccountMutation<TVars, TRes>(fn, PURCHASE_INVALIDATE);
}

export interface Column<T> {
  id: string;
  header: string;
  cell(row: T): ReactNode;
  align?: 'left' | 'right';
  /** Dar ekranda kartın başlığında gösterilir. */
  primary?: boolean;
  /** Dar ekranda gösterilmez. */
  wideOnly?: boolean;
}

/**
 * Geniş ekranda tablo, dar ekranda (360–390 px) yatay kaydırma yerine her satırı
 * bir kart olarak yığar: başlık sütunları üstte, diğerleri "ad: değer" satırları.
 */
export function ResponsiveTable<T>(props: { label: string; rows: T[]; columns: Column<T>[]; rowKey(row: T): string; rowSx?(row: T): object | undefined; footer?: ReactNode }) {
  const narrow = useNarrow();
  if (narrow) {
    return (
      <Stack spacing={1} role="list" aria-label={props.label}>
        {props.rows.map((r) => {
          const primary = props.columns.filter((c) => c.primary);
          return (
            <Card key={props.rowKey(r)} variant="outlined" role="listitem" sx={{ p: 1.5, ...props.rowSx?.(r) }}>
              <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" alignItems="center" sx={{ mb: 0.75 }}>
                {primary.map((c) => (
                  <Box key={c.id}>{c.cell(r)}</Box>
                ))}
              </Stack>
              <Box component="dl" sx={{ m: 0, display: 'grid', gridTemplateColumns: 'auto 1fr', columnGap: 1.5, rowGap: 0.25 }}>
                {props.columns
                  .filter((c) => !c.primary && !c.wideOnly)
                  .map((c) => (
                    <Box key={c.id} sx={{ display: 'contents' }}>
                      <Typography component="dt" variant="caption" color="text.secondary">
                        {t(c.header)}
                      </Typography>
                      <Typography component="dd" variant="body2" sx={{ m: 0, overflowWrap: 'anywhere' }}>
                        {c.cell(r)}
                      </Typography>
                    </Box>
                  ))}
              </Box>
            </Card>
          );
        })}
        {props.footer}
      </Stack>
    );
  }
  return (
    <TableContainer component={Card} variant="outlined">
      <Table size="small" aria-label={props.label}>
        <TableHead>
          <TableRow>
            {props.columns.map((c) => (
              <TableCell key={c.id} align={c.align}>
                {t(c.header)}
              </TableCell>
            ))}
          </TableRow>
        </TableHead>
        <TableBody>
          {props.rows.map((r) => (
            <TableRow key={props.rowKey(r)} sx={props.rowSx?.(r)}>
              {props.columns.map((c) => (
                <TableCell key={c.id} align={c.align} sx={c.align === 'right' ? { fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' } : { minWidth: 110 }}>
                  {c.cell(r)}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {props.footer}
    </TableContainer>
  );
}

export function OrderStatusChip({ status, label }: { status: OrderStatus; label: string }) {
  const tone = ORDER_STATUS_TONE[status] ?? 'default';
  return <Chip size="small" color={tone} variant={tone === 'default' ? 'outlined' : 'filled'} label={orderStatusText(status, label)} />;
}

/** Dış programın bildirdiği durum; siparişin kendi durumuyla karışmasın diye adıyla yazılır. */
export function ExternalStatusChip({ external }: { external?: ExternalOrderStatus | null }) {
  if (!external) return null;
  const rejected = external.status === 'REJECTED';
  return <Chip size="small" variant={rejected ? 'filled' : 'outlined'} color={rejected ? 'warning' : 'default'} label={t('Dış program: {durum}', { durum: externalStatusText(external) })} />;
}

export function RequestStatusChip({ status, label }: { status: RequestStatus; label: string }) {
  const tone = REQUEST_STATUS_TONE[status] ?? 'default';
  return <Chip size="small" color={tone} variant={tone === 'default' ? 'outlined' : 'filled'} label={requestStatusText(status, label)} />;
}

export function SupplierSelect(props: { suppliers: PurchaseSupplier[]; value: string; onChange(id: string): void; label?: string; allLabel?: string; required?: boolean; fullWidth?: boolean; size?: 'small' | 'medium' }) {
  return (
    <TextField
      select
      size="small"
      label={props.label ?? t('Tedarikçi')}
      value={props.suppliers.some((s) => s.id === props.value) ? props.value : ''}
      onChange={(e) => props.onChange(e.target.value)}
      required={props.required}
      fullWidth={props.fullWidth}
      sx={props.fullWidth ? undefined : { minWidth: 190 }}
    >
      {props.allLabel !== undefined && <MenuItem value="">{props.allLabel}</MenuItem>}
      {props.suppliers.map((s) => (
        <MenuItem key={s.id} value={s.id}>
          {s.name}
        </MenuItem>
      ))}
    </TextField>
  );
}

/** Başlık ve sağında işlem düğmeleri; dar ekranda alt alta. */
export function SectionBar({ title, children }: { title?: ReactNode; children?: ReactNode }) {
  return (
    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} useFlexGap flexWrap="wrap" justifyContent="space-between" alignItems={{ sm: 'center' }} sx={{ mb: 1.5 }}>
      {title ? <Typography variant="subtitle1" component="h2" sx={{ fontWeight: 600 }}>{title}</Typography> : <span />}
      {children && (
        <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
          {children}
        </Stack>
      )}
    </Stack>
  );
}

// ---------------------------------------------------------------------------
// Ürün satırları (talep ve sipariş pencereleri)
// ---------------------------------------------------------------------------

export interface LineDraft {
  key: number;
  productId: string;
  unitId: string;
  qty: string;
  price: string;
  original?: { id: string; productId: string; unitId: string; unitPrice: number | null; note: string | null };
  /** Hazır listeden geldi: miktarı boş bırakılırsa satır gönderilmez. */
  fromList?: boolean;
}

let lineSeq = 0;
export const newLine = (over: Partial<LineDraft> = {}): LineDraft => ({ key: ++lineSeq, productId: '', unitId: '', qty: '', price: '', ...over });

/** Satırları sunucu biçimine çevirir; eksik ya da hatalı satırda açıklayıcı hata döner. */
export function buildLines(lines: LineDraft[], withPrice: boolean, editing = false) {
  const filled = lines.filter((l) => l.qty.trim() || (l.productId && !l.fromList));
  if (!filled.length && lines.some((l) => l.fromList)) return { lines: [], error: t('En az bir ürünün miktarını yazın.') };
  if (!filled.length) return { lines: [], error: t('En az bir ürün ekleyin.') };
  const out = [];
  for (const l of filled) {
    // Sıra ekrandaki sıradır; boş geçilen satırlar numarayı kaydırmaz.
    const i = lines.indexOf(l);
    if (!l.productId) return { lines: [], error: t('{sira}. satırda ürün seçin.', { sira: i + 1 }) };
    const q = parseQty(l.qty);
    if (q === null || q <= 0) return { lines: [], error: t('{sira}. satırda miktarı yazın.', { sira: i + 1 }) };
    const old = editing ? l.original : undefined;
    const same = old && old.productId === l.productId && old.unitId === l.unitId;
    const row = {
      productId: l.productId, unitId: l.unitId, quantity: q,
      ...(old && { id: old.id, ...(old.productId === l.productId && old.note && { note: old.note }) }),
    };
    const text = l.price.trim();
    const invalidPrice = () => ({ lines: [], error: t('{sira}. satırda fiyat geçersiz.', { sira: i + 1 }) });
    if (withPrice && isAmbiguousQuantity(text)) return invalidPrice();
    // Fiyat görünmüyorsa ya da aynı değer yeniden yazıldıysa kayıtlı hassasiyeti koru.
    if (same && (!withPrice || (old.unitPrice == null ? !text : text && receiptPrice(old.unitPrice, text) === null))) {
      out.push({ ...row, priceMode: 'KEEP' as const });
      continue;
    }
    const amount = withPrice && text ? readQuantity(text, 2) : null;
    const price = amount === null ? null : Math.round(amount * 100);
    if (withPrice && text && !Number.isSafeInteger(price)) return invalidPrice();
    out.push({ ...row, ...(withPrice && { unitPrice: price }), ...(editing && price !== null && { priceMode: 'NEW' as const }) });
  }
  return { lines: out, error: null };
}

export function LinesEditor(props: { products: LookupProduct[]; units: UnitRef[]; lines: LineDraft[]; onChange(lines: LineDraft[]): void; withPrice?: boolean; priceHelp?: string; sortable?: boolean; fill?: { businessId: string | undefined; warehouseId: string } }) {
  const swap = (i: number, by: -1 | 1) => {
    const next = [...props.lines];
    [next[i], next[i + by]] = [next[i + by], next[i]];
    props.onChange(next);
  };
  const addFromList = (list: ProductListLine[]) =>
    props.onChange([...props.lines.filter((l) => l.productId || l.qty.trim()), ...list.map((l) => newLine({ productId: l.productId, unitId: l.unitId, qty: qtyInput(l.quantity), fromList: true }))]);
  const set = (key: number, patch: Partial<LineDraft>) => props.onChange(props.lines.map((line) => {
    if (line.key !== key) return line;
    const next = { ...line, ...patch };
    if (next.productId !== line.productId || next.unitId !== line.unitId) next.price = '';
    return next;
  }));
  const cols = props.withPrice ? { xs: '1fr 1fr', sm: '2.2fr 1fr 1fr 1.1fr auto' } : { xs: '1fr 1fr', sm: '2.2fr 1fr 1fr auto' };
  return (
    <Stack spacing={1.5}>
      {props.fill && <ListFill businessId={props.fill.businessId} warehouseId={props.fill.warehouseId} present={props.lines.flatMap((l) => (l.productId ? [l.productId] : []))} onLines={addFromList} />}
      {props.lines.map((l, i) => {
        const p = props.products.find((x) => x.id === l.productId);
        const units = p ? unitsOfFamily(props.units, p.family, p.displayUnitId ?? p.unitId) : [];
        return (
          <Box key={l.key} sx={{ display: 'grid', gap: 1, gridTemplateColumns: cols, alignItems: 'start' }} role="group" aria-label={t('{sira}. satır', { sira: i + 1 })}>
            <Box sx={{ gridColumn: { xs: '1 / -1', sm: 'auto' } }}>
              <ProductPicker
                fullWidth
                label={t('{sira}. ürün', { sira: i + 1 })}
                products={props.products}
                value={l.productId}
                onChange={(prod) => set(l.key, { productId: prod?.id ?? '', unitId: prod ? (prod.displayUnitId ?? prod.unitId) : '', fromList: false })}
              />
            </Box>
            <TextField
              select
              size="small"
              label={t('{sira}. satır birim', { sira: i + 1 })}
              value={units.some((u) => u.id === l.unitId) ? l.unitId : ''}
              onChange={(e) => set(l.key, { unitId: e.target.value })}
              disabled={!p}
              fullWidth
            >
              {units.map((u) => (
                <MenuItem key={u.id} value={u.id}>
                  {u.abbreviation}
                </MenuItem>
              ))}
            </TextField>
            <QtyField label={t('{sira}. satır miktar', { sira: i + 1 })} value={l.qty} onChange={(qty) => set(l.key, { qty })} fullWidth />
            {props.withPrice && (
              <MoneyField label={t('{sira}. satır birim fiyat', { sira: i + 1 })} value={l.price} onChange={(price) => set(l.key, { price })} fullWidth placeholder={t('Son alış')} />
            )}
            <Stack direction="row" sx={{ gridColumn: props.sortable ? { xs: '1 / -1', sm: 'auto' } : undefined, justifySelf: { xs: 'end', sm: 'auto' } }}>
              {props.sortable && (
                <>
                  <IconButton aria-label={t('{sira}. satırı yukarı taşı', { sira: i + 1 })} disabled={i === 0} onClick={() => swap(i, -1)}>
                    <ArrowUpwardIcon fontSize="small" />
                  </IconButton>
                  <IconButton aria-label={t('{sira}. satırı aşağı taşı', { sira: i + 1 })} disabled={i === props.lines.length - 1} onClick={() => swap(i, 1)}>
                    <ArrowDownwardIcon fontSize="small" />
                  </IconButton>
                </>
              )}
              <IconButton
                aria-label={t('{sira}. satırı sil', { sira: i + 1 })}
                disabled={props.lines.length < 2}
                onClick={() => props.onChange(props.lines.filter((x) => x.key !== l.key))}
              >
                <DeleteOutlineIcon />
              </IconButton>
            </Stack>
          </Box>
        );
      })}
      <Stack direction="row" spacing={1} alignItems="center" useFlexGap flexWrap="wrap">
        <Button size="small" startIcon={<AddIcon />} onClick={() => props.onChange([...props.lines, newLine()])}>
          {t('Satır ekle')}
        </Button>
        {props.priceHelp && (
          <Typography variant="caption" color="text.secondary">
            {props.priceHelp}
          </Typography>
        )}
      </Stack>
    </Stack>
  );
}
