import DownloadIcon from '@mui/icons-material/Download';
import {
  Alert,
  Box,
  Button,
  Card,
  Chip,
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
import { useQuery } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import type { SaleListRow, SalesSummary } from '../../api/types';
import { EmptyState, ErrorAlert, Loading, PageHeader } from '../../components/common';
import { BarChart } from '../../components/charts/BarChart';
import { StatTile, type Trend } from '../../components/ui';
import { saveBlob } from '../../lib/download';
import { dsOf } from '../../design/ds';
import { addDays, dayKey, fmtDate, fmtDateTime, fmtChange, fmtMoney } from '../../lib/format';
import { can } from '../../lib/permissions';
import { useBranches, useBusinesses } from '../../lib/queries';
import { useSyncSharedBranch } from '../../lib/sharedBranch';
import { useAccess, useSession } from '../../lib/session';
import { BranchSelect } from './BranchFilter';
import { SalesTargets } from './SalesTargets';

export type SalesTab = 'branches' | 'businesses' | 'days' | 'hours' | 'payments' | 'products' | 'categories' | 'cancellations';

export interface SalesFilters {
  from: string;
  to: string;
  businessId: string;
  branchId: string;
  compare: '' | 'previous' | 'lastYear';
}

const TABS: { value: SalesTab; label: string; csv?: string }[] = [
  { value: 'branches', label: 'Şubeler', csv: 'branches' },
  { value: 'businesses', label: 'İşletmeler' },
  { value: 'days', label: 'Günler', csv: 'days' },
  { value: 'hours', label: 'Saatler', csv: 'hours' },
  { value: 'payments', label: 'Ödeme tipleri', csv: 'payments' },
  { value: 'products', label: 'Ürünler', csv: 'products' },
  { value: 'categories', label: 'Kategoriler', csv: 'categories' },
  { value: 'cancellations', label: 'İptal ve iade' },
];

/** Son 30 gün, bugün dahil; önceki dönemle karşılaştırmalı. */
export function defaultSalesFilters(now = new Date()): SalesFilters {
  return { from: dayKey(addDays(now, -29)), to: dayKey(now), businessId: '', branchId: '', compare: 'previous' };
}

/** Satış raporu sorgu dizesi. Şube seçiliyse işletme gönderilmez. */
export function salesQuery(f: SalesFilters, extra: Record<string, string> = {}): string {
  const p = new URLSearchParams();
  p.set('from', f.from);
  p.set('to', f.to);
  if (f.branchId) p.set('branchId', f.branchId);
  else if (f.businessId) p.set('businessId', f.businessId);
  for (const [k, v] of Object.entries(extra)) p.set(k, v);
  return p.toString();
}

export function salesRangeError(f: Pick<SalesFilters, 'from' | 'to'>): string | null {
  if (!f.from || !f.to) return 'Başlangıç ve bitiş gününü seçin.';
  if (f.from > f.to) return 'Başlangıç günü bitişten sonra olamaz.';
  const days = (new Date(`${f.to}T00:00:00Z`).getTime() - new Date(`${f.from}T00:00:00Z`).getTime()) / 86_400_000 + 1;
  if (days > 366) return 'Bir rapor en fazla 366 günü kapsayabilir.';
  return null;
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

  const invalid = salesRangeError(filters);
  const path = `/sales/summary?${salesQuery(filters, filters.compare ? { compare: filters.compare } : {})}`;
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
  const noSales = data && data.totals.receipts === 0 && data.totals.returnCount === 0 && data.totals.cancelledCount === 0;

  return (
    <>
      <PageHeader
        title="Satışlar"
        subtitle="Kasadan gelen satışlar: ciro, fiş, ödeme tipleri ve en çok satanlar. Tutarlar KDV dahil, iadeler düşülmüş."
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
          <BranchSelect branches={branchList} businesses={businesses.data ?? []} value={filters.branchId} onChange={(id) => set({ branchId: id })} allLabel="Bütün şubeler" />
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
          {tab === 'hours' && <HoursTable data={data} />}
          {tab === 'payments' && (
            <SimpleTable empty={data.payments.length === 0} head={['Ödeme tipi', 'Tutar', 'Pay', 'Fiş']}>
              {data.payments.map((p) => (
                <Row key={p.method} cells={[p.label, fmtMoney(p.amount), `%${p.share.toLocaleString('tr-TR')}`, p.count]} />
              ))}
            </SimpleTable>
          )}
          {tab === 'products' && (
            <SimpleTable
              empty={data.products.length === 0}
              emptyText="Ürün bilgisi, kasa ya da dosya ürün satırlarını gönderdiğinde görünür."
              head={['Ürün', 'Kategori', 'Miktar', 'Ciro', 'Fiş']}
            >
              {data.products.map((p) => (
                <Row key={p.name} cells={[p.name, p.category ?? '–', p.quantity.toLocaleString('tr-TR'), fmtMoney(p.revenue), p.receipts]} />
              ))}
            </SimpleTable>
          )}
          {tab === 'categories' && (
            <SimpleTable empty={data.categories.length === 0} emptyText="Kategori bilgisi, ürün satırlarıyla birlikte gelir." head={['Kategori', 'Miktar', 'Ciro']}>
              {data.categories.map((c) => (
                <Row key={c.category} cells={[c.category, c.quantity.toLocaleString('tr-TR'), fmtMoney(c.revenue)]} />
              ))}
            </SimpleTable>
          )}
          {tab === 'cancellations' && <Cancellations filters={filters} />}
        </>
      )}
      <SalesTargets />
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
        <Grid size={{ xs: 6, md: 3 }}>
          <StatTile label="Net ciro" value={fmtMoney(t.net)} {...changeProps(c?.change.net, cmpNote)} note={changeNote(c?.change.net, cmpNote, t.returns ? `iadeler ${fmtMoney(t.returns)}` : undefined)} />
        </Grid>
        <Grid size={{ xs: 6, md: 3 }}>
          <StatTile label="Fiş sayısı" value={t.receipts.toLocaleString('tr-TR')} {...changeProps(c?.change.receipts, cmpNote)} note={changeNote(c?.change.receipts, cmpNote)} />
        </Grid>
        <Grid size={{ xs: 6, md: 3 }}>
          <StatTile label="Ortalama sepet" value={fmtMoney(t.avgBasket)} {...changeProps(c?.change.avgBasket, cmpNote)} note={changeNote(c?.change.avgBasket, cmpNote)} />
        </Grid>
        <Grid size={{ xs: 6, md: 3 }}>
          <StatTile label="İptal" value={`${t.cancelledCount} fiş`} note={t.cancelledCount ? fmtMoney(t.cancelledTotal) : 'iptal yok'} />
        </Grid>
      </Grid>
    </>
  );
}

function SimpleTable({ head, children, empty, emptyText }: { head: ReactNode[]; children: ReactNode; empty: boolean; emptyText?: string }) {
  if (empty) return <EmptyState title="Bu aralıkta kayıt yok" text={emptyText ?? 'Tarihleri ya da şube seçimini değiştirerek tekrar bakabilirsiniz.'} />;
  return (
    <TableContainer component={Card}>
      <Table size="small">
        <TableHead>
          <TableRow>
            {head.map((h, i) => (
              <TableCell key={i} align={i === 0 ? 'left' : 'right'}>
                {h}
              </TableCell>
            ))}
          </TableRow>
        </TableHead>
        <TableBody>{children}</TableBody>
      </Table>
    </TableContainer>
  );
}

function Row({ cells }: { cells: ReactNode[] }) {
  return (
    <TableRow>
      {cells.map((c, i) => (
        <TableCell key={i} align={i === 0 ? 'left' : 'right'}>
          {c}
        </TableCell>
      ))}
    </TableRow>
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

function Bar({ value, max }: { value: number; max: number }) {
  const pct = max > 0 ? Math.max(0, Math.round((value / max) * 100)) : 0;
  return (
    <Box sx={{ width: 160, height: 8, bgcolor: (t) => dsOf(t).accentSoft, borderRadius: 999, display: 'inline-block', verticalAlign: 'middle' }}>
      <Box sx={{ width: `${pct}%`, height: '100%', bgcolor: (t) => dsOf(t).series1, borderRadius: 999 }} />
    </Box>
  );
}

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

function HoursTable({ data }: { data: SalesSummary }) {
  const rows = data.hours.filter((h) => h.receipts > 0 || h.net !== 0);
  const max = Math.max(0, ...rows.map((h) => h.net));
  return (
    <SimpleTable empty={rows.length === 0} head={['Saat', 'Net ciro', 'Fiş', '']}>
      {rows.map((h) => (
        <Row key={h.hour} cells={[`${String(h.hour).padStart(2, '0')}:00–${String(h.hour + 1).padStart(2, '0')}:00`, fmtMoney(h.net), h.receipts, <Bar key="b" value={h.net} max={max} />]} />
      ))}
    </SimpleTable>
  );
}

function Cancellations({ filters }: { filters: SalesFilters }) {
  const { api, accountId } = useSession();
  const [kind, setKind] = useState<'CANCELLED' | 'RETURN'>('CANCELLED');
  const path = `/sales?${salesQuery(filters, { kind, limit: '100' })}`;
  const list = useQuery({
    queryKey: ['sales-list', accountId, path],
    queryFn: () => api.get<{ total: number; rows: SaleListRow[] }>(path),
    enabled: !!accountId,
  });
  return (
    <>
      <Stack direction="row" spacing={1} sx={{ mb: 2 }}>
        <Chip label="İptaller" color={kind === 'CANCELLED' ? 'primary' : 'default'} onClick={() => setKind('CANCELLED')} />
        <Chip label="İadeler" color={kind === 'RETURN' ? 'primary' : 'default'} onClick={() => setKind('RETURN')} />
      </Stack>
      <ErrorAlert error={list.error} />
      {list.isPending && <Loading />}
      {list.data && (
        <>
          {list.data.total > list.data.rows.length && (
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
              {list.data.total} kaydın en yeni {list.data.rows.length} tanesi gösteriliyor.
            </Typography>
          )}
          <SimpleTable empty={list.data.rows.length === 0} emptyText={kind === 'CANCELLED' ? 'Bu aralıkta iptal edilen fiş yok.' : 'Bu aralıkta iade yok.'} head={['Fiş no', 'Şube', 'Zaman', 'Tutar', 'Ödeme']}>
            {list.data.rows.map((s) => (
              <Row key={s.id} cells={[s.receiptNo ?? s.externalId, s.branchName, fmtDateTime(s.soldAt), fmtMoney(s.total), s.payments.map((p) => p.label).join(', ') || '–']} />
            ))}
          </SimpleTable>
        </>
      )}
    </>
  );
}
