import { Alert, Box, Button, FormControlLabel, Stack, Switch, TextField, Typography } from '@mui/material';
import { useMemo } from 'react';
import { fmtMoney } from '../../../lib/format';
import type { CourierList, CourierTotals, MoneyValue, ProductList, Selection, Translate } from './ReportLists.types';

const tableStyle = {
  width: '100%', maxWidth: '100%', overflowX: 'auto', fontVariantNumeric: 'tabular-nums',
  '& table': { width: '100%', borderCollapse: 'collapse', fontSize: '0.9rem' },
  '& td, & th': { px: 1.25, py: 1.3, textAlign: 'end', verticalAlign: 'top', whiteSpace: 'nowrap', borderBottom: 1, borderColor: 'divider' },
  '& th:first-of-type': { textAlign: 'start', minWidth: 140, width: '100%', whiteSpace: 'normal', overflowWrap: 'anywhere' },
  '& thead': { color: 'text.secondary', fontSize: '0.8rem' },
  '& tfoot': { fontWeight: 700 },
  '@media print': {
    overflow: 'visible',
    '& tr': { breakInside: 'avoid' },
    '& table': { fontSize: '8pt', tableLayout: 'fixed' },
    '& th:first-of-type, & td, & th': { minWidth: 0, width: 'auto', whiteSpace: 'normal', overflowWrap: 'anywhere', px: 0.25 },
  },
} as const;

type Common = { t: Translate; locale: string; currency?: string; mixed: boolean };
type Unit = { currency?: string | null; currencies?: string[] };

// Bilinmeyen tutar ile ücretsiz seçenek ayrı durumlardır. Birden çok
// birimi içeren toplam, eski sunucu sayı döndürse bile gösterilmez.
function displayMoney(base: Common, unit: Unit) {
  const mixed = base.mixed || unit.currency === null || (unit.currencies?.length ?? 0) > 1;
  const code = unit.currency ?? base.currency;
  return (amount: MoneyValue) => mixed || amount == null || !Number.isSafeInteger(amount)
    ? '—' : fmtMoney(amount, code ?? '');
}

export function CategoryPicker({ data, selected, onChange, t }: {
  data: ProductList; selected: string[]; onChange(names: string[]): void; t: Translate;
}) {
  if (!data.categories.length) return null;
  return <Box role="group" aria-label={t('Kategoriler', 'Categories')} sx={{
    display: 'flex', gap: 0.75, flexWrap: 'wrap', minWidth: 0,
    '& button': { minHeight: 44, borderRadius: 5, maxWidth: '100%', overflowWrap: 'anywhere' },
  }}>
    <Button aria-pressed={!selected.length} variant={!selected.length ? 'contained' : 'outlined'}
      onClick={() => onChange([])}>{t('Tümü', 'All')}</Button>
    {data.categories.map(({ name }) => {
      const active = selected.includes(name);
      return <Button key={name} aria-pressed={active} variant={active ? 'contained' : 'outlined'}
        onClick={() => onChange(active ? selected.filter(c => c !== name) : [...selected, name])}>{name}</Button>;
    })}
  </Box>;
}

type ProductProps = Common & {
  data: ProductList; selection: Selection; change(value: Selection): void; personal: boolean;
  search: string; onSearch(search: string): void;
};

export function ProductSales(props: ProductProps) {
  const { data, selection, change, personal, t, locale, search, onSearch } = props;
  const money = displayMoney(props, data);
  const number = useMemo(() => new Intl.NumberFormat(locale, { maximumFractionDigits: 3 }), [locale]);
  const needle = search.trim().toLocaleLowerCase(locale);
  const filtered = useMemo(() => data.categories.flatMap(category => {
    if (selection.categories.length && !selection.categories.includes(category.name)) return [];
    const rows = needle ? category.products.filter(product => product.name.toLocaleLowerCase(locale).includes(needle)) : category.products;
    return rows.length ? [{ category, rows }] : [];
  }), [data, selection.categories, needle, locale]);
  const pieces = t('adet', 'pcs');
  const qty = (n: number, u: string) => number.format(n) + ' ' + (u === 'KG' ? 'kg' : u === 'LODGING' ? t('gece', 'nights') : pieces);
  const rec = data.reconcile;
  const entries = [
    [t('Ürün satışı', 'Product sales'), rec.items],
    ['− ' + t('İade', 'Refund'), rec.returned],
    ['+ ' + t('Servis ücreti', 'Service charge'), rec.service],
    ['− ' + t('Ciro dışı', 'Non-revenue'), rec.nonRevenue],
    [t('Ciro', 'Revenue'), rec.revenue],
  ] as const;

  return <Stack spacing={2} sx={{ minWidth: 0, overflowWrap: 'anywhere' }}>
    <Box>
      <Typography variant="h6">{t('Ürün satışları', 'Product sales report')}</Typography>
      <Typography variant="body2" color="text.secondary">
        {t('Açık adisyonlar listeye girmez. Seçenekler ürün adedine katılmaz.', 'Open tickets and option quantities are excluded from the product count.')}
      </Typography>
      {personal && <Typography variant="body2" color="text.secondary">
        {t('Ortak tahsil edilen fiş her kasiyerin listesinde tam görünür.', 'Shared receipts appear in full for each cashier.')}
      </Typography>}
    </Box>
    {data.categories.length > 0 && <Stack spacing={1} sx={{ displayPrint: 'none' }}>
      <CategoryPicker data={data} t={t} selected={selection.categories} onChange={categories => change({ ...selection, categories })}/>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, flexWrap: 'wrap' }}>
        <TextField type="search" label={t('Ürün ara', 'Search products')} value={search} size="small" sx={{ flex: '1 1 210px' }}
          onChange={e => onSearch(e.target.value)}/>
        <FormControlLabel control={<Switch checked={selection.options} onChange={e => change({ ...selection, options: e.target.checked })}/>}
          label={t('Seçenekleri göster', 'Show options')}/>
      </Box>
    </Stack>}
    {!filtered.length && <Typography role="status">{needle ? t('Bu ada uyan ürün yok.', 'No matching products.') :
      t('Bu aralıkta ürün satışı yok.', 'No products sold in this period.')}</Typography>}
    {filtered.map(({ category, rows }) => <Box key={category.name} sx={{ minWidth: 0 }}>
      <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', px: 1.25, py: 1.25, alignItems: 'baseline', bgcolor: 'action.hover', borderRadius: 1 }}>
        <Typography component="h3" fontWeight={700} sx={{ flex: '1 1 140px' }}>{category.name}</Typography>
        {!needle && <>
          <Typography variant="body2">{qty(category.pieces, 'PIECE')} · {qty(category.kg, 'KG')}</Typography>
          <bdi><strong>{money(category.net)}</strong></bdi>
        </>}
      </Box>
      <Box sx={tableStyle} tabIndex={0}>
        <table aria-label={t('Ürün satışları', 'Product sales report')}>
          <thead><tr>
            <th scope="col">{t('Ürün', 'Product')}</th><th scope="col">{t('Adet', 'Quantity')}</th>
            <th scope="col">{t('İade', 'Refund')}</th><th scope="col">{t('Satış', 'Sale')}</th><th scope="col">{t('Net', 'Net')}</th>
          </tr></thead>
          <tbody>{rows.map((row, i) => <tr key={i}>
            <th scope="row">{row.name}
              {selection.options && row.options.map((option, j) =>
                <Typography key={j} component="div" variant="body2" color="text.secondary">
                  + {number.format(option.quantity)} × {option.group && option.group + ' · '}{option.name} · <bdi>{money(option.total)}</bdi>
                </Typography>)}
              {row.treatQuantity > 0 && <Typography variant="body2">{t('İkram', 'Complimentary')} · {qty(row.treatQuantity, row.unit)}</Typography>}
            </th>
            <td>{qty(row.quantity, row.unit)}</td>
            <td>{row.returnedQuantity || row.returnedTotal ? <>{qty(row.returnedQuantity, row.unit)}<br/><bdi>{money(row.returnedTotal)}</bdi></> : '—'}</td>
            <td><bdi>{money(row.total)}</bdi></td><td><strong><bdi>{money(row.net)}</bdi></strong></td>
          </tr>)}</tbody>
        </table>
      </Box>
    </Box>)}
    <Box sx={{ fontVariantNumeric: 'tabular-nums', borderTop: 1, borderColor: 'divider', pt: 1 }}>
      <Typography variant="subtitle1" fontWeight={700}>{t('Bütün liste', 'Full list')}</Typography>
      {entries.map(([label, value], i) => <Box key={label} sx={{ display: 'flex', justifyContent: 'space-between',
        gap: 1.5, py: 0.5, fontWeight: i === entries.length - 1 ? 700 : 400 }}>
        <span>{label}</span><bdi>{money(value)}</bdi>
      </Box>)}
      {!!rec.difference && money(rec.difference) !== '—' && <Alert severity="warning">
        {t('Ürün listesi ile ciro arasında fark var. Kasa uyuşmazlıklarını kontrol edin.', 'Sales and revenue differ. Check drawer discrepancies.')} <bdi>{money(rec.difference)}</bdi>
      </Alert>}
    </Box>
  </Stack>;
}

export function CourierSales(props: Common & { data: CourierList; shift: boolean; terminal: boolean }) {
  const { t, data, locale, terminal } = props;
  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
  const money = displayMoney(props, data);
  const cells = (row: CourierTotals, minutes?: number | null) => <>
    <td>{number.format(row.delivered)}</td>
    {[row.cash, row.card, row.online, row.total, row.returnedTotal].map((amount, i) => <td key={i}><bdi>{money(amount)}</bdi></td>)}
    <td>{minutes == null ? '—' : number.format(minutes) + ' ' + t('dk', 'min')}</td>
    <td>{terminal ? '—' : money(row.cashOnHand)}</td><td>{terminal ? '—' : money(row.cashHandedOver)}</td>
  </>;
  const traffic = (row: CourierTotals) => <Typography variant="body2" color="text.secondary">
    {[row.failed && (row.failed + ' ' + t('teslim edilemedi', 'failed deliveries')),
      row.active && (row.active + ' ' + t('yolda', 'in transit'))].filter(Boolean).join(' · ')}
  </Typography>;
  return <Stack spacing={1} sx={{ minWidth: 0 }}>
    <Typography variant="h6">{t('Kurye özeti', 'Courier summary')}</Typography>
    {props.shift && <Typography variant="body2">{t('Vardiya süresince şubenin tüm kuryeleri gösterilir.', 'All branch couriers are included during the shift.')}</Typography>}
    <Box sx={tableStyle} tabIndex={0}>
      <table aria-label={t('Kurye özeti', 'Courier summary')}>
        <thead><tr>{[t('Kurye', 'Courier'), t('Teslimat', 'Deliveries'), t('Nakit', 'Cash'), t('Kart', 'Card'),
          t('Çevrimiçi', 'Online'), t('Toplam', 'Total'), t('İade', 'Refund'), t('Ortalama süre', 'Average time'),
          t('Eldeki nakit', 'Cash on hand'), t('Devredilen nakit', 'Cash handed over')].map(label => <th scope="col" key={label}>{label}</th>)}</tr></thead>
        <tbody>{data.rows.map(row => <tr key={row.index}>
          <th scope="row">{row.kind === 'PLATFORM' ? t('Platform kuryesi', 'Platform courier') :
            row.kind === 'UNASSIGNED' ? t('Kurye seçilmemiş', 'Unassigned courier') : row.name}
            {traffic(row)}
          </th>
          {cells(row, row.averageMinutes)}
        </tr>)}</tbody>
        <tfoot><tr><th scope="row">{t('Toplam', 'Total')}{traffic(data.totals)}</th>{cells(data.totals)}</tr></tfoot>
      </table>
    </Box>
    <Typography variant="body2" color="text.secondary">{t('Eldeki nakit rapor anındaki tutardır.', 'Cash on hand is the balance at report time.')}</Typography>
  </Stack>;
}
