/** Önceden ödenen ürün paketleri (docs/sozlesme/urun-paketi.md). Tutarlar kuruştur. */
import { useQuery } from '@tanstack/react-query';

import type { Status } from '../components/ui';
import { tx } from '../i18n';
import { financeQs } from './finance';
import { useSession } from './session';

export const PACKAGES_ROOT = '/pos/packages';
export const PACKAGES_INVALIDATE = ['item-packages', 'package-grants', 'package-report'];

export interface Named { id: string; name: string }
export interface ItemPackage {
  id: string; menuItemId: string; name: string; /** Satılan ürünün görseli; eski sunucuda yok. */ imageUrl?: string | null; price: number | null; separately?: number | null; itemArchived: boolean; items: Named[]; categories: Named[];
  quantity: number; dailyLimit: number | null; validDays: number | null; archived: boolean; sold: number; activeCount: number; leftTotal: number;
}
export type GrantState = 'ACTIVE' | 'USED' | 'EXPIRED' | 'SUSPENDED';
export type GrantFilter = GrantState | 'SOON' | 'UNASSIGNED';
export interface PackageGrant {
  id: string; packageId: string; name: string; member: (Named & { code: string | null }) | null; state: GrantState;
  total: number; used: number; left: number; dailyLimit: number | null; usedToday: number; leftToday: number;
  expiresOn: string | null; daysLeft: number | null; soldAt: string; ticketId: string; ticketNumber: number; branch: Named; note: string | null;
}
export interface PackageGrants { soonDays: number; counts: Record<GrantFilter | 'ALL', number>; page: number; pageSize: number; count: number; grants: PackageGrant[] }

export const GRANT_STATE: Record<GrantState, { label: string; status: Status }> = {
  ACTIVE: { label: tx('Kullanımda'), status: 'ontrack' },
  USED: { label: tx('Hakkı bitti'), status: 'locked' },
  EXPIRED: { label: tx('Süresi doldu'), status: 'behind' },
  SUSPENDED: { label: tx('Askıda'), status: 'critical' },
};

function usePackages<T>(name: string, path: string, enabled: boolean) {
  const { api, accountId } = useSession();
  return useQuery({ queryKey: [name, accountId, path], queryFn: () => api.get<T>(path), enabled: enabled && !!accountId });
}
export const useItemPackages = (businessId: string | undefined) => usePackages<{ packages: ItemPackage[]; /** Rapor ucu olan sunucu. */ report?: boolean }>('item-packages', `${PACKAGES_ROOT}${financeQs({ businessId })}`, !!businessId);
export const usePackageGrants = (f: { businessId: string; state?: string; packageId?: string; q?: string; page: number }) =>
  usePackages<PackageGrants>('package-grants', `${PACKAGES_ROOT}/grants${financeQs({ ...f, page: f.page ? String(f.page) : undefined })}`, true);

export interface SaleSums { sold: number; revenue: number; used: number; usedValue: number }
export interface PackageSums extends SaleSums { left: number; leftValue: number; expired: number; expiredValue: number }
export interface PackageReportData { from: string; to: string; currency: string; total: PackageSums; packages: (Named & PackageSums)[]; branches: (Named & SaleSums)[] }
/** Sunucunun bir seferde okuduğu en uzun dönem. */
export const PACKAGE_REPORT_MAX_DAYS = 366;
export const usePackageReport = (qs: string, enabled: boolean) => usePackages<PackageReportData>('package-report', `${PACKAGES_ROOT}/report${qs}`, enabled);
