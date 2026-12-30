import { approvalHint, type TerminalOps, type DailyUsage } from '../../../lib/posTicketOps';
import type { OutboxEntry } from './outbox';

export type DailyAction = 'LINE_VOID' | 'WASTE' | 'TICKET_CANCEL' | 'TREAT';

export type UsageScope = {
  membershipId: string;
  timezone: string;
  pending: readonly Pick<OutboxEntry, 'opId' | 'membershipId' | 'offline' | 'createdAt' | 'cmd'>[];
};

const valid = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;

// Aynı kasanın gönderilmemiş kayıtlarını da say. Gün, kasanın sistem saat dilimine
// göre değil işlemi yapan şubeye göre değişir. Bilinmeyen toplam sıfır değildir.
export function dailyUsage(usage: DailyUsage | undefined, scope: UsageScope, now = Date.now()): DailyUsage | null {
  if (!usage || !scope.membershipId || !scope.timezone || !valid(usage.treatAmount) ||
      !valid(usage.voidCount) || !valid(usage.voidAmount) || !/^\d{4}-\d\d-\d\d$/.test(usage.day)) return null;
  try {
    const formatter = new Intl.DateTimeFormat('en-CA', { timeZone: scope.timezone, year: 'numeric', month: '2-digit', day: '2-digit' });
    const day = formatter.format(now);
    if (usage.day > day) return null;
    const result = usage.day === day ? { ...usage } : { day, treatAmount: 0, voidCount: 0, voidAmount: 0 };
    const counted = new Set<string>();
    for (const row of scope.pending) {
      const cmd = row.cmd;
      if (!row.offline || row.membershipId !== scope.membershipId || !cmd ||
          (cmd.type !== 'TREAT' && cmd.type !== 'VOID_LINE' && cmd.type !== 'WASTE_LINE')) continue;
      if (counted.has(row.opId)) continue;
      const time = Date.parse(row.createdAt);
      if (!Number.isFinite(time) || time > now) return null;
      if (formatter.format(time) !== day && now - time <= 12 * 3600_000) continue;
      if (!('offlineAmount' in cmd) || !valid(cmd.offlineAmount)) return null;
      counted.add(row.opId);
      if (cmd.type === 'TREAT') result.treatAmount += cmd.offlineAmount;
      else {
        result.voidAmount += cmd.offlineAmount;
        result.voidCount += 'lineIds' in cmd && Array.isArray(cmd.lineIds) ? (cmd.lineIds as string[]).length : 1;
      }
    }
    return valid(result.treatAmount) && valid(result.voidAmount) && valid(result.voidCount) ? result : null;
  } catch {
    return null;
  }
}

export function dailyLimitReason(ops: TerminalOps, action: DailyAction, amount: number, count: number, scope: UsageScope, now = Date.now()) {
  const limit = ops.limit;
  if (!limit || ops.can.approve) return null;
  if (action === 'TREAT' ? limit.maxTreatDaily == null : limit.maxVoidAmountDaily == null && limit.maxVoidCountDaily == null) return null;
  const used = dailyUsage(ops.usage, scope, now);
  if (!used || !valid(amount) || !valid(count) || !count) return 'UNKNOWN';
  if (action === 'TREAT') return limit.maxTreatDaily != null && used.treatAmount + amount > limit.maxTreatDaily ? 'TREAT' : null;
  if (limit.maxVoidCountDaily != null && used.voidCount + count > limit.maxVoidCountDaily) return 'COUNT';
  if (limit.maxVoidAmountDaily != null && used.voidAmount + amount > limit.maxVoidAmountDaily) return 'AMOUNT';
  return null;
}

/** Yalnız bilgi amaçlıdır. Güncel yetkiyi ve diğer kasalardaki tüketimi sunucu denetler. */
export function operationHint(ops: TerminalOps | null, action: DailyAction, amount: number, count: number,
  scope: UsageScope | undefined, currency?: string,
  say?: Parameters<typeof approvalHint>[5]) {
  const hint = approvalHint(ops, action, amount, undefined, currency, say);
  if (hint || !ops?.usage || !scope) return hint;
  const text = say ?? ((tr: string) => tr);
  const reason = dailyLimitReason(ops, action, amount, count, scope);
  switch (reason) {
    case 'TREAT': return text('Günlük ikram tutarı aşılacak. Yönetici onayı gerekir.', 'The daily complimentary limit will be exceeded. Manager approval is required.');
    case 'COUNT': return text('Günlük iptal ve zayi adedi aşılacak. Yönetici onayı gerekir.', 'The daily void and waste count will be exceeded. Manager approval is required.');
    case 'AMOUNT': return text('Günlük iptal ve zayi tutarı aşılacak. Yönetici onayı gerekir.', 'The daily void and waste amount will be exceeded. Manager approval is required.');
    case 'UNKNOWN': return text('Günlük kullanım doğrulanamadı. İşlem sırasında tekrar kontrol edilecek.', 'Daily usage could not be verified. It will be checked again during the action.');
    default: return null;
  }
}
