/** Bütün şubelerin yemek platformları ve platform istek kaydı. docs/sozlesme/merkez-platformlar.md, platform-istek-kaydi.md; tutarlar kuruştur. */
import { keepPreviousData, useQuery } from '@tanstack/react-query';

import { ApiError, type Api } from '../api/client';
import { tx, t as translate } from '../i18n';
import { channelLabel } from './posPriceVersions';
import { useSession } from './session';

export type PlatformState = 'OPEN' | 'CLOSED' | 'NONE';
export interface PlatformCell { platform: string; state: PlatformState; minutes: number | null; orders: number; total: number; cancelled: number; waiting: number }
export interface PlatformBranch { branchId: string; branchName: string; businessId: string; businessName: string; currency: string; today: string; platforms: PlatformCell[] }
export interface PlatformOverview { prepMinutes: number[]; maxRows: number; requestLog?: boolean; branches: PlatformBranch[] }

/** Bağlı bir şube ve platform eşleşmesi; ekrandaki bir satır. */
export interface PlatformRow extends PlatformCell { key: string; branchId: string; branchName: string; businessId: string; businessName: string; currency: string }
export type PlatformTarget = Pick<PlatformRow, 'key' | 'branchId' | 'branchName' | 'platform'>;
export interface PlatformChange { enabled?: boolean; minutes?: number }

type ServerStatus = 'CHANGED' | 'UNCHANGED' | 'SKIPPED' | 'FAILED' | 'UNKNOWN';
interface ServerRow { branchId: string; platform: string; status: ServerStatus; code?: string; message?: string }
/** `NOT_SENT`: önceki istek kesildiği için bu satır hiç gönderilmedi. */
export interface PlatformResult extends PlatformTarget { status: ServerStatus | 'NOT_SENT'; message?: string }

export const PLATFORMS_KEY = 'delivery-platforms-overview';
/** Açarken her satır platforma sorulur; küçük parça hem ilerlemeyi gösterir hem tek isteği kısa tutar. */
const CHUNK = 20;

const COURIER_LABEL: Record<string, string> = { HESAP_KURYE: 'Hesap Kurye', MAXIJETT: 'MaxiJett' };
export const platformLabel = (p: string) => COURIER_LABEL[p] ?? translate(channelLabel(p));
/** Yalnız istek kaydında görünen kurye sağlayıcıları. */
export const COURIERS = Object.keys(COURIER_LABEL);

export const STATE_LABEL: Record<Exclude<PlatformState, 'NONE'>, string> = { OPEN: tx('Açık|platform'), CLOSED: tx('Kapalı|platform') };

export function connectedRows(branches: PlatformBranch[]): PlatformRow[] {
  return branches.flatMap(({ platforms, today: _today, ...b }) => platforms.filter((p) => p.state !== 'NONE').map((p) => ({ ...b, ...p, key: `${b.branchId}:${p.platform}` })));
}

/** Farklı para birimleri toplanmaz; her birim ayrı satırdır. */
export function totalsByCurrency(rows: Pick<PlatformRow, 'currency' | 'total'>[]): { currency: string; total: number }[] {
  const sums = new Map<string, number>();
  for (const r of rows) sums.set(r.currency, (sums.get(r.currency) ?? 0) + r.total);
  return [...sums].map(([currency, total]) => ({ currency, total }));
}

/** İstek şube × platform çarpımını değiştirir; yalnız seçilen satırlar gitsin diye platform başına bölünür. */
export function changeRequests(targets: PlatformTarget[], maxRows: number): PlatformTarget[][] {
  const byPlatform = new Map<string, PlatformTarget[]>();
  for (const x of targets) byPlatform.set(x.platform, [...(byPlatform.get(x.platform) ?? []), x]);
  const size = Math.max(1, Math.min(CHUNK, maxRows));
  return [...byPlatform.values()].flatMap((list) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size)));
}

/**
 * İstekler sırayla gider. Biri kesilirse kalanlar gönderilmez; kesilen istekteki
 * satırların sonucu bilinmiyorsa öyle yazılır, istek kendiliğinden yinelenmez.
 */
export async function applyPlatformChange(api: Pick<Api, 'post'>, targets: PlatformTarget[], change: PlatformChange, maxRows: number, onProgress: (done: number) => void): Promise<PlatformResult[]> {
  const out: PlatformResult[] = [];
  let stopped = false;
  for (const part of changeRequests(targets, maxRows)) {
    if (stopped) {
      out.push(...part.map((x) => ({ ...x, status: 'NOT_SENT' as const })));
      continue;
    }
    try {
      const res = await api.post<{ results: ServerRow[] }>('/pos/delivery-platforms', { branchIds: part.map((x) => x.branchId), platforms: [part[0].platform], ...change });
      const found = new Map(res.results.map((r) => [`${r.branchId}:${r.platform}`, r]));
      out.push(...part.map((x) => ({ ...x, status: found.get(x.key)?.status ?? ('UNKNOWN' as const), message: found.get(x.key)?.message })));
    } catch (e) {
      stopped = true;
      const refused = e instanceof ApiError && e.status >= 400 && e.status < 500 && e.status !== 408;
      out.push(...part.map((x) => ({ ...x, status: refused ? ('FAILED' as const) : ('UNKNOWN' as const), message: refused ? e.message : undefined })));
    }
    onProgress(out.length);
  }
  return out;
}

export function usePlatformOverview() {
  const { api, accountId } = useSession();
  return useQuery({ queryKey: [PLATFORMS_KEY, accountId], queryFn: () => api.get<PlatformOverview>('/pos/delivery-platforms'), enabled: !!accountId, retry: false, refetchInterval: 60_000 });
}

export interface PlatformRequest {
  id: string; branchId: string; branchName: string; platform: string; kind: string; kindLabel: string;
  ok: boolean; code: string | null; reason: string | null; orders: string[]; durationMs: number; repeats: number; firstAt: string; lastAt: string;
}
export interface PlatformRequests {
  from: string; to: string; page: number; pageSize: number; total: number; errors: number; retentionDays: number;
  kinds: { kind: string; label: string }[]; items: PlatformRequest[];
}
export interface RequestFilters { from: string; to: string; branchId: string; platform: string; kind: string; result: string; order: string; page: number }

export function usePlatformRequests(f: RequestFilters) {
  const { api, accountId } = useSession();
  const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v).map(([k, v]) => [k, String(v)])).toString();
  return useQuery({ queryKey: ['delivery-platform-requests', accountId, qs], queryFn: () => api.get<PlatformRequests>(`/pos/delivery-platforms/requests?${qs}`), enabled: !!accountId, retry: false, placeholderData: keepPreviousData });
}
