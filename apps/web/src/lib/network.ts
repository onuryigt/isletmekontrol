/**
 * Şube ağı (genel merkez ağ yönetimi): yanıt tipleri ve sorgular. Tutarlar
 * kuruştur, günler YYYY-AA-GG.
 */
import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';

import { useAccountQuery } from './queries';
import { useSession } from './session';
import { t, tx } from '../i18n';

export type BranchStatus = 'PLANNED' | 'OPENING' | 'ACTIVE' | 'RENOVATION' | 'TEMP_CLOSED' | 'CLOSED';

export const STATUS_TONE: Record<BranchStatus, 'info' | 'ontrack' | 'ahead' | 'behind' | 'critical' | 'locked'> = {
  PLANNED: 'info',
  OPENING: 'info',
  ACTIVE: 'ahead',
  RENOVATION: 'behind',
  TEMP_CLOSED: 'behind',
  CLOSED: 'locked',
};

export const STATUS_LABEL: Record<BranchStatus, string> = {
  PLANNED: tx('Planlandı'),
  OPENING: tx('Açılış hazırlığında'),
  ACTIVE: tx('Açık'),
  RENOVATION: tx('Tadilatta'),
  TEMP_CLOSED: tx('Geçici kapalı'),
  CLOSED: tx('Kapandı'),
};

export interface Compliance {
  requiredCount: number;
  met: number;
  percent: number;
  missing: string[];
  expired: string[];
  expiring: number;
}

export interface Progress {
  total: number;
  done: number;
  percent: number;
  overdueCount: number;
  maxLateDays: number;
  daysToTarget: number | null;
  atRisk: boolean;
  phases: { phase: string; total: number; done: number; overdue: number }[];
}

export interface NetworkBranch {
  branchId: string;
  branchName: string;
  businessId: string;
  businessName: string;
  regionId: string | null;
  regionName: string | null;
  areaId: string | null;
  areaName: string | null;
  formatId: string | null;
  formatName: string | null;
  status: BranchStatus;
  statusLabel: string;
  statusSince: string | null;
  nextStatuses: BranchStatus[];
  openedOn: string | null;
  ageDays: number | null;
  areaM2: number | null;
  seats: number | null;
  phone: string | null;
  managerMembershipId: string | null;
  managerName: string | null;
  note: string | null;
  compliance: Compliance;
  opening: ({ id: string; name: string } & Progress) | null;
  canEdit: boolean;
}

export interface NetworkRegion {
  id: string;
  name: string;
  code: string | null;
  parentId: string | null;
  managerMembershipId: string | null;
  managerName: string | null;
  branchCount: number;
}

export interface NetworkOverview {
  today: string;
  canManageNetwork: boolean;
  regions: NetworkRegion[];
  formats: { id: string; name: string; description: string | null; branchCount: number }[];
  branches: NetworkBranch[];
  statuses: { key: BranchStatus; label: string; count: number }[];
}

export interface StatusChange {
  id: string;
  fromStatus: BranchStatus | null;
  fromLabel: string | null;
  toStatus: BranchStatus;
  toLabel: string;
  effectiveOn: string;
  durationDays: number;
  reason: string | null;
  changedByName: string | null;
}

export interface RegionSalesRow {
  key: string;
  regionName: string;
  areaName: string | null;
  branches: number;
  revenue: number;
  tickets: number;
  previous: number;
  averagePerBranch: number;
  averageTicket: number;
  sharePct: number;
  changePct: number | null;
}

export interface RegionSales {
  from: string;
  to: string;
  previous: { from: string; to: string };
  total: number;
  regions: RegionSalesRow[];
  areas: RegionSalesRow[];
  branches: { branchId: string; branchName: string; regionName: string | null; areaName: string | null; revenue: number; tickets: number; previous: number; changePct: number | null }[];
}

export interface OpeningStep {
  id: string;
  phase: string;
  title: string;
  position: number;
  assigneeMembershipId: string | null;
  assigneeName: string | null;
  dueOn: string | null;
  doneAt: string | null;
  taskId: string | null;
  note: string | null;
  late: boolean;
}

export interface OpeningProject {
  id: string;
  branchId: string;
  branchName: string;
  name: string;
  targetOn: string | null;
  status: 'ACTIVE' | 'DONE' | 'CANCELLED';
  ownerMembershipId: string | null;
  ownerName: string | null;
  note: string | null;
  completedAt: string | null;
  canEdit: boolean;
  progress: Progress;
  steps: OpeningStep[];
}

export type DocStatus = 'NO_EXPIRY' | 'VALID' | 'EXPIRING' | 'EXPIRED';

export interface BranchDoc {
  id: string;
  branchId: string;
  branchName: string;
  kind: string;
  kindLabel: string;
  title: string;
  number: string | null;
  issuedOn: string | null;
  expiresOn: string | null;
  warnDays: number;
  note: string | null;
  status: DocStatus;
  daysLeft: number | null;
  hasFile: boolean;
  fileName: string | null;
  canEdit: boolean;
}

export interface BranchDocs {
  kinds: { key: string; label: string; required: boolean; hasExpiry: boolean }[];
  counts: { expired: number; expiring: number; total: number };
  documents: BranchDoc[];
  compliance: ({ branchId: string; branchName: string } & Compliance)[];
}

export const DOC_STATUS: Record<DocStatus, { label: string; tone: 'ahead' | 'behind' | 'critical' | 'ontrack' }> = {
  EXPIRED: { label: tx('Süresi doldu'), tone: 'critical' },
  EXPIRING: { label: tx('Süresi yaklaşıyor'), tone: 'behind' },
  VALID: { label: tx('Geçerli'), tone: 'ahead' },
  NO_EXPIRY: { label: tx('Süresiz'), tone: 'ontrack' },
};

export interface LaunchBranch {
  branchId: string;
  branchName: string;
  manual: { item: string; done: boolean; at: string | null; by: string | null }[];
  auto: { key: string; label: string; ok: boolean; hint?: string }[];
  total: number;
  done: number;
  percent: number;
  ready: boolean;
  readyAt: string | null;
  canMark: boolean;
}

export interface Launch {
  id: string;
  name: string;
  description: string | null;
  itemId: string | null;
  itemName: string | null;
  launchOn: string;
  daysLeft: number;
  status: 'PLANNED' | 'LIVE' | 'CANCELLED';
  /** Lansman günü gelince kasada kendiliğinden satışa açılır. */
  autoLive: boolean;
  liveAt: string | null;
  liveByName: string | null;
  checklist: string[];
  branchCount: number;
  readyCount: number;
  atRisk: string[];
  branches: LaunchBranch[];
  canManage: boolean;
}

export interface Dispatch {
  id: string;
  title: string;
  targetLabel: string;
  branchCount: number;
  dueAt: string | null;
  createdByName: string | null;
  createdAt: string;
  visible: number;
  done: number;
  late: number;
  percent: number;
  approvalRequired?: boolean;
  /** Merkezin onayını bekleyen şube sayısı. */
  awaitingApproval?: number;
  branches: { taskId: string; branchId: string; branchName: string; status: 'OPEN' | 'DONE'; completedAt: string | null; late: boolean; awaitingApproval?: boolean }[];
}

export interface Target {
  branchIds?: string[];
  regionIds?: string[];
  formatIds?: string[];
  includeInactive?: boolean;
}

export interface BranchRegion {
  branchId: string;
  regionId: string | null;
  regionName: string | null;
  areaId: string | null;
  areaName: string | null;
}

export const NETWORK_KEYS = ['network-overview', 'network-openings', 'network-documents', 'network-launches', 'network-dispatches', 'network-branch-regions', 'network-region-sales'];

export const useNetworkOverview = () => useAccountQuery<NetworkOverview>('network-overview', '/network/overview');
export const useOpenings = (enabled = true) => useAccountQuery<OpeningProject[]>('network-openings', '/network/openings', enabled);
export const useBranchDocs = (enabled = true) => useAccountQuery<BranchDocs>('network-documents', '/network/documents', enabled);
export const useLaunches = (enabled = true) => useAccountQuery<Launch[]>('network-launches', '/network/launches', enabled);
export const useDispatches = (enabled = true) => useAccountQuery<Dispatch[]>('network-dispatches', '/network/dispatches', enabled);
export const useStatusHistory = (branchId: string | null) =>
  useAccountQuery<StatusChange[]>('network-status-history', `/network/branches/${branchId}/status-history`, !!branchId, [branchId]);
export const useRegionSales = (from: string, to: string, enabled = true) =>
  useAccountQuery<RegionSales>('network-region-sales', `/network/region-sales?from=${from}&to=${to}`, enabled, [from, to]);
export const useLaunchItems = (enabled = true) => useAccountQuery<{ id: string; name: string; businessName: string }[]>('network-launch-items', '/network/launch-items', enabled);
/** Şube seçicisinde bölge kırılımı (bölge tanımı yoksa boş). */
export const useBranchRegions = (enabled = true) => useAccountQuery<BranchRegion[]>('network-branch-regions', '/network-branch-regions', enabled);

/** Şubeleri bölge (ve alan) başlıkları altında sıralar; bölgesizler sonda. */
export function groupByRegion<T extends { id: string }>(branches: readonly T[], regions: readonly BranchRegion[] | undefined): { label: string | null; items: T[] }[] {
  if (!regions?.length) return [{ label: null, items: [...branches] }];
  const of = new Map(regions.map((r) => [r.branchId, r]));
  const groups = new Map<string, T[]>();
  const none: T[] = [];
  for (const b of branches) {
    const r = of.get(b.id);
    if (!r?.regionName) {
      none.push(b);
      continue;
    }
    const label = r.areaName ? `${r.regionName} › ${r.areaName}` : r.regionName;
    groups.set(label, [...(groups.get(label) ?? []), b]);
  }
  const out = [...groups.entries()].sort(([a], [b]) => a.localeCompare(b, 'tr')).map(([label, items]) => ({ label, items }));
  if (none.length) out.push({ label: t('Bölgesiz'), items: none });
  return out;
}

/**
 * Şube seçicilerin ortak bölge kaynağı. Birden çok şube yoksa istek atmaz;
 * bölge tanımı yoksa ya da istek düşerse `undefined` döner ve seçici düz
 * liste gösterir. Sessizdir: hata yeniden denenmez, ekrana yansımaz.
 */
export function useRegionMap(branchCount: number): BranchRegion[] | undefined {
  const { api, accountId } = useSession();
  const q = useQuery({
    queryKey: ['network-branch-regions', accountId],
    queryFn: () => api.get<BranchRegion[]>('/network-branch-regions'),
    enabled: !!accountId && branchCount > 1,
    retry: false,
    staleTime: 5 * 60_000,
  });
  return q.data?.some((r) => r.regionName) ? q.data : undefined;
}

/**
 * Elle kurulmuş şube `select`'leri için seçenekler: bölge başlığı (tıklanmaz)
 * ve altında şubeler. `option` her şube için `MenuItem` döndürür.
 */
export function regionOptions<T extends { id: string }>(branches: readonly T[], regions: readonly BranchRegion[] | undefined, option: (b: T) => ReactNode, header: (label: string) => ReactNode): ReactNode[] {
  return groupByRegion(branches, regions).flatMap((g) => [...(g.label ? [header(g.label)] : []), ...g.items.map(option)]);
}
