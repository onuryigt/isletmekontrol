/**
 * Üretim (merkez mutfak): iş emirleri, üretim planı, parçalama, sürümlü üretim
 * reçeteleri ve onayları, üretim hatları ve reçete kategorileri. Sekme
 * adreste (?sekme=) tutulur; bağlantı paylaşılınca aynı görünüm açılır.
 */
import { Tab, Tabs } from '@mui/material';

import { ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { canAny } from '../../../lib/permissions';
import { PRODUCTION_TABS, type ProductionTab, usePendingVersions, useProductionRecipes } from '../../../lib/production';
import { useAccess } from '../../../lib/session';
import { BranchSelect, BusinessSelect, Filters, useStockScope, useUrlParam } from '../stock/common';
import { CuttingsTab } from './Cuttings';
import { PlansTab } from './Plans';
import { PendingTab, RecipesTab } from './Recipes';
import { CategoriesTab, LinesTab } from './Setup';
import { WorkOrdersTab } from './WorkOrders';
import { t as translate } from '../../../i18n';

export default function ProductionPage() {
  const scope = useStockScope();
  const access = useAccess();
  const [raw, setTab] = useUrlParam('sekme', 'is-emirleri');
  const tab: ProductionTab = PRODUCTION_TABS.some((t) => t.key === raw) ? (raw as ProductionTab) : 'is-emirleri';
  const pending = usePendingVersions(scope.businessId);
  const recipes = useProductionRecipes(tab === 'onay' ? scope.businessId : undefined);
  const pendingCount = pending.data?.items.length ?? 0;
  const canManageLines = canAny(access.data, ['PRODUCTION_MANAGE']);

  return (
    <>
      <PageHeader title={translate('Üretim')} subtitle={translate('Merkez mutfak: iş emri, plan ve kapasite, parçalama, sürümlü reçete ve onay, üretim hatları.')} />
      <Filters>
        <BusinessSelect scope={scope} />
        <BranchSelect branches={scope.branches} value={scope.branchId} onChange={scope.setBranchId} allLabel={translate('Bütün şubeler')} />
      </Filters>
      <Tabs value={tab} onChange={(_, v) => setTab(v)} sx={{ mb: 2 }} variant="scrollable" allowScrollButtonsMobile aria-label={translate('Üretim bölümleri')}>
        {PRODUCTION_TABS.map((t) => (
          <Tab key={t.key} value={t.key} label={t.key === 'onay' && pendingCount ? `${translate(t.label)} (${pendingCount})` : translate(t.label)} />
        ))}
      </Tabs>
      {scope.list.isPending ? (
        <Loading rows={3} />
      ) : scope.list.isError ? (
        <ErrorAlert error={scope.list.error} onRetry={() => scope.list.refetch()} />
      ) : tab === 'plan' ? (
        <PlansTab scope={scope} />
      ) : tab === 'parcalama' ? (
        <CuttingsTab scope={scope} />
      ) : tab === 'receteler' ? (
        <RecipesTab businessId={scope.businessId} />
      ) : tab === 'onay' ? (
        <PendingTab businessId={scope.businessId} canApprove={!!recipes.data?.canApprove} />
      ) : tab === 'hatlar' ? (
        <LinesTab scope={scope} canManage={canManageLines} />
      ) : tab === 'kategoriler' ? (
        <CategoriesTab businessId={scope.businessId} />
      ) : (
        <WorkOrdersTab scope={scope} />
      )}
    </>
  );
}
