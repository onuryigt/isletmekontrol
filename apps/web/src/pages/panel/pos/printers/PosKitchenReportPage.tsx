import { ErrorAlert } from '../../../../components/common';
import { GridList, KitchenPanel, Section, date, useRead, type BranchProps } from '../KitchenPanel';
import { t } from '../../../../i18n';

interface Stats { name: string; count: number; avgPrepSec: number; maxPrepSec: number; late: number }
interface ResponseTime { label: string; count: number; answered: number; avgResponseMs: number | null }
export function PosKitchenReportPage() {
  return <KitchenPanel title={t('Mutfak raporu')} subtitle={t('Son yedi günde hazır işaretlenen kalemler ve çağrılar')}>{p => <Report {...p} />}</KitchenPanel>;
}
function Report({ branchId }: BranchProps) {
  const q = useRead<{ products: Stats[]; stations: Stats[]; from: string; to: string }>('kitchen/report?branchId=' + branchId);
  const calls = useRead<{ total: ResponseTime; byKind: ResponseTime[] }>('waiter-calls/report?branchId=' + branchId);
  const table = (rows: Stats[]) => <GridList columns={['Ad', t('Kalem|belge'), t('Ort. hazırlama (sn)'), t('En uzun (sn)'), t('Geciken')]} rows={rows.map(r => [r.name, r.count, r.avgPrepSec, r.maxPrepSec, r.late])} />;
  return <>
    <ErrorAlert error={q.error || calls.error} />
    {q.data && <>
      <Section title={t('Ürünler')} tour="g-mutfak-rapor-urunler">{date(q.data.from)} – {date(q.data.to)}{table(q.data.products)}</Section>
      <Section title={t('İstasyonlar')} tour="g-mutfak-rapor-istasyonlar">{table(q.data.stations)}</Section>
    </>}
    {calls.data && <Section title={t('Garson çağrıları')} tour="g-mutfak-rapor-cagrilar"><GridList columns={[t('İstek'), t('Çağrı'), t('Yanıt'), t('Ort. yanıt (sn)')]} rows={[calls.data.total, ...calls.data.byKind].map(r => [r.label || t('Şube'), r.count, r.answered, r.avgResponseMs === null ? '—' : Math.round(r.avgResponseMs / 1000)])} /></Section>}
  </>;
}
