/**
 * Satın alma ekranlarının ortak parçaları: dar ekranda karta dönen tablo,
 * durum etiketleri, tedarikçi seçimi ve ürün satırı düzenleyicisi.
 */
import AddIcon from '@mui/icons-material/Add';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import { Box, Button, Card, Chip, IconButton, MenuItem, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography, useMediaQuery, useTheme } from '@mui/material';
import type { ReactNode } from 'react';

import { useAccountMutation } from '../../../lib/queries';
import {
  ORDER_STATUS_TONE,
  type OrderStatus,
  PURCHASE_INVALIDATE,
  type PurchaseSupplier,
  REQUEST_STATUS_TONE,
  type RequestStatus,
} from '../../../lib/purchasing';
import { type LookupProduct, parseQty, type UnitRef } from '../../../lib/stock';
import { kurusOf, MoneyField, ProductPicker, QtyField, unitsOfFamily } from '../stock/common';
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
  return <Chip size="small" color={tone} variant={tone === 'default' ? 'outlined' : 'filled'} label={label} />;
}

export function RequestStatusChip({ status, label }: { status: RequestStatus; label: string }) {
  const tone = REQUEST_STATUS_TONE[status] ?? 'default';
  return <Chip size="small" color={tone} variant={tone === 'default' ? 'outlined' : 'filled'} label={label} />;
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
}

let lineSeq = 0;
export const newLine = (over: Partial<LineDraft> = {}): LineDraft => ({ key: ++lineSeq, productId: '', unitId: '', qty: '', price: '', ...over });

/** Satırları sunucu biçimine çevirir; eksik ya da hatalı satırda açıklayıcı hata döner. */
export function buildLines(lines: LineDraft[], withPrice: boolean): { lines: { productId: string; unitId: string; quantity: number; unitPrice?: number | null }[]; error: string | null } {
  const filled = lines.filter((l) => l.productId || l.qty.trim());
  if (!filled.length) return { lines: [], error: t('En az bir ürün ekleyin.') };
  const out = [];
  for (const [i, l] of filled.entries()) {
    if (!l.productId) return { lines: [], error: t('{sira}. satırda ürün seçin.', { sira: i + 1 }) };
    const q = parseQty(l.qty);
    if (q === null || q <= 0) return { lines: [], error: t('{sira}. satırda miktarı yazın.', { sira: i + 1 }) };
    if (withPrice && l.price.trim() && kurusOf(l.price) === null) return { lines: [], error: t('{sira}. satırda fiyat geçersiz.', { sira: i + 1 }) };
    out.push({ productId: l.productId, unitId: l.unitId, quantity: q, ...(withPrice ? { unitPrice: l.price.trim() ? kurusOf(l.price) : null } : {}) });
  }
  return { lines: out, error: null };
}

export function LinesEditor(props: { products: LookupProduct[]; units: UnitRef[]; lines: LineDraft[]; onChange(lines: LineDraft[]): void; withPrice?: boolean; priceHelp?: string }) {
  const set = (key: number, patch: Partial<LineDraft>) => props.onChange(props.lines.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const cols = props.withPrice ? { xs: '1fr 1fr', sm: '2.2fr 1fr 1fr 1.1fr auto' } : { xs: '1fr 1fr', sm: '2.2fr 1fr 1fr auto' };
  return (
    <Stack spacing={1.5}>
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
                onChange={(prod) => set(l.key, { productId: prod?.id ?? '', unitId: prod ? (prod.displayUnitId ?? prod.unitId) : '' })}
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
            <IconButton
              aria-label={t('{sira}. satırı sil', { sira: i + 1 })}
              disabled={props.lines.length < 2}
              onClick={() => props.onChange(props.lines.filter((x) => x.key !== l.key))}
              sx={{ justifySelf: { xs: 'end', sm: 'auto' } }}
            >
              <DeleteOutlineIcon />
            </IconButton>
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
