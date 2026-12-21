import { ErrorAlert } from '../../../../components/common';
import { GridList, KitchenPanel, Section, date, useRead, type BranchProps } from '../KitchenPanel';

interface Log { summary: { total: number; opened: number; noSaleOpened: number; failed: number }; items: { at: string; reason: string; note: string; staffName: string; terminalName: string; status: string; error: string }[] }
const reasons: Record<string, string> = { NO_SALE: 'Satışsız', SALE: 'Satış', REFUND: 'İade', CASH_IN: 'Para girişi', CASH_OUT: 'Para çıkışı' };
export function PosDrawerLogPage() {
  return <KitchenPanel title="Çekmece kaydı" subtitle="Son 24 saatteki açma istekleri">{p => <LogView {...p} />}</KitchenPanel>;
}
function LogView({ branchId }: BranchProps) {
  const q = useRead<Log>('drawer/log?branchId=' + branchId);
  const s = q.data?.summary;
  return <>
    <ErrorAlert error={q.error} />
    {s && <Section title={'Satışsız açılış · ' + s.noSaleOpened} tour="g-cekmece-kaydi-liste">
      <strong>{s.total} istek · {s.opened} açılış · {s.failed} hata</strong>
      <GridList columns={['Tarih', 'Terminal', 'Personel', 'Neden', 'Not', 'Sonuç']} rows={q.data!.items.map(i => [date(i.at), i.terminalName, i.staffName, reasons[i.reason], i.note, i.error || (i.status === 'OK' ? 'Açıldı' : i.status)])} />
    </Section>}
  </>;
}
