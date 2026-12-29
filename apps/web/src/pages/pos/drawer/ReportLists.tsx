import { Alert, Box, Button, FormControlLabel, Stack, Switch, TextField, Typography } from '@mui/material';
import { useMemo } from 'react';
import { fmtMoney } from '../../../lib/format';
import { MixedCurrencyNotice } from '../../../components/MixedCurrencyNotice';
import { reportCurrency } from './types';
import type { Reconciliation, CourierList, CourierTotals, MoneyValue, ProductList, Selection, Translate } from './ReportLists.types';
import { searchKey } from '../../../lib/searchKey';

const tableStyle = {
  width: '100%', maxWidth: '100%', overflowX: 'auto', fontVariantNumeric: 'tabular-nums', containerType: 'inline-size',
  '& table': { width: '100%', borderCollapse: 'collapse', fontSize: '0.9rem' },
  '& td, & th': { px: 1.25, py: 1.3, textAlign: 'end', verticalAlign: 'top', whiteSpace: 'nowrap', borderBottom: 1, borderColor: 'divider' },
  '& th:first-of-type': { textAlign: 'start', minWidth: 140, width: '100%', whiteSpace: 'normal', overflowWrap: 'anywhere' },
  '& thead': { color: 'text.secondary', fontSize: '0.8rem' },
  '& tfoot': { fontWeight: 700 },
  // Kasada pano dar olabilir. Aynı satırın net tutarını ürün veya kurye
  // adının yanına taşı, kalan hücreleri kendi başlıklarıyla altına diz.
  '@media screen': {
    '@container (max-width: 700px)': {
      '& table, & tbody, & tfoot': { display: 'block' },
      '& table': { position: 'relative' },
      '& thead': { display: 'block', position: 'absolute', width: '1px', height: '1px', overflow: 'hidden', clipPath: 'inset(50%)' },
      '& tbody tr, & tfoot tr': {
        display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 1, p: 1.25,
        borderBottom: 1, borderColor: 'divider',
      },
      '& th[scope="row"], & td[data-label]': {
        minWidth: 0, width: 'auto', p: 0, border: 0, whiteSpace: 'normal', overflowWrap: 'anywhere', textAlign: 'start',
      },
      '& th[scope="row"]': { gridArea: '1 / 1', fontSize: '1rem' },
      '& td[data-label]::before': {
        content: 'attr(data-label)', display: 'block', color: 'text.secondary', fontWeight: 400, fontSize: '0.78rem',
      },
      '& td[data-label][data-total]': { gridArea: '1 / 2', textAlign: 'end', fontSize: '1rem', fontWeight: 700 },
    },
  },
  '@media print': {
    overflow: 'visible',
    '& tr': { breakInside: 'avoid' },
    '& table': { fontSize: '8pt', tableLayout: 'fixed' },
    '& th:first-of-type, & td, & th': { minWidth: 0, width: 'auto', whiteSpace: 'normal', overflowWrap: 'anywhere', px: 0.25 },
  },
} as const;

type Common = { t: Translate; locale: string; currency: string | null };

function displayMoney(currency: string | null) {
  return (amount: MoneyValue) => currency === null || amount == null || !Number.isSafeInteger(amount)
    ? '—' : fmtMoney(amount, currency);
}

const totalsStyle = {
  display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 260px), 1fr))',
  gap: 2, fontVariantNumeric: 'tabular-nums', overflowWrap: 'anywhere',
} as const;

function Breakdown({ currency, entries, difference, t }: {
  currency: string; entries: [string, MoneyValue][]; difference?: MoneyValue; t: Translate;
}) {
  const money = displayMoney(currency);
  return <Box sx={{ breakInside: 'avoid', borderTop: 1, borderColor: 'divider', pt: 1 }}>
    {currency && <Typography variant="subtitle2"><bdi>{currency}</bdi></Typography>}
    {entries.map(([label, value], i) => <Box key={label} sx={{ display: 'flex', justifyContent: 'space-between',
      gap: 1.5, py: 0.5, fontWeight: i === entries.length - 1 ? 700 : 400 }}>
      <span>{label}</span><bdi>{money(value)}</bdi>
    </Box>)}
    {!!difference && money(difference) !== '—' && <Alert severity="warning">
      {t('Ürün listesi ile ciro arasında fark var. Kasa uyuşmazlıklarını kontrol edin.', 'Sales and revenue differ. Check drawer discrepancies.')} <bdi>{money(difference)}</bdi>
    </Alert>}
  </Box>;
}

export function CategoryPicker({ data, selected, onChange, t }: {
  data: ProductList; selected: string[]; onChange(names: string[]): void; t: Translate;
}) {
  // Kilitli eski baskıda artık listede olmayan kategorinin adı da görünür.
  const names = [...new Set([...data.categories.map(c => c.name), ...selected])];
  if (!names.length) return null;
  return <Box role="group" aria-label={t('Kategoriler', 'Categories')} sx={{
    display: 'flex', gap: 0.75, flexWrap: 'wrap', minWidth: 0,
    '& button': { minHeight: 44, borderRadius: 5, maxWidth: '100%', overflowWrap: 'anywhere' },
  }}>
    <Button aria-pressed={!selected.length} variant={!selected.length ? 'contained' : 'outlined'}
      onClick={() => onChange([])}>{t('Tümü', 'All')}</Button>
    {names.map(name => {
      const active = selected.includes(name);
      return <Button key={name} aria-pressed={active} variant={active ? 'contained' : 'outlined'}
        onClick={() => onChange(active ? selected.filter(c => c !== name) : [...selected, name])}>{name}</Button>;
    })}
  </Box>;
}

type ProductProps = Common & {
  openTickets?: boolean;
  data: ProductList; selection: Selection; change(value: Selection): void; personal: boolean;
  search: string; onSearch(search: string): void;
};

export function ProductSales(props: ProductProps) {
  const title = props.openTickets ? props.t('Açık adisyonlardaki ürünler', 'Items on open tickets') : props.t('Ürün satışları', 'Product sales report');
  const amountLabel = props.openTickets ? props.t('Tutar', 'Amount') : props.t('Satış', 'Sale');
  const { data, selection, change, personal, t, locale, search, onSearch } = props;
  const currency = reportCurrency(data, data.currencyTotals, props.currency);
  const money = displayMoney(currency);
  const number = useMemo(() => new Intl.NumberFormat(locale, { maximumFractionDigits: 3 }), [locale]);
  const needle = searchKey(search);
  const filtered = useMemo(() => data.categories.flatMap(category => {
    if (selection.categories.length && !selection.categories.includes(category.name)) return [];
    const rows = needle ? category.products.filter(product => searchKey(product.name).includes(needle)) : category.products;
    return rows.length ? [{ category, rows }] : [];
  }), [data, selection.categories, needle]);
  const pieces = t('adet', 'pcs');
  const qty = (n: number, u: string) => number.format(n) + ' ' + (u === 'KG' ? 'kg' : u === 'LODGING' ? t('gece', 'nights') : pieces);
  const entries = (rec: Reconciliation & { net?: MoneyValue }): [string, MoneyValue][] => [
    [t('Ürün satışı', 'Product sales'), rec.items],
    ['− ' + t('İade', 'Refund'), rec.returned],
    ...(rec.net !== undefined ? [[t('Net', 'Net'), rec.net] as [string, MoneyValue]] : []),
    ['+ ' + t('Servis ücreti', 'Service charge'), rec.service],
    ['− ' + t('Ciro dışı', 'Non-revenue'), rec.nonRevenue],
    [t('Ciro', 'Revenue'), rec.revenue],
  ];

  return <Stack spacing={2} sx={{ minWidth: 0, overflowWrap: 'anywhere' }}>
    <Box>
      <Typography variant="h6">{title}</Typography>
      {!props.openTickets && <Typography variant="body2" color="text.secondary">
        {t('Açık adisyonlar listeye girmez. Seçenekler ürün adedine katılmaz.', 'Open tickets and option quantities are excluded from the product count.')}
      </Typography>}
      {personal && <Typography variant="body2" color="text.secondary">
        {t('Ortak tahsil edilen fiş her kasiyerin listesinde tam görünür.', 'Shared receipts appear in full for each cashier.')}
      </Typography>}
    </Box>
    {currency === null && <MixedCurrencyNotice compact currencies={data.currencies}/>}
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
      props.openTickets ? t('Ürün bulunamadı.', 'No products found.') : t('Bu aralıkta ürün satışı yok.', 'No products sold in this period.')}</Typography>}
    {filtered.map(({ category, rows }) => <Box key={category.name} sx={{ minWidth: 0 }}>
      <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', px: 1.25, py: 1.25, alignItems: 'baseline', bgcolor: 'action.hover', borderRadius: 1 }}>
        <Typography component="h3" fontWeight={700} sx={{ flex: '1 1 140px' }}>{category.name}</Typography>
        {!needle && <>
          <Typography variant="body2">{qty(category.pieces, 'PIECE')} · {qty(category.kg, 'KG')}</Typography>
          {currency !== null && <bdi><strong>{money(category.net)}</strong></bdi>}
        </>}
      </Box>
      <Box sx={tableStyle} tabIndex={0}>
        <table aria-label={title}>
          <thead><tr>
            <th scope="col">{t('Ürün', 'Product')}</th><th scope="col">{t('Adet', 'Quantity')}</th>
            <th scope="col">{t('İade', 'Refund')}</th>{currency !== null && <><th scope="col">{amountLabel}</th><th scope="col">{t('Net', 'Net')}</th></>}
          </tr></thead>
          <tbody>{rows.map((row, i) => <tr key={i}>
            <th scope="row">{row.name}
              {selection.options && row.options.map((option, j) =>
                <Typography key={j} component="div" variant="body2" color="text.secondary">
                  + {number.format(option.quantity)} × {option.group && option.group + ' · '}{option.name}{currency !== null && <> · <bdi>{money(option.total)}</bdi></>}
                </Typography>)}
              {row.treatQuantity > 0 && <Typography variant="body2">{t('İkram', 'Complimentary')} · {qty(row.treatQuantity, row.unit)}</Typography>}
            </th>
            <td data-label={t('Adet', 'Quantity')}>{qty(row.quantity, row.unit)}</td>
            <td data-label={t('İade', 'Refund')}>{row.returnedQuantity || (currency !== null && row.returnedTotal) ? <>
              {qty(row.returnedQuantity, row.unit)}
              {currency !== null && <><br/><bdi>{money(row.returnedTotal)}</bdi></>}
            </> : '—'}</td>
            {currency !== null && <><td data-label={amountLabel}><bdi>{money(row.total)}</bdi></td>
              <td data-label={t('Net', 'Net')} data-total=""><strong><bdi>{money(row.net)}</bdi></strong></td></>}
          </tr>)}</tbody>
        </table>
      </Box>
    </Box>)}
    {!props.openTickets && (currency !== null || !!data.currencyTotals?.length) && <Box>
      <Typography variant="subtitle1" fontWeight={700}>{t('Bütün liste', 'Full list')}</Typography>
      <Box sx={totalsStyle}>
        {currency === null ? data.currencyTotals?.map(rec =>
          <Breakdown key={rec.currency} currency={rec.currency} entries={entries(rec)} difference={rec.difference} t={t}/>)
          : <Breakdown currency={currency} entries={entries(data.reconcile)} difference={data.reconcile.difference} t={t}/>}
      </Box>
    </Box>}
  </Stack>;
}

export function CourierSales(props: Common & { data: CourierList; shift: boolean; terminal: boolean }) {
  const { t, data, locale, terminal } = props;
  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
  const totals = data.totals.currencyTotals;
  const currency = reportCurrency(data, totals, props.currency);
  const money = displayMoney(currency);
  const paymentLabels = [t('Nakit', 'Cash'), t('Kart', 'Card'), t('Çevrimiçi', 'Online'), t('Toplam', 'Total'), t('İade', 'Refund')];
  const cells = (row: CourierTotals, minutes?: number | null) => <>
    <td data-label={t('Teslimat', 'Deliveries')}>{number.format(row.delivered)}</td>
    {currency !== null && [row.cash, row.card, row.online, row.total, row.returnedTotal].map((amount, i) =>
      <td key={i} data-label={paymentLabels[i]} data-total={i === 3 ? '' : undefined}><bdi>{money(amount)}</bdi></td>)}
    <td data-label={t('Ortalama süre', 'Average time')}>{minutes == null ? '—' : number.format(minutes) + ' ' + t('dk', 'min')}</td>
    {currency !== null && <>
      <td data-label={t('Eldeki nakit', 'Cash on hand')}>{terminal ? '—' : money(row.cashOnHand)}</td>
      <td data-label={t('Devredilen nakit', 'Cash handed over')}>{terminal ? '—' : money(row.cashHandedOver)}</td>
    </>}
  </>;
  const traffic = (row: CourierTotals) => <Typography variant="body2" color="text.secondary">
    {[row.failed && (row.failed + ' ' + t('teslim edilemedi', 'failed deliveries')),
      row.active && (row.active + ' ' + t('yolda', 'in transit'))].filter(Boolean).join(' · ')}
  </Typography>;
  return <Stack spacing={1} sx={{ minWidth: 0 }}>
    <Typography variant="h6">{t('Kurye özeti', 'Courier summary')}</Typography>
    {props.shift && <Typography variant="body2">{t('Vardiya süresince şubenin tüm kuryeleri gösterilir.', 'All branch couriers are included during the shift.')}</Typography>}
    {currency === null && <MixedCurrencyNotice compact currencies={data.currencies}/>}
    <Box sx={tableStyle} tabIndex={0}>
      <table aria-label={t('Kurye özeti', 'Courier summary')}>
        <thead><tr>{[t('Kurye', 'Courier'), t('Teslimat', 'Deliveries'),
          ...(currency === null ? [] : paymentLabels),
          t('Ortalama süre', 'Average time'),
          ...(currency === null ? [] : [t('Eldeki nakit', 'Cash on hand'), t('Devredilen nakit', 'Cash handed over')]),
        ].map(label => <th scope="col" key={label}>{label}</th>)}</tr></thead>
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
    {currency === null && !!totals?.length && <Box sx={totalsStyle}>
      {totals.map(row => <Breakdown key={row.currency} currency={row.currency} t={t} entries={[
        [t('Nakit', 'Cash'), row.cash], [t('Kart', 'Card'), row.card], [t('Çevrimiçi', 'Online'), row.online],
        [t('İade', 'Refund'), row.returnedTotal],
        [t('Eldeki nakit', 'Cash on hand'), terminal ? null : row.cashOnHand],
        [t('Devredilen nakit', 'Cash handed over'), terminal ? null : row.cashHandedOver],
        [t('Toplam', 'Total'), row.total],
      ]}/>)}
    </Box>}
    <Typography variant="body2" color="text.secondary">{t('Eldeki nakit rapor anındaki tutardır.', 'Cash on hand is the balance at report time.')}</Typography>
  </Stack>;
}
