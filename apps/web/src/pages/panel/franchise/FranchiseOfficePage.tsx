/**
 * Merkez ofis muhasebesi (k-merkez): genel merkez ile şubeler arasındaki cari,
 * şubeler arası mahsup, ortak gider dağıtımı, dönem ekstresi ve şube onayı,
 * şube ücret çizelgesi (royalty, hizmet, pazarlama payı) ve dönem faturaları.
 */
import { Alert, Button, Chip, Stack, Tab, Tabs } from '@mui/material';
import { useSearchParams } from 'react-router-dom';

import { PageHeader } from '../../../components/common';
import { BalancesTab } from './BalancesTab';
import { BillsTab } from './BillsTab';
import { FeesTab } from './FeesTab';
import { StatementTab } from './StatementTab';

export const MERKEZ_TABS = [
  { value: 'cari', label: 'Şube carileri' },
  { value: 'ekstre', label: 'Dönem ekstresi' },
  { value: 'ucretler', label: 'Ücret çizelgesi' },
  { value: 'faturalar', label: 'Dönem faturaları' },
] as const;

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
        title="Merkez ofis muhasebesi"
        subtitle="Genel merkez ile şubeler arasındaki cari hesap, şubeler arası mahsup, ortak gider dağıtımı, dönem ekstresi ve şube ücret faturaları."
        action={
          <Stack direction="row" spacing={1}>
            <Chip size="small" label="Artı bakiye: şubenin merkeze borcu" />
          </Stack>
        }
      />
      <Tabs value={tab} onChange={(_, v: string) => go(v)} variant="scrollable" allowScrollButtonsMobile sx={{ mb: 2 }} aria-label="Merkez ofis bölümleri">
        {MERKEZ_TABS.map((t) => (
          <Tab key={t.value} value={t.value} label={t.label} />
        ))}
      </Tabs>
      {tab === 'cari' && <BalancesTab onStatement={(branchId) => go('ekstre', { sube: branchId })} />}
      {tab === 'ekstre' && <StatementTab />}
      {tab === 'ucretler' && <FeesTab />}
      {tab === 'faturalar' && <BillsTab />}
      {tab === 'cari' && (
        <Alert severity="info" sx={{ mt: 2 }} action={<Button size="small" onClick={() => go('faturalar')}>Faturalara git</Button>}>
          Ücret faturası kesilince tutarı şubenin carisine borç olarak yazılır; fatura iptal edilirse hareket de iptal olur.
        </Alert>
      )}
    </>
  );
}
