/**
 * Tek bir derin satış raporu (38. aşama). Bütün raporlar aynı kabuğu
 * kullanır: adres çubuğunda duran süzgeçler, hazır tarih aralıkları, özet
 * kartları, grafik, sıralanabilir tablo, toplam satırı, başka rapora ya da
 * fişe inme, CSV / Excel ve yazdırma (PDF olarak kaydetme).
 */
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import VisibilityIcon from '@mui/icons-material/VisibilityOutlined';
import TourIcon from '@mui/icons-material/TourOutlined';
import { startTour } from '../../../components/shell/events';
import { ActiveFilters, amountText, type Setter } from './ActiveFilters';
import { BranchFilters } from './BranchFilters';
import { ColumnsButton } from './ColumnsButton';
import { ReportCalendar } from './ReportCalendar';
import { ReportComment } from './ReportComment';
import { TableFit } from './TableFit';
import PrintIcon from '@mui/icons-material/Print';
import RefreshIcon from '@mui/icons-material/Refresh';
import PercentIcon from '@mui/icons-material/Percent';
import {
  Autocomplete,
  Box,
  Button,
  Chip,
  Checkbox,
  FormControlLabel,
  GlobalStyles,
  IconButton,
  Link,
  Skeleton,
  MenuItem,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableFooter,
  TableHead,
  TablePagination,
  TableRow,
  TableSortLabel,
  Tab,
  Tabs,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import { createContext, Fragment, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { alpha } from '@mui/material/styles';
import { Link as RouterLink, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';

import { saveBlob } from '../../../lib/download';
import { BackgroundExportButton } from '../report-delivery/BackgroundExportButton';
import { SubscribeReportButton } from '../report-delivery/SubscribeReportButton';
import { useAccess, useSession } from '../../../lib/session';
import { ReportComparison, ReportSelection } from './ReportComparison';
import { BarChart } from '../../../components/charts/BarChart';
import { EmptyState, ErrorAlert, Loading } from '../../../components/common';
import { FilterRow, StatTile } from '../../../components/ui';
import { useDs } from '../../../design/ds';
import { fmtDate, fmtSignedPct } from '../../../lib/format';
import { isMixedCurrency } from '../../../components/MixedCurrencyNotice';
import { useBranches, useBusinesses } from '../../../lib/queries';
import {
  BRANCH_FILTERS,
  BUCKETS,
  type CatalogEntry,
  cellsForCurrency,
  datePresets, presetNow, reportCap,
  dayPresets,
  DIMS,
  GROUP_BY,
  isNumeric,
  LINES,
  MEASURES,
  ORDER_TYPES,
  PAY_STATES,
  productKeys,
  productsParam,
  readReportColumns,
  type ReportCol,
  type ReportLink,
  type ReportOptions,
  branchSignalIds,
  reportQs,
  type ReportRow,
  type SalesReport,
  REPORTS_PATH,
  type ReportSection,
  sortRows,
  STATES,
  TABLE_TABS,
  useGroupProducts,
  useSalesReport,
  useSalesReportCatalog,
  useSalesReportOptions,
  visibleColumns,
  withColumns,
  withQtyImpact,
  writeReportColumns,
} from '../../../lib/salesReports';
import { amountRange, SALE_MARKS, SALE_SEARCH_PARAMS, searchAmount } from '../../../lib/saleSearch';
import { useDebounced } from '../../../lib/useDebounced';
import { ExportButtons } from '../finance/common';
import { BranchSignal, indexSignals, SignalTime, type Signals } from '../pano/BranchSignal';
import { useBranchFreshness } from '../../../lib/pano';
import { freshnessLabel } from '../../../lib/reportShortcuts';
import { resolvePeriod } from '../../../lib/savedReports';
import { can } from '../../../lib/permissions';
import { ReportShortcutStar } from './ReportShortcutStar';
import { localizeEntry, localizeReport } from '../../../lib/reportTexts';
import { MenuQuadrants } from './MenuQuadrants';
import { NetworkFilters } from './NetworkFilters';
import { RoyaltyRatesDialog } from './RoyaltyRatesDialog';
import { SalesThresholdsDialog } from './SalesThresholdsDialog';
import { ChannelSettlementsDialog } from './ChannelSettlementsDialog';
import { ReceiptDetailDialog } from '../ReceiptDetail';
import { currentLocale, t as translate } from '../../../i18n';
import { ProductCostSummary } from './ProductCostSummary';

// A4 çıktısı için ürün kârının temel alanları. Ekran ve dosya aktarımı tüm sütunları korur.
const profitPrintWidths: Record<string, number> = {
  label: 18, quantity: 7, revenue: 14, cost: 14, grossProfit: 14, margin: 8, coverage: 9, costStatus: 16,
};

const PRINT_ID = 'sales-report-print';
/** Yazdırırken yalnızca rapor görünür; menü, süzgeçler ve düğmeler gizlenir. */
const printStyles = (
  <GlobalStyles
    styles={{
      '@media print': {
        '@page': { size: 'A4 landscape', margin: '12mm' },
        'body *': { visibility: 'hidden' },
        [`#${PRINT_ID}, #${PRINT_ID} *`]: { visibility: 'visible' },
        [`#${PRINT_ID}`]: { position: 'absolute', left: 0, top: 0, width: '100%' },
        '.no-print': { display: 'none !important' },
        [`#${PRINT_ID} .MuiTableContainer-root`]: { maxHeight: 'none', overflow: 'visible' },
        [`#${PRINT_ID} table`]: { fontSize: '9pt' },
        [`#${PRINT_ID} .profit-print`]: {
          tableLayout: 'fixed', width: '100%',
          'th, td': {
            position: 'static', whiteSpace: 'normal', overflowWrap: 'anywhere',
            fontSize: '8.5pt', lineHeight: 1.25, padding: '5px 4px',
          },
          '.MuiTableSortLabel-root': { display: 'inline' },
          '.MuiTableSortLabel-icon': { display: 'none' },
          tr: { breakInside: 'avoid' },
          thead: { display: 'table-header-group' },
          tfoot: { display: 'table-row-group' },
          ...Object.fromEntries(Object.entries(profitPrintWidths).map(([key, width]) => [
            `th[data-column="${key}"]`, { width: `${width}%` },
          ])),
        },
      },
    }}
  />
);

function Pick(props: { label: string; value: string; onChange(v: string): void; options: { value: string; label: string; disabled?: boolean }[]; all?: string; width?: number }) {
  return (
    <TextField select size="small" label={props.label} value={props.options.some((o) => o.value === props.value) ? props.value : ''} onChange={(e) => props.onChange(e.target.value)} sx={{ minWidth: props.width ?? 170 }}>
      {props.all !== undefined && <MenuItem value="">{translate(props.all)}</MenuItem>}
      {props.options.map((o) => (
        <MenuItem key={o.value} value={o.value} disabled={o.disabled}>
          {translate(o.label)}
        </MenuItem>
      ))}
    </TextField>
  );
}

function Day(props: { max?: string; label: string; value: string; onChange(v: string): void }) {
  return <TextField size="small" type="date" label={props.label} value={props.value} onChange={(e) => {
    if (!props.max || e.target.value <= props.max) props.onChange(e.target.value);
  }} slotProps={{ htmlInput: { max: props.max }, inputLabel: { shrink: true } }} />;
}

/** Yazılan metni kısa bir beklemeden sonra süzgece işler. */
function TextFilter(props: { label: string; value: string; onCommit(v: string): void; type?: string; width?: number; error?: boolean }) {
  const [text, setText] = useState(props.value);
  const settled = useDebounced(text, 350);
  useEffect(() => setText(props.value), [props.value]);
  useEffect(() => {
    if (settled !== props.value) props.onCommit(settled);
    // Yalnızca yazı durulunca çalışır.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settled]);
  return <TextField size="small" label={props.label} type={props.type} error={props.error} value={text} onChange={(e) => setText(e.target.value)} sx={{ width: props.width ?? 200 }} />;
}

/** Tek tutar tam eşleşir, ikincisi aralık yapar; adreste kuruş olarak durur. */
function AmountFilter({ min, max, set }: { min: string; max: string; set: Setter }) {
  const fromUrl = (): [string, string] => [min && amountText(min), max && max !== min ? amountText(max) : ''];
  const [text, setText] = useState(fromUrl);
  useEffect(() => {
    // Yazılan metin ("25") adresteki tutarla aynıysa biçimlenmez, yazmak bölünmez.
    const typed = amountRange(...text);
    if ((typed.amountMin ?? '') !== min || (typed.amountMax ?? '') !== max) setText(fromUrl());
    // Yalnız adres değişince çalışır.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [min, max]);
  const commit = (next: [string, string]) => {
    setText(next);
    set({ amountMin: undefined, amountMax: undefined, ...amountRange(...next) });
  };
  const wrong = (value: string) => !!value && searchAmount(value) === null;
  return <>
    <TextFilter label={translate('Tutar')} value={text[0]} error={wrong(text[0])} onCommit={(low) => commit([low, text[1]])} width={130} />
    <TextFilter label={translate('Üst tutar')} value={text[1]} error={wrong(text[1])} onCommit={(high) => commit([text[0], high])} width={130} />
  </>;
}

function DaysPicker({ value, onChange, today }: { today?: string; value: string; onChange(v: string): void }) {
  const days = value ? value.split(',') : [];
  const [next, setNext] = useState('');
  const add = () => {
    if (!next || days.includes(next) || days.length >= 10) return;
    onChange([...days, next].sort().join(','));
    setNext('');
  };
  return (
    <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" alignItems="center" role="group" aria-label={translate('Karşılaştırılacak günler')}>
      <Day max={today} label={translate('Gün ekle')} value={next} onChange={setNext} />
      <Button size="small" variant="outlined" onClick={add} disabled={!next || days.length >= 10}>
        {translate('Ekle')}
      </Button>
      {dayPresets().map((p) => (
        <Chip key={p.key} size="small" label={p.label} variant={value === p.days ? 'filled' : 'outlined'} color={value === p.days ? 'primary' : 'default'} onClick={() => onChange(p.days)} />
      ))}
      {days.length > 0 && <Button size="small" onClick={() => onChange('bos')}>{translate('Günleri temizle')}</Button>}
      {days.map((d) => (
        <Chip key={d} size="small" label={fmtDate(d)} onDelete={() => onChange(days.filter((x) => x !== d).join(',') || 'bos')} />
      ))}
      <Typography variant="body2" color="text.secondary">
        {days.length ? translate('{length} / 10 gün', { length: days.length }) : translate('Karşılaştırılacak günleri seçin.')}
      </Typography>
    </Stack>
  );
}

/**
 * Birden çok ürün seçimi (57. aşama): satışlarda geçen ürünlerden aranarak
 * seçilir; adres çubuğunda ürün anahtarları virgülle durur.
 */
function ProductsPicker({ value, onChange }: { value: string; onChange(v: string | undefined): void }) {
  const [input, setInput] = useState('');
  const search = useDebounced(input, 300).trim();
  const list = useGroupProducts(search);
  const [names, setNames] = useState<Map<string, string>>(new Map());
  useEffect(() => {
    if (!list.data?.length) return;
    setNames((prev) => {
      const next = new Map(prev);
      for (const p of list.data!) next.set(p.key, p.code ? `${p.name} (${p.code})` : p.name);
      return next;
    });
  }, [list.data]);
  const keys = productKeys(value);
  const selected = keys.map((key) => ({ key, label: names.get(key) ?? key }));
  const options = (list.data ?? []).map((p) => ({ key: p.key, label: p.code ? `${p.name} (${p.code})` : p.name }));
  return (
    <Autocomplete
      multiple
      size="small"
      options={options}
      value={selected}
      filterOptions={(x) => x}
      loading={list.isFetching}
      isOptionEqualToValue={(a, b) => a.key === b.key}
      getOptionLabel={(o) => o.label}
      onChange={(_, next) => onChange(next.length ? productsParam(next.slice(0, 100).map((o) => o.key)) : undefined)}
      inputValue={input}
      onInputChange={(_, v, reason) => reason !== 'reset' && setInput(v.slice(0, 80))}
      noOptionsText={search ? translate('Bu adla satılmış ürün yok') : translate('Son 180 günde satılan ürün yok')}
      loadingText={translate('Ürünler yükleniyor')}
      renderInput={(p) => <TextField {...p} label={translate('Ürünler')} placeholder={keys.length ? '' : translate('Bütün ürünler')} />}
      sx={{ minWidth: 260, maxWidth: 520 }}
    />
  );
}

/** d1c: seçenek raporlarında seçim grubu çoklu süzgeci; adreste `optionGroups=a,b`. */
function OptionGroupsPicker({ value, options, onChange }: { value: string; options: { value: string; label: string }[]; onChange(v: string | undefined): void }) {
  const [open, setOpen] = useState(false);
  const ids = value ? value.split(',').filter(Boolean) : [];
  const selected = ids.map((id) => options.find((o) => o.value === id) ?? { value: id, label: translate('Bilinmeyen grup') });
  return (
    <Stack direction="row" flexWrap="wrap">
    <Autocomplete
      multiple
      size="small"
      open={open}
      onOpen={() => setOpen(true)}
      onClose={() => setOpen(false)}
      options={options}
      value={selected}
      disableCloseOnSelect
      isOptionEqualToValue={(a, b) => a.value === b.value}
      getOptionLabel={(o) => o.label}
      onChange={(_, next) => onChange(next.length ? next.slice(0, 100).map((o) => o.value).join(',') : undefined)}
      noOptionsText={translate('Seçim grubu yok')}
      renderInput={(p) => <TextField {...p} label={translate('Seçim grupları')} placeholder={ids.length ? '' : translate('Bütün gruplar')} />}
      sx={{ minWidth: 240, maxWidth: 520 }}
    />
    <Button onClick={() => onChange(options.length > 100 ? undefined : options.map(o => o.value).join(','))}>{translate('Tümünü seç')}</Button>
    <Button onClick={() => setOpen(false)}>{translate('Kapat')}</Button>
    </Stack>
  );
}

/** Çoklu seçim (personel, cihaz): değer virgülle ayrılmış, her biri adres kodlamalı anahtarlar. */
function MultiPick({ label, value, options, onChange, width = 220 }: { label: string; value: string; options: { value: string; label: string }[]; onChange(v: string | undefined): void; width?: number }) {
  const keys = productKeys(value);
  const selected = keys.map((k) => options.find((o) => o.value === k) ?? { value: k, label: k });
  return (
    <Autocomplete
      multiple
      size="small"
      disableCloseOnSelect
      limitTags={1}
      options={options}
      value={selected}
      isOptionEqualToValue={(a, b) => a.value === b.value}
      getOptionLabel={(o) => o.label}
      onChange={(_, next) => onChange(next.length ? productsParam(next.slice(0, 100).map((o) => o.value)) : undefined)}
      renderInput={(p) => <TextField {...p} label={label} placeholder={keys.length ? undefined : translate('Hepsi')} />}
      sx={{ width }}
    />
  );
}

function itemScope(params: URLSearchParams) {
  const dim = params.get('dim');
  return dim !== 'payment' && (dim === 'category' || dim === 'product' ||
    ['category', 'product', 'products', 'categories', 'groupId'].some(key => params.get(key)));
}

function Filters({ entry, params, set, options, result, mixed }: { mixed: boolean; result?: SalesReport; entry: CatalogEntry; params: URLSearchParams; set: Setter; options: ReportOptions | undefined }) {
  const branches = useBranches();
  const businesses = useBusinesses();
  const has = (f: string) => entry.filters.includes(f);
  const v = (k: string) => params.get(k) ?? '';
  const one = (k: string) => (value: string) => set({ [k]: value || undefined });
  const slug = entry.slug;
  const defaults = ['tables', 'tables-none', 'table-history', 'removed', 'price-changes'].includes(slug) ? result?.range : undefined;
  const from = v('from') || defaults?.fromDay || '';
  const to = v('to') || defaults?.toDay || '';
  const [start, setStart] = useState(from);
  const [end, setEnd] = useState(to);
  useEffect(() => { setStart(from); setEnd(to); }, [from, to]);
  const withDrafts = slug === 'items' && (v('deleted') === 'yes' || v('unposted') === 'yes' || v('approved') === 'no')
    && v('approved') !== 'yes' && v('unposted') !== 'no' && v('deleted') !== 'no' && !v('unknownKitchen');
  const comparisonDay = (key: string) => String(result?.columns.find(c => c.key === key)?.label ?? '');
  // Kırılım seçilmediyse sunucu aralığa göre seçer ve hangisini kullandığını yazar; eski sunucuda gün kalır.
  const bucket = v('bucket') || result?.bucket || 'day';
  const weekly = slug === 'matrix' && v('weekly') === 'yes' && v('dim') === 'product' && v('bucket') === 'day';
  const optionReport = ['option-sales', 'product-options', 'set-components', 'option-groups'].includes(slug);
  const cap = reportCap(slug, params, result?.bucket);
  const presets = datePresets(presetNow(result?.businessDay)).filter(p => Date.parse(p.to)-Date.parse(p.from) < cap*86400000);
  const choice = (key: string, label: string, checked: boolean, yes?: string, no?: string) =>
    <FormControlLabel label={label} control={<Checkbox checked={checked} onChange={e => set({ [key]: e.target.checked ? yes : no })}/>}/>;
  const [now] = useState(() => new Date().toTimeString().slice(0,5));
  const measures = slug === 'matrix' && !itemScope(params)
    ? MEASURES.map(m => m.value === 'quantity' ? { ...m, disabled: true, label: translate('Adet (ürün veya kategori seçin)') } : m)
    : MEASURES;
  const text = (list: string[] | undefined) => (list ?? []).map((x) => ({ value: x, label: x }));
  // Seçim grupları yapı raporu tarihsizdir; dönem kullanımı açılınca tarih seçilir.
  const allTime = !!entry.allTime && !!v('table') && v('allTime') === 'yes';
  const withRange = !allTime && has('range') || (has('usage') && v('usage') === 'yes');
  const kindTabs = optionReport && (GROUP_BY[slug] ?? []).some((o) => o.value === 'required');
  return (
    <Box className="no-print" sx={{ mb: 2.5 }}>
      <FilterRow direction="row" spacing={1.5} useFlexGap flexWrap="wrap" role="group" aria-label={translate('Süzgeçler')} data-tour="rapor-donem">
        {((businesses.data?.length ?? 0) > 1 || !!v('businessId')) && (
          <Pick label={translate('İşletme')} value={v('businessId')} onChange={one('businessId')}
            all={translate('Bütün işletmeler')} options={(businesses.data ?? []).map((b) => ({ value: b.id, label: b.name }))} />
        )}
        <Pick label={translate('Şube')} value={v('branchId')} onChange={one('branchId')} all={translate('Bütün şubeler')} options={(branches.data ?? []).filter((b) => (!v('businessId') || b.businessId === v('businessId')) && (!b.archivedAt || b.id === v('branchId'))).map((b) => ({ value: b.id, label: b.name }))} />
        {has('usage') && choice('usage', translate('Dönem kullanımını göster'), v('usage') === 'yes', 'yes')}
        {withRange && <>
          <Day label={translate('Başlangıç')} value={start} onChange={setStart} />
          <Day label={translate('Bitiş')} value={end} onChange={setEnd} />
          <ReportCalendar start={start} end={end} today={options?.today ?? result?.range?.toDay ?? presets[0].to} cap={cap}
            onChange={(a,b) => { setStart(a); setEnd(b); }}/>
          <Button size="small" disabled={!!start && !!end && (start > end || Date.parse(end) - Date.parse(start) >= cap * 86400000)} onClick={() => set({ from: start, to: end })}>{translate('Tarihi uygula')}</Button>
          <Button size="small" onClick={() => { setStart(defaults?.fromDay ?? ''); setEnd(defaults?.toDay ?? ''); set({ from: undefined, to: undefined, weekly: undefined }); }}>{translate('Tarihi temizle')}</Button>
        </>}
        {(slug === 'ledger' || slug === 'ledger-receipts') && <Typography variant="body2">{translate('En fazla 92 iş günü')}</Typography>}
        {slug === 'sell-counts' && <>
          <Tabs value={v('segment') || 'all'} onChange={(_, tab) => set({ segment: tab === 'all' ? undefined : tab, platform: undefined })} aria-label={translate('Satış kanalı')}>
            <Tab value="all" label={translate('Tümü')}/><Tab value="pos" label="POS"/><Tab value="delivery" label={translate('Paket')}/>
          </Tabs>
          {v('segment') !== 'pos' && <Pick label={translate('Platform')} value={v('platform')} all={translate('Tümü')} options={text(options?.platforms)} onChange={one('platform')}/>}
          {v('segment') !== 'delivery' && <FormControlLabel label={translate('Paket satışlarını dahil et')} control={<Checkbox checked={!v('segment')} onChange={e => set({ segment: e.target.checked ? undefined : 'pos', platform: undefined })}/>}/>}
          {choice('cost', translate('Maliyet ve kâr'), v('cost') === 'yes', 'yes')}
          {choice('excludeStaff',translate('Çalışan satışlarını hariç tut'),v('excludeStaff') === 'yes','yes')}
          {choice('deleted',translate('Silinmiş ürünleri göster'),v('deleted') === 'yes','yes')}
        </>}
        {slug === 'items' && <>
          {[['treated',translate('İkram')],['discounted',translate('İndirim yapıldı')],['deleted',translate('Silindi')],['waste',translate('Atık')],['unposted',translate('Masaya eklenmedi')],['approved',translate('Onaylandı')]].map(([key,label]) =>
            <Pick key={key} label={label} value={v(key)} all={translate('Tümü')} options={[{value:'yes',label:translate('Evet')},{value:'no',label:translate('Hayır')}]} onChange={value => set({ [key]: value || undefined, ...(['unposted','approved','deleted'].includes(key) ? { unknownKitchen: undefined } : {}) })}/>)}
          <FormControlLabel data-tour="kalem-mutfak" label={translate('Gönderim bilgisi yok')} control={<Checkbox checked={v('unknownKitchen') === 'yes'}
            onChange={e => set({ unknownKitchen: e.target.checked ? 'yes' : undefined, unposted: undefined, approved: undefined, deleted: undefined })}/>}/>
          {v('discountLabel') && <Chip label={v('discountLabel')} onDelete={() => set({ discountGroup: undefined, discountLabel: undefined })}/>}
        </>}
        {slug === 'day-compare' && choice('until',translate('Aynı saate kadar'),!!v('until'),now)}
        {['category-compare','days-side'].includes(slug) && choice('archived',translate('Arşivli kategorileri göster'),v('archived') !== 'no',undefined,'no')}
        {slug === 'staff-matrix' && choice('includeBundle',translate('Menü satışlarını dahil et'),v('includeBundle') !== 'no',undefined,'no')}
        {(['matrix','staff-matrix','sell-counts'].includes(slug)) && v('dim') !== 'payment' &&
          <ReportSelection title={translate('Kategoriler')} value={v('categories')} options={options?.categories ?? []} parents={options?.categoryParents} onChange={categories => set({ categories, category: undefined })}/>}
        {slug === 'matrix' && <>
          {v('dim') === 'payment' ? <>
            <ReportSelection title={translate('Ödeme yöntemleri')} value={v('methods')} options={options?.paymentLabels ?? []} onChange={methods => set({ methods })}/>
            <ReportSelection title={translate('Entegrasyonlar')} value={v('integrations')} options={options?.integrations ?? []} onChange={integrations => set({ integrations })}/>
          </> : <Button onClick={() => set({dim:'product'})}>{translate('Kategorileri ürünlere genişlet')}</Button>}
          {weekly ? <Chip label={translate('En fazla 7 gün')} onDelete={() => set({ weekly: undefined })}/> : <Button onClick={() => {
            const last = v('to') || presets[0].to;
            set({bucket:'day', dim:'product', weekly:'yes', measure:undefined, methods:undefined, integrations:undefined, from:new Date(Date.parse(last)-6*86400000).toISOString().slice(0,10), to:last});
          }}>{translate('7 günlük ürün tablosu')}</Button>}
        </>}
        {has('range2') && <Day label={translate('İkinci başlangıç')} value={v('from2')} onChange={one('from2')} />}
        {has('range2') && <Day label={translate('İkinci bitiş')} value={v('to2')} onChange={one('to2')} />}
        {has('day') && <Day max={has('day2') ? options?.today : undefined} label={translate('Gün')} value={v('day') || (has('day2') ? comparisonDay('a') : '')} onChange={one('day')} />}
        {has('day2') && <Day max={options?.today} label={translate('Karşılaştırılan gün')} value={v('day2') || comparisonDay('b')} onChange={one('day2')} />}
        {has('until') && <TextField size="small" type="time" label={translate('Bu saate kadar')} value={v('until')} onChange={(e) => set({ until: e.target.value || undefined })} slotProps={{ inputLabel: { shrink: true } }} />}
        {has('groupBy') && GROUP_BY[entry.slug] && !kindTabs && (
          <Pick label={translate('Kırılım')} value={v('groupBy') || GROUP_BY[entry.slug][0].value} onChange={(value) => set({ groupBy: entry.slug === 'days-side' && value === 'total' ? undefined : value })} options={GROUP_BY[entry.slug]} />
        )}
        {has('dim') && <Pick label={translate('Satırlar')} value={v('dim') || 'total'} onChange={dim => set(dim === 'payment'
          ? { dim, products: undefined, product: undefined, category: undefined, categories: undefined, groupId: undefined, measure: undefined, minQty: undefined }
          : { dim, integrations: undefined, methods: undefined }
        )} options={DIMS} />}
        {has('bucket') && BUCKETS[entry.slug] && <Pick label={translate('Sütunlar')} value={bucket} onChange={one('bucket')} options={BUCKETS[entry.slug]} width={140} />}
        {has('measure') && <Pick label={translate('Ölçü')} value={v('measure') || (slug === 'branch-sell-counts' ? 'quantity' : 'revenue')} onChange={one('measure')} options={['staff-matrix', 'days-side', 'branch-sell-counts'].includes(entry.slug) ? MEASURES.slice(0, 2) : measures} width={130} />}
        <NetworkFilters filters={entry.filters} params={params} set={set} />
        {entry.exportFormats && !v('branchId') && <BranchFilters params={params} set={set} options={options} />}
        {has('factor') && <TextFilter label={translate('Eşik (ortalamanın katı)')} type="number" value={v('factor')} onCommit={one('factor')} width={190} />}
        {has('minTreat') && <TextFilter label={result?.currency ? translate('En az ikram ({code})', { code: result.currency }) : mixed || !result ? translate('En az ikram') : translate('En az ikram (TL)')} type="number" value={v('minTreat')} onCommit={one('minTreat')} width={160} />}
        {has('state') && <Pick label={translate('Fiş durumu')} value={v('state') || (withDrafts ? 'drafts' : 'done')}
          onChange={value => one('state')(value === 'drafts' ? '' : value)}
          options={withDrafts ? [{value:'drafts', label:translate('Tamamlanan ve taslak')}, ...STATES] : STATES} width={150} />}
        {has('line') && LINES[entry.slug] && <Pick label={translate('Kalem türü')} value={v('line')} onChange={one('line')} all="Hepsi" options={LINES[entry.slug]} />}
        {has('method') && <Pick label={translate('Ödeme tipi')} value={v('method')} onChange={one('method')} all="Hepsi" options={options?.methods ?? []} />}
        {has('payState') && <Pick label={translate('Ödeme durumu')} value={v('payState')} onChange={one('payState')} all="Hepsi" options={PAY_STATES} width={150} />}
        {has('staff') && <Pick label={translate('Garson')} value={v('staff')} onChange={one('staff')} all="Hepsi" options={options?.staff ?? []} />}
        {has('staffs') && <MultiPick label={translate('Personel')} value={v('staffs')} options={options?.staff ?? []} onChange={(staffs) => set({ staffs, staff: undefined })} />}
        {has('devices') && <MultiPick label={translate('Cihazlar')} value={v('devices')} options={text(options?.devices)} onChange={(devices) => set({ devices, device: undefined })} width={200} />}
        {v('dim') !== 'payment' && has('category') && <Pick label={translate('Kategori')} value={v('category')} onChange={one('category')} all="Hepsi" options={text(options?.categories)} />}
        {v('dim') !== 'payment' && has('products') && <ProductsPicker value={v('products')} onChange={(value) => set({ products: value })} />}
        {has('optionArchive') && (
          <FormControlLabel label={translate('Arşivdekileri göster')} control={<Checkbox checked={v('optionArchive') !== 'active'} onChange={(e) => set({ optionArchive: e.target.checked ? undefined : 'active' })} />} />
        )}
        {has('optionGroups') && <OptionGroupsPicker value={v('optionGroups')} options={options?.optionGroups ?? []} onChange={(value) => set({ optionGroups: value })} />}
        {has('orderType') && <Pick label={translate('Satış türü')} value={v('orderType')} onChange={one('orderType')} all="Hepsi" options={ORDER_TYPES} width={150} />}
        {v('dim') !== 'payment' && has('group') && <Pick label={translate('Rapor grubu')} value={v('groupId')} onChange={one('groupId')} all="Hepsi" options={(options?.groups ?? []).map((g) => ({ value: g.id, label: g.name }))} />}
        {has('channel') && <Pick label={translate('Kanal')} value={v('channel')} onChange={one('channel')} all="Hepsi" options={text(options?.channels)} width={140} />}
        {has('device') && <Pick label={translate('Cihaz')} value={v('device')} onChange={one('device')} all="Hepsi" options={text(options?.devices)} width={140} />}
        {has('table') && <Pick label={translate('Masa')} value={v('table')} onChange={one('table')} all={translate('Bütün masalar')} options={(options?.tables ?? []).map((t) => ({ value: t.value, label: t.label }))} />}
        {entry.allTime && <FormControlLabel disabled={!v('table')} label={v('table') ? translate('Bütün zamanlar') : translate('Bütün zamanlar (önce masa seçin)')} control={<Checkbox checked={allTime} onChange={(e) => set(e.target.checked ? { allTime: 'yes', from: undefined, to: undefined } : { allTime: undefined })} />} />}
        {v('dim') !== 'payment' && has('minQty') && <TextFilter label={translate('En az adet')} type="number" value={v('minQty')} onCommit={one('minQty')} width={120} />}
        {has('amount') && <AmountFilter min={v('amountMin')} max={v('amountMax')} set={set} />}
        {has('marks') && SALE_MARKS.map((m) => <Fragment key={m.key}>{choice(m.key, translate(m.label), v(m.key) === 'yes', 'yes')}</Fragment>)}
        {has('q') && <Box data-tour="rapor-ara"><TextFilter label={translate('Ara')} value={v('q')} onCommit={one('q')} /></Box>}
      </FilterRow>
      {kindTabs && (
        <Tabs value={v('groupBy') || GROUP_BY[slug][0].value} onChange={(_, groupBy: string) => set({ groupBy: groupBy === GROUP_BY[slug][0].value ? undefined : groupBy })} aria-label={translate('Seçim türü')} sx={{ mt: 1 }}>
          {GROUP_BY[slug].map((o) => <Tab key={o.value} value={o.value} label={o.label} />)}
        </Tabs>
      )}
      <ActiveFilters params={params} set={set} options={options} branches={branches.data} businesses={businesses.data} />
      {withRange && (
        <Stack direction="row" spacing={0.75} useFlexGap flexWrap="wrap" sx={{ mt: 1.25 }} role="group" aria-label={translate('Hazır aralıklar')}>
          {presets.map((p) => (
            <Chip key={p.key} size="small" label={p.label} variant={v('from') === p.from && v('to') === p.to ? 'filled' : 'outlined'} color={v('from') === p.from && v('to') === p.to ? 'primary' : 'default'} onClick={() => set({ from: p.from, to: p.to }, p.key)} />
          ))}
        </Stack>
      )}
      {has('days') && (
        <Box sx={{ mt: 1.5 }}>
          <DaysPicker today={options?.today} value={v('days')} onChange={days => set({ days: days === 'bos' ? undefined : days, bos: days === 'bos' ? '1' : undefined })} />
        </Box>
      )}
    </Box>
  );
}

/** Masa raporları iki yıla kadar açılır. */

/** u-rapor-satis: eşik ve kesinti ayarının açıldığı raporlar. */
const THRESHOLD_SLUGS = ['register', 'matrix', 'discounts', 'unusual-treats', 'staff-hours'];

/** Personel matrisinde renklendirme eşiği (sunucudaki DEVIATION_MARK ile aynı). */
const DEVIATION_MARK = 25;

function missingRate(row: ReportRow, key: string) {
  return (key === 'commission' || key === 'after') && row[key] === null &&
    typeof row.commissionMissing === 'number' && row.commissionMissing > 0;
}

/** Sunucunun gönderdiği sabit durum adlarının ekran dilindeki karşılığı. */
const ValueLabels = createContext<Record<string, string> | undefined>(undefined);
const FIXED_VALUES = ['status', 'saleStatus', 'state', 'method', 'orderType', 'kitchen'];

function ReportCell({ col, row, previous, currency }: { currency?: string | null; col: ReportCol; row: ReportRow; previous?: ReportCol }) {
  const labels = useContext(ValueLabels);
  if (missingRate(row, col.key)) return <Typography variant="body2" color="warning.main">{translate('Komisyon oranı girilmedi')}</Typography>;
  const value = row[col.key];
  const raw = cellsForCurrency(currency)(col.kind, value, row._kind);
  const text = FIXED_VALUES.includes(col.key) && labels && Object.hasOwn(labels, raw) ? labels[raw] : raw;
  if (col.key === 'kitchen') return <Chip size="small" color={value === 'Gönderim bilgisi yok' ? 'default' : row.deleted ? 'warning' : 'success'} label={text}/>;
  if (col.key === 'status') return <Chip size="small" label={text} color={value === 'Tamamlandı' ? 'success' : value === 'İptal' ? 'error' : value === 'Açık' ? 'warning' : 'default'}/>;
  if (col.key === 'open' && row.table !== undefined) return Number(value) > 0 ? <Chip size="small" color="warning" label={translate('{text} açık', { text })}/> : <>–</>;
  // u-rapor-satis (45, 58): sunucunun işaretlediği eşik uyarısı.
  if (col.key === 'alert') return value ? <Chip size="small" color="warning" variant="outlined" label={text} sx={{ maxWidth: 320 }} title={text}/> : <>–</>;
  // u-rapor-satis (39–40): personel matrisinde sütun ortalamasından sapma; eşik sunucuyla aynı (%25).
  const dev = row[`dev_${col.key}`];
  if (typeof dev === 'number' && Math.abs(dev) >= DEVIATION_MARK) {
    const up = dev > 0;
    return <Box component="span" title={up ? translate('Ortalamadan %{oran} yüksek', { oran: Math.abs(dev).toLocaleString(currentLocale()) }) : translate('Ortalamadan %{oran} düşük', { oran: Math.abs(dev).toLocaleString(currentLocale()) })}
      sx={{ px: 0.75, py: 0.25, borderRadius: 1, bgcolor: (t) => alpha(up ? t.palette.success.main : t.palette.error.main, 0.14) }}>
      {text}<Box component="span" sx={{ position: 'absolute', width: '1px', height: '1px', overflow: 'hidden', clip: 'rect(0 0 0 0)' }}>{` (${up ? translate('ortalamadan %{oran} yüksek', { oran: Math.abs(dev).toLocaleString(currentLocale()) }) : translate('ortalamadan %{oran} düşük', { oran: Math.abs(dev).toLocaleString(currentLocale()) })})`}</Box>
    </Box>;
  }
  const delta = col.key === 'change' || col.key === 'diff' || col.key === 'qtyDiff' ? Number(value)
    : String(row.section).startsWith('Kategori') && col.key.startsWith('d_') && previous?.key.startsWith('d_')
      ? Number(value) - Number(row[previous.key]) : 0;
  if (!delta) return <>{text}</>;
  return <Box component="span" sx={{ color: delta > 0 ? 'success.main' : 'error.main' }}>
    <span aria-label={delta > 0 ? translate('Artış') : translate('Azalış')}>{delta > 0 ? '↑' : '↓'}</span> {text}
  </Box>;
}

function DataTable(props: { printProfit?: boolean; signals?: Signals; currency?: string | null; columns: ReportCol[]; rows: ReportRow[]; totals?: ReportRow | null; sortable?: boolean; onRow?(row: ReportRow): void; onCell?(link: ReportLink): void; label: string; totalLabel?: string }) {
  const cellText = cellsForCurrency(props.currency);
  const ds = useDs();
  const [sort, setSort] = useState<{ key: string; dir: 'asc' | 'desc' } | null>(null);
  const rows = useMemo(() => (sort ? sortRows(props.rows, sort.key, sort.dir) : props.rows), [props.rows, sort]);
  const toggle = (col: ReportCol) => setSort(s => {
    const first = isNumeric(col.kind) ? 'desc' : 'asc';
    if (s?.key !== col.key) return { key: col.key, dir: first };
    return s.dir === first ? { key: col.key, dir: first === 'asc' ? 'desc' : 'asc' } : null;
  });
  const printClass = (col: ReportCol) => props.printProfit && !profitPrintWidths[col.key] ? 'no-print' : undefined;
  const align = (col: ReportCol) => (isNumeric(col.kind) ? 'right' : 'left');
  const sticky = { position: 'sticky', left: 0, bgcolor: 'background.paper', zIndex: 1 } as const;
  return (
    <TableContainer sx={{ maxHeight: 640, border: `1px solid ${ds.line}`, borderRadius: 2, bgcolor: 'background.paper' }}>
      <Table size="small" stickyHeader aria-label={props.label} className={props.printProfit ? 'profit-print' : undefined}>
        <TableHead>
          <TableRow>
            {props.columns.map((col, i) => (
              <TableCell key={col.key} className={printClass(col)} align={align(col)} data-column={col.key} sortDirection={sort?.key === col.key ? sort.dir : false} sx={{ whiteSpace: 'nowrap', fontWeight: 600, ...(i === 0 ? { ...sticky, zIndex: 3 } : {}) }}>
                {props.sortable === false ? (
                  col.label
                ) : (
                  <TableSortLabel active={sort?.key === col.key} direction={sort?.key === col.key ? sort.dir : 'asc'} onClick={() => toggle(col)}>
                    {col.label}
                  </TableSortLabel>
                )}
              </TableCell>
            ))}
          </TableRow>
        </TableHead>
        <TableBody>
          {rows.map((row, r) => {
            const clickable = !!props.onRow && (!!row._link || !!row._saleId);
            return (
              <TableRow
                key={r}
                hover={clickable}
                tabIndex={clickable ? 0 : undefined}
                onClick={clickable ? () => props.onRow!(row) : undefined}
                onKeyDown={clickable ? (e) => e.key === 'Enter' && props.onRow!(row) : undefined}
                sx={clickable ? { cursor: 'pointer' } : undefined}
              >
                {props.columns.map((col, i) => (
                  <TableCell key={col.key} className={printClass(col)} align={align(col)} sx={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums', ...(i === 0 ? { ...sticky, fontWeight: 500 } : {}), ...(col.key === 'branch' && props.signals ? { minWidth: 150 } : {}) }}>
                    {col.key === 'receipt' && row._saleId && props.onRow && <IconButton size="small" className="no-print" aria-label={translate('Adisyon ayrıntısı • {receipt}', { receipt: String(row.receipt) })}
                      onKeyDown={e => e.stopPropagation()} onClick={e => { e.stopPropagation(); props.onRow!(row); }}><VisibilityIcon fontSize="small"/></IconButton>}
                    {row._cells?.[col.key] && props.onCell ? (
                      <Link component="button" type="button" underline="hover" aria-label={translate('{String} · {label} ayrıntısı', { String: String(row[props.columns[0].key] ?? ''), label: col.label })}
                        onClick={(e: { stopPropagation(): void }) => { e.stopPropagation(); props.onCell!(row._cells![col.key]); }}>
                        <ReportCell currency={props.currency} row={row} col={col} previous={props.columns[i - 1]}/>
                      </Link>
                    ) : <ReportCell currency={props.currency} row={row} col={col} previous={props.columns[i - 1]}/>}
                    {col.key === 'branch' && props.signals && <BranchSignal signals={props.signals} id={row._link?.params?.branchId} />}
                    {col.key === 'coverage' && !row._costState && typeof row._recipe === 'string' && (
                      <Link component={RouterLink} to={row._recipe} underline="hover" className="no-print" sx={{ display: 'block', fontSize: 12 }}
                        onClick={(e: { stopPropagation(): void }) => e.stopPropagation()}>
                        {translate('Reçeteye git')}
                      </Link>
                    )}
                    {row[`pair_${col.key}`] !== undefined && <Typography display="block" variant="caption">{cellText(col.kind === 'money' ? 'number' : 'money',row[`pair_${col.key}`])}</Typography>}
                    {row[`share_${col.key}`] !== undefined && <Typography display="block" variant="caption">{cellText('percent',row[`share_${col.key}`])}</Typography>}
                  </TableCell>
                ))}
              </TableRow>
            );
          })}
        </TableBody>
        {props.totals && rows.length > 0 && (
          <TableFooter>
            <TableRow>
              {props.columns.map((col, i) => (
                <TableCell key={col.key} className={printClass(col)} align={align(col)} sx={{ whiteSpace: 'nowrap', fontWeight: 700, fontSize: 13, color: 'text.primary', fontVariantNumeric: 'tabular-nums', borderTop: `2px solid ${ds.line}`, ...(i === 0 ? sticky : {}) }}>
                  {i === 0 ? props.totalLabel ?? translate('Toplam') : missingRate(props.totals!, col.key) ? translate('Komisyon oranı girilmedi') : props.totals![col.key] === undefined ? '' : cellText(col.kind, props.totals![col.key])}
                </TableCell>
              ))}
            </TableRow>
          </TableFooter>
        )}
      </Table>
    </TableContainer>
  );
}

function SectionTable({ section, currency }: { currency?: string | null; section: ReportSection }) {
  if (section.rows.length === 0) return null;
  return (
    <Box component="section" aria-label={section.title} sx={{ minWidth: { xs: '100%', sm: 280 }, flex: section.columns.length > 4 ? '1 1 480px' : '1 1 320px', maxWidth: 560 }}>
      <Typography component="h2" sx={{ fontSize: 14, fontWeight: 600, mb: 1 }}>
        {section.title}
      </Typography>
      <DataTable currency={currency} columns={section.columns} rows={section.rows} sortable={false} label={section.title} />
    </Box>
  );
}

/** Kapatma turu (37): ortalamadan hariç tutulanlar tek cümle (baskı ve ekran okuyucu için). */
export function averageExcludedText(items: string[]): string {
  return translate('Ortalamadan hariç tutulanlar: {liste}. Tabloda iki ortalama yan yana: hariç tutulanlar olmadan ve bütün fişler.', { liste: items.join(', ') });
}

/** Ortalamadan hariç tutulan ödeme türleri, başlığın altında küçük etiketler. */
export function AverageExcluded({ items }: { items: string[] }) {
  return (
    <Stack direction="row" spacing={0.5} useFlexGap flexWrap="wrap" alignItems="center" sx={{ mt: 1 }} aria-label={averageExcludedText(items)}>
      <Typography variant="caption" color="text.secondary">
        {translate('Ortalamadan hariç:')}
      </Typography>
      {items.map((x) => (
        <Chip key={x} size="small" color="warning" variant="outlined" label={translate(x)} />
      ))}
    </Stack>
  );
}

export function SalesReportPage() {
  const { slug } = useParams();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  // Tarihlerin geldiği hazır dönem; adreste yazmaz, kaydederken ve kayıtlıyı bulurken kullanılır.
  const chosen = (useLocation().state as { period?: string } | null)?.period;
  const catalog = useSalesReportCatalog();
  const found = catalog.data?.find((e) => e.slug === slug);
  const entry = found && localizeEntry(found);
  const asked = new URLSearchParams(params);
  if (!found?.allTime) asked.delete('allTime');
  const qs = reportQs(asked, slug);
  const { accountId, user } = useSession();
  const scope = JSON.stringify([accountId, slug, qs]);
  const [conflict, setConflict] = useState<{ scope: string; error: unknown }>();
  useEffect(() => setConflict(undefined), [scope]);
  const onMixedCurrency = (error: unknown) => setConflict({ scope, error });
  const emptyDays = slug === 'days-side' && params.has('bos');
  // Kayıtlı rapor dönemi adıyla açar ("Bu hafta"); gün belli olmadan rapor istenmez.
  const rolling = params.has('period');
  const report = useSalesReport(slug, qs, !!entry && !emptyDays && !rolling);
  const optionQs = reportQs({ from: params.get('from') ?? undefined, to: params.get('to') ?? undefined, businessId: params.get('businessId') ?? undefined, branchId: params.get('branchId') ?? undefined });
  const needsOptions = !!entry && (!!entry.exportFormats || entry.filters.some((f) => ['staff', 'staffs', 'category', 'group', 'channel', 'device', 'devices', 'table', 'method', 'optionGroups', 'days', 'day2'].includes(f)));
  const [thresholdsOpen, setThresholdsOpen] = useState(false);
  const options = useSalesReportOptions(optionQs, needsOptions || thresholdsOpen || rolling);
  const optionsSettled = !!options.data || !!options.error;
  const businessDay = options.data?.businessDay ?? options.data?.today;
  useEffect(() => {
    if (rolling && optionsSettled) setParams(resolvePeriod(params, businessDay), { replace: true, state: { period: params.get('period') } });
  }, [rolling, optionsSettled, businessDay, params, setParams]);
  const [saleId, setSaleId] = useState<string | null>(null);
  const [royaltyOpen, setRoyaltyOpen] = useState(false);
  const [settleOpen, setSettleOpen] = useState(false);
  const access = useAccess();
  const shown = branchSignalIds(access.data, entry?.slug, report);
  const fresh = useBranchFreshness(shown, params.get('branchId') || undefined, params.get('businessId') || undefined);
  const freshness = shown.length && !fresh.error ? fresh.data ?? undefined : undefined;

  const set: Setter = (patch, preset) => {
    const next = new URLSearchParams(params);
    for (const [k, value] of Object.entries(patch)) {
      if (value) next.set(k, value);
      else next.delete(k);
    }
    if (next.get('businessId') !== params.get('businessId')) next.delete('branchId');
    if (next.get('businessId') !== params.get('businessId') || next.get('branchId') !== params.get('branchId')) {
      for (const field of ['staff', 'staffs', 'device', 'devices', 'table']) next.delete(field);
    }
    // Bütün zamanlar tek masa içindir; tarih seçilince de kalkar.
    if (!next.get('table') || next.get('from') || next.get('to')) next.delete('allTime');
    // Tek şube seçilince bölge, format ve çıkarılan şubenin anlamı kalmaz.
    if (next.get('branchId')) for (const field of BRANCH_FILTERS) next.delete(field);
    // Başka görünümün sütunları farklıdır; eski seçim dosyayı reddettirir.
    if (VIEW_FIELDS.some((k) => next.get(k) !== params.get(k))) next.delete('columns');
    if (slug === 'matrix' && next.get('measure') === 'quantity' && !itemScope(next)) next.delete('measure');
    if (!('offset' in patch)) next.delete('offset');
    const sameDays = ['from', 'to'].every((k) => next.get(k) === params.get(k));
    setParams(next, { replace: true, state: { period: preset ?? (sameDays ? chosen : undefined) } });
  };

  // Son sütun seçimi, rapor sütunsuz adresle (menüden) açılınca bir kez geri gelir. Adresteki seçim önceliklidir.
  const columnScope = accountId && user ? `${accountId}.${user.id}.${slug}` : null;
  const plainView = !VIEW_FIELDS.some((k) => params.get(k));
  const restoredFor = useRef<string | null>(null);
  const reportColumns = report.data?.slug === slug && !report.isPlaceholderData && entry?.exportFormats ? report.data?.columns : undefined;
  useEffect(() => {
    if (!columnScope || !reportColumns || restoredFor.current === columnScope) return;
    restoredFor.current = columnScope;
    if (!plainView || params.get('columns')) return;
    const saved = readReportColumns(columnScope);
    const kept = reportColumns.filter((c, i) => i === 0 || saved.includes(c.key)).map((c) => c.key);
    if (kept.length < 2 || kept.length === reportColumns.length) return;
    const next = new URLSearchParams(params);
    next.set('columns', productsParam(kept));
    setParams(next, { replace: true, state: { period: chosen } });
  }, [columnScope, reportColumns, plainView, params, chosen, setParams]);
  const chooseColumns = (next: string | undefined) => {
    if (columnScope && plainView) writeReportColumns(columnScope, productKeys(next));
    set({ columns: next });
  };

  const costRequested = slug === 'sell-counts' && params.get('cost') === 'yes';
  const go = (link: ReportLink) => {
    const next = new URLSearchParams();
    for (const k of ['from', 'to', 'businessId', 'branchId', ...BRANCH_FILTERS, ...SALE_SEARCH_PARAMS]) {
      const value = params.get(k);
      if (value) next.set(k, value);
    }
    if (costRequested && link.slug === 'sell-counts') next.set('cost', 'yes');
    for (const [k, value] of Object.entries(link.params)) next.set(k, value);
    navigate(`${REPORTS_PATH}/${link.slug}?${next.toString()}`);
  };
  const open = (row: ReportRow) => {
    if (row._saleId) return setSaleId(row._saleId);
    if (row._link) go(row._link);
  };

  if (catalog.isLoading) return <Loading />;
  if (catalog.error) return <ErrorAlert error={catalog.error} onRetry={() => void catalog.refetch()} />;
  if (!entry) {
    return <EmptyState title={translate('Böyle bir rapor yok')} text={translate('Adres değişmiş olabilir.')} action={<Button component={RouterLink} to={REPORTS_PATH} variant="contained">{translate('Satış raporlarına dön')}</Button>} />;
  }

  const error = report.error ?? (conflict?.scope === scope ? conflict.error : null);
  const data = !error && !emptyDays && report.data && report.data.slug === entry.slug ? localizeReport(withQtyImpact(report.data)) : undefined;
  // Yalnız dosyayı ve tabloyu etkiler: sütun değişince rapor yeniden hesaplanmaz.
  const columns = entry.exportFormats ? params.get('columns') : null;
  const fileQs = withColumns(qs, columns);
  const cellText = cellsForCurrency(data?.currency);
  const chart = data?.chart && (slug === 'matrix' || (data.chart.labels.length > 1 && data.chart.labels.length <= 62)) ? data.chart : undefined;
  const limit = Number(params.get('limit')) || 100;
  const offset = Number(params.get('offset')) || 0;
  const period = data?.range ? (data.range.fromDay === data.range.toDay ? fmtDate(data.range.fromDay) : `${fmtDate(data.range.fromDay)} – ${fmtDate(data.range.toDay)}`) : '';

  return (
    <Box>
      {printStyles}
      <Stack className="no-print" direction={{ xs: 'column', sm: 'row' }} spacing={2} justifyContent="space-between" alignItems={{ sm: 'flex-start' }} sx={{ mb: 2.5 }}>
        <Box>
          <Button component={RouterLink} to={REPORTS_PATH} size="small" startIcon={<ArrowBackIcon />} sx={{ mb: 0.5, ml: -0.5 }}>
            {translate('Satış raporları')}
          </Button>
          <Stack direction="row" spacing={0.5} alignItems="center" useFlexGap flexWrap="wrap">
            <Typography variant="h5" component="h1">
              {entry.title}
            </Typography>
            <ReportShortcutStar entry={entry} businessDay={data?.businessDay ?? businessDay} chosen={chosen} />
            {data && freshnessLabel(data.generatedAt) && (
              <Tooltip title={translate('Rapor bu saatte hesaplandı. Yenilemek için tıklayın.')}>
                <Chip
                  data-tour="rapor-tazelik"
                  className="no-print"
                  size="small"
                  color="success"
                  variant="outlined"
                  icon={<RefreshIcon />}
                  label={report.isFetching ? translate('Yenileniyor…') : freshnessLabel(data.generatedAt)}
                  onClick={() => { void report.refetch(); if (shown.length) void fresh.refetch(); }}
                  aria-label={translate('{freshnessLabel}. Raporu yenile', { freshnessLabel: freshnessLabel(data.generatedAt) ?? '' })}
                />
              </Tooltip>
            )}
          </Stack>
          <Typography color="text.secondary" sx={{ mt: 0.5, maxWidth: 720 }}>
            {entry.description}
          </Typography>
          {data?.basis && <Chip size="small" variant="outlined" label={data.basis} sx={{ mt: 1, maxWidth: '100%', height: 'auto', '& .MuiChip-label': { whiteSpace: 'normal', py: 0.25 } }} />}
          {!!data?.averageExcluded?.length && <AverageExcluded items={data.averageExcluded} />}
        </Box>
        <Stack direction="row" spacing={1} alignItems="flex-start" useFlexGap flexWrap="wrap">
          {(slug === 'items' || slug === 'price-changes') && <Button size="small" startIcon={<TourIcon/>}
            onClick={() => startTour(slug === 'items' ? 'kalem-dokumu' : 'fiyat-degisiklikleri')}>{translate('Rehber · 1 dk')}</Button>}
          {slug === 'channels' && data?.range && <Button size="small" variant="outlined" onClick={() => setSettleOpen(true)}>
            {can(access.data, 'SALES_MANAGE') ? translate('Hakediş gir') : translate('Hakedişler')}
          </Button>}
          {THRESHOLD_SLUGS.includes(slug ?? '') && <Button size="small" variant="outlined" startIcon={<PercentIcon />} onClick={() => setThresholdsOpen(true)}>
            {can(access.data, 'SALES_MANAGE') ? translate('Eşikler ve kesintiler') : translate('Eşikleri gör')}
          </Button>}
          {slug === 'royalty' && <Button size="small" variant="outlined" startIcon={<PercentIcon />} onClick={() => setRoyaltyOpen(true)}>
            {can(access.data, 'SALES_MANAGE') ? translate('Oranları düzenle') : translate('Oranları gör')}
          </Button>}
          <ExportButtons key={scope} onMixedCurrency={onMixedCurrency} path={`/sales-reports/${entry.slug}/export${fileQs ? `?${fileQs}` : ''}`} name={`satis-${entry.slug}`} pdf={can(access.data, 'SALES_VIEW') && entry.exportFormats?.includes('pdf')} disabled={!data || report.isPlaceholderData || data.rows.length === 0} />
          <BackgroundExportButton slug={entry.slug} qs={fileQs} formats={entry.exportFormats} disabled={!data || report.isPlaceholderData || data.rows.length === 0} />
          {entry.exportFormats && !entry.hidden && <SubscribeReportButton slug={entry.slug} title={entry.title} qs={fileQs} />}
          {entry.exportFormats && report.data && <ColumnsButton columns={localizeReport(report.data).columns} value={columns} onChange={chooseColumns} />}
          <Button size="small" variant="outlined" startIcon={<PrintIcon />} onClick={() => window.print()} disabled={!data || report.isPlaceholderData || data.rows.length === 0}>
            {translate('Yazdır / PDF')}
          </Button>
        </Stack>
      </Stack>

      {TABLE_TABS.some((t) => t.slug === entry.slug) && (
        <Tabs
          className="no-print"
          variant="scrollable"
          value={entry.slug === 'tables-none' && params.get('orderType') === 'TAKEAWAY' ? 'takeaway' : entry.slug}
          onChange={(_, next: string) => {
            const keep = new URLSearchParams();
            for (const k of ['from', 'to', 'businessId', 'branchId', ...BRANCH_FILTERS]) {
              const value = params.get(k);
              if (value) keep.set(k, value);
            }
            if (next === 'takeaway') keep.set('orderType', 'TAKEAWAY');
            navigate(`${REPORTS_PATH}/${next === 'takeaway' ? 'tables-none' : next}${keep.size ? `?${keep}` : ''}`, { state: { period: chosen } });
          }}
          sx={{ mb: 2 }}
          aria-label={translate('Masa raporu sekmeleri')}
        >
          {TABLE_TABS.map((t) => (
            <Tab key={t.slug} value={t.slug} label={t.label} />
          ))}
        </Tabs>
      )}
      {emptyDays && <Typography>{translate('Karşılaştırmak için gün seçin.')}</Typography>}
      {slug === 'ledger' && <LedgerActions key={scope} qs={optionQs} sheetQs={qs} disabled={!data} onMixedCurrency={onMixedCurrency}/>}
      {slug === 'matrix' && (params.get('bucket') || data?.bucket || 'day') === 'day' && params.get('dim') !== 'payment' && <DaySheets key={scope} onMixedCurrency={onMixedCurrency} qs={qs} disabled={!data || data.rows.length === 0}/>}
      {slug === 'branches' && entry.exportFormats && <BranchSheets key={scope} onMixedCurrency={onMixedCurrency} qs={fileQs} disabled={!data || data.rows.length === 0}/>}
      {slug === 'treats' && <Stack direction="row" sx={{ mb: 1 }}>
        <Button variant="contained">{translate('İkramlar')}</Button>
        <Button component={RouterLink} to={`/panel/satis-ekrani/odeme-raporlari?sekme=personel&bas=${params.get('from') ?? ''}&bit=${params.get('to') ?? ''}&sube=${params.get('branchId') ?? ''}`}>{translate('Personel tüketimi')}</Button>
      </Stack>}
      <Filters key={entry.slug} mixed={isMixedCurrency(error)} result={data} entry={entry} params={params} set={set} options={options.data} />
      {report.data && !!data?.rows.length && <ReportComment key={`yorum-${scope}`} slug={entry.slug} qs={qs} totals={report.data.totals} disabled={report.isPlaceholderData} onRefresh={() => void report.refetch()} />}

      {slug === 'tables' && <TableFit businessId={params.get('businessId')} branchId={params.get('branchId') ?? ''} />}

      {report.isLoading && slug === 'discounts' && <Box role="group" aria-label={translate('İndirim kartları yükleniyor')}
        sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: 'repeat(2,1fr)', sm: 'repeat(auto-fit, minmax(170px, 1fr))' }, mb: 2 }}>
        {Array.from({ length: 5 }, (_, i) => <Skeleton key={i} variant="rounded" height={96}/>)}
      </Box>}
      {(report.isLoading || rolling) && <Loading rows={5} />}
      <ErrorAlert error={error} onRetry={() => void report.refetch()} />

      <ValueLabels.Provider value={data?.valueLabels}>
      {data && (
        <Box data-tour="rapor-sonuc" id={PRINT_ID} sx={{ opacity: report.isPlaceholderData ? 0.6 : 1, transition: 'opacity 120ms' }}>
          <Box sx={{ display: 'none', '@media print': { display: 'block', mb: 2 } }}>
            <Typography sx={{ fontSize: 18, fontWeight: 700 }}>{entry.title}</Typography>
            <Typography sx={{ fontSize: 12 }}>{period}</Typography>
            {data.basis && <Typography sx={{ fontSize: 12 }}>{data.basis}</Typography>}
            {!!data.averageExcluded?.length && <Typography sx={{ fontSize: 12 }}>{averageExcludedText(data.averageExcluded)}</Typography>}
          </Box>
          {costRequested && <ProductCostSummary key={scope} info={data.costInfo && 'coveredLines' in data.costInfo ? data.costInfo : undefined} currency={data.currency} />}
          {!!data.cards?.length && slug !== 'menu-engineering' && (
            <Box role="group" aria-label={translate('Özet')} sx={{
              display: 'grid', gap: 1.5, mb: 2.5,
              gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 150px), 1fr))',
              '& > section': { containerType: 'inline-size', minWidth: 0, overflowWrap: 'anywhere' },
              '@media print': {
                gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 1, mb: 1,
                '& > section': { p: 1, breakInside: 'avoid' },
              },
            }}>
              {data.cards.map((card) => {
                const value = card.key === 'change' && card.kind === 'percent' ? fmtSignedPct(card.value as number | null) : cellText(card.kind, card.value);
                return (
                  <StatTile key={card.key} label={card.label} note={card.hint} value={
                    <Box component="bdi" sx={{
                      display: 'inline', fontVariantNumeric: 'tabular-nums',
                      fontSize: `clamp(16px, ${155 / Math.max(value.length, 1)}cqi, 24px)`,
                      '@media print': { fontSize: '11pt' },
                    }}>{value}</Box>
                  } />
                );
              })}
            </Box>
          )}
          {data.rows.length === 0 ? (
            <EmptyState
              title={translate('Bu süzgeçlerle kayıt yok')}
              text={translate('Tarih aralığını genişletin ya da süzgeçleri kaldırın. Bazı raporlar, kasa ilgili bilgiyi (masa, kişi sayısı, silinen kalem gibi) gönderiyorsa dolar.')}
            />
          ) : (
            <>
              {slug === 'menu-engineering' && <MenuQuadrants data={data} open={open} />}
              {chart && slug === 'matrix' && <MatrixChart currency={data.currency} title={entry.title} chart={chart}/>}
              {chart && slug !== 'matrix' && chart.stacked && <ReportComparison currency={data.currency} title={entry.title} {...chart}/>}
              {chart && slug !== 'matrix' && !chart.stacked && (
                <Stack spacing={2} sx={{ mb: 2.5 }} className="no-print">
                  {chart.series.slice(0, 3).map((s) => (
                    <BarChart
                      key={s.name}
                      title={s.name}
                      total={cellText(chart.kind, s.values.reduce((a, v) => a + (Number.isFinite(v) ? v : 0), 0))}
                      axis={(value) => cellText(chart.kind, Math.round(value)).replace(/[.,]00(?=\D*$)/, '')}
                      points={chart.labels.map((label, i) => ({ key: `${i}`, label: label.length > 12 ? `${label.slice(0, 11)}…` : label, value: s.values[i] ?? 0, title: label, detail: cellText(chart.kind, s.values[i] ?? 0) }))}
                    />
                  ))}
                </Stack>
              )}
              <SignalTime data={freshness} />
              <ReportRows signals={indexSignals(freshness)} key={slug === 'matrix' ? qs : slug} data={columns ? { ...data, columns: visibleColumns(data.columns, columns) } : data} open={open} openCell={go} />
              {data.paged && data.count !== undefined && (
                <TablePagination
                  className="no-print"
                  component="div"
                  count={data.count}
                  page={Math.floor(offset / limit)}
                  rowsPerPage={limit}
                  rowsPerPageOptions={[50, 100, 200]}
                  onPageChange={(_, page) => set({ offset: page ? String(page * limit) : undefined })}
                  onRowsPerPageChange={(e) => set({ limit: e.target.value === '100' ? undefined : String(e.target.value), offset: undefined })}
                  labelRowsPerPage={translate('Sayfa başına')}
                  labelDisplayedRows={({ from, to, count }) => `${from}–${to} / ${count}`}
                />
              )}
            </>
          )}
          {data.sections?.map(s => {
            // Bölümün adı sunucudan seçili dilde gelir; bölüm sütunlarından tanınır.
            const has = (key: string) => s.columns.some((c) => c.key === key);
            const hourly = has('avgUnits') && has('avgRevenue');
            if (!hourly && !(has('covers') && has('price'))) return null;
            return <ReportComparison currency={data.currency} key={s.title} title={s.title} labels={s.rows.map(r => String(hourly ? r.hour : r.name))} kind="number" series={[
              { name: hourly ? translate('Günlük ortalama adet') : translate('Kuver ortalaması'), values:s.rows.map(r => Number(hourly ? r.avgUnits : r.covers)) },
              { name: hourly ? translate('Günlük ortalama ciro') : translate('Fiyat ortalaması'), axis:'right', values:s.rows.map(r => Number(hourly ? r.avgRevenue : r.price)) }
            ]}/>;
          })}
          {!!data.sections?.length && (
            <Stack direction="row" spacing={3} useFlexGap flexWrap="wrap" sx={{ mt: 3 }}>
              {data.sections.map((s) => (
                <SectionTable currency={data.currency} key={s.title} section={s} />
              ))}
            </Stack>
          )}
          {!!data.notes?.length && (
            <Box component="ul" sx={{ mt: 2.5, pl: 2.5, color: 'text.secondary', fontSize: 13 }}>
              {data.notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </Box>
          )}
        </Box>
      )}
      </ValueLabels.Provider>
      {saleId && <ReceiptDetailDialog saleId={saleId} onClose={() => setSaleId(null)} />}
      {royaltyOpen && <RoyaltyRatesDialog open onClose={() => setRoyaltyOpen(false)} />}
      {thresholdsOpen && <SalesThresholdsDialog open onClose={() => setThresholdsOpen(false)}
        labels={[...new Set([...(options.data?.paymentLabels ?? []), ...(slug === 'register' && (params.get('groupBy') ?? 'payment') === 'payment' ? (data?.rows ?? []).map((r) => String(r.label)) : [])])]} />}
      {settleOpen && data?.range && (
        <ChannelSettlementsDialog
          open
          onClose={() => setSettleOpen(false)}
          range={{ from: data.range.fromDay, to: data.range.toDay }}
          platforms={[...new Set((data.sections?.[0]?.rows ?? []).filter((r) => r.type === 'Pazaryeri').map((r) => String(r.label)))]}
          canManage={can(access.data, 'SALES_MANAGE')}
        />
      )}
    </Box>
  );
}

/** Değişince raporun sütunları da değişen seçimler. */
const VIEW_FIELDS = ['groupBy', 'dim', 'bucket', 'measure', 'segment', 'bundle', 'byBranch', 'side', 'weekly', 'usage'];

type SheetProps = { qs: string; disabled: boolean; onMixedCurrency(error: unknown): void };

function useSheetDownload({ disabled, onMixedCurrency }: SheetProps) {
  const { api } = useSession();
  const [error, setError] = useState<unknown>();
  const [busy, setBusy] = useState(false);
  const active = useRef(false);
  useEffect(() => {
    active.current = !disabled;
    return () => { active.current = false; };
  }, [disabled]);
  const download = async (path: string, filename: string, sameReport = true) => {
    setBusy(true);
    setError(null);
    try {
      const file = await api.download(path, filename);
      if (active.current) saveBlob(file.blob, file.filename);
    } catch (e) {
      if (!active.current) return;
      if (sameReport && isMixedCurrency(e)) onMixedCurrency(e);
      else setError(e);
    } finally {
      setBusy(false);
    }
  };
  return { download, error, busy: disabled || busy };
}

function LedgerActions({ sheetQs, ...props }: SheetProps & { sheetQs: string }) {
  const { qs } = props;
  const { download, error, busy } = useSheetDownload(props);
  // Kalem listesinin kapsam hatası geçerli defteri ve diğer indirmeleri etkilemez.
  const sheet = (slug: 'items' | 'ledger') => download(`/sales-reports/${slug}/export?format=xlsx&${sheetQs}`, `${slug}.xlsx`, slug === 'ledger');
  return <Stack direction="row" flexWrap="wrap" useFlexGap spacing={1} sx={{ mb: 2 }} className="no-print">
    <Button component={RouterLink} to={`${REPORTS_PATH}/open-checks?${qs}`}>{translate('Açık adisyonlar')}</Button>
    <Button disabled={busy} onClick={() => sheet('ledger')}>{translate('Günlük rapor XLSX')}</Button>
    <Button disabled={busy} onClick={() => sheet('items')}>{translate('Kalem listesi XLSX')}</Button>
    <ErrorAlert error={error}/>
  </Stack>;
}

function DaySheets(props: SheetProps) {
  const { qs } = props;
  const { download, error, busy } = useSheetDownload(props);
  const sheet = () => download(`/sales-reports/matrix/export?format=xlsx&sheets=day${qs ? `&${qs}` : ''}`, 'satis-matrix-gunluk.xlsx');
  return <Stack direction="row" spacing={1} sx={{ mb: 1.5 }} className="no-print" alignItems="center">
    <Button size="small" variant="outlined" disabled={busy} onClick={sheet}>{translate('Excel · gün başına sayfa')}</Button>
    <Typography variant="caption" color="text.secondary">{translate('Tek sayfalık Excel için yukarıdaki dışa aktarma düğmesini kullanın.')}</Typography>
    <ErrorAlert error={error}/>
  </Stack>;
}

/** Şubeler raporu: ilk sayfa özet, ardından her şubenin gün gün cirosu. */
function BranchSheets(props: SheetProps) {
  const { download, error, busy } = useSheetDownload(props);
  return <Stack direction="row" spacing={1} sx={{ mb: 1.5 }} className="no-print" alignItems="center">
    <Button size="small" variant="outlined" disabled={busy} onClick={() => download(`/sales-reports/branches/export?format=xlsx&sheets=branch${props.qs ? `&${props.qs}` : ''}`, 'satis-branches-subeler.xlsx')}>
      {translate('Excel · şube başına sayfa')}
    </Button>
    <ErrorAlert error={error}/>
  </Stack>;
}

function MatrixChart({ title, chart, currency }: { currency?: string | null; title: string; chart: NonNullable<SalesReport['chart']> }) {
  const [search, setSearch] = useState('');
  if (chart.series.length <= 20) return <ReportComparison currency={currency} title={title} {...chart}/>;
  const query = search.trim().toLocaleLowerCase('tr');
  const series = chart.series.filter(s => s.name.toLocaleLowerCase('tr').includes(query));
  return <>
    <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}>
      <TextField label={translate('Grafikte seri ara')} size="small" value={search} onChange={e => setSearch(e.target.value)}/>
      <Typography variant="caption" role="status">{translate('{gorunen} / {toplam} seri · Tablo ve toplamlar değişmez', { gorunen: series.length, toplam: chart.series.length })}</Typography>
    </Stack>
    <ReportComparison currency={currency} title={title} {...chart} series={series}/>
  </>;
}

function ReportRows({ data, open, openCell, signals }: { signals?: Signals; data: SalesReport; open(r: ReportRow): void; openCell(link: ReportLink): void }) {
  const totalLabel = data.appliedUnits?.excluded.length ? translate('Toplam (çıkarılan şubeler hariç)') : undefined;
  const [expanded, setExpanded] = useState({ open: true, version: 0 });
  const expand = (open: boolean) => setExpanded(prev => ({ open, version: prev.version + 1 }));
  const [day, setDay] = useState('');
  const days = data.columns.filter(c => /^b_\d{4}-\d\d-\d\d$/.test(c.key));
  if (data.slug === 'matrix' && days.length) {
    const selected = days.some(c => c.key === day) ? day : '';
    const columns = selected ? data.columns.filter(c => c.key === 'label' || c.key === day) : data.columns;
    return <>
      <Tabs variant="scrollable" value={selected} onChange={(_,key) => setDay(key)} aria-label={translate('Gün sayfaları')}>
        <Tab value="" label={translate('Tümü')}/>{days.map(c => <Tab key={c.key} value={c.key} label={c.label}/>)}
      </Tabs>
      <DataTable currency={data.currency} columns={columns} rows={data.rows} totals={data.totals} totalLabel={totalLabel} label={data.title}/>
    </>;
  }
  if (data.slug !== 'tables') return <DataTable signals={signals} totalLabel={totalLabel}
    printProfit={data.slug === 'sell-counts' && data.columns.some(c => c.key === 'grossProfit')}
    currency={data.currency} columns={data.columns} rows={data.rows} totals={data.totals}
    onRow={open} onCell={openCell} label={data.title}
  />;
  const groups = new Map<string, ReportRow[]>();
  for (const row of data.rows) {
    const key = [row.branch, row.section || translate('Bölümsüz')].filter(Boolean).join(' / ');
    const list = groups.get(key) ?? [];
    list.push(row);
    groups.set(key,list);
  }
  return <>
    <Button onClick={() => expand(true)}>{translate('Tüm bölümleri aç')}</Button>
    <Button onClick={() => expand(false)}>{translate('Tüm bölümleri kapat')}</Button>
    {[...groups].map(([name, rows]) => <details key={name + expanded.version} open={expanded.open}>
      <Box component="summary" sx={{ py: 1.5, fontWeight: 600, cursor: 'pointer' }}>
        {name} · {cellsForCurrency(data.currency)('money',rows.reduce((a,r) => a + Number(r.net ?? 0),0))}
      </Box>
      <DataTable currency={data.currency} columns={data.columns} rows={rows} onRow={open} label={groups.size === 1 ? data.title : name}/>
    </details>)}
  </>;
}
