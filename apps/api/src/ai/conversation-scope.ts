import { createHash } from 'node:crypto';
import type { Access } from '../access/access';
import { moduleOfPermission } from '../modules/modules';
import { normalizeTr } from './catalog';

/** A previously authorised report must not be passed to a model after a
 * change of role, branch, enabled module or branch module policy. */
export function conversationScope(access: Access): string {
  const units = access.directUnits();
  const permissions = Object.entries(access.permissionMap()).sort(([a], [b]) => a.localeCompare(b));
  const byModule = new Map<string, unknown>();
  for (const [key, scope] of permissions) {
    const group = (moduleOfPermission(key) ?? 'core') + '/' + scope;
    if (!byModule.has(group)) byModule.set(group, access.branchWhere(key));
  }
  return createHash('sha256').update(JSON.stringify([
    access.accountId, access.membershipId, access.roleId, access.isOwner,
    units.branchIds, units.businessIds, permissions, [...byModule],
  ], sortedIds)).digest('hex');
}

/** Kimlik listeleri veritabanından sırasız gelir; aynı kapsam her zaman aynı özeti vermeli. */
function sortedIds(_key: string, value: unknown) {
  return Array.isArray(value) && value.every((v) => typeof v === 'string') ? [...value].sort() : value;
}

export function savedScope(data: unknown): string | undefined {
  const scope = (data as { scope?: unknown } | null)?.scope;
  return typeof scope === 'string' ? scope : undefined;
}

/** A follow-up analysis gets fresh aggregates, not a stale transcript, IDs
 * or person-level data. Explicit preset questions continue to cost zero. */
export function analysisTool(text: string, previous: string | null | undefined): string | null {
  if (!previous || !['daily_priorities', 'revenue_today', 'top_products_today', 'covers_today', 'payments_today', 'expenses_month', 'overdue_invoices',
    'sales_by_category', 'busiest_hours', 'cancellations', 'branch_change', 'income_expense', 'net_profit'].includes(previous)) return null;
  return /\b(yorumla\w*|analiz et\w*|oner\w*|neden|ne yap\w*|acikla\w*|degerlendir\w*|nasil iyilestir\w*)\b/.test(normalizeTr(text)) ? previous : null;
}
