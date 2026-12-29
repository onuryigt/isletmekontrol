/** Bütün şubelerin yemek platformları: durum, toplu açma kapama, hazırlama süresi ve istek kaydı. */
import { Alert, Box, Tab, Tabs } from '@mui/material';

import { ApiError } from '../../../../api/client';
import { ErrorAlert, Loading, PageHeader } from '../../../../components/common';
import { useUrlFilters } from '../../../../components/table/useUrlFilters';
import { t } from '../../../../i18n';
import { usePlatformOverview } from '../../../../lib/deliveryPlatforms';
import { NoUnits } from '../common';
import { PlatformMappings } from './PlatformMappings';
import { PlatformRequestLog } from './PlatformRequestLog';
import { PlatformStates } from './PlatformStates';

export function DeliveryPlatformsPage() {
  const q = usePlatformOverview();
  const { values, set } = useUrlFilters({ sekme: { default: 'subeler', valid: (v) => ['subeler', 'eslemeler', 'istekler'].includes(v) } });
  const tab = values.sekme === 'istekler' && !q.data?.requestLog ? 'subeler' : values.sekme;
  return (
    <>
      <PageHeader title={t('Yemek platformları')} subtitle={t('Bütün şubelerin platformlarını tek yerden açın, kapatın, hazırlama süresini değiştirin.')} />
      {q.isPending ? (
        <Loading />
      ) : !q.data ? (
        q.error instanceof ApiError && q.error.status === 404 ? <Alert severity="info">{t('Bu ekran sunucu sürümünüzde henüz yok.')}</Alert> : <ErrorAlert error={q.error} onRetry={() => void q.refetch()} />
      ) : !q.data.branches.length ? (
        <NoUnits />
      ) : (
        <>
          <Tabs value={tab} onChange={(_, v: string) => set({ sekme: v })} aria-label={t('Yemek platformları bölümleri')} data-tour="g-platform-bolumler" sx={{ mb: 2 }}>
            <Tab value="subeler" label={t('Şubeler')} />
            <Tab value="eslemeler" label={t('Eşlemeler')} />
            {q.data.requestLog && <Tab value="istekler" label={t('İstek kaydı')} />}
          </Tabs>
          {q.isError && (
            <Box sx={{ mb: 2 }}>
              <ErrorAlert error={q.error} onRetry={() => void q.refetch()} />
            </Box>
          )}
          {tab === 'istekler' ? <PlatformRequestLog branches={q.data.branches} /> : tab === 'eslemeler' ? <PlatformMappings branches={q.data.branches} /> : <PlatformStates data={q.data} />}
        </>
      )}
    </>
  );
}
