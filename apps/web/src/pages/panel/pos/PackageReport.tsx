/** Ürün paketi raporu: dönemde satılan, kullanılan ve yanan hak; şu an müşterilerde kalan hakkın parası. */
import { Alert, Grid, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Typography } from '@mui/material';

import { EmptyState, ErrorAlert, Loading } from '../../../components/common';
import { ResponsiveTable } from '../../../components/ResponsiveTable';
import { StatTile } from '../../../components/ui';
import { t } from '../../../i18n';
import { fmtMoney, fmtNumber } from '../../../lib/format';
import { PACKAGE_REPORT_MAX_DAYS, type PackageSums, PACKAGES_ROOT, type SaleSums, usePackageReport } from '../../../lib/itemPackages';
import { shiftDay, stockQs } from '../../../lib/stock';
import { ExportButtons, Filters, RangeFields, useUrlRange } from '../stock/common';

const NUM = { fontVariantNumeric: 'tabular-nums' } as const;
const total = { fontWeight: 600 } as const;

interface Column<R> { label: string; value(r: R): string }

function Sums<R extends { id: string; name: string }>({ title, first, rows, sum, columns }: { title: string; first: string; rows: R[]; sum: Omit<R, 'id' | 'name'>; columns: Column<Omit<R, 'id' | 'name'>>[] }) {
  return (
    <section>
      <Typography component="h2" variant="h6" sx={{ mt: 3, mb: 1 }}>{title}</Typography>
      <ResponsiveTable label={title} rows={rows} rowKey={(r) => r.id} card={(r) => ({ title: r.name, fields: columns.map((c) => ({ label: c.label, value: c.value(r) })) })}>
        <TableContainer>
          <Table size="small" aria-label={title}>
            <TableHead><TableRow><TableCell>{first}</TableCell>{columns.map((c) => <TableCell key={c.label} align="right">{c.label}</TableCell>)}</TableRow></TableHead>
            <TableBody>
              {rows.map((r) => <TableRow key={r.id} hover><TableCell>{r.name}</TableCell>{columns.map((c) => <TableCell key={c.label} align="right" sx={NUM}>{c.value(r)}</TableCell>)}</TableRow>)}
              {rows.length > 1 && <TableRow><TableCell sx={total}>{t('Toplam')}</TableCell>{columns.map((c) => <TableCell key={c.label} align="right" sx={{ ...NUM, ...total }}>{c.value(sum)}</TableCell>)}</TableRow>}
            </TableBody>
          </Table>
        </TableContainer>
      </ResponsiveTable>
    </section>
  );
}

export function PackageReport({ businessId }: { businessId: string }) {
  const { range, setRange, today, error } = useUrlRange('month');
  const problem = error ?? (shiftDay(range.from, PACKAGE_REPORT_MAX_DAYS - 1) < range.to ? t('En fazla {gun} gün seçin.', { gun: PACKAGE_REPORT_MAX_DAYS }) : null);
  const qs = stockQs({ businessId, ...range });
  const q = usePackageReport(qs, !problem);
  const r = problem ? undefined : q.data;
  const money = (n: number) => fmtMoney(n, r?.currency);
  const sale: Column<SaleSums>[] = [
    { label: t('Satılan|ürünpaketi'), value: (x) => fmtNumber(x.sold) },
    { label: t('Alınan para'), value: (x) => money(x.revenue) },
    { label: t('Kullanılan hak'), value: (x) => fmtNumber(x.used) },
    { label: t('Kullanılanın parası'), value: (x) => money(x.usedValue) },
  ];
  const all: Column<PackageSums>[] = [
    ...sale,
    { label: t('Kalan hak'), value: (x) => fmtNumber(x.left) },
    { label: t('Kalanın parası'), value: (x) => money(x.leftValue) },
    { label: t('Yanan hak'), value: (x) => fmtNumber(x.expired) },
    { label: t('Yananın parası'), value: (x) => money(x.expiredValue) },
  ];
  const rights = (n: number) => t('{n} hak', { n: fmtNumber(n) });
  return (
    <>
      <Filters>
        <RangeFields range={range} onRange={setRange} today={today} />
        <ExportButtons key={qs} excelOnly path={`${PACKAGES_ROOT}/report/export${qs}`} name={`urun-paketi-raporu-${range.from}_${range.to}`} disabled={!r?.packages.length} />
      </Filters>
      {problem && <Alert severity="warning">{problem}</Alert>}
      {!problem && q.isPending && <Loading />}
      <ErrorAlert error={problem ? null : q.error} onRetry={() => void q.refetch()} />
      {r && !r.packages.length && <EmptyState title={t('Bu dönemde paket satılmadı ve kullanılmadı')} text={t('Müşterilerde kalan paket hakkı da yok.')} />}
      {r && r.packages.length > 0 && (
        <>
          <Grid container spacing={2}>
            <Grid size={{ xs: 6, md: 3 }}><StatTile label={t('Satılan paket')} value={money(r.total.revenue)} note={t('{n} paket|ürünpaketi', { n: fmtNumber(r.total.sold) })} /></Grid>
            <Grid size={{ xs: 6, md: 3 }}><StatTile label={t('Kullanılan hak')} value={money(r.total.usedValue)} note={rights(r.total.used)} /></Grid>
            <Grid size={{ xs: 6, md: 3 }}><StatTile label={t('Müşterilerde kalan')} value={money(r.total.leftValue)} note={`${rights(r.total.left)} · ${t('Şu an')}`} /></Grid>
            <Grid size={{ xs: 6, md: 3 }}><StatTile label={t('Süresi dolup yanan')} value={money(r.total.expiredValue)} note={rights(r.total.expired)} /></Grid>
          </Grid>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5 }}>
            {t('Bir hakkın parası, pakete ödenen tutarın hak sayısına bölümüdür. Kalan haklar parası alınmış ama henüz verilmemiş üründür; seçilen günlere bağlı değildir.')}
          </Typography>
          <Sums title={t('Paketlere göre')} first={t('Paket|ürünpaketi')} rows={r.packages} sum={r.total} columns={all} />
          {r.branches.length > 1 && <Sums title={t('Şubelere göre')} first={t('Şube')} rows={r.branches} sum={r.total} columns={sale} />}
        </>
      )}
    </>
  );
}
