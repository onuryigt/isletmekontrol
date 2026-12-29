import type { PermissionKey } from '../../../lib/permissions';
import { tx } from '../../../i18n';

export interface MarketItem {
  /** Standart abonelikte gelir, ayrıca satılmaz. */
  standard?: boolean;
  open?: boolean;
  key: string;
  label: string;
  description: string;
  category: string;
  version: string;
  status: 'available' | 'pilot' | 'unverified';
  requires: string[];
  entitled: boolean;
  enabled: boolean;
  monthlyKurus: number | null;
  actionPath: string | null;
  actionPermission: PermissionKey | null;
  prerequisites: string[];
  basis?: 'TRIAL' | 'ACCOUNT' | 'SUBSCRIPTION' | null;
}
export interface Catalog {
  version: string;
  purchasePath: string;
  canPurchase: boolean;
  vatPercent: number;
  modules: MarketItem[];
  integrations: MarketItem[];
}
export type Entry = MarketItem & { kind: 'module' | 'integration'; descriptionRevision?: number };
export interface Branch { id: string; businessName: string; name: string }
export interface Policy { branchId: string; modules: { key: string; enabled: boolean }[] }
export interface Installation {
  key: string;
  version: string;
  previousVersion: string | null;
  enabled: boolean;
  revision: number;
  updatedAt: string;
}
export interface Installs {
  branchId: string;
  items: Installation[];
  descriptions?: {key: string; revision: number; description: string}[];
}
export const installPath = (id: string) => '/modules/branches/' + encodeURIComponent(id) + '/market/installations';
export const branchLabel = (branch: Branch) => branch.businessName + ' · ' + branch.name;
export const labels = { available: tx('Katalogda'), pilot: tx('Pilot'), unverified: tx('Doğrulama bekliyor') };
export const plans = { TRIAL: tx('Deneme'), ACCOUNT: tx('Hesaba dahil'), SUBSCRIPTION: tx('Abonelikte') };
export const newer = (next: string, current: string) => {
  const parts = current.split('.').map(Number);
  const diff = next.split('.').map((value, index) => Number(value) - parts[index]);
  return (diff.find(v => v !== 0) ?? 0) > 0;
};
export const searchKey = (s: string) => s.toLocaleLowerCase('tr').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replaceAll('ı', 'i'); // i18n-ignore: arama sadeleştirme
export const enabledHere = (policy: Policy, key: string) => policy.modules.some(row => row.key === key && row.enabled);
