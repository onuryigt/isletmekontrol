/**
 * Stok ekranlarının ortak parçaları: şube ve işletme kapsamı, adreste
 * saklanan süzgeçler, tarih aralığı, miktar kutusu, sıralanabilir başlık,
 * dışa aktarma, barkodla ürün seçici ve ön izlemeli içe aktarma penceresi.
 */
import CameraAltOutlinedIcon from '@mui/icons-material/CameraAltOutlined';
import DownloadIcon from '@mui/icons-material/Download';
import {
  Alert,
  Autocomplete,
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  InputAdornment,
  MenuItem,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TableSortLabel,
  TextField,
  type TextFieldProps,
  Tooltip,
  Typography,
  ListSubheader,
  Divider,
  useMediaQuery,
  useTheme,
} from '@mui/material';
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';

import { FilterRow, KEEP_VISIBLE } from '../../../components/ui';
import { ColumnMapper, duplicateColumns, mappedRows, missingRequired, rememberedMapping, rememberMapping, sampleRow, type ColumnMapping, type MapCell, type MapField } from '../../../components/ColumnMapper';
import { ErrorAlert } from '../../../components/common';
import { saveBlob } from '../../../lib/download';
import { ambiguousQuantityHint, readKurus } from '../../../lib/numberInput';
import { dayKey, fmtMoney } from '../../../lib/format';
import { regionOptions, useRegionMap } from '../../../lib/network';
import { useAccountMutation } from '../../../lib/queries';
import { useSession } from '../../../lib/session';
import { useSharedBranch } from '../../../lib/sharedBranch';
import { readSheetFile } from '../../../lib/sheet';
import {
  findByCode,
  IMPORT_ACTION_LABEL,
  type ImportResult,
  importReportCsv,
  type LookupProduct,
  guessImportColumns,
  matchProduct,
  presetRange,
  type RangeDay,
  RANGE_PRESETS,
  STOCK_INVALIDATE,
  type StockBranch,
  type UnitRef,
  useWarehouses,
  type Warehouse,
} from '../../../lib/stock';
import { t as translate } from '../../../i18n';

/** Çevrilmiş cümlede `{yer}` yerine `BOLD_MARK` verilir; parça kalın çizilir. */
export const BOLD_MARK = '\u0000';
export function withBold(sentence: string, value: ReactNode) {
  const [before, after = ''] = sentence.split(BOLD_MARK);
  return <>{before}<strong>{value}</strong>{after}</>;
}

export const todayKey = () => dayKey(new Date());

/**
 * Şubenin süren iş günü: gece yarısını geçen şubede gün kesim saatine kadar
 * sürer. Yeni kaydın günü bununla başlar; ileri tarih sınırı takvim günüdür.
 */
export function workDayKey(branch: Pick<StockBranch, 'timezone' | 'dayShift'> | undefined, now = new Date()): string {
  if (!branch?.timezone) return dayKey(now);
  // Kaydırılan süre yerel saatten düşülür: saat değişen günlerde de gün doğru kalır.
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: branch.timezone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(now).map((x) => [x.type, x.value]));
  const local = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute));
  return new Date(local - (branch.dayShift ?? 0) * 60_000).toISOString().slice(0, 10);
}

/** Listelerin bugünü: seçili şubenin, seçilmemişse görünen şubelerin süren iş günü. Gece yazılan kayıt kendi listesinde kalır. */
export function scopeDay(scope: Pick<StockScope, 'branches' | 'branchId'>): RangeDay {
  const shown = scope.branchId ? scope.branches.filter((b) => b.id === scope.branchId) : scope.branches;
  const days = shown.map((b) => workDayKey(b)).sort();
  if (!days.length) return todayKey();
  return days[0] === days.at(-1) ? days[0] : { first: days[0], last: days.at(-1)! };
}

/**
 * Kaydın takvim gününe ya da öteki şubenin gününe göre de tarih aldığı listelerin bugünü:
 * iş günü gece yarısından sonra dönen şubede o gecenin yeni takvim gününü de kapsar.
 */
export function listDay(scope: Pick<StockScope, 'branches' | 'branchId'>): RangeDay {
  const day = scopeDay(scope);
  const shown = scope.branchId ? scope.branches.filter((b) => b.id === scope.branchId) : scope.branches;
  const [first, last] = typeof day === 'string' ? [day, day] : [day.first, day.last];
  const end = shown.map((b) => workDayKey({ ...b, dayShift: 0 })).concat(last).sort().at(-1)!;
  return first === end ? first : { first, last: end };
}

/** Deponun şubesindeki iş günü. */
export const warehouseDay = (scope: { branches: readonly StockBranch[]; warehouses: readonly Warehouse[] }, warehouseId: string) =>
  workDayKey(scope.branches.find((b) => b.id === scope.warehouses.find((w) => w.id === warehouseId)?.branchId));

/** Pencerede depo listesi elde yoksa: deponun şubesindeki iş günü. */
export function useWarehouseDay(warehouseId: string): string {
  const { data } = useWarehouses();
  return warehouseDay({ branches: data?.branches ?? [], warehouses: data?.items ?? [] }, warehouseId);
}

// ---------------------------------------------------------------------------
// Kapsam: şube, işletme, depolar
// ---------------------------------------------------------------------------

/**
 * Kişinin gördüğü şubeler ve depolar. Şube seçimi ekranlar arasında korunur.
 * Ürün kartı işletmeye aittir: şube seçiliyse onun işletmesi, değilse seçilen
 * (ya da tek) işletme kullanılır.
 */
export function useStockScope() {
  const list = useWarehouses();
  const branches = useMemo(() => list.data?.branches ?? [], [list.data]);
  const warehouses = useMemo(() => (list.data?.items ?? []).filter((w) => !w.archived), [list.data]);
  const [branchId, setBranchId] = useSharedBranch(list.data ? branches : undefined);
  const businesses = useMemo(() => {
    const m = new Map<string, string>();
    for (const b of branches) m.set(b.businessId, b.businessName);
    return [...m.entries()].map(([id, name]) => ({ id, name }));
  }, [branches]);
  const [pickedBusiness, setPickedBusiness] = useState('');
  const branchBusiness = branches.find((b) => b.id === branchId)?.businessId;
  const businessId = branchBusiness ?? (businesses.some((b) => b.id === pickedBusiness) ? pickedBusiness : businesses[0]?.id);
  const setBusinessId = useCallback(
    (id: string) => {
      setPickedBusiness(id);
      // Seçili şube başka işletmedeyse seçim kalkar: iki süzgeç çelişmez.
      if (branchBusiness && branchBusiness !== id) setBranchId('');
    },
    [branchBusiness, setBranchId],
  );
  return { list, branches, warehouses, branchId, setBranchId, businesses, businessId, setBusinessId };
}

export type StockScope = ReturnType<typeof useStockScope>;

/** A new record follows an explicit, in-scope filter. Never guess another
 * branch from list ordering or retain an inaccessible warehouse from a URL. */
export function initialWarehouse(scope: Pick<StockScope, 'warehouses' | 'branchId'>, selected: string) {
  const candidates = scope.warehouses.filter(w => !w.archived && (!scope.branchId || w.branchId === scope.branchId));
  if (selected) return candidates.find(w => w.id === selected)?.id ?? '';
  if (candidates.length === 1) return candidates[0].id;
  // Depoların hepsi tek şubedeyse şube seçilmiş sayılır.
  if (!scope.branchId && new Set(candidates.map(w => w.branchId)).size !== 1) return '';
  const sales = candidates.filter(w => w.isSales);
  return sales.length === 1 ? sales[0].id : '';
}

export function branchLabel(b: { name: string; businessName: string }, all: { businessId: string }[]): string {
  return new Set(all.map((x) => x.businessId)).size > 1 ? `${b.businessName} · ${b.name}` : b.name;
}

export function BranchSelect(props: { branches: StockBranch[]; value: string; onChange(id: string): void; allLabel?: string; label?: string; required?: boolean; fullWidth?: boolean; disabled?: boolean }) {
  // Bölge tanımı varsa şubeler bölge › alan başlıkları altında (k-ag).
  const regions = useRegionMap(props.branches.length);
  return (
    <TextField
      select
      size="small"
      label={props.label ?? translate('Şube')}
      value={props.branches.some((b) => b.id === props.value) ? props.value : ''}
      onChange={(e) => props.onChange(e.target.value)}
      required={props.required}
      fullWidth={props.fullWidth}
      disabled={props.disabled}
      sx={props.fullWidth ? undefined : { minWidth: 190 }}
    >
      {props.allLabel !== undefined && <MenuItem value="">{props.allLabel}</MenuItem>}
      {regionOptions(props.branches, regions, (b) => (
        <MenuItem key={b.id} value={b.id}>
          {branchLabel(b, props.branches)}
        </MenuItem>
      ), (label) => <ListSubheader key={`h:${label}`}>{label}</ListSubheader>)}
    </TextField>
  );
}

/** Birden çok işletme varsa görünür. */
export function BusinessSelect({ scope }: { scope: StockScope }) {
  if (scope.businesses.length < 2) return null;
  return (
    <TextField select size="small" label={translate('İşletme')} value={scope.businessId ?? ''} onChange={(e) => scope.setBusinessId(e.target.value)} sx={{ minWidth: 170 }}>
      {scope.businesses.map((b) => (
        <MenuItem key={b.id} value={b.id}>
          {b.name}
        </MenuItem>
      ))}
    </TextField>
  );
}

/** Depo seçimi; birden çok şube varsa depo adının yanında şube yazar. */
export function WarehouseSelect(props: {
  warehouses: Pick<Warehouse, 'id' | 'name' | 'branchId' | 'branchName' | 'isSales'>[];
  value: string;
  onChange(id: string): void;
  allLabel?: string;
  label?: string;
  required?: boolean;
  fullWidth?: boolean;
  disabled?: boolean;
}) {
  const many = new Set(props.warehouses.map((w) => w.branchId)).size > 1;
  return (
    <TextField
      select
      size="small"
      label={props.label ?? translate('Depo')}
      value={props.warehouses.some((w) => w.id === props.value) ? props.value : ''}
      onChange={(e) => props.onChange(e.target.value)}
      required={props.required}
      fullWidth={props.fullWidth}
      disabled={props.disabled}
      sx={props.fullWidth ? undefined : { minWidth: 190 }}
    >
      {props.allLabel !== undefined && <MenuItem value="">{props.allLabel}</MenuItem>}
      {props.warehouses.map((w) => (
        <MenuItem key={w.id} value={w.id}>
          {many ? `${w.branchName} · ${w.name}` : w.name}
          {w.isSales ? translate(' (satış deposu)') : ''}
        </MenuItem>
      ))}
    </TextField>
  );
}

// ---------------------------------------------------------------------------
// Adreste saklanan süzgeçler
// ---------------------------------------------------------------------------

/**
 * Süzgeç değerini adreste tutar: sayfa yenilenince ya da bağlantı
 * paylaşılınca aynı görünüm açılır. Varsayılan değer adrese yazılmaz.
 */
export function useUrlParam(key: string, fallback = ''): [string, (v: string) => void] {
  const [params, setParams] = useSearchParams();
  const value = params.get(key) ?? fallback;
  const set = useCallback(
    (v: string) => {
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          if (!v || v === fallback) next.delete(key);
          else next.set(key, v);
          if (key !== 'sayfa') next.delete('sayfa');
          return next;
        },
        { replace: true },
      );
    },
    [key, fallback, setParams],
  );
  return [value, set];
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Tarih aralığı adreste (?bas=&bit=); varsayılan bu ayın başından bugüne. */
/** `day`: sunucunun bildirdiği iş günü; yoksa cihazın günü. */
export function useUrlRange(defaultPreset: 'month' | 'last30' | 'last7' | 'week' = 'month', day?: RangeDay | null) {
  const today = day ?? todayKey();
  const def = presetRange(defaultPreset, today);
  const [fromRaw, setFrom] = useUrlParam('bas', def.from);
  const [toRaw, setTo] = useUrlParam('bit', def.to);
  const [, setParams] = useSearchParams();
  const range = { from: DAY.test(fromRaw) ? fromRaw : def.from, to: DAY.test(toRaw) ? toRaw : def.to };
  const setRange = useCallback(
    (r: { from: string; to: string }) => {
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.set('bas', r.from);
          next.set('bit', r.to);
          next.delete('sayfa');
          return next;
        },
        { replace: true },
      );
    },
    [setParams],
  );
  const error = range.from > range.to ? translate('Başlangıç günü bitişten sonra olamaz.') : null;
  return { range, setRange, setFrom, setTo, error, today };
}

export function DayField(props: { label: string; value: string; onChange(v: string): void; max?: string; min?: string; required?: boolean; fullWidth?: boolean; disabled?: boolean }) {
  return (
    <TextField
      size="small"
      type="date"
      label={props.label}
      value={props.value}
      onChange={(e) => props.onChange(e.target.value)}
      required={props.required}
      fullWidth={props.fullWidth}
      disabled={props.disabled}
      slotProps={{ inputLabel: { shrink: true }, htmlInput: { max: props.max, min: props.min } }}
    />
  );
}

/** Başlangıç ve bitiş günü ile hazır aralıklar. */
export function RangeFields({ range, onRange, today, presets = RANGE_PRESETS }: { range: { from: string; to: string }; onRange(r: { from: string; to: string }): void; today: RangeDay; presets?: typeof RANGE_PRESETS }) {
  return (
    <>
      <DayField label={translate('Başlangıç')} value={range.from} onChange={(from) => from && onRange({ ...range, from })} />
      <DayField label={translate('Bitiş')} value={range.to} onChange={(to) => to && onRange({ ...range, to })} />
      <Stack direction="row" spacing={0.5} useFlexGap flexWrap="wrap" alignItems="center" role="group" aria-label={translate('Hazır tarih aralıkları')}>
        {presets.map((p) => {
          const r = presetRange(p.key, today);
          const active = r.from === range.from && r.to === range.to;
          return <Chip key={p.key} size="small" label={translate(p.label)} variant={active ? 'filled' : 'outlined'} color={active ? 'primary' : 'default'} onClick={() => onRange(r)} />;
        })}
      </Stack>
    </>
  );
}

export function Filters({ children }: { children: ReactNode }) {
  return (
    <FilterRow direction="row" spacing={1.5} useFlexGap flexWrap="wrap" alignItems="center" sx={{ mb: 2 }} role="group" aria-label={translate('Süzgeçler')}>
      {children}
    </FilterRow>
  );
}

export function SearchField({ value, onChange, placeholder }: { value: string; onChange(v: string): void; placeholder: string }) {
  return <TextField {...KEEP_VISIBLE} size="small" label={translate('Ara')} placeholder={placeholder} value={value} onChange={(e) => onChange(e.target.value)} slotProps={{ htmlInput: { maxLength: 80 } }} sx={{ minWidth: 200 }} />;
}

// ---------------------------------------------------------------------------
// Sayılar
// ---------------------------------------------------------------------------

// Tutar görünmüyorsa gerçek bir sıfır tutarıyla karıştırma.
export function stockAmount(value: number | null | undefined) {
  return value == null ? '–' : fmtMoney(value);
}

// Satır fiyatlarından biri bile bilinmiyorsa ara toplamı tam tutar gibi gösterme.
export function amountTotal(rows: readonly (number | null | undefined)[]) {
  let total = 0;
  for (const value of rows) {
    if (value == null) return null;
    total += value;
  }
  return total;
}

export function Money({ v }: { v: number | null | undefined }) {
  return <>{stockAmount(v)}</>;
}

export const numCell = { fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' } as const;

/** Miktar kutusu: "12,5" yazılır; sayıya `parseQty` çevirir. Birim kısaltması sağda görünür. */
export function QtyField(props: Omit<TextFieldProps, 'onChange' | 'value'> & { value: string; onChange(v: string): void; unit?: string }) {
  const { value, onChange, unit, slotProps, ...rest } = props;
  const unclear = ambiguousQuantityHint(value);
  return (
    <TextField
      size="small"
      {...rest}
      {...(unclear ? { error: true, helperText: unclear } : {})}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      slotProps={{
        ...slotProps,
        htmlInput: { inputMode: 'decimal', ...(slotProps?.htmlInput as object | undefined) },
        input: { endAdornment: unit ? <InputAdornment position="end">{unit}</InputAdornment> : undefined, ...(slotProps?.input as object | undefined) },
      }}
    />
  );
}

export function MoneyField(props: Omit<TextFieldProps, 'onChange' | 'value'> & { value: string; onChange(v: string): void }) {
  const { value, onChange, slotProps, ...rest } = props;
  return (
    <TextField
      size="small"
      {...rest}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      slotProps={{
        ...slotProps,
        htmlInput: { inputMode: 'decimal', ...(slotProps?.htmlInput as object | undefined) },
        input: { startAdornment: <InputAdornment position="start">₺</InputAdornment>, ...(slotProps?.input as object | undefined) },
      }}
    />
  );
}

/** "12,50" → 1250 kuruş; boş ya da geçersizse null. */
export function kurusOf(text: string): number | null {
  const kurus = readKurus(text);
  return kurus === null || kurus < 0 ? null : kurus;
}

export const tlInput = (kurus: number | null | undefined) => (kurus === null || kurus === undefined ? '' : (kurus / 100).toFixed(2).replace('.', ','));

/** Ürünün ailesindeki birimler; ürünün gösterim birimi (yoksa stok birimi) başta gelir. */
export function unitsOfFamily(units: UnitRef[], family: string, first?: string | null): UnitRef[] {
  const list = units.filter((u) => u.family === family).sort((a, b) => a.ratio - b.ratio);
  const head = list.find((u) => u.id === first);
  return head ? [head, ...list.filter((u) => u !== head)] : list;
}

// ---------------------------------------------------------------------------
// Sıralama
// ---------------------------------------------------------------------------

export interface SortState<K extends string> {
  key: K;
  dir: 'asc' | 'desc';
}

/** Sıralama adreste (?sirala=ad:artan) tutulur. */
export function useSort<K extends string>(keys: readonly K[], initial: SortState<K>): [SortState<K>, (key: K) => void] {
  const [raw, setRaw] = useUrlParam('sirala');
  const [k, d] = raw.split(':');
  const sort: SortState<K> = (keys as readonly string[]).includes(k) ? { key: k as K, dir: d === 'azalan' ? 'desc' : 'asc' } : initial;
  const toggle = (key: K) => {
    const dir = sort.key === key && sort.dir === 'asc' ? 'desc' : 'asc';
    setRaw(key === initial.key && dir === initial.dir ? '' : `${key}:${dir === 'desc' ? 'azalan' : 'artan'}`);
  };
  return [sort, toggle];
}

export function sortRows<T, K extends string>(rows: T[], sort: SortState<K>, value: (row: T, key: K) => string | number | null): T[] {
  const sign = sort.dir === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    const x = value(a, sort.key);
    const y = value(b, sort.key);
    if (x === null && y === null) return 0;
    if (x === null) return 1;
    if (y === null) return -1;
    return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), 'tr')) * sign;
  });
}

export function SortCell<K extends string>(props: { id: K; sort: SortState<K>; onSort(key: K): void; align?: 'right' | 'left'; children: ReactNode; sx?: object }) {
  const active = props.sort.key === props.id;
  return (
    <TableCell align={props.align} sortDirection={active ? props.sort.dir : false} sx={props.sx}>
      <TableSortLabel active={active} direction={active ? props.sort.dir : 'asc'} onClick={() => props.onSort(props.id)}>
        {props.children}
      </TableSortLabel>
    </TableCell>
  );
}

// ---------------------------------------------------------------------------
// Dışa aktarma
// ---------------------------------------------------------------------------

/** CSV ve Excel indirme. `path` sorgu metniyle birlikte `/export` adresidir. */
export function ExportButtons({ path, name, disabled, excelOnly }: { path: string; name: string; disabled?: boolean; /** Birkaç tablolu dosya CSV'ye sığmaz. */ excelOnly?: boolean }) {
  const { api } = useSession();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const run = async (format: 'csv' | 'xlsx') => {
    setBusy(true);
    setError(null);
    try {
      const sep = path.includes('?') ? '&' : '?';
      const file = await api.download(`${path}${sep}format=${format}`, `${name}.${format}`);
      saveBlob(file.blob, file.filename);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Box>
      <Stack direction="row" spacing={1}>
        {!excelOnly && <Button size="small" variant="outlined" startIcon={<DownloadIcon />} disabled={busy || disabled} onClick={() => void run('csv')}>
          {translate('CSV')}
        </Button>}
        <Button size="small" variant="outlined" startIcon={<DownloadIcon />} disabled={busy || disabled} onClick={() => void run('xlsx')}>
          {translate('Excel')}
        </Button>
      </Stack>
      {!!error && (
        <Box sx={{ mt: 1 }}>
          <ErrorAlert error={error} />
        </Box>
      )}
    </Box>
  );
}

/** Sayfalama: önceki ve sonraki; sayfa adreste (?sayfa=) tutulur. */
export function Pager({ page, pageSize, count, onPage }: { page: number; pageSize: number; count: number; onPage(p: number): void }) {
  const pages = Math.max(1, Math.ceil(count / pageSize));
  if (pages <= 1) return null;
  return (
    <Stack direction="row" spacing={1.5} alignItems="center" justifyContent="flex-end" sx={{ mt: 1.5 }}>
      <Typography variant="body2" color="text.secondary">
        {translate('Sayfa {sayfa} / {toplam}', { sayfa: page, toplam: pages })}
      </Typography>
      <Button size="small" disabled={page <= 1} onClick={() => onPage(page - 1)}>
        {translate('Önceki')}
      </Button>
      <Button size="small" disabled={page >= pages} onClick={() => onPage(page + 1)}>
        {translate('Sonraki')}
      </Button>
    </Stack>
  );
}

export function usePage(): [number, (p: number) => void] {
  const [raw, setRaw] = useUrlParam('sayfa');
  const n = Number(raw);
  return [Number.isInteger(n) && n > 0 ? n : 1, (p) => setRaw(p <= 1 ? '' : String(p))];
}

// ---------------------------------------------------------------------------
// Barkod: kamera ile okutma
// ---------------------------------------------------------------------------

type Detector = { detect(source: CanvasImageSource): Promise<{ rawValue: string }[]> };
type DetectorCtor = new (o: { formats: string[] }) => Detector;
const BARCODE_FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'itf', 'qr_code'];

/** Tarayıcının kendi barkod okuyucusu (BarcodeDetector) ve kamera erişimi varsa kamera ile okutma sunulur. */
export function cameraScanSupported(): boolean {
  return typeof (globalThis as { BarcodeDetector?: DetectorCtor }).BarcodeDetector === 'function' && !!globalThis.navigator?.mediaDevices?.getUserMedia;
}

export function ScanDialog({ onText, onClose }: { onText(text: string): void; onClose(): void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    async function start() {
      const BD = (globalThis as { BarcodeDetector?: DetectorCtor }).BarcodeDetector;
      if (!BD) return setError(translate('Bu tarayıcı kamerayla barkod okuyamıyor. Barkodu yazın ya da barkod okuyucu kullanın.'));
      let detector: Detector;
      try {
        detector = new BD({ formats: BARCODE_FORMATS });
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
      } catch {
        if (stopped) return;
        return setError(translate('Kamera açılamadı. Tarayıcı ayarlarından kamera iznini açın ya da barkodu yazın.'));
      }
      if (stopped || !videoRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      videoRef.current.srcObject = stream;
      await videoRef.current.play().catch(() => undefined);
      const tick = async () => {
        if (stopped || !videoRef.current) return;
        try {
          const found = await detector.detect(videoRef.current);
          if (stopped) return;
          const text = found[0]?.rawValue?.trim();
          if (text) {
            stopped = true;
            onText(text);
            return;
          }
        } catch {
          /* bir kare okunamadı: devam */
        }
        if (!stopped) timer = setTimeout(() => void tick(), 250);
      };
      void tick();
    }
    void start();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      stream?.getTracks().forEach((t) => t.stop());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{translate('Barkodu kameraya gösterin')}</DialogTitle>
      <DialogContent>
        {error ? (
          <Alert severity="warning">{error}</Alert>
        ) : (
          <Box sx={{ width: '100%', aspectRatio: '4 / 3', bgcolor: 'black', borderRadius: 2, overflow: 'hidden' }}>
            <video ref={videoRef} muted playsInline aria-label={translate('Kamera görüntüsü')} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
          </Box>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{translate('Kapat')}</Button>
      </DialogActions>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Ürün seçici
// ---------------------------------------------------------------------------

/**
 * Ürün seçici: ad, stok kodu, marka ya da barkodla arar. Barkod okuyucu
 * klavye gibi yazıp Enter gönderir; yazılan metin bir barkod ya da stok
 * koduyla birebir eşleşiyorsa Enter o ürünü seçer. Tarayıcı destekliyorsa
 * kamera ile de okutulur.
 */
export function ProductPicker(props: {
  products: LookupProduct[];
  value: string;
  onChange(product: LookupProduct | null): void;
  label?: string;
  required?: boolean;
  autoFocus?: boolean;
  disabled?: boolean;
  allLabel?: string;
  sx?: object;
  fullWidth?: boolean;
}) {
  const [input, setInput] = useState('');
  const [scan, setScan] = useState(false);
  const [notFound, setNotFound] = useState<string | null>(null);
  const selected = props.products.find((p) => p.id === props.value) ?? null;
  const camera = cameraScanSupported();

  const pickCode = (text: string): boolean => {
    const hit = findByCode(props.products, text);
    if (!hit) return false;
    props.onChange(hit);
    setInput('');
    setNotFound(null);
    return true;
  };

  return (
    <>
      <Autocomplete
        size="small"
        fullWidth={props.fullWidth}
        sx={props.sx}
        options={props.products}
        value={selected}
        disabled={props.disabled}
        inputValue={input}
        onInputChange={(_, v, reason) => {
          if (reason === 'reset' && !selected) return;
          setInput(v);
          setNotFound(null);
        }}
        onChange={(_, p) => props.onChange(p)}
        getOptionLabel={(p) => p.name}
        isOptionEqualToValue={(a, b) => a.id === b.id}
        filterOptions={(options, state) => options.filter((p) => matchProduct(p, state.inputValue)).slice(0, 50)}
        noOptionsText={translate('Eşleşen ürün yok')}
        autoHighlight
        renderOption={(optionProps, p) => (
          <li {...optionProps} key={p.id}>
            <Box>
              <Typography variant="body2">{p.name}</Typography>
              <Typography variant="caption" color="text.secondary">
                {p.code} · {p.categoryName}
                {p.brand ? ` · ${p.brand}` : ''}
              </Typography>
            </Box>
          </li>
        )}
        renderInput={(params) => (
          <TextField
            {...params}
            label={props.label ?? translate('Ürün')}
            placeholder={props.allLabel ?? translate('Ad, stok kodu ya da barkod')}
            required={props.required}
            autoFocus={props.autoFocus}
            error={!!notFound}
            helperText={notFound ?? undefined}
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return;
              const text = (e.target as HTMLInputElement).value;
              if (!text.trim() || (selected && text === selected.name)) return;
              // Barkod okuyucu: birebir eşleşme, açılır listedeki vurgulu seçenekten önce gelir.
              if (pickCode(text)) {
                e.preventDefault();
                (e as unknown as { defaultMuiPrevented?: boolean }).defaultMuiPrevented = true;
              } else if (/^\d{6,}$/.test(text.trim())) {
                e.preventDefault();
                (e as unknown as { defaultMuiPrevented?: boolean }).defaultMuiPrevented = true;
                setNotFound(translate('"{trim}" barkodlu ürün bulunamadı.', { trim: text.trim() }));
              }
            }}
            slotProps={{
              input: {
                ...params.InputProps,
                endAdornment: (
                  <>
                    {camera && !props.disabled && (
                      <Tooltip title={translate('Barkodu kamerayla okut')}>
                        <IconButton size="small" aria-label={translate('Barkodu kamerayla okut')} onClick={() => setScan(true)}>
                          <CameraAltOutlinedIcon fontSize="small" />
                        </IconButton>
                      </Tooltip>
                    )}
                    {params.InputProps.endAdornment}
                  </>
                ),
              },
            }}
          />
        )}
      />
      {scan && (
        <ScanDialog
          onClose={() => setScan(false)}
          onText={(text) => {
            setScan(false);
            if (!pickCode(text)) setNotFound(translate('"{text}" barkodlu ürün bulunamadı.', { text }));
          }}
        />
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// Gerekçeli onay
// ---------------------------------------------------------------------------

/** İptal gibi geri alınması zor işlemler için gerekçe isteyen onay penceresi. */
export function ReasonDialog(props: { title: string; text: string; confirmLabel: string; minLength?: number; busy?: boolean; error?: unknown; onConfirm(reason: string): void; onClose(): void }) {
  const [reason, setReason] = useState('');
  const min = props.minLength ?? 3;
  return (
    <Dialog open onClose={props.busy ? undefined : props.onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{props.title}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 0.5 }}>
          <Typography variant="body2" color="text.secondary">
            {props.text}
          </Typography>
          <TextField size="small" label={translate('Gerekçe')} value={reason} onChange={(e) => setReason(e.target.value)} required fullWidth multiline minRows={2} autoFocus slotProps={{ htmlInput: { maxLength: 300 } }} />
          <ErrorAlert error={props.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={props.onClose} disabled={props.busy}>{translate('Vazgeç')}</Button>
        <Button variant="contained" color="error" disabled={props.busy || reason.trim().length < min} onClick={() => props.onConfirm(reason.trim())}>
          {props.confirmLabel}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// İçe aktarma
// ---------------------------------------------------------------------------

/**
 * Excel ya da CSV içe aktarma: dosya okunur, sunucuda önce yalnızca denenir
 * (hiçbir şey yazılmaz), satır satır sonuç gösterilir; hatasız satırlar
 * onaydan sonra işlenir. Rapor CSV olarak indirilebilir.
 */
export function ImportDialog(props: {
  title: string;
  intro: string;
  columns: { key: string; header: string }[];
  /** Zorunlu sütun anahtarları: dosyada yoksa deneme yapılmaz. */
  required: string[];
  endpoint: string;
  body: Record<string, unknown>;
  templatePath: string;
  templateName: string;
  onClose(): void;
  /** Önbellek tazeleme (varsayılan: stok). Cari içe aktarma kendi anahtarını verir. */
  invalidate?: string[];
  /** Sonuç tablosundaki "Stok kodu" sütununun başlığı. */
  codeLabel?: string;
}) {
  const theme = useTheme();
  const narrow = useMediaQuery(theme.breakpoints.down('sm'));
  const { api } = useSession();
  const [fileName, setFileName] = useState('');
  // k-cihaz: sütun eşleme seçicisi (components/ColumnMapper).
  const [table, setTable] = useState<MapCell[][] | null>(null);
  const [mapping, setMapping] = useState<ColumnMapping>({});
  const [remembered, setRemembered] = useState(false);
  const fields = useMemo<MapField[]>(() => props.columns.map((c) => ({ key: c.key, label: translate(c.header), required: props.required.includes(c.key) })), [props.columns, props.required]);
  const mapBlocked = !table || missingRequired(fields, mapping).length > 0 || duplicateColumns(fields, mapping).length > 0;
  const rows = useMemo(() => (table && !mapBlocked ? mappedRows(table, mapping).map((r) => r.values) : null), [table, mapping, mapBlocked]);
  const rowsProblem = rows && rows.length === 0 ? translate('Dosyada dolu satır yok.') : rows && rows.length > 2000 ? translate('Bir dosyada en çok 2.000 satır içe aktarılabilir. Dosyayı bölün.') : null;
  const guess = (head: MapCell[]) => {
    const { index } = guessImportColumns(head, props.columns);
    return Object.fromEntries(index) as ColumnMapping;
  };
  const [fileError, setFileError] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const [preview, setPreview] = useState<ImportResult | null>(null);
  const [done, setDone] = useState<ImportResult | null>(null);
  const [onlyErrors, setOnlyErrors] = useState(false);
  const [templateError, setTemplateError] = useState<unknown>(null);
  const run = useAccountMutation((a, dryRun: boolean) => a.post<ImportResult>(props.endpoint, { ...props.body, dryRun, rows }), props.invalidate ?? STOCK_INVALIDATE);

  const pick = async (file: File | undefined) => {
    if (!file) return;
    setFileName(file.name);
    setFileError(null);
    setWarning(null);
    setPreview(null);
    setDone(null);
    setTable(null);
    run.reset();
    try {
      const table = await readSheetFile(file);
      if (table.length < 2) return setFileError(translate('Dosyada dolu satır yok.'));
      const head = table[0] ?? [];
      const saved = rememberedMapping(props.endpoint, head, fields);
      setRemembered(!!saved);
      setMapping(saved ?? guess(head));
      const { unknown } = guessImportColumns(head, props.columns);
      if (unknown.length && !saved) setWarning(translate('Adından tanınmayan sütunlar: {liste}. Gerekirse aşağıdaki eşlemeden bir alana bağlayın.', { liste: unknown.join(', ') }));
      setTable(table);
    } catch (e) {
      setFileError(e instanceof Error && e.message ? e.message : translate('Dosya okunamadı. Excel (.xlsx) ya da CSV dosyası seçin.'));
    }
  };

  const template = async () => {
    setTemplateError(null);
    try {
      const file = await api.download(props.templatePath, props.templateName);
      saveBlob(file.blob, file.filename);
    } catch (e) {
      setTemplateError(e);
    }
  };

  const result = done ?? preview;
  const shown = result ? (onlyErrors ? result.rows.filter((r) => r.action === 'ERROR') : result.rows) : [];
  const applicable = preview ? preview.summary.create + (preview.summary.update ?? 0) : 0;

  return (
    <Dialog open onClose={run.isPending ? undefined : props.onClose} maxWidth="md" fullWidth>
      <DialogTitle>{props.title}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 0.5 }}>
          <Typography variant="body2" color="text.secondary">
            {props.intro}
          </Typography>
          <Stack direction="row" spacing={1.5} alignItems="center" useFlexGap flexWrap="wrap">
            <Button component="label" variant="outlined" size="small">
              {translate('Dosya seç')}
              <input
                type="file"
                hidden
                accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                aria-label={translate('İçe aktarılacak dosya')}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  void pick(file);
                }}
              />
            </Button>
            <Button size="small" sx={{ minHeight: 44 }} startIcon={<DownloadIcon />} onClick={() => void template()}>
              {translate('Şablonu indir')}
            </Button>
            <Typography variant="body2" color="text.secondary" noWrap>
              {fileName ? `${fileName}${rows ? translate(' · {n} satır', { n: rows.length }) : ''}` : translate('Excel (.xlsx) ya da CSV')}
            </Typography>
          </Stack>
          {fileError && <Alert severity="error">{fileError}</Alert>}
          {warning && <Alert severity="info">{warning}</Alert>}
          {table && !result && (
            <ColumnMapper
              headers={table[0] ?? []}
              sample={sampleRow(table)}
              fields={fields}
              mapping={mapping}
              remembered={remembered}
              onChange={(m) => {
                setRemembered(false);
                setMapping(m);
              }}
              onReset={() => {
                setRemembered(false);
                setMapping(guess(table[0] ?? []));
              }}
            />
          )}
          {rowsProblem && <Alert severity="error">{rowsProblem}</Alert>}
          <ErrorAlert error={run.error ?? templateError} />

          {result && (
            <>
              <Alert severity={done ? 'success' : result.summary.error > 0 ? 'warning' : 'info'}>
                {done
                  ? translate('İçe aktarma tamamlandı: {n} satır eklendi{guncellenen}{atlanan}{hatali}.', { n: done.summary.create, guncellenen: done.summary.update ? translate(', {n} satır güncellendi', { n: done.summary.update }) : '', atlanan: done.summary.skip ? translate(', {n} satır atlandı', { n: done.summary.skip }) : '', hatali: done.summary.error ? translate(', {n} hatalı satır işlenmedi', { n: done.summary.error }) : '' })
                  : translate('Ön izleme (henüz hiçbir şey kaydedilmedi): {toplam} satırdan {eklenecek} eklenecek{guncellenecek}{atlanacak}, {hatali} hatalı.', { toplam: result.summary.total, eklenecek: result.summary.create, guncellenecek: result.summary.update !== undefined ? translate(', {n} güncellenecek', { n: result.summary.update }) : '', atlanacak: result.summary.skip !== undefined ? translate(', {n} atlanacak', { n: result.summary.skip }) : '', hatali: result.summary.error })}
                {!done && result.summary.newCategories?.length ? translate(' Yeni kategoriler: {liste}.', { liste: result.summary.newCategories.join(', ') }) : ''}
              </Alert>
              <Stack direction="row" spacing={1} alignItems="center" justifyContent="space-between">
                <Chip
                  size="small"
                  label={translate('Yalnızca hatalı satırlar ({error})', { error: result.summary.error })}
                  variant={onlyErrors ? 'filled' : 'outlined'}
                  color={onlyErrors ? 'primary' : 'default'}
                  onClick={() => setOnlyErrors((v) => !v)}
                  disabled={result.summary.error === 0}
                />
                <Button size="small" sx={{ minHeight: 44 }} startIcon={<DownloadIcon />} onClick={() => saveBlob(new Blob(['﻿', importReportCsv(result.rows)], { type: 'text/csv;charset=utf-8' }), 'ice-aktarma-raporu.csv')}>
                  {translate('Raporu indir')}
                </Button>
              </Stack>
              {narrow ? (
                <Stack component="ul" aria-label={translate('İçe aktarma ön izlemesi')} divider={<Divider component="li" aria-hidden />} sx={{ m: 0, p: 0, listStyle: 'none', border: 1, borderColor: 'divider', borderRadius: 1 }}>
                  {shown.slice(0, 300).map((r) => (
                    <Box component="li" key={r.row} sx={{ px: 1.5, py: 1 }}>
                      <Stack direction="row" spacing={1} justifyContent="space-between">
                        <Typography variant="body2" sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>
                          {r.name || r.code || '–'}
                        </Typography>
                        <Typography variant="body2" sx={{ flexShrink: 0, color: r.action === 'ERROR' ? 'error.main' : 'text.secondary' }}>
                          {translate(IMPORT_ACTION_LABEL[r.action])}
                        </Typography>
                      </Stack>
                      <Typography variant="caption" color="text.secondary" component="div">
                        {translate('Satır')} {r.row}
                        {r.name && r.code ? ` · ${r.code}` : ''}
                      </Typography>
                      {r.messages.length > 0 && <Typography variant="body2">{r.messages.join(' ')}</Typography>}
                    </Box>
                  ))}
                </Stack>
              ) : (
                <TableContainer sx={{ maxHeight: 320, border: 1, borderColor: 'divider', borderRadius: 1 }}>
                  <Table size="small" stickyHeader aria-label={translate('İçe aktarma ön izlemesi')}>
                    <TableHead>
                      <TableRow>
                        <TableCell>{translate('Satır')}</TableCell>
                        <TableCell>{props.codeLabel ?? translate('Stok kodu')}</TableCell>
                        <TableCell>{translate('Ürün')}</TableCell>
                        <TableCell>{translate('Sonuç')}</TableCell>
                        <TableCell>{translate('Açıklama')}</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {shown.slice(0, 300).map((r) => (
                        <TableRow key={r.row}>
                          <TableCell>{r.row}</TableCell>
                          <TableCell>{r.code || '–'}</TableCell>
                          <TableCell>{r.name || '–'}</TableCell>
                          <TableCell sx={{ color: r.action === 'ERROR' ? 'error.main' : undefined, whiteSpace: 'nowrap' }}>{translate(IMPORT_ACTION_LABEL[r.action])}</TableCell>
                          <TableCell>{r.messages.join(' ')}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </TableContainer>
              )}
              {shown.length > 300 && (
                <Typography variant="caption" color="text.secondary">
                  {translate('İlk 300 satır gösteriliyor; tamamı raporda.')}
                </Typography>
              )}
            </>
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={props.onClose} disabled={run.isPending}>{done ? translate('Kapat') : translate('Vazgeç')}</Button>
        {!done && !preview && (
          <Button
            variant="contained"
            disabled={!rows || !!rowsProblem || run.isPending}
            onClick={() => {
              if (table) rememberMapping(props.endpoint, table[0] ?? [], mapping);
              run.mutate(true, { onSuccess: (r) => setPreview(r) });
            }}
          >
            {translate('Ön izle')}
          </Button>
        )}
        {!done && preview && (
          <Button variant="contained" disabled={run.isPending || applicable === 0} onClick={() => run.mutate(false, { onSuccess: (r) => setDone(r) })}>
            {preview.summary.error > 0 ? translate('Hatasız {applicable} satırı içe aktar', { applicable }) : translate('{applicable} satırı içe aktar', { applicable })}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}

/** "YYYY-MM-DD" gününe gün ekler. */
export { shiftDay as shiftDayKey } from '../../../lib/stock';
