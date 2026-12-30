import { Alert, Box, Grid } from '@mui/material';
import { useEffect, useState } from 'react';
import { ErrorAlert, Loading } from '../../../../components/common';
import { StatTile } from '../../../../components/ui';
import { RANGE_PRESETS, shiftDay, stockQs } from '../../../../lib/stock';
import { ExportButtons, Filters, RangeFields, useUrlRange } from '../../stock/common';
import { GridList, KitchenPanel, Section, useRead, type BranchProps } from '../KitchenPanel';
import { t, tx } from '../../../../i18n';

interface Stats { name: string; count: number; avgPrepSec: number; maxPrepSec: number; late: number }
interface ResponseTime { label: string; count: number; answered: number; avgResponseMs: number | null }
/** Sunucunun bir seferde okuduğu en uzun dönem. */
const MAX_DAYS = 92;
const PRESETS: typeof RANGE_PRESETS = [RANGE_PRESETS[0], { key: 'last7', label: tx('Son 7 gün') }, ...RANGE_PRESETS.slice(1)];

export function PosKitchenReportPage() {
  return <KitchenPanel title={t('Mutfak raporu')} subtitle={t('Seçilen günlerde hazır işaretlenen kalemler ve garson çağrıları')}>{p => <Report {...p} />}</KitchenPanel>;
}
function Report({ branchId }: BranchProps) {
  // Gece yarısından sonra kapanan şubede "Bugün" süren iş günüdür; günü sunucu bildirir.
  const [day, setDay] = useState<string>();
  const { range, setRange, today, error } = useUrlRange('last7', day);
  const problem = error ?? (shiftDay(range.from, MAX_DAYS - 1) < range.to ? t('En fazla {gun} gün seçin.', { gun: MAX_DAYS }) : null);
  const qs = stockQs({ branchId, ...range });
  const q = useRead<{ products: Stats[]; stations: Stats[]; total?: { count: number; avgPrepSec: number | null; late: number }; today?: string | null }>(problem ? '' : 'kitchen/report' + qs);
  const calls = useRead<{ total: ResponseTime; byKind: ResponseTime[] }>(problem ? '' : 'waiter-calls/report' + qs);
  const serverDay = q.data?.today;
  useEffect(() => { if (serverDay) setDay(serverDay); }, [serverDay]);
  const table = (rows: Stats[]) => <GridList columns={[t('Ad'), t('Kalem|belge'), t('Ort. hazırlama (sn)'), t('En uzun (sn)'), t('Geciken')]} rows={rows.map(r => [r.name, r.count, r.avgPrepSec, r.maxPrepSec, r.late])} />;
  const total = q.data?.total;
  return <>
    <Box data-tour="g-mutfak-rapor-donem">
      <Filters>
        <RangeFields range={range} onRange={setRange} today={today} presets={PRESETS} />
        <ExportButtons key={qs} excelOnly path={'/pos/kitchen/report/export' + qs} name={`mutfak-raporu-${range.from}-${range.to}`} disabled={!!problem || (!q.data?.products.length && !calls.data?.total.count)} />
      </Filters>
    </Box>
    {problem && <Alert severity="warning">{problem}</Alert>}
    {!problem && (q.isPending || calls.isPending) && <Loading />}
    <ErrorAlert error={q.error || calls.error} />
    {q.data && <>
      {total && <Grid container spacing={2}>
        <Grid size={{ xs: 6, sm: 4 }}><StatTile label={t('Kalem|belge')} value={total.count} /></Grid>
        <Grid size={{ xs: 6, sm: 4 }}><StatTile label={t('Ort. hazırlama (sn)')} value={total.avgPrepSec ?? '–'} /></Grid>
        <Grid size={{ xs: 6, sm: 4 }}><StatTile label={t('Geciken')} value={total.late} /></Grid>
      </Grid>}
      <Section title={t('Ürünler')} tour="g-mutfak-rapor-urunler">{table(q.data.products)}</Section>
      <Section title={t('İstasyonlar')} tour="g-mutfak-rapor-istasyonlar">{table(q.data.stations)}</Section>
    </>}
    {calls.data && <Section title={t('Garson çağrıları')} tour="g-mutfak-rapor-cagrilar"><GridList columns={[t('İstek'), t('Çağrı'), t('Yanıt'), t('Ort. yanıt (sn)')]} rows={[calls.data.total, ...calls.data.byKind].map(r => [r.label || t('Şube'), r.count, r.answered, r.avgResponseMs === null ? '—' : Math.round(r.avgResponseMs / 1000)])} /></Section>}
  </>;
}
