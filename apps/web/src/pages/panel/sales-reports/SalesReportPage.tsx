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
import { ReportCalendar } from './ReportCalendar';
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
import { useEffect, useMemo, useState } from 'react';
import { alpha } from '@mui/material/styles';
import { Link as RouterLink, useNavigate, useParams, useSearchParams } from 'react-router-dom';

import { saveBlob } from '../../../lib/download';
import { BackgroundExportButton } from '../report-delivery/BackgroundExportButton';
import { useAccess, useSession } from '../../../lib/session';
import { ReportComparison, ReportSelection } from './ReportComparison';
import { BarChart } from '../../../components/charts/BarChart';
import { EmptyState, ErrorAlert, Loading } from '../../../components/common';
import { StatTile } from '../../../components/ui';
import { useDs } from '../../../design/ds';
import { fmtDate } from '../../../lib/format';
import { useBranches } from '../../../lib/queries';
import {
  BUCKETS,
  type CatalogEntry,
  cellText,
  datePresets,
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
  type ReportCol,
  type ReportLink,
  type ReportOptions,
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
  withQtyImpact,
} from '../../../lib/salesReports';
import { useDebounced } from '../../../lib/useDebounced';
import { ExportButtons } from '../finance/common';
import { freshnessLabel } from '../../../lib/reportShortcuts';
import { can } from '../../../lib/permissions';
import { ReportShortcutStar } from './ReportShortcutStar';
import { RoyaltyRatesDialog } from './RoyaltyRatesDialog';
import { SalesThresholdsDialog } from './SalesThresholdsDialog';
import { ChannelSettlementsDialog } from './ChannelSettlementsDialog';
import { ReceiptDetailDialog } from '../ReceiptDetail';
import { t as translate } from '../../../i18n';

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
      },
    }}
  />
);

type Setter = (patch: Record<string, string | undefined>) => void;

function Pick(props: { label: string; value: string; onChange(v: string): void; options: { value: string; label: string; disabled?: boolean }[]; all?: string; width?: number }) {
  return (
    <TextField select size="small" label={props.label} value={props.options.some((o) => o.value === props.value) ? props.value : ''} onChange={(e) => props.onChange(e.target.value)} sx={{ minWidth: props.width ?? 170 }}>
      {props.all !== undefined && <MenuItem value="">{props.all}</MenuItem>}
      {props.options.map((o) => (
        <MenuItem key={o.value} value={o.value} disabled={o.disabled}>
          {o.label}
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
function TextFilter(props: { label: string; value: string; onCommit(v: string): void; type?: string; width?: number }) {
  const [text, setText] = useState(props.value);
  const settled = useDebounced(text, 350);
  useEffect(() => setText(props.value), [props.value]);
  useEffect(() => {
    if (settled !== props.value) props.onCommit(settled);
    // Yalnızca yazı durulunca çalışır.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settled]);
  return <TextField size="small" label={props.label} type={props.type} value={text} onChange={(e) => setText(e.target.value)} sx={{ width: props.width ?? 200 }} />;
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
    <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" alignItems="center" role="group" aria-label="Karşılaştırılacak günler">
      <Day max={today} label="Gün ekle" value={next} onChange={setNext} />
      <Button size="small" variant="outlined" onClick={add} disabled={!next || days.length >= 10}>
        Ekle
      </Button>
      {dayPresets().map((p) => (
        <Chip key={p.key} size="small" label={p.label} variant={value === p.days ? 'filled' : 'outlined'} color={value === p.days ? 'primary' : 'default'} onClick={() => onChange(p.days)} />
      ))}
      {days.length > 0 && <Button size="small" onClick={() => onChange('bos')}>Günleri temizle</Button>}
      {days.map((d) => (
        <Chip key={d} size="small" label={fmtDate(d)} onDelete={() => onChange(days.filter((x) => x !== d).join(',') || 'bos')} />
      ))}
      <Typography variant="body2" color="text.secondary">
        {days.length ? `${days.length} / 10 gün` : 'Karşılaştırılacak günleri seçin.'}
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
      noOptionsText={search ? 'Bu adla satılmış ürün yok' : 'Son 180 günde satılan ürün yok'}
      loadingText="Ürünler yükleniyor"
      renderInput={(p) => <TextField {...p} label="Ürünler" placeholder={keys.length ? '' : 'Bütün ürünler'} />}
      sx={{ minWidth: 260, maxWidth: 520 }}
    />
  );
}

/** d1c: seçenek raporlarında seçim grubu çoklu süzgeci; adreste `optionGroups=a,b`. */
function OptionGroupsPicker({ value, options, onChange }: { value: string; options: { value: string; label: string }[]; onChange(v: string | undefined): void }) {
  const [open, setOpen] = useState(false);
  const ids = value ? value.split(',').filter(Boolean) : [];
  const selected = ids.map((id) => options.find((o) => o.value === id) ?? { value: id, label: 'Bilinmeyen grup' });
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
      noOptionsText="Seçim grubu yok"
      renderInput={(p) => <TextField {...p} label="Seçim grupları" placeholder={ids.length ? '' : 'Bütün gruplar'} />}
      sx={{ minWidth: 240, maxWidth: 520 }}
    />
    <Button onClick={() => onChange(options.length > 100 ? undefined : options.map(o => o.value).join(','))}>Tümünü seç</Button>
    <Button onClick={() => setOpen(false)}>Kapat</Button>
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
      renderInput={(p) => <TextField {...p} label={label} placeholder={keys.length ? undefined : 'Hepsi'} />}
      sx={{ width }}
    />
  );
}

/** Etkin süzgeç çipleri: her süzgeç tek tıkla kalkar; "Tümünü temizle" dönemi ve görünümü korur. */
const CHIP_LABELS: Record<string, string> = {
  branchId: 'Şube', staff: 'Garson', staffs: 'Personel', category: 'Kategori', categories: 'Kategoriler', device: 'Cihaz', devices: 'Cihazlar',
  channel: 'Kanal', table: 'Masa', method: 'Ödeme tipi', methods: 'Ödeme yöntemleri', integrations: 'Entegrasyonlar', payState: 'Ödeme durumu',
  orderType: 'Satış türü', groupId: 'Rapor grubu', products: 'Ürünler', product: 'Ürün', optionGroups: 'Seçim grupları', minQty: 'En az adet', q: 'Ara',
  line: 'Kalem türü', state: 'Fiş durumu', platform: 'Platform', segment: 'Kanal', excludeStaff: 'Çalışan satışları hariç', deleted: 'Silindi',
  treated: 'İkram', discounted: 'İndirim', waste: 'Atık', unposted: 'Masaya eklenmedi', approved: 'Onaylandı', unknownKitchen: 'Gönderim bilgisi yok',
  discountLabel: 'İndirim', usage: 'Dönem kullanımı',
};
const KEEP_ON_CLEAR = ['from', 'to', 'groupBy', 'dim', 'bucket', 'measure', 'limit', 'offset', 'weekly', 'days', 'day', 'day2', 'from2', 'to2', 'until', 'bos', 'sort'];
const MULTI = ['staffs', 'devices', 'categories', 'products', 'methods', 'integrations', 'optionGroups'];

export function ActiveFilters({ params, set, options, branches }: { params: URLSearchParams; set: Setter; options?: ReportOptions; branches?: { id: string; name: string }[] }) {
  const active = [...params.keys()].filter((k, i, all) => all.indexOf(k) === i && CHIP_LABELS[k] && !KEEP_ON_CLEAR.includes(k) && params.get(k));
  if (!active.length) return null;
  const show = (k: string) => {
    const value = params.get(k) ?? '';
    if (MULTI.includes(k)) {
      const list = productKeys(value);
      if (k === 'staffs') return list.map((x) => options?.staff.find((o) => o.value === x)?.label ?? x).join(', ');
      return list.length > 2 ? `${list.length} seçili` : list.join(', ');
    }
    if (k === 'staff') return options?.staff.find((o) => o.value === value)?.label ?? value;
    if (k === 'branchId') return branches?.find((b) => b.id === value)?.name ?? 'Seçili şube';
    if (k === 'groupId') return options?.groups.find((g) => g.id === value)?.name ?? value;
    if (value === 'yes') return 'Evet';
    if (value === 'no') return 'Hayır';
    return value;
  };
  return (
    <Stack direction="row" spacing={0.75} useFlexGap flexWrap="wrap" alignItems="center" sx={{ mt: 1.25 }} role="group" aria-label="Etkin süzgeçler">
      {active.map((k) => (
        <Chip key={k} size="small" color="primary" variant="outlined" label={`${CHIP_LABELS[k]}: ${show(k)}`} onDelete={() => set({ [k]: undefined, ...(k === 'discountLabel' ? { discountGroup: undefined } : {}) })} />
      ))}
      {active.length > 0 && (
        <Button size="small" onClick={() => set(Object.fromEntries([...active, 'discountGroup'].map((k) => [k, undefined])))}>
          Tümünü temizle
        </Button>
      )}
    </Stack>
  );
}

function itemScope(params: URLSearchParams) {
  const dim = params.get('dim');
  return dim !== 'payment' && (dim === 'category' || dim === 'product' ||
    ['category', 'product', 'products', 'categories', 'groupId'].some(key => params.get(key)));
}

function Filters({ entry, params, set, options, result }: { result?: SalesReport; entry: CatalogEntry; params: URLSearchParams; set: Setter; options: ReportOptions | undefined }) {
  const branches = useBranches();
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
  const longRange = slug === 'sell-counts' || (['matrix','covers'].includes(slug) && ['week','month','year'].includes(v('bucket')));
  const weekly = slug === 'matrix' && v('weekly') === 'yes' && v('dim') === 'product' && v('bucket') === 'day';
  const daily = slug === 'ledger' || (slug === 'matrix' && (!v('bucket') || v('bucket') === 'day'));
  const optionReport = ['option-sales', 'product-options', 'set-components', 'option-groups'].includes(slug);
  const cap = slug === 'removed' ? 90 : ['price-changes','discounts'].includes(slug) ? 365 : weekly ? 7 : daily ? 92 : optionReport ? 730 : longRange ? 731 : 366;
  const presets = datePresets().filter(p => Date.parse(p.to)-Date.parse(p.from) < cap*86400000);
  const choice = (key: string, label: string, checked: boolean, yes?: string, no?: string) =>
    <FormControlLabel label={label} control={<Checkbox checked={checked} onChange={e => set({ [key]: e.target.checked ? yes : no })}/>}/>;
  const [now] = useState(() => new Date().toTimeString().slice(0,5));
  const measures = slug === 'matrix' && !itemScope(params)
    ? MEASURES.map(m => m.value === 'quantity' ? { ...m, disabled: true, label: 'Adet (ürün veya kategori seçin)' } : m)
    : MEASURES;
  const text = (list: string[] | undefined) => (list ?? []).map((x) => ({ value: x, label: x }));
  // Seçim grupları yapı raporu tarihsizdir; dönem kullanımı açılınca tarih seçilir.
  const withRange = has('range') || (has('usage') && v('usage') === 'yes');
  const kindTabs = optionReport && (GROUP_BY[slug] ?? []).some((o) => o.value === 'required');
  return (
    <Box className="no-print" sx={{ mb: 2.5 }}>
      <Stack direction="row" spacing={1.5} useFlexGap flexWrap="wrap" role="group" aria-label="Süzgeçler" data-tour="rapor-donem">
        <Pick label="Şube" value={v('branchId')} onChange={one('branchId')} all="Bütün şubeler" options={(branches.data ?? []).filter((b) => !b.archivedAt || b.id === v('branchId')).map((b) => ({ value: b.id, label: b.name }))} />
        {has('usage') && choice('usage', 'Dönem kullanımını göster', v('usage') === 'yes', 'yes')}
        {withRange && <>
          <Day label="Başlangıç" value={start} onChange={setStart} />
          <Day label="Bitiş" value={end} onChange={setEnd} />
          <ReportCalendar start={start} end={end} today={options?.today ?? result?.range?.toDay ?? presets[0].to} cap={cap}
            onChange={(a,b) => { setStart(a); setEnd(b); }}/>
          <Button size="small" disabled={!!start && !!end && (start > end || Date.parse(end) - Date.parse(start) >= cap * 86400000)} onClick={() => set({ from: start, to: end })}>Tarihi uygula</Button>
          <Button size="small" onClick={() => { setStart(defaults?.fromDay ?? ''); setEnd(defaults?.toDay ?? ''); set({ from: undefined, to: undefined, weekly: undefined }); }}>Tarihi temizle</Button>
        </>}
        {slug === 'ledger' && <Typography variant="body2">En fazla 92 iş günü</Typography>}
        {slug === 'sell-counts' && <>
          <Tabs value={v('segment') || 'all'} onChange={(_, tab) => set({ segment: tab === 'all' ? undefined : tab, platform: undefined })} aria-label="Satış kanalı">
            <Tab value="all" label="Tümü"/><Tab value="pos" label="POS"/><Tab value="delivery" label="Paket"/>
          </Tabs>
          {v('segment') !== 'pos' && <Pick label="Platform" value={v('platform')} all="Tümü" options={text(options?.platforms)} onChange={one('platform')}/>}
          {v('segment') !== 'delivery' && <FormControlLabel label="Paket satışlarını dahil et" control={<Checkbox checked={!v('segment')} onChange={e => set({ segment: e.target.checked ? undefined : 'pos', platform: undefined })}/>}/>}
          {choice('excludeStaff','Çalışan satışlarını hariç tut',v('excludeStaff') === 'yes','yes')}
          {choice('deleted','Silinmiş ürünleri göster',v('deleted') === 'yes','yes')}
        </>}
        {slug === 'items' && <>
          {[['treated','İkram'],['discounted','İndirim yapıldı'],['deleted','Silindi'],['waste','Atık'],['unposted','Masaya eklenmedi'],['approved','Onaylandı']].map(([key,label]) =>
            <Pick key={key} label={label} value={v(key)} all="Tümü" options={[{value:'yes',label:'Evet'},{value:'no',label:'Hayır'}]} onChange={value => set({ [key]: value || undefined, ...(['unposted','approved','deleted'].includes(key) ? { unknownKitchen: undefined } : {}) })}/>)}
          <FormControlLabel data-tour="kalem-mutfak" label="Gönderim bilgisi yok" control={<Checkbox checked={v('unknownKitchen') === 'yes'}
            onChange={e => set({ unknownKitchen: e.target.checked ? 'yes' : undefined, unposted: undefined, approved: undefined, deleted: undefined })}/>}/>
          {v('discountLabel') && <Chip label={v('discountLabel')} onDelete={() => set({ discountGroup: undefined, discountLabel: undefined })}/>}
        </>}
        {slug === 'day-compare' && choice('until','Aynı saate kadar',!!v('until'),now)}
        {['category-compare','days-side'].includes(slug) && choice('archived','Arşivli kategorileri göster',v('archived') !== 'no',undefined,'no')}
        {slug === 'staff-matrix' && choice('includeBundle','Menü satışlarını dahil et',v('includeBundle') !== 'no',undefined,'no')}
        {(['matrix','staff-matrix','sell-counts'].includes(slug)) && v('dim') !== 'payment' &&
          <ReportSelection title="Kategoriler" value={v('categories')} options={options?.categories ?? []} parents={options?.categoryParents} onChange={categories => set({ categories, category: undefined })}/>}
        {slug === 'matrix' && <>
          {v('dim') === 'payment' ? <>
            <ReportSelection title="Ödeme yöntemleri" value={v('methods')} options={options?.paymentLabels ?? []} onChange={methods => set({ methods })}/>
            <ReportSelection title="Entegrasyonlar" value={v('integrations')} options={options?.integrations ?? []} onChange={integrations => set({ integrations })}/>
          </> : <Button onClick={() => set({dim:'product'})}>Kategorileri ürünlere genişlet</Button>}
          {weekly ? <Chip label="En fazla 7 gün" onDelete={() => set({ weekly: undefined })}/> : <Button onClick={() => {
            const last = v('to') || datePresets()[0].to;
            set({bucket:'day', dim:'product', weekly:'yes', measure:undefined, methods:undefined, integrations:undefined, from:new Date(Date.parse(last)-6*86400000).toISOString().slice(0,10), to:last});
          }}>7 günlük ürün tablosu</Button>}
        </>}
        {has('range2') && <Day label="İkinci başlangıç" value={v('from2')} onChange={one('from2')} />}
        {has('range2') && <Day label="İkinci bitiş" value={v('to2')} onChange={one('to2')} />}
        {has('day') && <Day max={has('day2') ? options?.today : undefined} label="Gün" value={v('day') || (has('day2') ? comparisonDay('a') : '')} onChange={one('day')} />}
        {has('day2') && <Day max={options?.today} label="Karşılaştırılan gün" value={v('day2') || comparisonDay('b')} onChange={one('day2')} />}
        {has('until') && <TextField size="small" type="time" label="Bu saate kadar" value={v('until')} onChange={(e) => set({ until: e.target.value || undefined })} slotProps={{ inputLabel: { shrink: true } }} />}
        {has('groupBy') && GROUP_BY[entry.slug] && !kindTabs && (
          <Pick label="Kırılım" value={v('groupBy') || GROUP_BY[entry.slug][0].value} onChange={(value) => set({ groupBy: entry.slug === 'days-side' && value === 'total' ? undefined : value })} options={GROUP_BY[entry.slug]} />
        )}
        {has('dim') && <Pick label="Satırlar" value={v('dim') || 'total'} onChange={dim => set(dim === 'payment'
          ? { dim, products: undefined, product: undefined, category: undefined, categories: undefined, groupId: undefined, measure: undefined, minQty: undefined }
          : { dim, integrations: undefined, methods: undefined }
        )} options={DIMS} />}
        {has('bucket') && BUCKETS[entry.slug] && <Pick label="Sütunlar" value={v('bucket') || 'day'} onChange={one('bucket')} options={BUCKETS[entry.slug]} width={140} />}
        {has('measure') && <Pick label="Ölçü" value={v('measure') || (slug === 'branch-sell-counts' ? 'quantity' : 'revenue')} onChange={one('measure')} options={['staff-matrix', 'days-side', 'branch-sell-counts'].includes(entry.slug) ? MEASURES.slice(0, 2) : measures} width={130} />}
        {has('factor') && <TextFilter label="Eşik (ortalamanın katı)" type="number" value={v('factor')} onCommit={one('factor')} width={190} />}
        {has('minTreat') && <TextFilter label="En az ikram (TL)" type="number" value={v('minTreat')} onCommit={one('minTreat')} width={160} />}
        {has('state') && <Pick label="Fiş durumu" value={v('state') || (withDrafts ? 'drafts' : 'done')}
          onChange={value => one('state')(value === 'drafts' ? '' : value)}
          options={withDrafts ? [{value:'drafts', label:'Tamamlanan ve taslak'}, ...STATES] : STATES} width={150} />}
        {has('line') && LINES[entry.slug] && <Pick label="Kalem türü" value={v('line')} onChange={one('line')} all="Hepsi" options={LINES[entry.slug]} />}
        {has('method') && <Pick label="Ödeme tipi" value={v('method')} onChange={one('method')} all="Hepsi" options={options?.methods ?? []} />}
        {has('payState') && <Pick label="Ödeme durumu" value={v('payState')} onChange={one('payState')} all="Hepsi" options={PAY_STATES} width={150} />}
        {has('staff') && <Pick label="Garson" value={v('staff')} onChange={one('staff')} all="Hepsi" options={options?.staff ?? []} />}
        {has('staffs') && <MultiPick label="Personel" value={v('staffs')} options={options?.staff ?? []} onChange={(staffs) => set({ staffs, staff: undefined })} />}
        {has('devices') && <MultiPick label="Cihazlar" value={v('devices')} options={text(options?.devices)} onChange={(devices) => set({ devices, device: undefined })} width={200} />}
        {v('dim') !== 'payment' && has('category') && <Pick label="Kategori" value={v('category')} onChange={one('category')} all="Hepsi" options={text(options?.categories)} />}
        {v('dim') !== 'payment' && has('products') && <ProductsPicker value={v('products')} onChange={(value) => set({ products: value })} />}
        {has('optionArchive') && (
          <FormControlLabel label="Arşivdekileri göster" control={<Checkbox checked={v('optionArchive') !== 'active'} onChange={(e) => set({ optionArchive: e.target.checked ? undefined : 'active' })} />} />
        )}
        {has('optionGroups') && <OptionGroupsPicker value={v('optionGroups')} options={options?.optionGroups ?? []} onChange={(value) => set({ optionGroups: value })} />}
        {has('orderType') && <Pick label="Satış türü" value={v('orderType')} onChange={one('orderType')} all="Hepsi" options={ORDER_TYPES} width={150} />}
        {v('dim') !== 'payment' && has('group') && <Pick label="Rapor grubu" value={v('groupId')} onChange={one('groupId')} all="Hepsi" options={(options?.groups ?? []).map((g) => ({ value: g.id, label: g.name }))} />}
        {has('channel') && <Pick label="Kanal" value={v('channel')} onChange={one('channel')} all="Hepsi" options={text(options?.channels)} width={140} />}
        {has('device') && <Pick label="Cihaz" value={v('device')} onChange={one('device')} all="Hepsi" options={text(options?.devices)} width={140} />}
        {has('table') && <Pick label="Masa" value={v('table')} onChange={one('table')} all="Bütün masalar" options={(options?.tables ?? []).map((t) => ({ value: t.value, label: t.label }))} />}
        {v('dim') !== 'payment' && has('minQty') && <TextFilter label="En az adet" type="number" value={v('minQty')} onCommit={one('minQty')} width={120} />}
        {has('q') && <Box data-tour="rapor-ara"><TextFilter label="Ara" value={v('q')} onCommit={one('q')} /></Box>}
      </Stack>
      {kindTabs && (
        <Tabs value={v('groupBy') || GROUP_BY[slug][0].value} onChange={(_, groupBy: string) => set({ groupBy: groupBy === GROUP_BY[slug][0].value ? undefined : groupBy })} aria-label="Seçim türü" sx={{ mt: 1 }}>
          {GROUP_BY[slug].map((o) => <Tab key={o.value} value={o.value} label={o.label} />)}
        </Tabs>
      )}
      <ActiveFilters params={params} set={set} options={options} branches={branches.data} />
      {withRange && (
        <Stack direction="row" spacing={0.75} useFlexGap flexWrap="wrap" sx={{ mt: 1.25 }} role="group" aria-label="Hazır aralıklar">
          {presets.map((p) => (
            <Chip key={p.key} size="small" label={p.label} variant={v('from') === p.from && v('to') === p.to ? 'filled' : 'outlined'} color={v('from') === p.from && v('to') === p.to ? 'primary' : 'default'} onClick={() => set({ from: p.from, to: p.to })} />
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

/** u-rapor-satis: eşik ve kesinti ayarının açıldığı raporlar. */
const THRESHOLD_SLUGS = ['register', 'matrix', 'discounts', 'unusual-treats', 'staff-hours'];

/** Personel matrisinde renklendirme eşiği (sunucudaki DEVIATION_MARK ile aynı). */
const DEVIATION_MARK = 25;

function ReportCell({ col, row, previous }: { col: ReportCol; row: ReportRow; previous?: ReportCol }) {
  const value = row[col.key];
  const text = cellText(col.kind, value, row._kind);
  if (col.key === 'kitchen') return <Chip size="small" color={value === 'Gönderim bilgisi yok' ? 'default' : row.deleted ? 'warning' : 'success'} label={text}/>;
  if (col.key === 'status') return <Chip size="small" label={text} color={value === 'Tamamlandı' ? 'success' : value === 'İptal' ? 'error' : value === 'Açık' ? 'warning' : 'default'}/>;
  if (col.key === 'open' && row.table !== undefined) return Number(value) > 0 ? <Chip size="small" color="warning" label={`${text} açık`}/> : <>–</>;
  // u-rapor-satis (45, 58): sunucunun işaretlediği eşik uyarısı.
  if (col.key === 'alert') return value ? <Chip size="small" color="warning" variant="outlined" label={text} sx={{ maxWidth: 320 }} title={text}/> : <>–</>;
  // u-rapor-satis (39–40): personel matrisinde sütun ortalamasından sapma; eşik sunucuyla aynı (%25).
  const dev = row[`dev_${col.key}`];
  if (typeof dev === 'number' && Math.abs(dev) >= DEVIATION_MARK) {
    const up = dev > 0;
    return <Box component="span" title={`Ortalamadan %${Math.abs(dev).toLocaleString('tr-TR')} ${up ? 'yüksek' : 'düşük'}`}
      sx={{ px: 0.75, py: 0.25, borderRadius: 1, bgcolor: (t) => alpha(up ? t.palette.success.main : t.palette.error.main, 0.14) }}>
      {text}<Box component="span" sx={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)' }}>{` (ortalamadan %${Math.abs(dev).toLocaleString('tr-TR')} ${up ? 'yüksek' : 'düşük'})`}</Box>
    </Box>;
  }
  const delta = col.key === 'change' || col.key === 'diff' || col.key === 'qtyDiff' ? Number(value)
    : String(row.section).startsWith('Kategori') && col.key.startsWith('d_') && previous?.key.startsWith('d_')
      ? Number(value) - Number(row[previous.key]) : 0;
  if (!delta) return <>{text}</>;
  return <Box component="span" sx={{ color: delta > 0 ? 'success.main' : 'error.main' }}>
    <span aria-label={delta > 0 ? 'Artış' : 'Azalış'}>{delta > 0 ? '↑' : '↓'}</span> {text}
  </Box>;
}

function DataTable(props: { columns: ReportCol[]; rows: ReportRow[]; totals?: ReportRow | null; sortable?: boolean; onRow?(row: ReportRow): void; onCell?(link: ReportLink): void; label: string }) {
  const ds = useDs();
  const [sort, setSort] = useState<{ key: string; dir: 'asc' | 'desc' } | null>(null);
  const rows = useMemo(() => (sort ? sortRows(props.rows, sort.key, sort.dir) : props.rows), [props.rows, sort]);
  const toggle = (col: ReportCol) => setSort(s => {
    const first = isNumeric(col.kind) ? 'desc' : 'asc';
    if (s?.key !== col.key) return { key: col.key, dir: first };
    return s.dir === first ? { key: col.key, dir: first === 'asc' ? 'desc' : 'asc' } : null;
  });
  const align = (col: ReportCol) => (isNumeric(col.kind) ? 'right' : 'left');
  const sticky = { position: 'sticky', left: 0, bgcolor: 'background.paper', zIndex: 1 } as const;
  return (
    <TableContainer sx={{ maxHeight: 640, border: `1px solid ${ds.line}`, borderRadius: 2, bgcolor: 'background.paper' }}>
      <Table size="small" stickyHeader aria-label={props.label}>
        <TableHead>
          <TableRow>
            {props.columns.map((col, i) => (
              <TableCell key={col.key} align={align(col)} sortDirection={sort?.key === col.key ? sort.dir : false} sx={{ whiteSpace: 'nowrap', fontWeight: 600, ...(i === 0 ? { ...sticky, zIndex: 3 } : {}) }}>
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
                  <TableCell key={col.key} align={align(col)} sx={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums', ...(i === 0 ? { ...sticky, fontWeight: 500 } : {}) }}>
                    {col.key === 'receipt' && row._saleId && props.onRow && <IconButton size="small" className="no-print" aria-label={`Adisyon ayrıntısı • ${row.receipt}`}
                      onKeyDown={e => e.stopPropagation()} onClick={e => { e.stopPropagation(); props.onRow!(row); }}><VisibilityIcon fontSize="small"/></IconButton>}
                    {row._cells?.[col.key] && props.onCell ? (
                      <Link component="button" type="button" underline="hover" aria-label={`${String(row[props.columns[0].key] ?? '')} · ${col.label} ayrıntısı`}
                        onClick={(e: { stopPropagation(): void }) => { e.stopPropagation(); props.onCell!(row._cells![col.key]); }}>
                        <ReportCell row={row} col={col} previous={props.columns[i - 1]}/>
                      </Link>
                    ) : <ReportCell row={row} col={col} previous={props.columns[i - 1]}/>}
                    {col.key === 'coverage' && typeof row._recipe === 'string' && (
                      <Link component={RouterLink} to={row._recipe} underline="hover" className="no-print" sx={{ display: 'block', fontSize: 12 }}
                        onClick={(e: { stopPropagation(): void }) => e.stopPropagation()}>
                        Reçeteye git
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
                <TableCell key={col.key} align={align(col)} sx={{ whiteSpace: 'nowrap', fontWeight: 700, fontSize: 13, color: 'text.primary', fontVariantNumeric: 'tabular-nums', borderTop: `2px solid ${ds.line}`, ...(i === 0 ? sticky : {}) }}>
                  {i === 0 ? 'Toplam' : props.totals![col.key] === undefined ? '' : cellText(col.kind, props.totals![col.key])}
                </TableCell>
              ))}
            </TableRow>
          </TableFooter>
        )}
      </Table>
    </TableContainer>
  );
}

function SectionTable({ section }: { section: ReportSection }) {
  if (section.rows.length === 0) return null;
  return (
    <Box component="section" aria-label={section.title} sx={{ minWidth: 280, flex: '1 1 320px', maxWidth: 560 }}>
      <Typography component="h2" sx={{ fontSize: 14, fontWeight: 600, mb: 1 }}>
        {section.title}
      </Typography>
      <DataTable columns={section.columns} rows={section.rows} sortable={false} label={section.title} />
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
  const catalog = useSalesReportCatalog();
  const entry = catalog.data?.find((e) => e.slug === slug);
  const qs = reportQs(params);
  const emptyDays = slug === 'days-side' && params.has('bos');
  const report = useSalesReport(slug, qs, !!entry && !emptyDays);
  const optionQs = reportQs({ from: params.get('from') ?? undefined, to: params.get('to') ?? undefined, branchId: params.get('branchId') ?? undefined });
  const needsOptions = !!entry && entry.filters.some((f) => ['staff', 'staffs', 'category', 'group', 'channel', 'device', 'devices', 'table', 'method', 'optionGroups', 'days', 'day2'].includes(f));
  const [thresholdsOpen, setThresholdsOpen] = useState(false);
  const options = useSalesReportOptions(optionQs, needsOptions || thresholdsOpen);
  const [saleId, setSaleId] = useState<string | null>(null);
  const [royaltyOpen, setRoyaltyOpen] = useState(false);
  const [settleOpen, setSettleOpen] = useState(false);
  const access = useAccess();

  const set: Setter = (patch) => {
    const next = new URLSearchParams(params);
    for (const [k, value] of Object.entries(patch)) {
      if (value) next.set(k, value);
      else next.delete(k);
    }
    if (slug === 'matrix' && next.get('measure') === 'quantity' && !itemScope(next)) next.delete('measure');
    if (!('offset' in patch)) next.delete('offset');
    setParams(next, { replace: true });
  };

  const go = (link: ReportLink) => {
    const next = new URLSearchParams();
    for (const k of ['from', 'to', 'branchId']) {
      const value = params.get(k);
      if (value) next.set(k, value);
    }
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
    return <EmptyState title="Böyle bir rapor yok" text="Adres değişmiş olabilir." action={<Button component={RouterLink} to={REPORTS_PATH} variant="contained">Satış raporlarına dön</Button>} />;
  }

  const data = !emptyDays && report.data && report.data.slug === entry.slug ? withQtyImpact(report.data) : undefined;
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
            Satış raporları
          </Button>
          <Stack direction="row" spacing={0.5} alignItems="center" useFlexGap flexWrap="wrap">
            <Typography variant="h5" component="h1">
              {entry.title}
            </Typography>
            <ReportShortcutStar title={entry.title} />
            {data && freshnessLabel(data.generatedAt) && (
              <Tooltip title="Rapor bu saatte hesaplandı. Yenilemek için tıklayın.">
                <Chip
                  data-tour="rapor-tazelik"
                  className="no-print"
                  size="small"
                  color="success"
                  variant="outlined"
                  icon={<RefreshIcon />}
                  label={report.isFetching ? 'Yenileniyor…' : freshnessLabel(data.generatedAt)}
                  onClick={() => void report.refetch()}
                  aria-label={`${freshnessLabel(data.generatedAt)}. Raporu yenile`}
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
            onClick={() => startTour(slug === 'items' ? 'kalem-dokumu' : 'fiyat-degisiklikleri')}>Rehber · 1 dk</Button>}
          {slug === 'channels' && data?.range && <Button size="small" variant="outlined" onClick={() => setSettleOpen(true)}>
            {can(access.data, 'SALES_MANAGE') ? 'Hakediş gir' : 'Hakedişler'}
          </Button>}
          {THRESHOLD_SLUGS.includes(slug ?? '') && <Button size="small" variant="outlined" startIcon={<PercentIcon />} onClick={() => setThresholdsOpen(true)}>
            {can(access.data, 'SALES_MANAGE') ? 'Eşikler ve kesintiler' : 'Eşikleri gör'}
          </Button>}
          {slug === 'royalty' && <Button size="small" variant="outlined" startIcon={<PercentIcon />} onClick={() => setRoyaltyOpen(true)}>
            {can(access.data, 'SALES_MANAGE') ? 'Oranları düzenle' : 'Oranları gör'}
          </Button>}
          <ExportButtons path={`/sales-reports/${entry.slug}/export${qs ? `?${qs}` : ''}`} name={`satis-${entry.slug}`} disabled={!data || report.isPlaceholderData || data.rows.length === 0} />
          <BackgroundExportButton slug={entry.slug} qs={qs} disabled={!data || report.isPlaceholderData || data.rows.length === 0} />
          <Button size="small" variant="outlined" startIcon={<PrintIcon />} onClick={() => window.print()} disabled={!data || report.isPlaceholderData || data.rows.length === 0}>
            Yazdır / PDF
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
            for (const k of ['from', 'to', 'branchId']) {
              const value = params.get(k);
              if (value) keep.set(k, value);
            }
            if (next === 'takeaway') keep.set('orderType', 'TAKEAWAY');
            navigate(`${REPORTS_PATH}/${next === 'takeaway' ? 'tables-none' : next}${keep.size ? `?${keep}` : ''}`);
          }}
          sx={{ mb: 2 }}
          aria-label="Masa raporu sekmeleri"
        >
          {TABLE_TABS.map((t) => (
            <Tab key={t.slug} value={t.slug} label={t.label} />
          ))}
        </Tabs>
      )}
      {emptyDays && <Typography>Karşılaştırmak için gün seçin.</Typography>}
      {slug === 'ledger' && <LedgerActions qs={optionQs}/>}
      {slug === 'matrix' && (!params.get('bucket') || params.get('bucket') === 'day') && params.get('dim') !== 'payment' && <DaySheets qs={qs} disabled={!data || data.rows.length === 0}/>}
      {slug === 'treats' && <Stack direction="row" sx={{ mb: 1 }}>
        <Button variant="contained">İkramlar</Button>
        <Button component={RouterLink} to={`/panel/satis-ekrani/odeme-raporlari?sekme=personel&bas=${params.get('from') ?? ''}&bit=${params.get('to') ?? ''}&sube=${params.get('branchId') ?? ''}`}>Personel tüketimi</Button>
      </Stack>}
      <Filters key={entry.slug} result={report.isPlaceholderData ? undefined : data} entry={entry} params={params} set={set} options={options.data} />

      {report.isLoading && slug === 'discounts' && <Box role="group" aria-label="İndirim kartları yükleniyor"
        sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: 'repeat(2,1fr)', md: 'repeat(5,1fr)' }, mb: 2 }}>
        {Array.from({ length: 5 }, (_, i) => <Skeleton key={i} variant="rounded" height={96}/>)}
      </Box>}
      {report.isLoading && <Loading rows={5} />}
      <ErrorAlert error={report.error} onRetry={() => void report.refetch()} />

      {data && (
        <Box data-tour="rapor-sonuc" id={PRINT_ID} sx={{ opacity: report.isPlaceholderData ? 0.6 : 1, transition: 'opacity 120ms' }}>
          <Box sx={{ display: 'none', '@media print': { display: 'block', mb: 2 } }}>
            <Typography sx={{ fontSize: 18, fontWeight: 700 }}>{entry.title}</Typography>
            <Typography sx={{ fontSize: 12 }}>{period}</Typography>
            {data.basis && <Typography sx={{ fontSize: 12 }}>{data.basis}</Typography>}
            {!!data.averageExcluded?.length && <Typography sx={{ fontSize: 12 }}>{averageExcludedText(data.averageExcluded)}</Typography>}
          </Box>
          {!!data.cards?.length && (
            <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: 'repeat(2, 1fr)', md: `repeat(${Math.min(data.cards.length, 6)}, 1fr)` }, mb: 2.5 }} role="group" aria-label="Özet">
              {data.cards.map((card) => (
                <StatTile key={card.key} label={card.label} value={cellText(card.kind, card.value)} note={card.hint} />
              ))}
            </Box>
          )}
          {data.rows.length === 0 ? (
            <EmptyState
              title="Bu süzgeçlerle kayıt yok"
              text="Tarih aralığını genişletin ya da süzgeçleri kaldırın. Bazı raporlar, kasa ilgili bilgiyi (masa, kişi sayısı, silinen kalem gibi) gönderiyorsa dolar."
            />
          ) : (
            <>
              {chart && slug === 'matrix' && <MatrixChart title={entry.title} chart={chart}/>}
              {chart && slug !== 'matrix' && chart.stacked && <ReportComparison title={entry.title} {...chart}/>}
              {chart && slug !== 'matrix' && !chart.stacked && (
                <Stack spacing={2} sx={{ mb: 2.5 }} className="no-print">
                  {chart.series.slice(0, 3).map((s) => (
                    <BarChart
                      key={s.name}
                      title={s.name}
                      total={cellText(chart.kind, s.values.reduce((a, v) => a + (Number.isFinite(v) ? v : 0), 0))}
                      axis={(value) => cellText(chart.kind, Math.round(value))}
                      points={chart.labels.map((label, i) => ({ key: `${i}`, label: label.length > 12 ? `${label.slice(0, 11)}…` : label, value: s.values[i] ?? 0, title: label, detail: cellText(chart.kind, s.values[i] ?? 0) }))}
                    />
                  ))}
                </Stack>
              )}
              <ReportRows key={slug === 'matrix' ? qs : slug} data={data} open={open} openCell={go} />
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
                  labelRowsPerPage="Sayfa başına"
                  labelDisplayedRows={({ from, to, count }) => `${from}–${to} / ${count}`}
                />
              )}
            </>
          )}
          {data.sections?.map(s => {
            const hourly = s.title === 'Saatlik ürün satışları';
            if (!hourly && s.title !== 'Ürüne göre kuver') return null;
            return <ReportComparison key={s.title} title={s.title} labels={s.rows.map(r => String(hourly ? r.hour : r.name))} kind="number" series={[
              { name: hourly ? 'Günlük ortalama adet' : 'Kuver ortalaması', values:s.rows.map(r => Number(hourly ? r.avgUnits : r.covers)) },
              { name: hourly ? 'Günlük ortalama ciro' : 'Fiyat ortalaması', axis:'right', values:s.rows.map(r => Number(hourly ? r.avgRevenue : r.price)) }
            ]}/>;
          })}
          {!!data.sections?.length && (
            <Stack direction="row" spacing={3} useFlexGap flexWrap="wrap" sx={{ mt: 3 }}>
              {data.sections.map((s) => (
                <SectionTable key={s.title} section={s} />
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

function LedgerActions({ qs }: { qs: string }) {
  const { api } = useSession();
  const [error, setError] = useState<unknown>();
  const [busy, setBusy] = useState(false);
  const download = async (slug: string) => {
    setBusy(true);
    setError(null);
    try {
      const file = await api.download(`/sales-reports/${slug}/export?format=xlsx&${qs}`, `${slug}.xlsx`);
      saveBlob(file.blob,file.filename);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return <Stack direction="row" flexWrap="wrap" useFlexGap spacing={1} sx={{ mb: 2 }} className="no-print">
    <Button component={RouterLink} to={`${REPORTS_PATH}/open-checks?${qs}`}>Açık adisyonlar</Button>
    <Button disabled={busy} onClick={() => download('ledger')}>Günlük rapor XLSX</Button>
    <Button disabled={busy} onClick={() => download('items')}>Kalem listesi XLSX</Button>
    <ErrorAlert error={error}/>
  </Stack>;
}

/** Zaman kırılımı: gün başına ayrı sayfalı Excel (ilk sayfa bütün günler, adet ve tutar yan yana). */
function DaySheets({ qs, disabled }: { qs: string; disabled: boolean }) {
  const { api } = useSession();
  const [error, setError] = useState<unknown>();
  const [busy, setBusy] = useState(false);
  const download = async () => {
    setBusy(true);
    setError(null);
    try {
      const file = await api.download(`/sales-reports/matrix/export?format=xlsx&sheets=day${qs ? `&${qs}` : ''}`, 'satis-matrix-gunluk.xlsx');
      saveBlob(file.blob, file.filename);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return <Stack direction="row" spacing={1} sx={{ mb: 1.5 }} className="no-print" alignItems="center">
    <Button size="small" variant="outlined" disabled={busy || disabled} onClick={download}>Excel · gün başına sayfa</Button>
    <Typography variant="caption" color="text.secondary">Tek sayfalık Excel için yukarıdaki dışa aktarma düğmesini kullanın.</Typography>
    <ErrorAlert error={error}/>
  </Stack>;
}

function MatrixChart({ title, chart }: { title: string; chart: NonNullable<SalesReport['chart']> }) {
  const [search, setSearch] = useState('');
  if (chart.series.length <= 20) return <ReportComparison title={title} {...chart}/>;
  const query = search.trim().toLocaleLowerCase('tr');
  const series = chart.series.filter(s => s.name.toLocaleLowerCase('tr').includes(query));
  return <>
    <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}>
      <TextField label="Grafikte seri ara" size="small" value={search} onChange={e => setSearch(e.target.value)}/>
      <Typography variant="caption" role="status">{series.length} / {chart.series.length} seri · Tablo ve toplamlar değişmez</Typography>
    </Stack>
    <ReportComparison title={title} {...chart} series={series}/>
  </>;
}

function ReportRows({ data, open, openCell }: { data: SalesReport; open(r: ReportRow): void; openCell(link: ReportLink): void }) {
  const [expanded, setExpanded] = useState({ open: true, version: 0 });
  const expand = (open: boolean) => setExpanded(prev => ({ open, version: prev.version + 1 }));
  const [day, setDay] = useState('');
  const days = data.columns.filter(c => /^b_\d{4}-\d\d-\d\d$/.test(c.key));
  if (data.slug === 'matrix' && days.length) {
    const selected = days.some(c => c.key === day) ? day : '';
    const columns = selected ? data.columns.filter(c => c.key === 'label' || c.key === day) : data.columns;
    return <>
      <Tabs variant="scrollable" value={selected} onChange={(_,key) => setDay(key)} aria-label="Gün sayfaları">
        <Tab value="" label="Tümü"/>{days.map(c => <Tab key={c.key} value={c.key} label={c.label}/>)}
      </Tabs>
      <DataTable columns={columns} rows={data.rows} totals={data.totals} label={data.title}/>
    </>;
  }
  if (data.slug !== 'tables') return <DataTable columns={data.columns} rows={data.rows} totals={data.totals} onRow={open} onCell={openCell} label={data.title}/>;
  const groups = new Map<string, ReportRow[]>();
  for (const row of data.rows) {
    const key = [row.branch, row.section || 'Bölümsüz'].filter(Boolean).join(' / ');
    const list = groups.get(key) ?? [];
    list.push(row);
    groups.set(key,list);
  }
  return <>
    <Button onClick={() => expand(true)}>Tüm bölümleri aç</Button>
    <Button onClick={() => expand(false)}>Tüm bölümleri kapat</Button>
    {[...groups].map(([name, rows]) => <details key={name + expanded.version} open={expanded.open}>
      <Box component="summary" sx={{ py: 1.5, fontWeight: 600, cursor: 'pointer' }}>
        {name} · {cellText('money',rows.reduce((a,r) => a + Number(r.net ?? 0),0))}
      </Box>
      <DataTable columns={data.columns} rows={rows} onRow={open} label={groups.size === 1 ? data.title : name}/>
    </details>)}
  </>;
}
