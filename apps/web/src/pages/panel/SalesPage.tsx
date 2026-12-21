import DownloadIcon from '@mui/icons-material/Download';
import SearchIcon from '@mui/icons-material/Search';
import {
  Alert,
  Box,
  Button,
  Card,
  Grid,
  InputAdornment,
  MenuItem,
  Stack,
  Tab,
  Tabs,
  TextField,
  Typography,
} from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import type { SalesSummary } from '../../api/types';
import { ErrorAlert, Loading, PageHeader } from '../../components/common';
import { BarChart } from '../../components/charts/BarChart';
import { StatTile, type Trend } from '../../components/ui';
import { saveBlob } from '../../lib/download';
import { dsOf } from '../../design/ds';
import { fmtDate, fmtChange, fmtMoney, fmtPct } from '../../lib/format';
import { can } from '../../lib/permissions';
import { useBranches, useBusinesses } from '../../lib/queries';
import { useSyncSharedBranch } from '../../lib/sharedBranch';
import { useAccess, useSession } from '../../lib/session';
import { RegionBranchSelect } from './BranchFilter';
import { Bar, HoursPanel, ProductDrawer, ReceiptsPanel, Row, SimpleTable, StaffPanel, TaxPanel } from './SalesInsights';
import { SalesTargets } from './SalesTargets';
import { SalesBudgets } from './SalesBudgets';
import { defaultSalesFilters, salesQuery, salesRangeError, type SalesFilters } from './salesFilters';

export { defaultSalesFilters, salesQuery, salesRangeError, type SalesFilters };

export type SalesTab = 'branches' | 'businesses' | 'days' | 'hours' | 'payments' | 'products' | 'categories' | 'staff' | 'tax' | 'receipts';

const TABS: { value: SalesTab; label: string; csv?: string }[] = [
  { value: 'branches', label: 'Şubeler', csv: 'branches' },
  { value: 'businesses', label: 'İşletmeler' },
  { value: 'days', label: 'Günler', csv: 'days' },
  { value: 'hours', label: 'Saatler ve yoğunluk', csv: 'hours' },
  { value: 'payments', label: 'Ödeme tipleri', csv: 'payments' },
  { value: 'products', label: 'Ürünler', csv: 'products' },
  { value: 'categories', label: 'Kategoriler', csv: 'categories' },
  { value: 'staff', label: 'Personel', csv: 'staff' },
  { value: 'tax', label: 'KDV', csv: 'tax' },
  { value: 'receipts', label: 'Fişler' },
];

/** Ürün sekmesinin süzgeci: ad ya da kod araması, kategori ve sıralama. */
export function filterProducts(products: SalesSummary['products'], search: string, category: string, sort: 'revenue' | 'quantity') {
  const q = search.trim().toLocaleLowerCase('tr');
  return products
    .filter((p) => !category || (p.category ?? 'Kategorisiz') === category)
    .filter((p) => !q || p.name.toLocaleLowerCase('tr').includes(q) || (p.code ?? '').toLocaleLowerCase('tr').includes(q))
    .sort((a, b) => (sort === 'quantity' ? b.quantity - a.quantity : b.revenue - a.revenue) || a.name.localeCompare(b.name, 'tr'));
}

export function SalesPage() {
  const { api, accountId } = useSession();
  const access = useAccess();
  const businesses = useBusinesses();
  const branches = useBranches();
  const [tab, setTab] = useState<SalesTab>('branches');
  const [filters, setFilters] = useState<SalesFilters>(() => defaultSalesFilters());
  const [downloadError, setDownloadError] = useState<unknown>(null);
  const [downloading, setDownloading] = useState(false);
  const [productSearch, setProductSearch] = useState('');
  const [productCategory, setProductCategory] = useState('');
  const [productSort, setProductSort] = useState<'revenue' | 'quantity'>('revenue');
  const [product, setProduct] = useState<string | null>(null);

  const invalid = salesRangeError(filters);
  const path = `/sales/summary?${salesQuery(filters, { ...(filters.compare ? { compare: filters.compare } : {}), top: '200' })}`;
  const summary = useQuery({
    queryKey: ['sales-summary', accountId, path],
    queryFn: () => api.get<SalesSummary>(path),
    enabled: !!accountId && !invalid,
  });

  const set = (patch: Partial<SalesFilters>) => setFilters((f) => ({ ...f, ...patch }));
  const branchList = (branches.data ?? []).filter((b) => !filters.businessId || b.businessId === filters.businessId);
  // Seçilen şube öbür ekranlarda da açık kalsın (lib/sharedBranch).
  useSyncSharedBranch(filters.branchId, (id) => set({ branchId: id }), branches.data ? branchList : undefined);
  const csvTable = TABS.find((t) => t.value === tab)?.csv;

  async function downloadCsv() {
    if (!csvTable) return;
    setDownloadError(null);
    setDownloading(true);
    try {
      const out = await api.download(`/sales/export?${salesQuery(filters, { table: csvTable })}`, `satis_${csvTable}_${filters.from}_${filters.to}.csv`);
      saveBlob(out.blob, out.filename);
    } catch (e) {
      setDownloadError(e);
    } finally {
      setDownloading(false);
    }
  }

  const data = summary.data;
  const products = useMemo(() => filterProducts(data?.products ?? [], productSearch, productCategory, productSort), [data, productSearch, productCategory, productSort]);
  const categoryTotal = (data?.categories ?? []).reduce((a, c) => a + c.revenue, 0);
  const maxCategory = Math.max(0, ...(data?.categories ?? []).map((c) => c.revenue));
  const noSales = data && data.totals.receipts === 0 && data.totals.returnCount === 0 && data.totals.cancelledCount === 0;

  return (
    <>
      <PageHeader
        title="Satışlar"
        subtitle="Kasadan gelen satışlar: ciro, yoğun saatler, ürünler, personel, KDV ve tek tek fişler. Tutarlar KDV dahil, iadeler düşülmüş."
        action={
          <Button variant="outlined" startIcon={<DownloadIcon />} onClick={() => void downloadCsv()} disabled={!csvTable || !!invalid || downloading}>
            CSV indir
          </Button>
        }
      />
      <Card sx={{ p: 2, mb: 2 }}>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} flexWrap="wrap" useFlexGap>
          <TextField type="date" label="Başlangıç" value={filters.from} onChange={(e) => set({ from: e.target.value })} slotProps={{ inputLabel: { shrink: true } }} />
          <TextField type="date" label="Bitiş" value={filters.to} onChange={(e) => set({ to: e.target.value })} slotProps={{ inputLabel: { shrink: true } }} />
          {(businesses.data?.length ?? 0) > 1 && (
            <TextField select label="İşletme" value={filters.businessId} onChange={(e) => set({ businessId: e.target.value, branchId: '' })} sx={{ minWidth: 200 }}>
              <MenuItem value="">Bütün işletmeler</MenuItem>
              {businesses.data!.map((b) => (
                <MenuItem key={b.id} value={b.id}>
                  {b.name}
                </MenuItem>
              ))}
            </TextField>
          )}
          <RegionBranchSelect branches={branchList} businesses={businesses.data ?? []} value={filters.branchId} onChange={(id) => set({ branchId: id })} allLabel="Bütün şubeler" />
          <TextField select label="Karşılaştır" value={filters.compare} onChange={(e) => set({ compare: e.target.value as SalesFilters['compare'] })} sx={{ minWidth: 200 }}>
            <MenuItem value="">Karşılaştırma yok</MenuItem>
            <MenuItem value="previous">Önceki dönem</MenuItem>
            <MenuItem value="lastYear">Geçen yıl aynı günler</MenuItem>
          </TextField>
        </Stack>
      </Card>
      {invalid && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          {invalid}
        </Alert>
      )}
      <ErrorAlert error={downloadError} />
      <ErrorAlert error={summary.error} />
      {!invalid && summary.isPending && <Loading />}
      {data && (
        <>
          <Kpis data={data} />
          {noSales && (
            <Alert severity="info" sx={{ mb: 2 }}>
              Bu aralıkta satış yok.{' '}
              {can(access.data, 'SALES_MANAGE') ? (
                <>
                  Satışları <RouterLink to="/panel/satis-kaynaklari">Satış kaynakları</RouterLink> sayfasından dosyayla ya da kasa bağlantısıyla alabilirsiniz.
                </>
              ) : (
                'Satışlar kasadan ya da dosyadan alındıkça burada görünür.'
              )}
            </Alert>
          )}
          {data.days.length > 1 && (
            <Card sx={{ p: 2.5, mb: 2 }}>
              <BarChart
                title="Günlere göre net ciro"
                axis={(v) => `₺${compactMoney.format(v / 100)}`}
                points={data.days.map((d) => ({
                  key: d.day,
                  label: d.day.slice(8),
                  value: d.net,
                  title: fmtDate(d.day),
                  detail: `${fmtMoney(d.net)} · ${d.receipts} fiş`,
                }))}
              />
            </Card>
          )}
          <Tabs value={tab} onChange={(_, v) => setTab(v)} variant="scrollable" allowScrollButtonsMobile sx={{ mb: 2 }}>
            {TABS.map((t) => (
              <Tab key={t.value} value={t.value} label={t.label} />
            ))}
          </Tabs>
          {tab === 'branches' && (
            <UnitTable
              first="Şube"
              compare={!!data.compare}
              rows={data.branches.map((r) => ({ key: r.branchId, name: (data.businesses.length > 1 ? `${r.businessName} · ` : '') + r.branchName, ...r }))}
            />
          )}
          {tab === 'businesses' && <UnitTable first="İşletme" compare={!!data.compare} rows={data.businesses.map((r) => ({ key: r.businessId, name: r.businessName, ...r }))} />}
          {tab === 'days' && <DaysTable data={data} />}
          {tab === 'hours' && <HoursPanel filters={filters} hours={data.hours} />}
          {tab === 'payments' && (
            <SimpleTable label="Ödeme tipleri" empty={data.payments.length === 0} head={['Ödeme tipi', 'Tutar', 'Pay', 'Fiş']}>
              {data.payments.map((p) => (
                <Row key={p.method} cells={[p.label, fmtMoney(p.amount), `%${p.share.toLocaleString('tr-TR')}`, p.count]} />
              ))}
            </SimpleTable>
          )}
          {tab === 'products' && (
            <>
              {data.products.length > 0 && (
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ mb: 2 }}>
                  <TextField
                    size="small"
                    label="Ürün ara"
                    value={productSearch}
                    onChange={(e) => setProductSearch(e.target.value)}
                    slotProps={{ input: { startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> } }}
                    sx={{ minWidth: 220 }}
                  />
                  {data.categories.length > 1 && (
                    <TextField select size="small" label="Kategori" value={productCategory} onChange={(e) => setProductCategory(e.target.value)} sx={{ minWidth: 180 }}>
                      <MenuItem value="">Bütün kategoriler</MenuItem>
                      {data.categories.map((c) => (
                        <MenuItem key={c.category} value={c.category}>
                          {c.category}
                        </MenuItem>
                      ))}
                    </TextField>
                  )}
                  <TextField select size="small" label="Sırala" value={productSort} onChange={(e) => setProductSort(e.target.value as 'revenue' | 'quantity')} sx={{ minWidth: 160 }}>
                    <MenuItem value="revenue">Ciroya göre</MenuItem>
                    <MenuItem value="quantity">Adede göre</MenuItem>
                  </TextField>
                </Stack>
              )}
              <SimpleTable
                label="Ürünler"
                empty={products.length === 0}
                emptyText={data.products.length ? 'Aramaya uyan ürün yok.' : 'Ürün bilgisi, kasa ya da dosya ürün satırlarını gönderdiğinde görünür.'}
                head={['Ürün', 'Kategori', 'Miktar', 'Ciro', 'Ciro payı', 'Fiş']}
              >
                {products.map((p) => (
                  <Row
                    key={p.name}
                    onClick={() => setProduct(p.name)}
                    cells={[
                      <Button key="n" size="small" variant="text" onClick={(e) => { e.stopPropagation(); setProduct(p.name); }} sx={{ p: 0, minWidth: 0, fontWeight: 600, textAlign: 'left' }}>
                        {p.name}
                      </Button>,
                      p.category ?? '–',
                      p.quantity.toLocaleString('tr-TR'),
                      fmtMoney(p.revenue),
                      categoryTotal ? fmtPct((p.revenue / categoryTotal) * 100) : '–',
                      p.receipts,
                    ]}
                  />
                ))}
              </SimpleTable>
              {data.products.length >= 200 && (
                <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
                  En çok satan 200 ürün gösteriliyor; hepsi için CSV indirin.
                </Typography>
              )}
            </>
          )}
          {tab === 'categories' && (
            <SimpleTable label="Kategoriler" empty={data.categories.length === 0} emptyText="Kategori bilgisi, ürün satırlarıyla birlikte gelir." head={['Kategori', 'Miktar', 'Ciro', 'Pay', '']}>
              {data.categories.map((c) => (
                <Row
                  key={c.category}
                  onClick={() => {
                    setProductCategory(c.category);
                    setProductSearch('');
                    setTab('products');
                  }}
                  cells={[
                    c.category,
                    c.quantity.toLocaleString('tr-TR'),
                    fmtMoney(c.revenue),
                    categoryTotal ? fmtPct((c.revenue / categoryTotal) * 100) : '–',
                    <Bar key="b" value={c.revenue} max={maxCategory} />,
                  ]}
                />
              ))}
            </SimpleTable>
          )}
          {tab === 'staff' && <StaffPanel filters={filters} canManage={can(access.data, 'SALES_MANAGE')} />}
          {tab === 'tax' && <TaxPanel filters={filters} />}
          {tab === 'receipts' && <ReceiptsPanel filters={filters} />}
          <ProductDrawer name={product} filters={filters} onClose={() => setProduct(null)} />
        </>
      )}
      <SalesTargets />
      <SalesBudgets />
    </>
  );
}

/** Karşılaştırma açıksa StatTile'ın fark yazısı ve rengi. */
function changeProps(change: number | null | undefined, cmpNote: string): { change?: string; trend?: Trend } {
  if (!cmpNote || change === undefined) return {};
  return { change: fmtChange(change), trend: change === null ? 'neutral' : change >= 0 ? 'good' : 'bad' };
}

function changeNote(change: number | null | undefined, cmpNote: string, extra?: string): string | undefined {
  const parts = [cmpNote && change !== undefined ? cmpNote : '', extra ?? ''].filter(Boolean);
  return parts.length ? parts.join(' · ') : undefined;
}

/** İndirimin indirimsiz satış tutarına oranı (%). */
export function discountRate(t: { gross: number; discount: number }): number {
  const before = t.gross + t.discount;
  return before ? Math.round((t.discount / before) * 1000) / 10 : 0;
}

function Kpis({ data }: { data: SalesSummary }) {
  const t = data.totals;
  const c = data.compare;
  const cmpLabel = c ? `${c.kind === 'lastYear' ? 'Geçen yıl' : 'Önceki dönem'}: ${fmtDate(c.from)} – ${fmtDate(c.to)}` : undefined;
  const cmpNote = c ? (c.kind === 'lastYear' ? 'geçen yıla göre' : 'önceki döneme göre') : '';
  return (
    <>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
        {fmtDate(data.period.from)} – {fmtDate(data.period.to)}
        {cmpLabel ? ` · karşılaştırma ${cmpLabel}` : ''}
      </Typography>
      <Grid container spacing={2} sx={{ mb: 2 }}>
        <Grid size={{ xs: 6, md: 'grow' }}>
          <StatTile
            label="Net ciro"
            value={fmtMoney(t.net)}
            {...changeProps(c?.change.net, cmpNote)}
            note={changeNote(c?.change.net, cmpNote, [t.returns ? `iadeler ${fmtMoney(t.returns)}` : '', t.nonRevenue ? `ciro dışı ${fmtMoney(t.nonRevenue)} hariç` : ''].filter(Boolean).join(' · ') || undefined)}
          />
        </Grid>
        <Grid size={{ xs: 6, md: 'grow' }}>
          <StatTile label="Fiş sayısı" value={t.receipts.toLocaleString('tr-TR')} {...changeProps(c?.change.receipts, cmpNote)} note={changeNote(c?.change.receipts, cmpNote)} />
        </Grid>
        <Grid size={{ xs: 6, md: 'grow' }}>
          <StatTile label="Ortalama sepet" value={fmtMoney(t.avgBasket)} {...changeProps(c?.change.avgBasket, cmpNote)} note={changeNote(c?.change.avgBasket, cmpNote)} />
        </Grid>
        <Grid size={{ xs: 6, md: 'grow' }}>
          <StatTile label="İndirim" value={fmtMoney(t.discount)} note={t.discount ? `indirimsiz tutarın ${fmtPct(discountRate(t))}` : 'indirim yok'} />
        </Grid>
        <Grid size={{ xs: 12, md: 'grow' }}>
          <StatTile label="İptal ve iade" value={`${t.cancelledCount} iptal · ${t.returnCount} iade`} note={t.cancelledCount || t.returnCount ? `${fmtMoney(t.cancelledTotal)} iptal · ${fmtMoney(t.returns)} iade` : 'iptal ve iade yok'} />
        </Grid>
      </Grid>
    </>
  );
}

function ChangeText({ value }: { value: number | null }) {
  return (
    <Box component="span" sx={(t) => ({ fontWeight: 600, color: value === null ? 'text.secondary' : value >= 0 ? dsOf(t).good : dsOf(t).crit })}>
      {fmtChange(value)}
    </Box>
  );
}

type UnitRow = { key: string; name: string; gross: number; returns: number; net: number; receipts: number; avgBasket: number; cancelledCount: number; previousNet: number | null; change: number | null };

function UnitTable({ first, rows, compare }: { first: string; rows: UnitRow[]; compare: boolean }) {
  const head = [first, 'Brüt', 'İade', 'Net', 'Fiş', 'Ort. sepet', 'İptal', ...(compare ? ['Önceki net', 'Değişim'] : [])];
  return (
    <SimpleTable empty={rows.length === 0} head={head}>
      {rows.map((r) => (
        <Row
          key={r.key}
          cells={[
            r.name,
            fmtMoney(r.gross),
            fmtMoney(r.returns),
            <b key="n">{fmtMoney(r.net)}</b>,
            r.receipts,
            fmtMoney(r.avgBasket),
            r.cancelledCount,
            ...(compare ? [r.previousNet === null ? '–' : fmtMoney(r.previousNet), <ChangeText key="c" value={r.change} />] : []),
          ]}
        />
      ))}
    </SimpleTable>
  );
}

const compactMoney = new Intl.NumberFormat('tr-TR', { notation: 'compact', maximumFractionDigits: 1 });

function DaysTable({ data }: { data: SalesSummary }) {
  const max = Math.max(0, ...data.days.map((d) => d.net));
  return (
    <SimpleTable empty={data.days.length === 0} head={['Gün', 'Net ciro', 'Fiş', '']}>
      {data.days.map((d) => (
        <Row key={d.day} cells={[fmtDate(d.day), fmtMoney(d.net), d.receipts, <Bar key="b" value={d.net} max={max} />]} />
      ))}
    </SimpleTable>
  );
}
