import { ErrorAlert } from '../../../../components/common';
import { GridList, KitchenPanel, Section, date, useRead, type BranchProps } from '../KitchenPanel';
import { t, tx } from '../../../../i18n';

interface Log { summary: { total: number; opened: number; noSaleOpened: number; failed: number }; items: { at: string; reason: string; note: string; staffName: string; terminalName: string; status: string; error: string }[] }
const reasons: Record<string, string> = { NO_SALE: tx('Satışsız'), SALE: tx('Satış'), REFUND: tx('İade'), CASH_IN: tx('Para girişi'), CASH_OUT: tx('Para çıkışı') };
export function PosDrawerLogPage() {
  return <KitchenPanel title={t('Çekmece kaydı')} subtitle={t('Son 24 saatteki açma istekleri')}>{p => <LogView {...p} />}</KitchenPanel>;
}
function LogView({ branchId }: BranchProps) {
  const q = useRead<Log>('drawer/log?branchId=' + branchId);
  const s = q.data?.summary;
  return <>
    <ErrorAlert error={q.error} />
    {s && <Section title={t('Satışsız açılış · {n}', { n: s.noSaleOpened })} tour="g-cekmece-kaydi-liste">
      <strong>{t('{n} istek · {acilis} açılış · {hata} hata', { n: s.total, acilis: s.opened, hata: s.failed })}</strong>
      <GridList columns={[t('Tarih'), t('Terminal'), t('Personel'), t('Neden'), t('Not'), t('Sonuç')]} rows={q.data!.items.map(i => [date(i.at), i.terminalName, i.staffName, reasons[i.reason] ? t(reasons[i.reason]) : i.reason, i.note, i.error || (i.status === 'OK' ? t('Açıldı') : i.status)])} />
    </Section>}
  </>;
}
