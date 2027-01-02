/**
 * Merkez ofis muhasebesi (k-merkez): genel merkez ile şubeler arasındaki cari,
 * şubeler arası mahsup, ortak gider dağıtımı, dönem ekstresi ve şube onayı,
 * şube ücret çizelgesi (royalty, hizmet, pazarlama payı) ve dönem faturaları.
 */
import { Alert, Button, Chip, Stack, Tab, Tabs } from '@mui/material';
import { useSearchParams } from 'react-router-dom';

import { PageHeader } from '../../../components/common';
import { monthRange } from '../../../lib/franchiseOffice';
import { BalancesTab } from './BalancesTab';
import { BillsTab } from './BillsTab';
import { FeesTab } from './FeesTab';
import { StatementTab } from './StatementTab';
import { t as translate, tx } from '../../../i18n';

export const MERKEZ_TABS = [
  { value: 'cari', label: tx('Şube carileri') },
  { value: 'ekstre', label: tx('Dönem ekstresi') },
  { value: 'ucretler', label: tx('Ücret çizelgesi') },
  { value: 'faturalar', label: tx('Dönem faturaları') },
] as const;

/** Ekstre, son hareketin olduğu ayla açılır; hareket yoksa geçen ay. */
const periodOf = (day: string | null): Record<string, string> => {
  if (!day) return {};
  const { from, to } = monthRange(day.slice(0, 7));
  return { baslangic: from, bitis: to };
};

export function FranchiseOfficePage() {
  const [params, setParams] = useSearchParams();
  const tab = MERKEZ_TABS.some((t) => t.value === params.get('sekme')) ? (params.get('sekme') as string) : 'cari';
  const go = (sekme: string, extra: Record<string, string> = {}) => {
    const next = new URLSearchParams();
    next.set('sekme', sekme);
    for (const [k, v] of Object.entries(extra)) next.set(k, v);
    setParams(next, { replace: false });
  };
  return (
    <>
      <PageHeader
        title={translate('Merkez ofis muhasebesi')}
        subtitle={translate('Genel merkez ile şubeler arasındaki cari hesap, şubeler arası mahsup, ortak gider dağıtımı, dönem ekstresi ve şube ücret faturaları.')}
        action={
          <Stack direction="row" spacing={1}>
            <Chip size="small" label={translate('Artı bakiye: şubenin merkeze borcu')} />
          </Stack>
        }
      />
      <Tabs value={tab} onChange={(_, v: string) => go(v)} variant="scrollable" allowScrollButtonsMobile sx={{ mb: 2 }} aria-label={translate('Merkez ofis bölümleri')}>
        {MERKEZ_TABS.map((t) => (
          <Tab key={t.value} value={t.value} label={translate(t.label)} />
        ))}
      </Tabs>
      {tab === 'cari' && <BalancesTab onStatement={(r) => go('ekstre', { sube: r.branchId, ...periodOf(r.lastEntryDate) })} />}
      {tab === 'ekstre' && <StatementTab />}
      {tab === 'ucretler' && <FeesTab />}
      {tab === 'faturalar' && <BillsTab />}
      {tab === 'cari' && (
        <Alert severity="info" sx={{ mt: 2 }} action={<Button size="small" onClick={() => go('faturalar')}>{translate('Faturalara git')}</Button>}>
          {translate('Ücret faturası kesilince tutarı şubenin carisine borç olarak yazılır; fatura iptal edilirse hareket de iptal olur.')}
        </Alert>
      )}
    </>
  );
}
