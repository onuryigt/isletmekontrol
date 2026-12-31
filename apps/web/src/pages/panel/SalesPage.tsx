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
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import type { SalesSummary } from '../../api/types';
import { ErrorAlert, Loading, PageHeader } from '../../components/common';
import { isMixedCurrency, MixedCurrencyNotice } from '../../components/MixedCurrencyNotice';
import { BarChart } from '../../components/charts/BarChart';
import { FilterRow, StatTile, type Trend } from '../../components/ui';
import { saveBlob } from '../../lib/download';
import { dsOf } from '../../design/ds';
import { fmtDate, fmtChange, fmtMoney, fmtMoneyCompact, fmtPct } from '../../lib/format';
import { can } from '../../lib/permissions';
import { useBranches, useBusinesses } from '../../lib/queries';
import { useSyncSharedBranch } from '../../lib/sharedBranch';
import type { RevenueWhyScope } from '../../lib/revenueWhy';
import { useAccess, useSession } from '../../lib/session';
import { RegionBranchSelect } from './BranchFilter';
import { Bar, HoursPanel, ProductDrawer, ReceiptsPanel, Row, SimpleTable, StaffPanel, TaxPanel, useBreakdown, useProductDetail } from './SalesInsights';
import { RevenueWhyButton } from './RevenueWhyButton';
import { SalesTargets } from './SalesTargets';
import { SalesBudgets } from './SalesBudgets';
import { defaultSalesFilters, salesQuery, salesRangeError, type SalesFilters } from './salesFilters';
import { t as translate, tx, currentLocale } from '../../i18n';
import { withParts } from './textParts';

export { defaultSalesFilters, salesQuery, salesRangeError, type SalesFilters };

export type SalesTab = 'branches' | 'businesses' | 'days' | 'hours' | 'payments' | 'products' | 'categories' | 'staff' | 'tax' | 'receipts';

const TABS: { value: SalesTab; label: string; csv?: string }[] = [
  { value: 'branches', label: tx('Şubeler'), csv: 'branches' },
  { value: 'businesses', label: tx('İşletmeler') },
  { value: 'days', label: tx('Günler'), csv: 'days' },
  { value: 'hours', label: tx('Saatler ve yoğunluk'), csv: 'hours' },
  { value: 'payments', label: tx('Ödeme tipleri'), csv: 'payments' },
  { value: 'products', label: tx('Ürünler'), csv: 'products' },
  { value: 'categories', label: tx('Kategoriler'), csv: 'categories' },
  { value: 'staff', label: tx('Personel'), csv: 'staff' },
  { value: 'tax', label: tx('KDV'), csv: 'tax' },
  { value: 'receipts', label: tx('Fişler') },
];
const SPLIT_TABS: SalesTab[] = ['branches', 'businesses', 'days', 'payments', 'products', 'categories'];

/** `byCurrency=1` yanıtı (docs/sozlesme/para-birimi-basina-ozet.md): kökte toplam yoktur. */
interface SalesByCurrency { period: SalesSummary['period']; currencies?: string[]; byCurrency?: Omit<SalesSummary, 'period' | 'currencies'>[] }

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
  const [pickedTab, setTab] = useState<SalesTab>('branches');
  const [filters, setFilters] = useState<SalesFilters>(() => defaultSalesFilters());
  const [downloadFailure, setDownloadFailure] = useState<{ scope: string; error: unknown } | null>(null);
  const downloadScope = useRef<string | null>(null);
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

  // Kapsamda birden çok para birimi varsa her birimin özeti ayrı istenir; eski sunucu `400` döner ve uyarı kalır.
  const isMixed = !invalid && isMixedCurrency(summary.error);
  const splitPath = `${path}&byCurrency=1`;
  const split = useQuery({
    queryKey: ['sales-summary', accountId, splitPath],
    queryFn: () => api.get<SalesByCurrency>(splitPath),
    enabled: !!accountId && isMixed,
    retry: false,
  });
  const [picked, setPicked] = useState('');
  const parts = isMixed && split.isSuccess ? (split.data.byCurrency ?? []) : [];
  const part = parts.find((x) => x.currency === picked) ?? parts[0];
  const ready = !!accountId && !invalid && summary.isSuccess;
  // Saat, personel, KDV ve fişler birim başına gelmez; bu sekmeler tek birimde açılır.
  const tabs = part ? TABS.filter((x) => SPLIT_TABS.includes(x.value)) : TABS;
  const tab = tabs.some((x) => x.value === pickedTab) ? pickedTab : 'branches';
  const needsBreakdown = tab === 'hours' || tab === 'tax' || tab === 'staff';
  const breakdown = useBreakdown(filters, ready && needsBreakdown);
  const detail = useProductDetail(filters, ready ? product : null);
  const scope = accountId + ':' + path;
  const downloadError = downloadFailure?.scope === scope ? downloadFailure.error : null;
  // Bütün sekmeler aynı tarih ve şube kapsamını paylaşır. Tek bir 409 tüm raporu geçersiz kılar.
  const mixed = part ? undefined : [summary.error, downloadError, needsBreakdown && breakdown.error, product && detail.error].find(isMixedCurrency);
  const data: SalesSummary | undefined = part ? { ...part, period: split.data!.period, currencies: split.data!.currencies } : ready && !mixed ? summary.data : undefined;

  const set = (patch: Partial<SalesFilters>) => {
    setProduct(null);
    setDownloadFailure(null);
    setFilters((f) => ({ ...f, ...patch }));
  };
  const branchList = (branches.data ?? []).filter((b) => !filters.businessId || b.businessId === filters.businessId);
  // Seçilen şube öbür ekranlarda da açık kalsın (lib/sharedBranch).
  useSyncSharedBranch(filters.branchId, (id) => set({ branchId: id }), branches.data ? branchList : undefined);
  const csvTable = TABS.find((t) => t.value === tab)?.csv;

  const canDownload = !!csvTable && !!data && !part && !downloading && (!needsBreakdown || breakdown.isSuccess);
  // Bekleyen dosya yeni şubeye ya da para birimi karışık bir ekrana taşınmasın.
  useLayoutEffect(() => {
    downloadScope.current = data && !part ? scope : null;
    return () => { downloadScope.current = null; };
  }, [data, part, scope]);

  async function downloadCsv() {
    if (!csvTable || !canDownload) return;
    setDownloadFailure(null);
    setDownloading(true);
    try {
      const out = await api.download(`/sales/export?${salesQuery(filters, { table: csvTable })}`, `satis_${csvTable}_${filters.from}_${filters.to}.csv`);
      if (downloadScope.current === scope) saveBlob(out.blob, out.filename);
    } catch (e) {
      if (downloadScope.current === scope) setDownloadFailure({ scope, error: e });
    } finally {
      setDownloading(false);
    }
  }

  const products = useMemo(() => filterProducts(data?.products ?? [], productSearch, productCategory, productSort), [data, productSearch, productCategory, productSort]);
  const categoryTotal = (data?.categories ?? []).reduce((a, c) => a + c.revenue, 0);
  const maxCategory = Math.max(0, ...(data?.categories ?? []).map((c) => c.revenue));
  const noSales = data && data.totals.receipts === 0 && data.totals.returnCount === 0 && data.totals.cancelledCount === 0;

  return (
    <>
      <PageHeader
        title={translate('Satışlar')}
        subtitle={translate('Kasadan gelen satışlar: ciro, yoğun saatler, ürünler, personel, KDV ve tek tek fişler. Tutarlar KDV dahil, iadeler düşülmüş.')}
        action={
          <Button variant="outlined" startIcon={<DownloadIcon />} onClick={() => void downloadCsv()} disabled={!canDownload}>
            {translate('CSV indir')}
          </Button>
        }
      />
      <Card sx={{ p: 2, mb: 2 }}>
        <FilterRow direction={{ xs: 'column', md: 'row' }} spacing={1.5} flexWrap="wrap" useFlexGap role="group" aria-label={translate('Süzgeçler')}>
          <TextField type="date" label={translate('Başlangıç')} value={filters.from} onChange={(e) => set({ from: e.target.value })} slotProps={{ inputLabel: { shrink: true } }} />
          <TextField type="date" label={translate('Bitiş')} value={filters.to} onChange={(e) => set({ to: e.target.value })} slotProps={{ inputLabel: { shrink: true } }} />
          {(businesses.data?.length ?? 0) > 1 && (
            <TextField select label={translate('İşletme')} value={filters.businessId} onChange={(e) => set({ businessId: e.target.value, branchId: '' })} sx={{ minWidth: 200 }}>
              <MenuItem value="">{translate('Bütün işletmeler')}</MenuItem>
              {businesses.data!.map((b) => (
                <MenuItem key={b.id} value={b.id}>
                  {b.name}
                </MenuItem>
              ))}
            </TextField>
          )}
          <RegionBranchSelect branches={branchList} businesses={businesses.data ?? []} value={filters.branchId} onChange={(id) => set({ branchId: id })} allLabel={translate('Bütün şubeler')} />
          <TextField select label={translate('Karşılaştır')} value={filters.compare} onChange={(e) => set({ compare: e.target.value as SalesFilters['compare'] })} sx={{ minWidth: 200 }}>
            <MenuItem value="">{translate('Karşılaştırma yok')}</MenuItem>
            <MenuItem value="previous">{translate('Önceki dönem')}</MenuItem>
            <MenuItem value="lastYear">{translate('Geçen yıl aynı günler')}</MenuItem>
          </TextField>
        </FilterRow>
      </Card>
      {invalid && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          {invalid}
        </Alert>
      )}
      {part && (
        <Card sx={{ p: 2, mb: 2 }}>
          <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }}>
            <ToggleButtonGroup exclusive size="small" value={part.currency} onChange={(_, v: string | null) => { if (v) setPicked(v); }} aria-label={translate('Para birimi')} sx={{ flexWrap: 'wrap', flexShrink: { md: 0 } }}>
              {parts.map((x) => (
                <ToggleButton key={x.currency} value={x.currency ?? ''} sx={{ minHeight: 44, px: 2, textTransform: 'none' }}>
                  <bdi>{x.currency} · {fmtMoney(x.totals.net, x.currency)}</bdi>
                </ToggleButton>
              ))}
            </ToggleButtonGroup>
            <Typography variant="body2" color="text.secondary">
              {translate('Para birimleri toplanmaz, her biri ayrı gösterilir. Saat, personel, KDV, fiş ve dosya için tek para birimli bir işletme ya da şube seçin.')}
            </Typography>
          </Stack>
        </Card>
      )}
      {isMixed && split.isPending ? null : mixed ? (
        <MixedCurrencyNotice error={mixed} />
      ) : (
        <>
          <ErrorAlert error={downloadError} />
          {!part && <ErrorAlert error={summary.error} />}
        </>
      )}
      {!invalid && (summary.isPending || (isMixed && split.isPending)) && <Loading />}
      {data && (
        <>
          <Kpis data={data} scope={part ? undefined : { from: filters.from, to: filters.to, businessId: filters.businessId || undefined, branchId: filters.branchId || undefined }} />
          {filters.compare && data.compare === null && (
            <Alert severity="info" sx={{ mb: 2 }}>
              {translate('Para birimleri farklı olduğu için dönemler karşılaştırılmadı.')}
            </Alert>
          )}
          {noSales && (
            <Alert severity="info" sx={{ mb: 2 }}>
              {translate('Bu aralıkta satış yok.')}{' '}
              {can(access.data, 'SALES_MANAGE') ? (
                <>
                  {withParts(translate('Satışları {sayfa} sayfasından dosyayla ya da kasa bağlantısıyla alabilirsiniz.'), { sayfa: <RouterLink to="/panel/satis-kaynaklari">{translate('Satış kaynakları')}</RouterLink> })}
                </>
              ) : (
                translate('Satışlar kasadan ya da dosyadan alındıkça burada görünür.')
              )}
            </Alert>
          )}
          {data.days.length > 1 && (
            <Card sx={{ p: 2.5, mb: 2 }}>
              <BarChart
                title={translate('Günlere göre net ciro')}
                axis={(v) => fmtMoneyCompact(v, data.currency)}
                points={data.days.map((d) => ({
                  key: d.day,
                  label: d.day.slice(8),
                  value: d.net,
                  title: fmtDate(d.day),
                  detail: translate('{fmtMoney} · {receipts} fiş', { fmtMoney: fmtMoney(d.net, data.currency), receipts: d.receipts }),
                }))}
              />
            </Card>
          )}
          <Tabs value={tab} onChange={(_, v) => setTab(v)} variant="scrollable" allowScrollButtonsMobile sx={{ mb: 2 }}>
            {tabs.map((t) => (
              <Tab key={t.value} value={t.value} label={translate(t.label)} />
            ))}
          </Tabs>
          {tab === 'branches' && (
            <UnitTable
              currency={data.currency}
              first={translate('Şube')}
              compare={!!data.compare}
              rows={data.branches.map((r) => ({ key: r.branchId, name: (data.businesses.length > 1 ? `${r.businessName} · ` : '') + r.branchName, ...r }))}
            />
          )}
          {tab === 'businesses' && <UnitTable currency={data.currency} first={translate('İşletme')} compare={!!data.compare} rows={data.businesses.map((r) => ({ key: r.businessId, name: r.businessName, ...r }))} />}
          {tab === 'days' && <DaysTable data={data} />}
          {tab === 'hours' && <HoursPanel q={breakdown} hours={data.hours} />}
          {tab === 'payments' && (
            <SimpleTable label={translate('Ödeme tipleri')} empty={data.payments.length === 0} head={[translate('Ödeme tipi'), translate('Tutar'), translate('Pay'), translate('Fiş')]}>
              {data.payments.map((p) => (
                <Row key={p.method} cells={[p.label, fmtMoney(p.amount, data.currency), `%${p.share.toLocaleString(currentLocale())}`, p.count]} />
              ))}
            </SimpleTable>
          )}
          {tab === 'products' && (
            <>
              {data.products.length > 0 && (
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ mb: 2 }}>
                  <TextField
                    size="small"
                    label={translate('Ürün ara')}
                    value={productSearch}
                    onChange={(e) => setProductSearch(e.target.value)}
                    slotProps={{ input: { startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> } }}
                    sx={{ minWidth: 220 }}
                  />
                  {data.categories.length > 1 && (
                    <TextField select size="small" label={translate('Kategori')} value={productCategory} onChange={(e) => setProductCategory(e.target.value)} sx={{ minWidth: 180 }}>
                      <MenuItem value="">{translate('Bütün kategoriler')}</MenuItem>
                      {data.categories.map((c) => (
                        <MenuItem key={c.category} value={c.category}>
                          {c.category}
                        </MenuItem>
                      ))}
                    </TextField>
                  )}
                  <TextField select size="small" label={translate('Sırala')} value={productSort} onChange={(e) => setProductSort(e.target.value as 'revenue' | 'quantity')} sx={{ minWidth: 160 }}>
                    <MenuItem value="revenue">{translate('Ciroya göre')}</MenuItem>
                    <MenuItem value="quantity">{translate('Adede göre')}</MenuItem>
                  </TextField>
                </Stack>
              )}
              <SimpleTable
                label={translate('Ürünler')}
                empty={products.length === 0}
                emptyText={data.products.length ? translate('Aramaya uyan ürün yok.') : translate('Ürün bilgisi, kasa ya da dosya ürün satırlarını gönderdiğinde görünür.')}
                head={[translate('Ürün'), translate('Kategori'), translate('Miktar'), translate('Ciro'), translate('Ciro payı'), translate('Fiş')]}
              >
                {products.map((p) => (
                  <Row
                    key={p.name}
                    onClick={part ? undefined : () => setProduct(p.name)}
                    cells={[
                      part ? p.name : <Button key="n" size="small" variant="text" onClick={(e) => { e.stopPropagation(); setProduct(p.name); }} sx={{ p: 0, minWidth: 0, fontWeight: 600, textAlign: 'left' }}>
                        {p.name}
                      </Button>,
                      p.category ?? '–',
                      p.quantity.toLocaleString(currentLocale()),
                      fmtMoney(p.revenue, data.currency),
                      categoryTotal ? fmtPct((p.revenue / categoryTotal) * 100) : '–',
                      p.receipts,
                    ]}
                  />
                ))}
              </SimpleTable>
              {data.products.length >= 200 && (
                <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
                  {translate('En çok satan 200 ürün gösteriliyor; hepsi için CSV indirin.')}
                </Typography>
              )}
            </>
          )}
          {tab === 'categories' && (
            <SimpleTable label={translate('Kategoriler')} empty={data.categories.length === 0} emptyText={translate('Kategori bilgisi, ürün satırlarıyla birlikte gelir.')} head={[translate('Kategori'), translate('Miktar'), translate('Ciro'), translate('Pay'), '']}>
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
                    c.quantity.toLocaleString(currentLocale()),
                    fmtMoney(c.revenue, data.currency),
                    categoryTotal ? fmtPct((c.revenue / categoryTotal) * 100) : '–',
                    <Bar key="b" value={c.revenue} max={maxCategory} />,
                  ]}
                />
              ))}
            </SimpleTable>
          )}
          {tab === 'staff' && <StaffPanel q={breakdown} canManage={can(access.data, 'SALES_MANAGE')} />}
          {tab === 'tax' && <TaxPanel q={breakdown} />}
          {tab === 'receipts' && <ReceiptsPanel filters={filters} />}
          <ProductDrawer name={product} q={detail} onClose={() => setProduct(null)} />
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

function Kpis({ data, scope }: { data: SalesSummary; /** Tek para biriminde: farkın nedeni açılabilir. */ scope?: RevenueWhyScope }) {
  const t = data.totals;
  const c = data.compare;
  const cmpLabel = c ? `${c.kind === 'lastYear' ? translate('Geçen yıl') : translate('Önceki dönem')}: ${fmtDate(c.from)} – ${fmtDate(c.to)}` : undefined;
  const cmpNote = c ? (c.kind === 'lastYear' ? translate('geçen yıla göre') : translate('önceki döneme göre')) : '';
  return (
    <>
      <Stack direction="row" alignItems="center" useFlexGap flexWrap="wrap" columnGap={1} sx={{ mb: 1 }}>
        <Typography variant="body2" color="text.secondary">
          {fmtDate(data.period.from)} – {fmtDate(data.period.to)}
          {cmpLabel ? translate(' · karşılaştırma {cmpLabel}', { cmpLabel }) : ''}
        </Typography>
        {scope && c && !!c.change.net && <RevenueWhyButton scope={scope} compare={c.kind} label={translate('Ciro neden değişti?')} sx={{ marginInlineStart: { xs: -1, sm: 0 } }} />}
      </Stack>
      <Grid container spacing={2} sx={{ mb: 2 }}>
        <Grid size={{ xs: 6, md: 4, lg: 'grow' }}>
          <StatTile
            label={translate('Net ciro')}
            value={fmtMoney(t.net, data.currency)}
            {...changeProps(c?.change.net, cmpNote)}
            note={changeNote(c?.change.net, cmpNote, [t.returns ? translate('iadeler {tutar}', { tutar: fmtMoney(t.returns, data.currency) }) : '', t.nonRevenue ? translate('ciro dışı {fmtMoney} hariç', { fmtMoney: fmtMoney(t.nonRevenue, data.currency) }) : ''].filter(Boolean).join(' · ') || undefined)}
          />
        </Grid>
        <Grid size={{ xs: 6, md: 4, lg: 'grow' }}>
          <StatTile label={translate('Fiş sayısı')} value={t.receipts.toLocaleString(currentLocale())} {...changeProps(c?.change.receipts, cmpNote)} note={changeNote(c?.change.receipts, cmpNote)} />
        </Grid>
        <Grid size={{ xs: 6, md: 4, lg: 'grow' }}>
          <StatTile label={translate('Ortalama sepet')} value={fmtMoney(t.avgBasket, data.currency)} {...changeProps(c?.change.avgBasket, cmpNote)} note={changeNote(c?.change.avgBasket, cmpNote)} />
        </Grid>
        <Grid size={{ xs: 6, md: 4, lg: 'grow' }}>
          <StatTile label={translate('İndirim')} value={fmtMoney(t.discount, data.currency)} note={t.discount ? translate('indirimsiz tutarın {oran}', { oran: fmtPct(discountRate(t)) }) : translate('indirim yok')} />
        </Grid>
        <Grid size={{ xs: 12, md: 8, lg: 'grow' }}>
          <StatTile label={translate('İptal ve iade')} value={translate('{iptal} iptal · {iade} iade', { iptal: t.cancelledCount, iade: t.returnCount })} note={t.cancelledCount || t.returnCount ? translate('{iptal} iptal · {iade} iade', { iptal: fmtMoney(t.cancelledTotal, data.currency), iade: fmtMoney(t.returns, data.currency) }) : translate('iptal ve iade yok')} />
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

function UnitTable({ first, rows, compare, currency }: { currency?: string | null; first: string; rows: UnitRow[]; compare: boolean }) {
  const head = [first, translate('Brüt'), translate('İade'), translate('Net'), translate('Fiş'), translate('Ort. sepet'), translate('İptal|sayı'), ...(compare ? [translate('Önceki net'), translate('Değişim')] : [])];
  return (
    <SimpleTable empty={rows.length === 0} head={head}>
      {rows.map((r) => (
        <Row
          key={r.key}
          cells={[
            r.name,
            fmtMoney(r.gross, currency),
            fmtMoney(r.returns, currency),
            <b key="n">{fmtMoney(r.net, currency)}</b>,
            r.receipts,
            fmtMoney(r.avgBasket, currency),
            r.cancelledCount,
            ...(compare ? [r.previousNet === null ? '–' : fmtMoney(r.previousNet, currency), <ChangeText key="c" value={r.change} />] : []),
          ]}
        />
      ))}
    </SimpleTable>
  );
}


function DaysTable({ data }: { data: SalesSummary }) {
  const max = Math.max(0, ...data.days.map((d) => d.net));
  return (
    <SimpleTable empty={data.days.length === 0} head={[translate('Gün'), translate('Net ciro'), translate('Fiş'), '']}>
      {data.days.map((d) => (
        <Row key={d.day} cells={[fmtDate(d.day), fmtMoney(d.net, data.currency), d.receipts, <Bar key="b" value={d.net} max={max} />]} />
      ))}
    </SimpleTable>
  );
}
