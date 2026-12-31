import { createHash } from 'node:crypto';
import type { Access } from '../access/access';
import { moduleOfPermission } from '../modules/modules';
import { dayIn } from '../workforce/dates';
import { normalizeTr, toolMeta } from './catalog';
import { isRevenue } from './report-questions';
import type { AnsweredScope, AnsweredUnits } from './tools';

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

const DAY = /^\d{4}-\d\d-\d\d$/;
const isRange = (r: { from?: unknown; to?: unknown } | null | undefined) =>
  !!r && typeof r.from === 'string' && typeof r.to === 'string' && DAY.test(r.from) && DAY.test(r.to) && r.from <= r.to;
/** Kayıtların şu anki hâlini gösterir; geçmiş bir günün yanıtı yeniden kurulamaz. */
const LIVE_ONLY = ['daily_priorities', 'overdue_invoices'];

/**
 * Yorumlanacak yanıtın çözülmüş kapsamı: raporlarda saklanan dönem ve şube,
 * günlük özetlerde yanıtın verildiği an ve kapsadığı şubeler. Soru metni yeni saatle yeniden
 * okunmaz; kapsam bilinmiyorsa `null` döner ve yeni soru istenir.
 */
export function answeredScope(tool: string, data: unknown, now: Date): { at: Date; answered: AnsweredUnits | AnsweredScope } | null {
  const d = (data ?? {}) as { answered?: Partial<AnsweredScope>; asOf?: unknown; grounding?: unknown };
  const at = new Date(typeof d.asOf === 'string' ? d.asOf : NaN);
  if (Number.isNaN(at.getTime()) || d.grounding !== 'data') return null;
  const a = d.answered;
  if (typeof a?.units !== 'string') return null;
  // Ciro araçları tek hesaptan geçer; hepsinin dönemi ve şubesi saklanır.
  if (toolMeta(tool)?.period || isRevenue(tool)) {
    const p = a.period;
    if (!p || !isRange(p) || !isRange(p.previous) || typeof p.label !== 'string') return null;
    return { at, answered: a as AnsweredScope };
  }
  if (LIVE_ONLY.includes(tool) && dayIn(at, 'Europe/Istanbul') !== dayIn(now, 'Europe/Istanbul')) return null;
  return { at, answered: { units: a.units } };
}

interface Stored { role: string; intent: string | null; data: unknown }
/** Yorumun dayandığı rapor: yorum iletisinde raporun kapsamıyla birlikte saklanır. */
export interface Basis { tool: string; at: string }
const basisOf = (data: unknown) => (data as { basis?: Basis } | null)?.basis;

/**
 * Yorumlanacak rapor. Son yanıt da bir yorumsa onun dayandığı rapora gidilir;
 * dayanağı saklanmamış eski yorumlar atlanır. Araya başka konu girdiyse
 * `null` döner. İletiler yeniden eskiye sıralıdır.
 */
export function commentedReport(messages: Stored[]): { tool: string; data: unknown } | null {
  for (const m of messages) {
    if (m.role !== 'ASSISTANT') continue;
    const basis = basisOf(m.data);
    if (basis) return { tool: basis.tool, data: { ...(m.data as object), asOf: basis.at } };
    if (m.intent !== 'free') return m.intent ? { tool: m.intent, data: m.data } : null;
    // Birkaç rapordan yazılan yanıtın tek bir dayanağı yoktur; takip sorusunda raporlar yeniden seçilir.
    if ((m.data as { read?: unknown } | null)?.read) return null;
    // Verisiz serbest yanıt yorum değildir; önceki raporla ilgisi yoktur.
    if ((m.data as { grounding?: unknown } | null)?.grounding !== 'data') return null;
  }
  return null;
}

/** Modele verilebilen raporlar: yalnız işletme toplamları. Personelin adını, geç kalmasını ya da iznini taşıyan araç buraya eklenmez. */
export const MODEL_READABLE: readonly string[] = ['daily_priorities', 'revenue_today', 'revenue_yesterday', 'revenue_week', 'revenue_period', 'revenue_why', 'top_products_today', 'covers_today', 'payments_today', 'expenses_month', 'overdue_invoices',
  'sales_by_category', 'busiest_hours', 'cancellations', 'branch_change', 'income_expense', 'net_profit', 'profit_why', 'branch_profit', 'break_even', 'labor_cost', 'stock_value', 'purchase_savings',
  'branch_top_products', 'branch_basket', 'branch_no_sales', 'branch_list', 'menu_suggestions', 'option_sales', 'delivery_sales', 'table_history', 'weekly_deviations', 'discounts', 'cash_out', 'daily_sales', 'top_products', 'app_usage', 'app_payments', 'app_products'];

/** A follow-up analysis gets fresh aggregates, not a stale transcript, IDs
 * or person-level data. Explicit preset questions continue to cost zero. */
export function analysisTool(text: string, previous: string | null | undefined): string | null {
  if (!previous || !MODEL_READABLE.includes(previous)) return null;
  return /\b(yorumla\w*|analiz et\w*|oner\w*|neden|ne yap\w*|acikla\w*|degerlendir\w*|nasil iyilestir\w*)\b/.test(normalizeTr(text)) ? previous : null;
}
