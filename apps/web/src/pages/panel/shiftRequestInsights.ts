/** Vardiya talepleri sayfası için saf hesaplar (derinlik turu). */
import type { ShiftRequest, ShiftRequestType } from '../../api/types';
import { t } from '../../i18n';

const HOUR = 3_600_000;

/** Açık talep bu kadar saat içinde kendiliğinden kapanacaksa acildir. */
export const URGENT_HOURS = 24;

export function hoursLeft(r: Pick<ShiftRequest, 'expiresAt'>, now: Date): number | null {
  if (!r.expiresAt) return null;
  return (new Date(r.expiresAt).getTime() - now.getTime()) / HOUR;
}

export const isUrgent = (r: ShiftRequest, now: Date) => {
  if (r.status !== 'PENDING' && r.status !== 'PENDING_PEER') return false;
  const h = hoursLeft(r, now);
  return h !== null && h >= 0 && h <= URGENT_HOURS;
};

/** "45 dk", "5 sa", "2 gün". */
export function durationText(hours: number): string {
  if (hours < 1) return t('{n} dk', { n: Math.max(1, Math.round(hours * 60)) });
  if (hours < 48) return t('{n} sa', { n: Math.round(hours) });
  return t('{n} gün', { n: Math.round(hours / 24) });
}

function median(xs: number[]): number | null {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export interface RequestStats {
  toDecide: number;
  urgentToDecide: number;
  elsewhere: number;
  decided: number;
  approved: number;
  rejected: number;
  expired: number;
  approvalPct: number | null;
  medianDecisionHours: number | null;
}

export function requestStats(open: ShiftRequest[], done: ShiftRequest[], now: Date): RequestStats {
  const mine = open.filter((r) => r.status === 'PENDING' && r.canDecide);
  const approved = done.filter((r) => r.status === 'APPROVED').length;
  const rejected = done.filter((r) => r.status === 'REJECTED').length;
  const decided = approved + rejected;
  const times = done
    .filter((r) => (r.status === 'APPROVED' || r.status === 'REJECTED') && r.decidedAt)
    .map((r) => (new Date(r.decidedAt!).getTime() - new Date(r.createdAt).getTime()) / HOUR)
    .filter((h) => h >= 0);
  return {
    toDecide: mine.length,
    urgentToDecide: mine.filter((r) => isUrgent(r, now)).length,
    elsewhere: open.length - mine.length,
    decided,
    approved,
    rejected,
    expired: done.filter((r) => r.status === 'EXPIRED').length,
    approvalPct: decided ? Math.round((approved / decided) * 100) : null,
    medianDecisionHours: median(times),
  };
}

export type TypeFilter = 'ALL' | ShiftRequestType;
export const REQUEST_TYPES: ShiftRequestType[] = ['CHANGE', 'SWAP', 'HANDOVER'];

export function typeCounts(list: ShiftRequest[]): Record<ShiftRequestType, number> {
  const c: Record<ShiftRequestType, number> = { CHANGE: 0, SWAP: 0, HANDOVER: 0 };
  for (const r of list) c[r.type] += 1;
  return c;
}

/** Tür ve arama (talep eden, karşı taraf, şube). */
export function filterRequests(list: ShiftRequest[], q: string, type: TypeFilter): ShiftRequest[] {
  const needle = q.trim().toLocaleLowerCase('tr');
  return list.filter((r) => {
    if (type !== 'ALL' && r.type !== type) return false;
    if (!needle) return true;
    return [r.requesterName, r.targetName, r.branchName, r.targetBranchName].some((s) => s?.toLocaleLowerCase('tr').includes(needle));
  });
}

export interface RequesterRow {
  id: string;
  name: string;
  total: number;
  open: number;
  approved: number;
  rejected: number;
  expired: number;
}

/** Kim ne sıklıkla talep ediyor: açık + son 30 gün, en çok talep eden önce. */
export function byRequester(open: ShiftRequest[], done: ShiftRequest[]): RequesterRow[] {
  const rows = new Map<string, RequesterRow>();
  for (const r of [...open, ...done]) {
    const row = rows.get(r.requesterId) ?? { id: r.requesterId, name: r.requesterName, total: 0, open: 0, approved: 0, rejected: 0, expired: 0 };
    row.total += 1;
    if (r.status === 'PENDING' || r.status === 'PENDING_PEER') row.open += 1;
    if (r.status === 'APPROVED') row.approved += 1;
    if (r.status === 'REJECTED' || r.status === 'DECLINED') row.rejected += 1;
    if (r.status === 'EXPIRED') row.expired += 1;
    rows.set(r.requesterId, row);
  }
  return [...rows.values()].sort((a, b) => b.total - a.total || a.name.localeCompare(b.name, 'tr'));
}
