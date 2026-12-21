/**
 * Muhasebe kapanışı: ay sonu maliyet kapanışı ve dönem kilidi, muhasebe hesap
 * planı eşlemesi, muhasebeciye aktarım dosyası (yevmiye) ve demirbaşlar.
 * İşletme düzeyinde çalışır; birden çok işletmesi olan hesapta işletme seçilir.
 */
import { Alert, Stack, Tab, Tabs } from '@mui/material';
import { useSearchParams } from 'react-router-dom';

import { Loading, PageHeader } from '../../../components/common';
import { BusinessSelect, useLedgerBranches } from '../finance/ledgerCommon';
import { AssetsTab } from './AssetsTab';
import { JournalTab } from './JournalTab';
import { MapsTab } from './MapsTab';
import { PeriodsTab } from './PeriodsTab';
import { t as translate, tx } from '../../../i18n';

export const ACCOUNTING_TABS = [
  { value: 'donem', label: tx('Dönem kapanışı') },
  { value: 'hesap-plani', label: tx('Hesap planı') },
  { value: 'aktarim', label: tx('Muhasebe aktarımı') },
  { value: 'demirbas', label: tx('Demirbaşlar') },
] as const;

export function AccountingClosePage() {
  const scope = useLedgerBranches();
  const [params, setParams] = useSearchParams();
  const tab = ACCOUNTING_TABS.some((t) => t.value === params.get('sekme')) ? (params.get('sekme') as string) : 'donem';
  const businessId = scope.businessId;
  return (
    <>
      <PageHeader
        title={translate('Muhasebe kapanışı')}
        subtitle={translate('Ay sonu maliyet kapanışı, kapanan aya yazma kilidi, muhasebeci için hesap planı eşlemesi ve aktarım dosyası, demirbaş ve zimmet takibi.')}
        action={<BusinessSelect businesses={scope.businesses} value={businessId} onChange={scope.setBusinessId} />}
      />
      <Tabs
        value={tab}
        onChange={(_, v: string) => {
          const next = new URLSearchParams(params);
          next.set('sekme', v);
          next.delete('donem');
          setParams(next, { replace: true });
        }}
        variant="scrollable"
        allowScrollButtonsMobile
        sx={{ mb: 2 }}
        aria-label={translate('Muhasebe kapanışı bölümleri')}
      >
        {ACCOUNTING_TABS.map((t) => (
          <Tab key={t.value} value={t.value} label={translate(t.label)} />
        ))}
      </Tabs>
      {scope.scope.isPending && <Loading />}
      {!scope.scope.isPending && !businessId && (
        <Stack>
          <Alert severity="info">{translate('Görebildiğiniz bir işletme yok. Gider ve kasa ya da fatura yetkisi olan bir rolle tekrar deneyin.')}</Alert>
        </Stack>
      )}
      {businessId && tab === 'donem' && <PeriodsTab key={businessId} businessId={businessId} />}
      {businessId && tab === 'hesap-plani' && <MapsTab key={businessId} businessId={businessId} />}
      {businessId && tab === 'aktarim' && <JournalTab key={businessId} businessId={businessId} />}
      {businessId && tab === 'demirbas' && <AssetsTab key={businessId} businessId={businessId} />}
    </>
  );
}
