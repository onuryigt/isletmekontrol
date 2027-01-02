/** Ödeme yöntemlerinin kasadaki kullanımı ve sıra önerisi: geride kalan yöntem öndekinden belirgin çok kullanılıyorsa ikisinin yeri değişsin. */
import { Prisma } from '@prisma/client';

import { addDays, localClock } from '../common/clock';
import type { Tx } from '../db/prisma.service';
import { effectiveSettings } from './settings';
import { GIFT_PROVIDER } from './gift-cards/gift-card-db';

export const USAGE_DAYS = 30;
const MIN_USES = 30, MIN_DAYS = 7, RATIO = 1.5, RECENT_DAYS = 7;
/** Ödeme ekranı dörtten çok yöntemde ilk üçünü düğme yapar, kalanı "Diğer ödemeler"e koyar (`splitDirect`). */
const MOST_BUTTONS = 4, DIRECT = 3;
/** Ödenmez yetki, sadakat müşteri ister: kimi adisyonda görünmez. */
const SOMETIMES = new Set(['LOYALTY', 'UNPAID']);
/** Kendi penceresi olan türler adisyonda düğme olmaz (`SPECIAL_KINDS`). */
const SPECIAL = new Set(['ACCOUNT', 'LOYALTY', 'STAFF_POINTS', 'UNPAID']);

export interface MethodUse { methodId: string; branchId: string; day: string; count: number }
export interface UsedMethod { id: string; kind: string; provider: string | null; /** Yalnız bazı rollere açık: sıra kişiye göre değişir. */ restricted: boolean; /** Hızlı ödemesi açık: adisyonda düğmesi vardır. */ fast: boolean; /** Kendi kısayol tuşu var: boştaki F8/F9 ona verilmez. */ keyed?: boolean }
/** `fastPayment`: kasalarda hızlı ödeme açık. `accounts`: cari açık. */
export interface TillRules { fastPayment: boolean; accounts: boolean }
export interface MethodSwap { /** MAIN: adisyondaki ana düğme; MENU: ödeme ekranında menünün ardında. */ reason: 'MAIN' | 'MENU'; from: string; to: string; fromCount: number; toCount: number }
export interface MethodUsage { /** Arşivdeki yöntemlerle birlikte bütün kasa ödemeleri. */ total: number; uses: { id: string; count: number }[]; swap: MethodSwap | null }

const special = (m: UsedMethod) => SPECIAL.has(m.kind) && m.provider !== GIFT_PROVIDER;

/** Saf hesap. `methods`: açık yöntemler, kasadaki sırasıyla. */
export function methodUsage(rows: MethodUse[], methods: UsedMethod[], today: string, till: TillRules = { fastPayment: true, accounts: true }): MethodUsage {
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

  // Adisyondaki büyük düğme: türünün, hızlı ödemesi açık ilk yöntemi (`fastMethods`, `shortcutMethods`).
  let swap: MethodSwap | null = null;
  for (const kind of ['CARD', 'CASH']) {
    const [first, ...rest] = methods.filter((m) => m.kind === kind && m.fast && till.fastPayment);
    if (!first) continue;
    swap ??= swapOf('MAIN', first, best(rest));
  }
  if (!swap) {
    const visible = methods.filter((m) => !special(m) || m.kind !== 'ACCOUNT' || till.accounts);
    const always = visible.filter((m) => !m.restricted && (!special(m) || !SOMETIMES.has(m.kind)));
    const back = always.length > MOST_BUTTONS ? best(always.slice(DIRECT)) : undefined;
    // Büyük düğme ve boştaki F8/F9 türünün ilkine aittir; role kapalı yöntemi görmeyen kasiyerde bir sonrakine. Hiçbiri yerinden oynamaz.
    const firsts = new Set(['CARD', 'CASH'].flatMap((kind) => [methods, methods.filter((m) => !m.restricted)].flatMap((list) => {
      const own = list.filter((m) => m.kind === kind);
      return [own[0], own.find((m) => m.fast), own.find((m) => !m.keyed)];
    })).filter((m) => m !== undefined));
    // Hızlı ödemesi açık ilk kart, hızlı ödemesi kapalı ilk kartın da önüne geçmez: F9 ona kayardı.
    const limit = back ? Math.max(-1, ...[...firsts].filter((m) => m.kind === back.kind && m !== back).map((m) => visible.indexOf(m)).filter((i) => i < visible.indexOf(back))) : -1;
    const open = visible.slice(0, DIRECT).filter((m, i) => i > limit && always.includes(m) && !firsts.has(m));
    const least = open.reduce<UsedMethod | undefined>((a, b) => (a && count(a) <= count(b) ? a : b), undefined);
    swap = swapOf('MENU', least, back);
  }
  return { total: rows.reduce((n, r) => n + r.count, 0), uses: methods.map((m) => ({ id: m.id, count: count(m) })), swap };
}

/** Kasadan alınan, silinmemiş ödemeler; internetten ve misafirin telefonundan gelen ödemede yöntemi kasiyer seçmez. */
export async function readMethodUsage(tx: Tx, s: { accountId: string; businessId: string; timezone: string }, methods: UsedMethod[], now = new Date()): Promise<MethodUsage> {
  const today = localClock(now, s.timezone).day;
  const from = new Date(+now - USAGE_DAYS * 86_400_000).toISOString();
  const [terminals, business, policy] = await Promise.all([
    tx.posTerminal.findMany({ where: { branch: { businessId: s.businessId } }, select: { id: true, branchId: true, settings: true, profile: { select: { settings: true, archivedAt: true } } } }),
    tx.posSettings.findUnique({ where: { businessId: s.businessId }, select: { settings: true } }),
    tx.posOpsPolicy.findUnique({ where: { businessId: s.businessId }, select: { accountsEnabled: true } }),
  ]);
  const rows = terminals.length ? await tx.$queryRaw<{ methodId: string | null; terminalId: string; day: string; count: number }[]>(Prisma.sql`
    SELECT payment_method_id AS "methodId", terminal_id AS "terminalId", ((created_at AT TIME ZONE 'UTC') AT TIME ZONE ${s.timezone})::date::text AS day, count(*)::int AS count
    FROM pos_ticket_payments
    WHERE account_id = ${s.accountId}::uuid AND terminal_id IN (${Prisma.join(terminals.map((t) => Prisma.sql`${t.id}::uuid`))})
      AND voided_at IS NULL AND status = 'SUCCESS' AND created_at >= (${from}::timestamptz AT TIME ZONE 'UTC')
    GROUP BY 1, 2, 3`) : [];
  const of = new Map(terminals.map((t) => [t.id, t]));
  // Hızlı ödeme ödeme alan kasalardan birinde kapalıysa büyük düğme orada yoktur.
  const fastPayment = [...new Set(rows.map((r) => r.terminalId))].every((id) => {
    const t = of.get(id)!;
    return effectiveSettings({ business: business?.settings, profile: t.profile && !t.profile.archivedAt ? t.profile.settings : null, terminal: t.settings }).values.fastPayment;
  });
  return methodUsage(rows.map((r) => ({ methodId: r.methodId ?? '', branchId: of.get(r.terminalId)!.branchId, day: r.day, count: r.count })), methods, today, { fastPayment, accounts: !!policy?.accountsEnabled });
}
