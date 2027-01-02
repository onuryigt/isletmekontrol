/** Ödeme yöntemlerinin kasadaki kullanımı ve sıra önerisi: geride kalan yöntem öndekinden belirgin çok kullanılıyorsa ikisinin yeri değişsin. */
import { Prisma } from '@prisma/client';

import { addDays, localClock } from '../common/clock';
import type { Tx } from '../db/prisma.service';
import { GIFT_PROVIDER } from './gift-cards/gift-card-db';

export const USAGE_DAYS = 30;
const MIN_USES = 30, MIN_DAYS = 7, RATIO = 1.5, RECENT_DAYS = 7;
/** Ödeme ekranı dörtten çok yöntemde ilk üçünü düğme yapar, kalanı "Diğer ödemeler"e koyar (`splitDirect`). */
const MOST_BUTTONS = 4, DIRECT = 3;
/** Her adisyonda görünmeyen türler; önlerindeki yer hesaba katılmaz. */
const SOMETIMES = new Set(['ACCOUNT', 'LOYALTY', 'UNPAID', 'STAFF_POINTS']);

export interface MethodUse { methodId: string; branchId: string; day: string; count: number }
export interface UsedMethod { id: string; kind: string; provider: string | null; /** Yalnız bazı rollere açık: sıra kişiye göre değişir. */ restricted: boolean }
export interface MethodSwap { /** MAIN: adisyondaki ana düğme; MENU: ödeme ekranında menünün ardında. */ reason: 'MAIN' | 'MENU'; from: string; to: string; fromCount: number; toCount: number }
export interface MethodUsage { uses: { id: string; count: number }[]; swap: MethodSwap | null }

/** Saf hesap. `methods`: açık yöntemler, kasadaki sırasıyla. */
export function methodUsage(rows: MethodUse[], methods: UsedMethod[], today: string): MethodUsage {
  const recent = addDays(today, -(RECENT_DAYS - 1));
  const sum = (id: string, keep: (r: MethodUse) => boolean = () => true) => rows.reduce((n, r) => (r.methodId === id && keep(r) ? n + r.count : n), 0);
  const total = new Map(methods.map((m) => [m.id, sum(m.id)]));
  const count = (m: UsedMethod) => total.get(m.id)!;
  const branches = [...new Set(rows.map((r) => r.branchId))];
  /** Eşit kullanılan iki yöntemin rastlantısı (üç standart sapma), eski alışkanlık ve öteki şubenin düzeni öneri çıkarmaz. */
  const beats = (b: UsedMethod, a: UsedMethod) => {
    const [x, y] = [count(b), count(a)];
    return !a.restricted && !b.restricted && x >= MIN_USES && x >= RATIO * y && x - y >= 3 * Math.sqrt(x + y)
      && new Set(rows.filter((r) => r.methodId === b.id).map((r) => r.day)).size >= MIN_DAYS
      && sum(b.id, (r) => r.day >= recent) > sum(a.id, (r) => r.day >= recent)
      && branches.every((id) => sum(b.id, (r) => r.branchId === id) >= sum(a.id, (r) => r.branchId === id));
  };
  const best = (list: UsedMethod[]) => list.reduce<UsedMethod | undefined>((a, b) => (a && count(a) >= count(b) ? a : b), undefined);
  const swapOf = (reason: MethodSwap['reason'], a: UsedMethod | undefined, b: UsedMethod | undefined): MethodSwap | null =>
    (a && b && beats(b, a) ? { reason, from: a.id, to: b.id, fromCount: count(a), toCount: count(b) } : null);

  const firsts: UsedMethod[] = [];
  let swap: MethodSwap | null = null;
  for (const kind of ['CARD', 'CASH']) {
    const [first, ...rest] = methods.filter((m) => m.kind === kind);
    if (!first) continue;
    firsts.push(first);
    swap ??= swapOf('MAIN', first, best(rest));
  }
  const shown = methods.filter((m) => !SOMETIMES.has(m.kind) || m.provider === GIFT_PROVIDER);
  if (!swap && shown.length > MOST_BUTTONS) {
    const open = shown.slice(0, DIRECT).filter((m) => !firsts.includes(m));
    const least = open.reduce<UsedMethod | undefined>((a, b) => (a && count(a) <= count(b) ? a : b), undefined);
    swap = swapOf('MENU', least, best(shown.slice(DIRECT).filter((m) => !firsts.includes(m))));
  }
  return { uses: methods.map((m) => ({ id: m.id, count: count(m) })), swap };
}

/** Kasadan alınan, silinmemiş ödemeler; internetten ve misafirin telefonundan gelen ödemede yöntemi kasiyer seçmez. */
export async function readMethodUsage(tx: Tx, s: { accountId: string; businessId: string; timezone: string }, methods: UsedMethod[], now = new Date()): Promise<MethodUsage> {
  const today = localClock(now, s.timezone).day;
  if (!methods.length) return methodUsage([], [], today);
  const from = new Date(+now - USAGE_DAYS * 86_400_000).toISOString();
  const rows = await tx.$queryRaw<{ methodId: string; terminalId: string; day: string; count: number }[]>(Prisma.sql`
    SELECT payment_method_id AS "methodId", terminal_id AS "terminalId", ((created_at AT TIME ZONE 'UTC') AT TIME ZONE ${s.timezone})::date::text AS day, count(*)::int AS count
    FROM pos_ticket_payments
    WHERE account_id = ${s.accountId}::uuid AND payment_method_id IN (${Prisma.join(methods.map((m) => Prisma.sql`${m.id}::uuid`))})
      AND terminal_id IS NOT NULL AND voided_at IS NULL AND status = 'SUCCESS' AND created_at >= (${from}::timestamptz AT TIME ZONE 'UTC')
    GROUP BY 1, 2, 3`);
  const branchOf = new Map((await tx.posTerminal.findMany({ where: { branch: { businessId: s.businessId } }, select: { id: true, branchId: true } })).map((t) => [t.id, t.branchId]));
  return methodUsage(rows.map(({ terminalId, ...r }) => ({ ...r, branchId: branchOf.get(terminalId) ?? terminalId })), methods, today);
}
