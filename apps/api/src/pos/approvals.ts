/**
 * POS-4b: onay kurallarının şube başına çözümü, karar süresi, "son 30 günde
 * kaç işlem onaya düşerdi" önizlemesi ve onay geçmişinin saf yardımcıları.
 *
 * - Şube kuralı varsa o işlem için işletme kuralını ezer (kapalı şube kuralı
 *   da ezer: "bu şubede onay istemez").
 * - Karar süresi: 403 POS_APPROVAL_REQUIRED gövdesindeki `requestedAt`
 *   terminalden onaylı yeniden gönderimde geri gelir; sunucu [şimdi-2 sa,
 *   şimdi] aralığına kırpar.
 * - Önizleme yalnız kuralı tartar (`basis: 'RULE_ONLY'`): yetki ve rol limiti
 *   sebepleri sayılmaz; taslak kalem işlemleri (iptal edilen taslak, taslak
 *   adisyon iptali) olay günlüğünde tutarsız ya da `kind: 'DRAFT'` olduğundan
 *   sayılmaz.
 */
import { APPROVAL_ACTION_LABEL, ApprovalAction, CHARGE_RECORD, decide, PAYMENT_ABANDONED } from './ops-policy';

export interface RuleRow {
  action: string;
  branchId: string | null;
  enabled: boolean;
  threshold: number;
}

export interface ResolvedRule {
  enabled: boolean;
  threshold: number;
  scope: 'BRANCH' | 'BUSINESS';
}

/** Şubeye özel uzaktan onay ayarı varsa önceliklidir. Devralırsa şube, ardından işletme kuralı geçerlidir. */
export function resolveRule(rules: RuleRow[], action: string, branchId: string, overrides: Omit<RuleRow, 'branchId'>[] = []): ResolvedRule | null {
  const override = overrides.find((r) => r.action === action);
  if (override) return { enabled: override.enabled, threshold: override.threshold, scope: 'BRANCH' };
  const own = rules.find((r) => r.action === action && r.branchId === branchId);
  if (own) return { enabled: own.enabled, threshold: own.threshold, scope: 'BRANCH' };
  const biz = rules.find((r) => r.action === action && r.branchId === null);
  return biz ? { enabled: biz.enabled, threshold: biz.threshold, scope: 'BUSINESS' } : null;
}

/** Kural gevşiyor mu: kapanıyor ya da eşiği yükseliyor. */
export const loosens = (before: ResolvedRule | null, after: ResolvedRule | null) => !!before?.enabled && (!after?.enabled || after.threshold > before.threshold);

/** Karar süresinin üst sınırı (terminal saatine güvenilmez; eski istekler kırpılır). */
export const DECISION_WINDOW_MS = 2 * 3_600_000;

export function clampRequestedAt(raw: string | undefined | null, now: Date): { requestedAt: Date; decisionMs: number } | null {
  if (!raw) return null;
  const t = Date.parse(raw);
  if (Number.isNaN(t)) return null;
  const at = Math.min(now.getTime(), Math.max(now.getTime() - DECISION_WINDOW_MS, t));
  return { requestedAt: new Date(at), decisionMs: now.getTime() - at };
}

export function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Olay günlüğündeki komut → onay kuralı işlemi (önizleme). Taslak ve tutarsız olay: null. */
export function actionOfEvent(e: { type: string; amount: number | null; payload: unknown }): ApprovalAction | null {
  if (!e.amount || e.amount <= 0) return null;
  const p = (e.payload ?? {}) as Record<string, unknown>;
  switch (e.type) {
    case 'VOID_LINE':
      return p.kind === 'DRAFT' ? null : 'LINE_VOID';
    case 'WASTE_LINE':
      return 'WASTE';
    case 'UNTREAT':
    case 'TREAT':
      return 'TREAT';
    case 'REMOVE_DISCOUNT':
    case 'DISCOUNT':
      return 'DISCOUNT';
    case 'SERVICE_CHARGE':
      return p.action === 'REMOVE' ? 'DISCOUNT' : null;
    case 'PRICE_OVERRIDE':
      return 'PRICE_DROP';
    case 'CANCEL_TICKET':
      return 'TICKET_CANCEL';
    default:
      return null;
  }
}

/** Önizlemede sayılan olay türleri. */
export const PREVIEW_EVENT_TYPES = ['VOID_LINE', 'WASTE_LINE', 'TREAT', 'UNTREAT', 'DISCOUNT', 'REMOVE_DISCOUNT', 'SERVICE_CHARGE', 'PRICE_OVERRIDE', 'CANCEL_TICKET'];

const COMMAND_ACTION: Record<string, string> = {
  VOID_LINE: 'LINE_VOID',
  WASTE_LINE: 'WASTE',
  UNTREAT: 'TREAT',
  REMOVE_DISCOUNT: 'DISCOUNT',
  SERVICE_CHARGE: 'DISCOUNT',
  PRICE_OVERRIDE: 'PRICE_DROP',
  CANCEL_TICKET: 'TICKET_CANCEL',
  UNDO_MERGE: 'MERGE',
};

/** Hatalı PIN kaydı komut türüyle yazılır (ör. VOID_LINE); onay işlemine çevrilir. */
export function actionOfCommand(type: string): string {
  return COMMAND_ACTION[type] ?? type;
}

/** Onay işlemi → kayıtlarda geçebilecek değerler (süzgeç). */
export function storedActionsOf(action: string): string[] {
  return [action, ...Object.entries(COMMAND_ACTION).filter(([, a]) => a === action).map(([c]) => c)];
}

export const NON_RULE_ACTION_LABEL: Record<string, string> = { PRICE_INCREASE: 'Fiyat artırma', MOVE_TABLE: 'Masa taşıma', MERGE: 'Birleştirme', MOVE_LINES: 'Ürün taşıma', [PAYMENT_ABANDONED]: 'Ödemeyi "alınmadı" diye kapatma', [CHARGE_RECORD]: 'Başkasının aldığı ödemeyi kaydetme' };
export const actionLabel = (a: string) => APPROVAL_ACTION_LABEL[a as ApprovalAction] ?? NON_RULE_ACTION_LABEL[a] ?? a;

// ---- Önizleme ----

export interface PreviewEvent {
  action: string;
  amount: number;
  actorId: string | null;
  actorName: string;
  branchId: string;
}

export interface PreviewStats {
  count: number;
  amount: number;
  /** Gün başına ortalama adet (bir ondalık). */
  perDay: number;
  topStaff: { membershipId: string | null; name: string; count: number; amount: number }[];
}

export interface PreviewAction {
  action: string;
  label: string;
  current: PreviewStats;
  proposed: PreviewStats;
  delta: { count: number; amount: number };
}

const hits = (rule: ResolvedRule | null, action: string, amount: number) =>
  !!rule && decide({ action: action as ApprovalAction, amount, hasPermission: true, isApprover: false, limit: null, rule }).reasons.includes('RULE');

function stats(list: PreviewEvent[], days: number): PreviewStats {
  const by = new Map<string, { membershipId: string | null; name: string; count: number; amount: number }>();
  for (const e of list) {
    const k = e.actorId ?? `name:${e.actorName}`;
    const s = by.get(k) ?? { membershipId: e.actorId, name: e.actorName, count: 0, amount: 0 };
    s.count += 1;
    s.amount += e.amount;
    by.set(k, s);
  }
  return {
    count: list.length,
    amount: list.reduce((a, e) => a + e.amount, 0),
    perDay: Math.round((list.length / days) * 10) / 10,
    topStaff: [...by.values()].sort((a, b) => b.count - a.count || b.amount - a.amount || a.name.localeCompare(b.name, 'tr')).slice(0, 3),
  };
}

/**
 * Taslak kuralların etkisi. `branchId` verilirse taslak o şubenin kuralı
 * olur ve yalnız o şubenin olayları sayılır; verilmezse taslak işletme
 * kuralıdır ve kendi şube kuralı olan şubeler o kuralla tartılmaya devam eder.
 * Olaylar önceden süzülmüş olmalı (onaycıların kendi işlemleri kurala tabi değildir).
 */
export function previewRules(i: { events: PreviewEvent[]; current: RuleRow[]; overrides?: Map<string, Omit<RuleRow, 'branchId'>[]>; proposed: { action: string; enabled: boolean; threshold: number }[]; branchId: string | null; days: number }): PreviewAction[] {
  const events = i.branchId ? i.events.filter((e) => e.branchId === i.branchId) : i.events;
  return i.proposed.map((p) => {
    const mine = events.filter((e) => e.action === p.action);
    const draft: RuleRow = { action: p.action, branchId: i.branchId, enabled: p.enabled, threshold: p.threshold };
    const others = i.current.filter((r) => !(r.action === p.action && r.branchId === i.branchId));
    const cur = mine.filter((e) => hits(resolveRule(i.current, p.action, e.branchId, i.overrides?.get(e.branchId)), p.action, e.amount));
    const next = mine.filter((e) => hits(resolveRule([...others, draft], p.action, e.branchId, i.overrides?.get(e.branchId)), p.action, e.amount));
    const current = stats(cur, i.days);
    const proposed = stats(next, i.days);
    return { action: p.action, label: actionLabel(p.action), current, proposed, delta: { count: proposed.count - current.count, amount: proposed.amount - current.amount } };
  });
}

// ---- Şüpheli işaretleri (işlem günlüğü ve onay geçmişi) ----

export type SuspiciousFlag = 'PIN_FAILED' | 'CANCEL_SENT' | 'LARGE_DISCOUNT' | 'PRICE_DROP' | 'REPEATED_VOID';

/** `repeatedVoids`: aynı kişinin aynı gün (tutarlı) iptal/zayi sayısı. */
export function suspiciousFlags(e: { type: string; amount: number | null; payload: unknown }, repeatedVoids: number): SuspiciousFlag[] {
  const p = (e.payload ?? {}) as Record<string, unknown>;
  const flags: SuspiciousFlag[] = [];
  if (e.type === 'CANCEL_TICKET' && e.amount) flags.push('CANCEL_SENT');
  if (e.type === 'DISCOUNT' && typeof p.percent === 'number' && p.percent >= 30) flags.push('LARGE_DISCOUNT');
  // Çoklu kalemde fiyat değişikliği (POS-4b) `lines`, tek kalemde `from`/`to` taşır.
  const drops = Array.isArray(p.lines) ? (p.lines as { from: number; to: number }[]) : typeof p.from === 'number' && typeof p.to === 'number' ? [{ from: p.from, to: p.to }] : [];
  if (e.type === 'PRICE_OVERRIDE' && drops.some((d) => d.from > 0 && (d.from - d.to) * 100 >= 30 * d.from)) flags.push('PRICE_DROP');
  if ((e.type === 'VOID_LINE' || e.type === 'WASTE_LINE') && repeatedVoids >= 5) flags.push('REPEATED_VOID');
  return flags;
}

// ---- Sayfa imleci (en yeni önce: createdAt, id) ----

export function encodeCursor(at: Date, id: string): string {
  return Buffer.from(`${at.toISOString()}|${id}`).toString('base64url');
}

export function decodeCursor(c: string): { at: Date; id: string } | null {
  const [iso, id] = Buffer.from(c, 'base64url').toString('utf8').split('|');
  const t = Date.parse(iso ?? '');
  if (Number.isNaN(t) || !/^[0-9a-f-]{36}$/i.test(id ?? '')) return null;
  return { at: new Date(t), id };
}

// ---- Yerel gün ----

/** `now`ın yerel (saat dilimi `tz`) gününün başlangıcı (ticket-ops `startOfDay` ile aynı hesap). */
export function startOfLocalDay(tz: string, now: Date): Date {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(now);
  const get = (k: string) => Number(parts.find((p) => p.type === k)?.value);
  const local = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
  const offset = local - Math.floor(now.getTime() / 1000) * 1000;
  return new Date(Date.UTC(get('year'), get('month') - 1, get('day')) - offset);
}

/** Yerel tarih (YYYY-AA-GG). */
export const localDate = (tz: string) => {
  const f = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' });
  return (d: Date) => f.format(d);
};
