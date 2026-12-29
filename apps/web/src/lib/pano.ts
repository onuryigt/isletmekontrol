/**
 * 51. aşama pano sorguları: dönem görünümü, kasa verisi tazeliği, canlı
 * şerit, durum akışı ve kayıt araması. Tipler burada (ortak api/types.ts
 * dosyasıyla çakışmasın).
 */
import { useQuery } from '@tanstack/react-query';
import { useSession } from './session';
import { ApiError } from '../api/client';
import type { DailyOverview, SalesCurrency } from '../api/types';
import { useAccountQuery } from './queries';
import { t, tx } from '../i18n';

export type PanoPreset = 'today' | 'yesterday' | 'thisWeek' | 'lastWeek' | 'thisMonth' | 'lastMonth' | 'last7' | 'last30' | 'custom';
export const PANO_PRESETS: PanoPreset[] = ['today', 'yesterday', 'thisWeek', 'lastWeek', 'thisMonth', 'lastMonth', 'last7', 'last30', 'custom'];
export const PANO_MAX_DAYS = 92;

export interface PanoPeriodInfo {
  preset: PanoPreset;
  label: string;
  from: string;
  to: string;
  days: number;
  previous: { from: string; to: string; days: number };
  includesToday: boolean;
}

export interface PanoBranchSales {
  id: string;
  name: string;
  businessId: string;
  businessName: string;
  net: number;
  receipts: number;
  avgBasket: number;
  previousNet: number;
  changePct: number | null;
}

export interface PanoLaborBranch {
  id: string;
  name: string;
  businessName: string;
  cost: number;
  minutes: number;
  plannedCost: number;
  previousCost: number;
  changePct: number | null;
  ratio: number | null;
  previousRatio: number | null;
}

export interface PanoWeek {
  week: string;
  net: number;
  partial: boolean;
}

type OverviewCurrency = Pick<DailyOverview, 'currency' | 'currencies' | 'currencyTotals' | 'laborCurrency' | 'laborCurrencies'>;

/** Eski yanıtlar iki alanı da göndermez. Açıkça null gelen birimi oran hesabında kullanma. */
export function canCompareLabor(d: OverviewCurrency): boolean {
  return d.currency !== null && d.laborCurrency !== null && (d.currency ?? 'TRY') === (d.laborCurrency ?? 'TRY');
}

export interface BranchMover {
  id: string;
  name: string;
  businessName: string;
  net: number;
  previousNet: number;
  changePct: number;
}

/** Son biten hafta, önceki haftaya göre. Listeler en çok beş şubedir, sayılar hepsini kapsar. */
export interface BranchMovers {
  comparison: { from: string; to: string; previousFrom: string; previousTo: string };
  /** Bu yüzdeye kadar değişen şube aynı kaldı sayılır; eski sunucuda yoktur. */
  flatPct?: number;
  risingCount: number;
  fallingCount: number;
  unchangedCount: number;
  notComparedCount: number;
  rising: BranchMover[];
  falling: BranchMover[];
  notCompared: { id: string; name: string; businessName: string; reason: 'NO_SALES_LAST_WEEK' | 'NO_POSITIVE_BASE' | 'NO_SALES_PREVIOUS_WEEK' | 'NO_SALES' }[];
}

export interface PanoPeriod extends OverviewCurrency {
  period: PanoPeriodInfo;
  timeZone: string;
  asOf: string;
  sameTimeCompared: boolean;
  sales: {
    total: { net: number; previousNet: number; changePct: number | null; receipts: number; avgBasket: number };
    branches: PanoBranchSales[];
    daily: { day: string; net: number; previousDay: string | null; previousNet: number | null }[];
    /** Günün saatine göre 24 satır; iadesi çok saatte `net` eksi olabilir. */
    hourly?: { hour: number; net: number; receipts: number; previousNet: number }[];
  } | null;
  /** Seçilen dönemden bağımsız, şu an. */
  openNow?: { tables: number; tickets: number } | null;
  labor: {
    total: { cost: number; previousCost: number; minutes: number; changePct: number | null; ratio: number | null; previousRatio: number | null };
    branches: PanoLaborBranch[];
    missingRates: { membershipId: string; personName: string }[];
  } | null;
  trend: {
    weeks: PanoWeek[];
    weekChangePct: number | null;
    lastWeekRank: number | null;
    best: PanoWeek | null;
    worst: PanoWeek | null;
    fourWeekChangePct: number | null;
    sentence: string;
    topRiser: { id: string; name: string; changePct: number } | null;
    topFaller: { id: string; name: string; changePct: number } | null;
    /** Tek şubede `null`, eski sunucuda yoktur. */
    movers?: BranchMovers | null;
  } | null;
}

export type FreshnessState = 'FRESH' | 'LATE' | 'STALE' | 'NEVER' | 'ERROR';

export interface BranchSignalRow {
  limitMinutes?: number | null;
  branchId: string;
  lastSaleAt: string | null;
  late: boolean;
  openNow: boolean | null;
  state: FreshnessState | 'PAUSED' | 'NO_SOURCE';
}

export interface PanoFreshness {
  branches?: BranchSignalRow[];
  asOf: string;
  sources: {
    id: string;
    name: string;
    kind: string;
    branchName: string | null;
    lastDataAt: string | null;
    minutesSince: number | null;
    staleAfterMinutes: number | null;
    state: FreshnessState;
    error: string | null;
  }[];
  counts: Record<FreshnessState, number>;
}

export interface PanoPulse extends SalesCurrency {
  asOf: string;
  inside: number | null;
  todayNet: number | null;
  lastSaleAt: string | null;
}

export interface ActivityItem {
  id: string;
  at: string;
  action: string;
  label: string;
  category: string;
  categoryLabel: string;
  actorName: string;
  actorUserId: string | null;
  mine: boolean;
  branchName: string | null;
  subject: string | null;
  entityType: string;
}

export interface ActivityList {
  items: ActivityItem[];
  nextBefore: string | null;
  categories: { key: string; label: string }[];
  scanned: number;
}

export type SearchType = 'person' | 'business' | 'branch' | 'task' | 'receipt' | 'party' | 'invoice' | 'product';

export interface SearchHit {
  type: SearchType;
  id: string;
  title: string;
  subtitle: string | null;
  link: string;
}

export interface SearchResult {
  q: string;
  groups: { type: SearchType; label: string; items: SearchHit[] }[];
  total: number;
}

export function qs(params: Record<string, string | number | undefined | null>) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : '';
}

/** Kart yalnız uç yoksa (eski sunucu ya da test) sessizce gizlenir; diğer hatalar gösterilir. */
export const isMissing = (err: unknown) => err instanceof ApiError && (err.status === 404 || err.status === 403);

export interface PanoFilter {
  preset: PanoPreset;
  from?: string;
  to?: string;
  branchId?: string;
}

const periodQs = (f: PanoFilter) => qs({ preset: f.preset, from: f.preset === 'custom' ? f.from : undefined, to: f.preset === 'custom' ? f.to : undefined, branchId: f.branchId });

export const usePanoPeriod = (f: PanoFilter, enabled = true) => useAccountQuery<PanoPeriod>('pano-period', `/overview/period${periodQs(f)}`, enabled, [f.preset, f.from, f.to, f.branchId]);
/** Aynı dönem, başka "aynı kaldı" sınırıyla; yalnız sınırı bildiren sunucuya sorulur. */
export const usePanoMovers = (f: PanoFilter, flatPct: number, enabled: boolean) =>
  useAccountQuery<PanoPeriod>('pano-period', `/overview/period${periodQs(f)}&flatPct=${flatPct}`, enabled, [f.preset, f.from, f.to, f.branchId, flatPct]);
export const usePanoFreshness = (branchId: string | undefined, enabled = true) =>
  useAccountQuery<PanoFreshness>('pano-freshness', `/overview/freshness${qs({ branchId })}`, enabled, [branchId]);
// Genel özet 50 satırla sınırlı. Raporda görünen şubeleri hesap ve süzgeçle birlikte sorgula.
export function useBranchFreshness(ids: (string | undefined)[], branchId?: string, businessId?: string) {
  const { api, accountId } = useSession();
  const selected = [...new Set(ids.filter((id): id is string => !!id))].sort();
  return useQuery({
    queryKey: ['pano-freshness', accountId, branchId, businessId, selected],
    enabled: !!accountId && selected.length > 0,
    queryFn: async () => {
      const branches: BranchSignalRow[] = [];
      let first: PanoFreshness | undefined;
      for (let i = 0; i < selected.length; i += 100) {
        const group = selected.slice(i, i + 100);
        const page = await api.get<PanoFreshness>('/overview/freshness' + qs({ branchId, businessId, branchIds: group.join(',') }));
        if (!page.branches) return null;
        first ??= page;
        branches.push(...page.branches.filter(row => group.includes(row.branchId)));
      }
      return first ? { ...first, branches } : null;
    },
  });
}

export const usePanoPulse = (enabled = true) => useAccountQuery<PanoPulse>('pano-pulse', '/overview/pulse', enabled);

export interface ActivityFilter {
  category?: string;
  from?: string;
  to?: string;
  branchId?: string;
  before?: string;
  limit?: number;
}
export const useActivity = (f: ActivityFilter, enabled = true) =>
  useAccountQuery<ActivityList>('activity', `/overview/activity${qs({ ...f })}`, enabled, [f.category, f.from, f.to, f.branchId, f.before, f.limit]);

export const useRecordSearch = (q: string, enabled = true) => useAccountQuery<SearchResult>('search', `/search${qs({ q })}`, enabled && q.trim().length >= 2, [q.trim()]);

export const FRESHNESS_LABEL: Record<FreshnessState, string> = {
  FRESH: tx('Güncel'),
  LATE: tx('Gecikmeli'),
  STALE: tx('Veri gelmiyor'),
  NEVER: tx('Hiç veri gelmedi'),
  ERROR: tx('Bağlantı hatası'),
};

/** "12 dk önce", "3 sa önce", "2 gün önce". */
export function agoText(minutes: number | null): string {
  if (minutes === null) return t('hiç');
  if (minutes < 1) return t('az önce');
  if (minutes < 60) return t('{minutes} dk önce', { minutes });
  if (minutes < 48 * 60) return t('{floor} sa önce', { floor: Math.floor(minutes / 60) });
  return t('{floor} gün önce', { floor: Math.floor(minutes / 1440) });
}
