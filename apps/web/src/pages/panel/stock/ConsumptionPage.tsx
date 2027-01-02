/**
 * Tüketim raporu (50. aşama). Seçilen aralıkta her ürünün açılış stoğu,
 * hareket türüne göre giriş ve çıkışları, kapanışı ve tüketim tutarı.
 * İkinci sekme kullanımı dönem dönem gösterir: reçeteden düşen (satış),
 * zayi ve sayım farkı; sayım farkının reçeteye oranı sapmadır.
 */
import {
  Alert,
  Button,
  Card,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Grid,
  MenuItem,
  Stack,
  Tab,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  Tabs,
  TextField,
  Typography,
} from '@mui/material';
import { StackedTable } from '../../../components/table/StackedTable';
import { useMemo, useState } from 'react';
import { Link as RouterLink, useNavigate } from 'react-router-dom';

import { EmptyState, ErrorAlert, Loading, PageHeader, useSteadyClose } from '../../../components/common';
import { StatTile } from '../../../components/ui';
import { BarChart } from '../../../components/charts/BarChart';
import { parseDay, rangeText } from '../../../lib/dateRange';
import { addDays, dayKey, fmtDate, fmtMoney, fmtMoneyCompact, fmtPct } from '../../../lib/format';
import { fmtQty, stockQs, useCategories } from '../../../lib/stock';
import { useAccountMutation } from '../../../lib/queries';
import { useAccess } from '../../../lib/session';
import { can } from '../../../lib/permissions';
import { countPath, type SaleSettings, STOCK2_INVALIDATE, STOCK2_PATHS, useConsumption, useConsumptionBreakdown, type UsagePeriod, usagePeriodStarts, type UsageReport, useSaleSettings, useUsage } from '../../../lib/stock2';
import { UsageWhyDialog } from './UsageWhyDialog';
import { BranchSelect, ExportButtons, Filters, Money, numCell, RangeFields, SearchField, SortCell, sortRows, useSort, useStockScope, useUrlParam, useUrlRange, WarehouseSelect, scopeDay } from './common';
import { dateFormat, t as translate, tx, signMark } from '../../../i18n';

const PERIOD_LABEL: Record<UsagePeriod, string> = { day: tx('Günlük'), week: tx('Haftalık'), month: tx('Aylık'), year: tx('Yıllık') };
const MEASURE_LABEL = { actual: tx('Gerçek kullanım'), recipe: tx('Reçeteden'), waste: tx('Zayi'), count: tx('Sayım farkı') };
type Measure = keyof typeof MEASURE_LABEL;
const SORT_KEYS = ['product', 'consumption', 'value', 'purchase'] as const;

function ConsumptionTable({ filter }: { filter: Record<string, string | undefined> }) {
  const report = useConsumption(filter);
  const [sort, onSort] = useSort(SORT_KEYS, { key: 'value', dir: 'desc' });
  // Süzgeç değişince önceki yanıt yeni seçimin altında durmaz.
  const loading = report.isPending || report.isPlaceholderData;
  const d = loading ? undefined : report.data;
  const rows = useMemo(
    () =>
      d
        ? sortRows(d.items, sort, (r, k) => (k === 'product' ? r.productName : k === 'consumption' ? r.consumption : k === 'value' ? r.consumptionValue : r.purchaseValue))
        : [],
    [d, sort],
  );
  if (loading) return <Loading />;
  if (!d) return <ErrorAlert error={report.error} />;
  return (
    <>
      <Grid container spacing={2} sx={{ mb: 2 }}>
        <Grid size={{ xs: 12, sm: 4 }}>
          <StatTile label={translate('Tüketim tutarı')} value={fmtMoney(d.total.consumptionValue)} note={translate('{products} ürün', { products: d.total.products })} />
        </Grid>
        <Grid size={{ xs: 6, sm: 4 }}>
          <StatTile label={translate('Alış tutarı')} value={fmtMoney(d.total.purchaseValue)} />
        </Grid>
        <Grid size={{ xs: 6, sm: 4 }}>
          <StatTile label={translate('Kapanış stok değeri')} value={fmtMoney(d.total.closingValue)} />
        </Grid>
      </Grid>
      <Stack direction="row" justifyContent="flex-end" sx={{ mb: 1 }}>
        <ExportButtons path={`/stock/consumption/export${stockQs(filter)}`} name={`tuketim-${d.from}_${d.to}`} disabled={d.items.length === 0} />
      </Stack>
      {d.items.length === 0 ? (
        <EmptyState title={translate('Bu aralıkta stok hareketi yok')} text={translate('Tarih aralığını genişletin ya da süzgeçleri değiştirin.')} />
      ) : (
        <StackedTable component={Card}>
          <Table size="small" aria-label={translate('Tüketim')}>
            <TableHead>
              <TableRow>
                <SortCell id="product" sort={sort} onSort={onSort}>
                  {translate('Ürün')}
                </SortCell>
                <TableCell align="right">{translate('Açılış|stok')}</TableCell>
                {d.types.map((t) => (
                  <TableCell key={t.key} align="right">
                    {t.label}
                  </TableCell>
                ))}
                <TableCell align="right">{translate('Kapanış|stok')}</TableCell>
                <SortCell id="consumption" sort={sort} onSort={onSort} align="right">
                  {translate('Tüketim')}
                </SortCell>
                <SortCell id="value" sort={sort} onSort={onSort} align="right">
                  {translate('Tüketim tutarı')}
                </SortCell>
                <SortCell id="purchase" sort={sort} onSort={onSort} align="right">
                  {translate('Alış tutarı')}
                </SortCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.productId}>
                  <TableCell>
                    {r.productName}
                    <Typography variant="caption" color="text.secondary" display="block">
                      {r.categoryName} · {r.unit}
                    </Typography>
                  </TableCell>
                  <TableCell align="right" sx={numCell}>
                    {fmtQty(r.opening)}
                  </TableCell>
                  {d.types.map((t) => {
                    const c = r.byType[t.key];
                    const v = c ? c.in - c.out : 0;
                    return (
                      <TableCell key={t.key} align="right" sx={numCell}>
                        {v ? `${v > 0 ? signMark('+') : ''}${fmtQty(v)}` : '–'}
                      </TableCell>
                    );
                  })}
                  <TableCell align="right" sx={numCell}>
                    {fmtQty(r.closing)}
                  </TableCell>
                  <TableCell align="right" sx={numCell}>
                    {fmtQty(r.consumption)}
                  </TableCell>
                  <TableCell align="right" sx={numCell}>
                    {r.unpriced ? '–' : <Money v={r.consumptionValue} />}
                  </TableCell>
                  <TableCell align="right" sx={numCell}>
                    <Money v={r.purchaseValue} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </StackedTable>
      )}
    </>
  );
}

function Breakdown({ id, filter, close }: { id: string; filter: Record<string, string | undefined>; close(): void }) {
  const { from, to, branchId, warehouseId } = filter;
  const query = useConsumptionBreakdown(id, { from, to, branchId, warehouseId });
  const data = query.data;
  const steady = useSteadyClose(true, close);
  return (
    <Dialog open onClose={steady} fullWidth maxWidth="md" aria-labelledby="usage-title">
      <DialogTitle id="usage-title">{translate('Reçetelerde kullanım')} · {data?.product.name}</DialogTitle>
      <DialogContent>
        {query.isPending && <Loading />}
        <ErrorAlert error={query.error} />
        {data && !query.isError && <>
          <Typography>{fmtDate(from!)} – {fmtDate(to!)}</Typography>
          <StackedTable>
            <Table size="small" aria-label={translate('Reçetelerde kullanım')}>
              <TableHead><TableRow>
                {['Ürün', 'Satılan', 'Fiş sayısı', 'Tüketim', 'Pay', ...(data.seesCost ? ['Maliyet'] : [])].map((key, i) =>
                  <TableCell key={key} align={i ? 'right' : 'left'}>{translate(key)}</TableCell>)}
              </TableRow></TableHead>
              <TableBody>
                {[...data.items, ...(data.unmatched.quantity !== 0 ? [{ ...data.unmatched, name: translate('Eşleşmedi'), via: null, productKey: '', soldQuantity: null }] : [])].map(row => (
                  <TableRow key={row.via ? row.via + row.productKey : 'unmatched'}>
                    <TableCell>{row.name}{row.via === 'OPTION' && ' · ' + translate('Seçenek')}</TableCell>
                    <TableCell align="right">{row.soldQuantity != null ? fmtQty(row.soldQuantity) : '–'}</TableCell>
                    <TableCell align="right">{row.receipts}</TableCell>
                    <TableCell align="right">{fmtQty(row.quantity)} {data.product.unit}</TableCell>
                    <TableCell align="right">{row.share == null ? '–' : '≈ %' + fmtQty(row.share)}</TableCell>
                    {data.seesCost && <TableCell align="right"><Money v={row.value} /></TableCell>}
                  </TableRow>
                ))}
                <TableRow data-satir="toplam">
                  <TableCell colSpan={3}>{translate('Toplam')}</TableCell>
                  <TableCell align="right">{fmtQty(data.total.quantity)} {data.product.unit}</TableCell>
                  <TableCell />
                  {data.seesCost && <TableCell align="right"><Money v={data.total.value} /></TableCell>}
                </TableRow>
              </TableBody>
            </Table>
          </StackedTable>
          {data.withoutRecipe.count > 0 && <Stack spacing={1} mt={2} alignItems="flex-start">
            <Typography variant="subtitle2">{translate('Reçetesiz satılan ürünler')} ({data.withoutRecipe.count})</Typography>
            {data.withoutRecipe.items.map(item => (
              <Button key={item.productKey} component={RouterLink} to={STOCK2_PATHS.recipes + '?ara=' + encodeURIComponent(item.name)}>
                {item.name} · {fmtQty(item.quantity)} · {translate('Reçete')}
              </Button>
            ))}
          </Stack>}
        </>}
      </DialogContent>
      <DialogActions><Button onClick={close}>{translate('Kapat')}</Button></DialogActions>
    </Dialog>
  );
}

/** Dönem dönem kullanım tutarı; hareketsiz dönem boş, sayım fazlası sıfırın altında durur. */
function UsageChart({ data, measure }: { data: UsageReport; measure: Measure }) {
  const key = `${measure}Value` as const;
  const values = new Map(data.periods.map((p) => [p.period, p[key]]));
  if (!data.periods.some((p) => p[key] !== 0)) return null;
  const starts = usagePeriodStarts(data.from, data.to, data.period);
  const text = (day: string) => {
    if (data.period === 'year') return day.slice(0, 4);
    if (data.period === 'month') return dateFormat({ month: 'long', year: 'numeric' }).format(parseDay(day));
    return data.period === 'week' ? rangeText({ from: day, to: dayKey(addDays(parseDay(day), 6)) }) : fmtDate(day);
  };
  const short = (day: string) => (data.period === 'year' ? day.slice(0, 4) : dateFormat(data.period === 'month' ? { month: 'short' } : { day: 'numeric', month: 'numeric' }).format(parseDay(day)));
  return (
    <Card sx={{ p: 2, mb: 2 }}>
      <BarChart
        title={translate(MEASURE_LABEL[measure])}
        total={fmtMoney(data.total?.[key] ?? 0)}
        axis={(v) => fmtMoneyCompact(v)}
        points={starts.map((day) => ({ key: day, label: short(day), value: values.get(day) ?? 0, title: text(day), detail: fmtMoney(values.get(day) ?? 0) }))}
      />
    </Card>
  );
}

function UsageTable({ filter, period, onPeriod, businessId, warehouses }: { filter: Record<string, string | undefined>; period: UsagePeriod; onPeriod(p: UsagePeriod): void; businessId?: string; warehouses: { id: string; name: string; branchId: string }[] }) {
  const report = useUsage({ ...filter, period });
  // Önceki dönemin ya da deponun rakamı ve düğmeleri yeni seçimin altında durmaz.
  const loading = report.isPending || report.isPlaceholderData;
  const d = loading ? undefined : report.data;
  const access = useAccess();
  const canCount = can(access.data, 'STOCK_COUNT');
  const [measure, setMeasure] = useState<Measure>('actual');
  const [details, setDetails] = useState<string | null>(null);
  const supported = d?.periodExport === true && can(access.data, 'STOCK_VIEW') && !report.isError;
  const exportPath = '/stock/usage/export' + stockQs({ ...filter, period, measure });
  const [why, setWhy] = useState<string | null>(null);
  const canWhy = d?.why === true && can(access.data, 'STOCK_VIEW') && !report.isError;
  const [counting, setCounting] = useState<{ productId: string; productName: string } | null>(null);
  const flagged = d?.items.filter((r) => r.overThreshold).length ?? 0;
  return (
    <>
      <Stack direction="row" spacing={1} sx={{ mb: 2 }}>
        <TextField select size="small" label={translate('Dönem')} value={period} onChange={(e) => onPeriod(e.target.value as UsagePeriod)} sx={{ minWidth: 140 }}>
          {(Object.keys(PERIOD_LABEL) as UsagePeriod[]).map((p) => (
            <MenuItem key={p} value={p}>
              {translate(PERIOD_LABEL[p])}
            </MenuItem>
          ))}
        </TextField>
        {businessId && <UsageThresholdField businessId={businessId} />}
      </Stack>
      <Stack direction="row" useFlexGap flexWrap="wrap" spacing={1} mb={2}>
        <TextField select size="small" label={translate('Ölçü')} value={measure} onChange={e => setMeasure(e.target.value as Measure)} sx={{ minWidth: 170 }}>
          {(Object.keys(MEASURE_LABEL) as Measure[]).map((m) => (
            <MenuItem key={m} value={m}>
              {translate(MEASURE_LABEL[m])}
            </MenuItem>
          ))}
        </TextField>
        {supported && <ExportButtons key={exportPath} name="tuketim" path={exportPath} disabled={!d?.items.length || report.isFetching} />}
      </Stack>
      {canWhy && why && <UsageWhyDialog productId={why} filter={{ from: filter.from, to: filter.to, branchId: filter.branchId, warehouseId: filter.warehouseId }} onClose={() => setWhy(null)} />}
      {supported && details && <Breakdown id={details} filter={filter} close={() => setDetails(null)} />}
      {d && d.threshold != null && flagged > 0 && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          {translate('{n} ürünün sapması %{pct} eşiğini aşıyor: sayım isteyin ya da reçetesini düzeltin.', { n: flagged, pct: d.threshold })}
        </Alert>
      )}
      {loading && <Loading />}
      <ErrorAlert error={report.error} />
      {d &&
        (d.periods.length === 0 || !d.total ? (
          <EmptyState title={translate('Bu aralıkta satış düşümü, zayi ya da sayım farkı yok')} text={translate('Satıştan düşüm açıksa reçeteli satışlar burada görünür.')} />
        ) : (
          <>
            <Grid container spacing={2} sx={{ mb: 2 }}>
              <Grid size={{ xs: 6, sm: 3 }}>
                <StatTile label={translate('Reçeteden')} value={fmtMoney(d.total.recipeValue)} />
              </Grid>
              <Grid size={{ xs: 6, sm: 3 }}>
                <StatTile label={translate('Zayi')} value={fmtMoney(d.total.wasteValue)} />
              </Grid>
              <Grid size={{ xs: 6, sm: 3 }}>
                <StatTile label={translate('Sayım farkı')} value={fmtMoney(d.total.countValue)} note={translate('Eksik pozitif, fazla negatif')} />
              </Grid>
              <Grid size={{ xs: 6, sm: 3 }}>
                <StatTile label={translate('Sapma')} value={d.total.deviation === null ? '–' : fmtPct(d.total.deviation, 2)} note={translate('Sayım farkı / reçeteden')} />
              </Grid>
            </Grid>
            <UsageChart data={d} measure={measure} />
            <StackedTable component={Card} sx={{ mb: 2 }}>
              <Table size="small" aria-label={translate('Dönemlere göre kullanım')}>
                <TableHead>
                  <TableRow>
                    <TableCell>{translate('Dönem')}</TableCell>
                    <TableCell align="right">{translate('Reçeteden')}</TableCell>
                    <TableCell align="right">{translate('Zayi')}</TableCell>
                    <TableCell align="right">{translate('Sayım farkı')}</TableCell>
                    <TableCell align="right">{translate('Gerçek kullanım')}</TableCell>
                    <TableCell align="right">{translate('Sapma')}</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {d.periods.map((p) => (
                    <TableRow key={p.period}>
                      <TableCell>{fmtDate(p.period)}</TableCell>
                      <TableCell align="right" sx={numCell}>
                        <Money v={p.recipeValue} />
                      </TableCell>
                      <TableCell align="right" sx={numCell}>
                        <Money v={p.wasteValue} />
                      </TableCell>
                      <TableCell align="right" sx={numCell}>
                        <Money v={p.countValue} />
                      </TableCell>
                      <TableCell align="right" sx={numCell}>
                        <Money v={p.actualValue} />
                      </TableCell>
                      <TableCell align="right" sx={numCell}>
                        {p.deviation === null ? '–' : fmtPct(p.deviation, 2)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </StackedTable>
            <StackedTable component={Card}>
              <Table size="small" aria-label={translate('Ürünlere göre kullanım')}>
                <TableHead>
                  <TableRow>
                    <TableCell>{translate('Ürün')}</TableCell>
                    <TableCell align="right">{translate('Reçeteden')}</TableCell>
                    <TableCell align="right">{translate('Zayi')}</TableCell>
                    <TableCell align="right">{translate('Sayım farkı')}</TableCell>
                    <TableCell align="right">{translate('Gerçek kullanım')}</TableCell>
                    <TableCell align="right">{translate('Tutar')}</TableCell>
                    <TableCell align="right">{translate('Sapma')}</TableCell>
                    <TableCell>{translate('Eylem')}</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {d.items.map((r) => (
                    <TableRow key={r.productId} selected={!!r.overThreshold}>
                      <TableCell>{r.productName}</TableCell>
                      <TableCell align="right" sx={numCell}>
                        {fmtQty(r.recipe)} {r.unit}
                      </TableCell>
                      <TableCell align="right" sx={numCell}>
                        {fmtQty(r.waste)} {r.unit}
                      </TableCell>
                      <TableCell align="right" sx={numCell}>
                        {fmtQty(r.count)} {r.unit}
                      </TableCell>
                      <TableCell align="right" sx={numCell}>
                        {fmtQty(r.actual)} {r.unit}
                      </TableCell>
                      <TableCell align="right" sx={numCell}>
                        <Money v={r.actualValue} />
                      </TableCell>
                      <TableCell align="right" sx={{ ...numCell, ...(r.overThreshold ? { color: 'error.main', fontWeight: 600 } : {}) }}>
                        {r.deviation === null ? '–' : fmtPct(r.deviation, 2)}
                      </TableCell>
                      <TableCell>
                        {canWhy && <Button size="small" onClick={() => setWhy(r.productId)} aria-label={translate('{urun} kullanımı neden değişti?', { urun: r.productName })}>{translate('Neden değişti?')}</Button>}
                        {supported && <Button size="small" onClick={() => setDetails(r.productId)}>{translate('Reçetelerde kullanım')}</Button>}
                        {r.overThreshold && (
                          <Stack direction="row" spacing={1}>
                            {canCount && (
                              <Button size="small" onClick={() => setCounting({ productId: r.productId, productName: r.productName })} aria-label={translate('{name} için sayım iste', { name: r.productName })}>
                                {translate('Sayım iste')}
                              </Button>
                            )}
                            <Button size="small" component={RouterLink} to={`${STOCK2_PATHS.recipes}?malzeme=${r.productId}`} aria-label={translate('{name} reçetelerini düzelt', { name: r.productName })}>
                              {translate('Reçeteyi düzelt')}
                            </Button>
                          </Stack>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </StackedTable>
          </>
        ))}
      {counting && <RequestCountDialog product={counting} warehouses={warehouses} initialWarehouse={filter.warehouseId} onClose={() => setCounting(null)} />}
    </>
  );
}

/** 49–50: sapma eşiği (işletmenin stok ayarı). Boş: kapalı. */
function UsageThresholdField({ businessId }: { businessId: string }) {
  const settings = useSaleSettings(businessId);
  const s = settings.data;
  const [value, setValue] = useState<string | null>(null);
  const save = useAccountMutation((a, body: Record<string, unknown>) => a.put<SaleSettings>('/stock/sale-deduction/settings', body), STOCK2_INVALIDATE);
  if (!s) return null;
  const current = value ?? (s.usageDeviationAlert == null ? '' : String(s.usageDeviationAlert));
  const pct = current.trim() ? Number(current) : null;
  const invalid = pct !== null && (!Number.isInteger(pct) || pct < 1 || pct > 500);
  return (
    <Stack direction="row" spacing={1} alignItems="center">
      <TextField
        size="small"
        label={translate('Sapma eşiği (%)')}
        value={current}
        onChange={(e) => setValue(e.target.value.replace(/[^0-9]/g, ''))}
        placeholder={translate('Kapalı')}
        disabled={!s.canManage}
        error={invalid}
        sx={{ width: 150 }}
        slotProps={{ htmlInput: { inputMode: 'numeric' } }}
      />
      {s.canManage && value !== null && (
        <Button
          size="small"
          disabled={invalid || save.isPending}
          onClick={() =>
            save.mutate(
              { businessId, saleDeduction: s.saleDeduction, allowNegative: s.allowNegative, restockReturns: s.restockReturns, ...(s.deductSince ? { deductSince: s.deductSince } : {}), usageDeviationAlert: pct },
              { onSuccess: () => setValue(null) },
            )
          }
        >
          {translate('Kaydet')}
        </Button>
      )}
      <ErrorAlert error={save.error} />
    </Stack>
  );
}

/** k5-kapanis (49–50): sunucunun "Sayım iste" sonucu (depo başına). */
type CountOutcome = { warehouseId: string; warehouseName: string; countId: string | null; outcome: 'CREATED' | 'ADDED' | 'ALREADY' | 'CLOSED' | 'EXISTS'; status: string | null; added: number };

function outcomeText(r: CountOutcome, name: string) {
  const v = { name, depo: r.warehouseName };
  if (r.outcome === 'CREATED') return translate('{depo} deposunda bugün için yeni sayım kartı açıldı; {name} bu kartta.', v);
  if (r.outcome === 'ADDED') return translate('{name}, {depo} deposundaki bugünün açık sayım kartına eklendi.', v);
  if (r.outcome === 'ALREADY') return translate('{name} {depo} deposundaki bugünün açık sayım kartında zaten var.', v);
  return translate('{depo} deposunda bugünün sayım kartı onaya gönderilmiş ya da onaylanmış; aynı gün ikinci kart açılamaz. Ürün eklenmedi.', v);
}

/** 49–50: o ürünü bugünün açık sayım kartına ekler; kart yoksa yalnız o ürünle yeni kart açar. */
function RequestCountDialog({ product, warehouses, initialWarehouse, onClose }: { product: { productId: string; productName: string }; warehouses: { id: string; name: string }[]; initialWarehouse?: string; onClose(): void }) {
  const navigate = useNavigate();
  const [selection, setWarehouseId] = useState(initialWarehouse || (warehouses.length === 1 ? warehouses[0].id : ''));
  const warehouseId = warehouses.find(w => w.id === selection)?.id ?? '';
  const [result, setResult] = useState<CountOutcome | null>(null);
  const create = useAccountMutation(
    (api, body: Record<string, unknown>) => api.post<{ created: string[]; skipped: { warehouseName: string; countId: string }[]; results?: CountOutcome[] }>('/stock/counts', body),
    STOCK2_INVALIDATE,
  );
  const submit = () =>
    create.mutate(
      { warehouseIds: [warehouseId], productIds: [product.productId], note: translate('Tüketim raporu: {name} sapması', { name: product.productName }) },
      {
        onSuccess: (res) => {
          const r = res.results?.[0];
          if (r) return setResult(r);
          // Eski sunucu yanıtı (sonuç listesi yok): karta git.
          const id = res.created[0] ?? res.skipped[0]?.countId;
          if (id) navigate(countPath(id));
        },
      },
    );
  return (
    <Dialog open onClose={create.isPending ? undefined : onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{translate('{name} için sayım iste', { name: product.productName })}</DialogTitle>
      <DialogContent>
        {result ? (
          <Alert severity={result.outcome === 'CLOSED' ? 'warning' : 'success'} role="status">
            {outcomeText(result, product.productName)}
          </Alert>
        ) : (
          <>
            <Typography variant="body2" sx={{ mb: 2 }}>
              {translate('Depoda bugünün açık sayım kartı varsa ürün o karta eklenir; yoksa yalnız bu ürünle yeni kart açılır.')}
            </Typography>
            <TextField select fullWidth size="small" label={translate('Depo')} value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)}>
              {warehouses.map((w) => (
                <MenuItem key={w.id} value={w.id}>
                  {w.name}
                </MenuItem>
              ))}
            </TextField>
          </>
        )}
        <ErrorAlert error={create.error} />
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={create.isPending}>{result ? translate('Kapat') : translate('Vazgeç')}</Button>
        {result ? (
          result.countId && (
            <Button variant="contained" onClick={() => navigate(countPath(result.countId!))}>
              {translate('Sayım kartına git')}
            </Button>
          )
        ) : (
          <Button variant="contained" onClick={submit} disabled={!warehouseId || create.isPending}>
            {translate('Sayım iste')}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}

export function StockConsumptionPage() {
  const scope = useStockScope();
  const { range, setRange, error: rangeError, today } = useUrlRange('month', scopeDay(scope));
  const [tab, setTab] = useUrlParam('gorunum', 'tur');
  const [warehouseId, setWarehouseId] = useUrlParam('depo');
  const [categoryId, setCategoryId] = useUrlParam('kategori');
  const [q, setQ] = useUrlParam('ara');
  const [period, setPeriod] = useUrlParam('donem', 'day');
  const categories = useCategories(scope.businessId);
  const warehouses = scope.warehouses.filter((w) => !scope.branchId || w.branchId === scope.branchId);
  const validWarehouse = warehouses.some((w) => w.id === warehouseId) ? warehouseId : '';
  const cats = (categories.data?.items ?? []).filter((c) => !c.archived);
  const validCategory = cats.some((c) => c.id === categoryId) ? categoryId : '';
  const filter = { branchId: scope.branchId || undefined, warehouseId: validWarehouse || undefined, categoryId: validCategory || undefined, q: q || undefined, from: range.from, to: range.to };
  return (
    <>
      <PageHeader title={translate('Tüketim')} subtitle={translate('Ürünlerin aralıktaki girişi, çıkışı ve tüketimi; hareket türüne ve döneme göre.')} />
      <Filters>
        <BranchSelect branches={scope.branches} value={scope.branchId} onChange={scope.setBranchId} allLabel={translate('Bütün şubeler')} />
        <WarehouseSelect warehouses={warehouses} value={validWarehouse} onChange={setWarehouseId} allLabel={translate('Bütün depolar')} />
        <TextField data-tour="stok-tuketim-kategori" select size="small" label={translate('Kategori')} value={validCategory} onChange={(e) => setCategoryId(e.target.value)} sx={{ minWidth: 160 }}>
          <MenuItem value="">{translate('Hepsi')}</MenuItem>
          {cats.map((c) => (
            <MenuItem key={c.id} value={c.id}>
              {c.name}
            </MenuItem>
          ))}
        </TextField>
        <SearchField value={q} onChange={setQ} placeholder={translate('Ürün ara')} />
        <RangeFields range={range} onRange={setRange} today={today} />
      </Filters>
      {rangeError && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          {rangeError}
        </Alert>
      )}
      <ErrorAlert error={scope.list.error} />
      <Tabs data-tour="stok-tuketim-sekmeler" value={tab === 'kullanim' ? 'kullanim' : 'tur'} onChange={(_, v: string) => setTab(v)} sx={{ mb: 2 }}>
        <Tab value="tur" label={translate('Hareket türüne göre')} />
        <Tab value="kullanim" label={translate('Reçete, zayi ve sayım')} />
      </Tabs>
      {tab === 'kullanim' ? (
        <UsageTable businessId={scope.businessId} warehouses={warehouses} filter={filter} period={(Object.keys(PERIOD_LABEL).includes(period) ? period : 'day') as UsagePeriod} onPeriod={setPeriod} />
      ) : (
        <ConsumptionTable filter={filter} />
      )}
    </>
  );
}
