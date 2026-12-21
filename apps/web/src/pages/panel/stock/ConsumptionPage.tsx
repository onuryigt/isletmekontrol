/**
 * Tüketim raporu (50. aşama). Seçilen aralıkta her ürünün açılış stoğu,
 * hareket türüne göre giriş ve çıkışları, kapanışı ve tüketim tutarı.
 * İkinci sekme kullanımı dönem dönem gösterir: reçeteden düşen (satış),
 * zayi ve sayım farkı; sayım farkının reçeteye oranı sapmadır.
 */
import {
  Alert,
  Card,
  Grid,
  MenuItem,
  Stack,
  Tab,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Tabs,
  TextField,
  Typography,
} from '@mui/material';
import { useMemo } from 'react';

import { EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { StatTile } from '../../../components/ui';
import { fmtDate, fmtMoney } from '../../../lib/format';
import { fmtQty, stockQs, useCategories } from '../../../lib/stock';
import { useConsumption, type UsagePeriod, useUsage } from '../../../lib/stock2';
import { BranchSelect, ExportButtons, Filters, Money, numCell, RangeFields, SearchField, SortCell, sortRows, useSort, useStockScope, useUrlParam, useUrlRange, WarehouseSelect } from './common';

const PERIOD_LABEL: Record<UsagePeriod, string> = { day: 'Günlük', week: 'Haftalık', month: 'Aylık', year: 'Yıllık' };
const SORT_KEYS = ['product', 'consumption', 'value', 'purchase'] as const;

function ConsumptionTable({ filter }: { filter: Record<string, string | undefined> }) {
  const report = useConsumption(filter);
  const [sort, onSort] = useSort(SORT_KEYS, { key: 'value', dir: 'desc' });
  const d = report.data;
  const rows = useMemo(
    () =>
      d
        ? sortRows(d.items, sort, (r, k) => (k === 'product' ? r.productName : k === 'consumption' ? r.consumption : k === 'value' ? r.consumptionValue : r.purchaseValue))
        : [],
    [d, sort],
  );
  if (report.isPending) return <Loading />;
  if (!d) return <ErrorAlert error={report.error} />;
  return (
    <>
      <Grid container spacing={2} sx={{ mb: 2 }}>
        <Grid size={{ xs: 12, sm: 4 }}>
          <StatTile label="Tüketim tutarı" value={fmtMoney(d.total.consumptionValue)} note={`${d.total.products} ürün`} />
        </Grid>
        <Grid size={{ xs: 6, sm: 4 }}>
          <StatTile label="Alış tutarı" value={fmtMoney(d.total.purchaseValue)} />
        </Grid>
        <Grid size={{ xs: 6, sm: 4 }}>
          <StatTile label="Kapanış stok değeri" value={fmtMoney(d.total.closingValue)} />
        </Grid>
      </Grid>
      <Stack direction="row" justifyContent="flex-end" sx={{ mb: 1 }}>
        <ExportButtons path={`/stock/consumption/export${stockQs(filter)}`} name={`tuketim-${d.from}_${d.to}`} disabled={d.items.length === 0} />
      </Stack>
      {d.items.length === 0 ? (
        <EmptyState title="Bu aralıkta stok hareketi yok" text="Tarih aralığını genişletin ya da süzgeçleri değiştirin." />
      ) : (
        <TableContainer component={Card}>
          <Table size="small" aria-label="Tüketim">
            <TableHead>
              <TableRow>
                <SortCell id="product" sort={sort} onSort={onSort}>
                  Ürün
                </SortCell>
                <TableCell align="right">Açılış</TableCell>
                {d.types.map((t) => (
                  <TableCell key={t.key} align="right">
                    {t.label}
                  </TableCell>
                ))}
                <TableCell align="right">Kapanış</TableCell>
                <SortCell id="consumption" sort={sort} onSort={onSort} align="right">
                  Tüketim
                </SortCell>
                <SortCell id="value" sort={sort} onSort={onSort} align="right">
                  Tüketim tutarı
                </SortCell>
                <SortCell id="purchase" sort={sort} onSort={onSort} align="right">
                  Alış tutarı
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
                        {v ? `${v > 0 ? '+' : ''}${fmtQty(v)}` : '–'}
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
        </TableContainer>
      )}
    </>
  );
}

function UsageTable({ filter, period, onPeriod }: { filter: Record<string, string | undefined>; period: UsagePeriod; onPeriod(p: UsagePeriod): void }) {
  const report = useUsage({ ...filter, period });
  const d = report.data;
  return (
    <>
      <Stack direction="row" spacing={1} sx={{ mb: 2 }}>
        <TextField select size="small" label="Dönem" value={period} onChange={(e) => onPeriod(e.target.value as UsagePeriod)} sx={{ minWidth: 140 }}>
          {(Object.keys(PERIOD_LABEL) as UsagePeriod[]).map((p) => (
            <MenuItem key={p} value={p}>
              {PERIOD_LABEL[p]}
            </MenuItem>
          ))}
        </TextField>
      </Stack>
      {report.isPending && <Loading />}
      <ErrorAlert error={report.error} />
      {d &&
        (d.periods.length === 0 || !d.total ? (
          <EmptyState title="Bu aralıkta satış düşümü, zayi ya da sayım farkı yok" text="Satıştan düşüm açıksa reçeteli satışlar burada görünür." />
        ) : (
          <>
            <Grid container spacing={2} sx={{ mb: 2 }}>
              <Grid size={{ xs: 6, sm: 3 }}>
                <StatTile label="Reçeteden" value={fmtMoney(d.total.recipeValue)} />
              </Grid>
              <Grid size={{ xs: 6, sm: 3 }}>
                <StatTile label="Zayi" value={fmtMoney(d.total.wasteValue)} />
              </Grid>
              <Grid size={{ xs: 6, sm: 3 }}>
                <StatTile label="Sayım farkı" value={fmtMoney(d.total.countValue)} note="Eksik pozitif, fazla negatif" />
              </Grid>
              <Grid size={{ xs: 6, sm: 3 }}>
                <StatTile label="Sapma" value={d.total.deviation === null ? '–' : `%${d.total.deviation}`} note="Sayım farkı / reçeteden" />
              </Grid>
            </Grid>
            <TableContainer component={Card} sx={{ mb: 2 }}>
              <Table size="small" aria-label="Dönemlere göre kullanım">
                <TableHead>
                  <TableRow>
                    <TableCell>Dönem</TableCell>
                    <TableCell align="right">Reçeteden</TableCell>
                    <TableCell align="right">Zayi</TableCell>
                    <TableCell align="right">Sayım farkı</TableCell>
                    <TableCell align="right">Gerçek kullanım</TableCell>
                    <TableCell align="right">Sapma</TableCell>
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
                        {p.deviation === null ? '–' : `%${p.deviation}`}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
            <TableContainer component={Card}>
              <Table size="small" aria-label="Ürünlere göre kullanım">
                <TableHead>
                  <TableRow>
                    <TableCell>Ürün</TableCell>
                    <TableCell align="right">Reçeteden</TableCell>
                    <TableCell align="right">Zayi</TableCell>
                    <TableCell align="right">Sayım farkı</TableCell>
                    <TableCell align="right">Gerçek kullanım</TableCell>
                    <TableCell align="right">Tutar</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {d.items.map((r) => (
                    <TableRow key={r.productId}>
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
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          </>
        ))}
    </>
  );
}

export function StockConsumptionPage() {
  const scope = useStockScope();
  const { range, setRange, error: rangeError, today } = useUrlRange('month');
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
      <PageHeader title="Tüketim" subtitle="Ürünlerin aralıktaki girişi, çıkışı ve tüketimi; hareket türüne ve döneme göre." />
      <Filters>
        <BranchSelect branches={scope.branches} value={scope.branchId} onChange={scope.setBranchId} allLabel="Bütün şubeler" />
        <WarehouseSelect warehouses={warehouses} value={validWarehouse} onChange={setWarehouseId} allLabel="Bütün depolar" />
        <TextField data-tour="stok-tuketim-kategori" select size="small" label="Kategori" value={validCategory} onChange={(e) => setCategoryId(e.target.value)} sx={{ minWidth: 160 }}>
          <MenuItem value="">Hepsi</MenuItem>
          {cats.map((c) => (
            <MenuItem key={c.id} value={c.id}>
              {c.name}
            </MenuItem>
          ))}
        </TextField>
        <SearchField value={q} onChange={setQ} placeholder="Ürün ara" />
        <RangeFields range={range} onRange={setRange} today={today} />
      </Filters>
      {rangeError && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          {rangeError}
        </Alert>
      )}
      <ErrorAlert error={scope.list.error} />
      <Tabs data-tour="stok-tuketim-sekmeler" value={tab === 'kullanim' ? 'kullanim' : 'tur'} onChange={(_, v: string) => setTab(v)} sx={{ mb: 2 }}>
        <Tab value="tur" label="Hareket türüne göre" />
        <Tab value="kullanim" label="Reçete, zayi ve sayım" />
      </Tabs>
      {tab === 'kullanim' ? (
        <UsageTable filter={filter} period={(Object.keys(PERIOD_LABEL).includes(period) ? period : 'day') as UsagePeriod} onPeriod={setPeriod} />
      ) : (
        <ConsumptionTable filter={filter} />
      )}
    </>
  );
}
