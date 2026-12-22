/**
 * Kasa açılışı ile iş günü ayrıdır (docs/pos-8.md "Kasa ve gün"). Burada bir
 * açılışın parası, henüz hiçbir açılışa yazılmamış satırlar ve günün durumu okunur.
 * Yeni para kurallarını `pos_check_drawer` tetikleyicisi yazar; bu dosya yalnız
 * tetikleyicinin boş bıraktığı satırları (kasa kapalıyken alınan kart, panel gideri)
 * sayım sırasında açılışa bağlar.
 */
import { Prisma, type PosDrawerSession } from '@prisma/client';
import type { Tx } from '../../db/prisma.service';
import { currencyCode } from '../../sales/currency';
import { PAID_STATUSES } from '../payments';
import { dayWindow, tenderRows, type Period, type TenderWhere } from './report';
import { money, sum, type Tender } from './rules';

export type MoneyRows = {
  payments: (Tender & { name: string; currency: string | null })[];
  refunds: { kind: string; amount: number; status: string; currency: string | null }[];
  collections: { method: string | null; amount: number }[];
};
type Rows = Awaited<ReturnType<typeof tenderRows>>;

const DONE = Prisma.sql`NOT EXISTS (SELECT FROM jsonb_array_elements(r.payments) q WHERE q->>'status' IS DISTINCT FROM 'SUCCESS')`;
const flat = (rows: Rows['refunds']) => rows.flatMap(r => r.parts.map(p => ({ ...p, currency: r.currency })));
const moneyRows = (rows: Rows): MoneyRows => ({ payments: rows.payments, refunds: flat(rows.refunds), collections: rows.collections });
const and = (a: TenderWhere, b: TenderWhere): TenderWhere => ({ payments: Prisma.sql`${a.payments} ${b.payments}`,
  refunds: Prisma.sql`${a.refunds} ${b.refunds}`, collections: { AND: [a.collections, b.collections] } });
const UNASSIGNED: TenderWhere = { payments: Prisma.sql`AND y.drawer_session_id IS NULL`, refunds: Prisma.sql`AND r.drawer_session_id IS NULL AND ${DONE}`,
  collections: { drawerSessionId: null } };
/** Kasaya girmeyen paranın iade ve tahsilat karşılığı: cihazsız ve nakit değil. */
const CASH_PART = Prisma.sql`r.payments @> '[{"kind":"CASH"}]'::jsonb`;
const IN_TILL: TenderWhere = {
  payments: Prisma.sql`AND NOT pos_payment_no_till(y.kind::text, y.source, y.terminal_id)`,
  refunds: Prisma.sql`AND (r.terminal_id IS NOT NULL OR ${CASH_PART})`,
  collections: { OR: [{ terminalId: { not: null } }, { method: 'CASH' }] },
};

/** Günün bütün parası; açılışa yazılmış olsun olmasın. */
export const dayMoney = async (tx: Tx, p: Period): Promise<MoneyRows> => moneyRows(await tenderRows(tx, p.site.id, dayWindow(p)));

/** Bir ya da birkaç açılışa yazılmış para. */
export async function sessionMoney(tx: Tx, branchId: string, ids: string[]): Promise<MoneyRows> {
  const list = Prisma.sql`(${Prisma.join(ids.map(id => Prisma.sql`${id}::uuid`))})`;
  return moneyRows(await tenderRows(tx, branchId, { payments: Prisma.sql`AND y.drawer_session_id IN ${list}`,
    refunds: Prisma.sql`AND r.drawer_session_id IN ${list} AND ${DONE}`, collections: { drawerSessionId: { in: ids } } }));
}

/** Açık kasanın parası: açılışa yazılanlar ve o günün hiçbir açılışa yazılmamış kasa parası. */
export async function openSessionMoney(tx: Tx, p: Period, sessionId: string): Promise<MoneyRows> {
  const own = await sessionMoney(tx, p.site.id, [sessionId]);
  const free = moneyRows(await tenderRows(tx, p.site.id, and(and(dayWindow(p), UNASSIGNED), IN_TILL)));
  return { payments: [...own.payments, ...free.payments], refunds: [...own.refunds, ...free.refunds], collections: [...own.collections, ...free.collections] };
}

/**
 * Bankanın, günü kapandıktan sonra onayladığı iadeler. Kapanan gün değişmez;
 * iade sıradaki sayıma yazılır ve geç iade olarak ayrıca gösterilir.
 */
const lateRefund = (p: Period) => Prisma.sql`AND r.drawer_session_id IS NULL AND ${DONE} AND s.sold_at < ${p.from}
  AND EXISTS (SELECT FROM pos_drawer_days x WHERE x.account_id = r.account_id AND x.branch_id = r.branch_id
    AND x.business_date = s.business_date AND x.reopened_at IS NULL AND x.closed_at <= s.sold_at)`;
export async function lateRefunds(tx: Tx, p: Period) {
  const rows = await tx.$queryRaw<{ payments: Prisma.JsonValue; currency: string | null }[]>(Prisma.sql`
    SELECT r.payments, s.currency FROM pos_refunds r JOIN sales s ON s.id = r.sale_id AND s.branch_id = r.branch_id
    WHERE r.branch_id = ${p.site.id}::uuid ${lateRefund(p)}
  `);
  return rows.flatMap(r => (r.payments as unknown as { kind: string; amount: number; status: string }[]).map(x => ({ ...x, currency: r.currency })));
}

/**
 * Hiçbir açılışa yazılmamış satırları bu açılışa bağlar. `all`: günün tek
 * sayımıdır, kasaya girmeyen para da bugünkü kuralla bu kasada sayılır.
 */
export async function assignMoney(tx: Tx, s: PosDrawerSession, p: Period, all: boolean) {
  const w = and(and(dayWindow(p), UNASSIGNED), all ? { payments: Prisma.empty, refunds: Prisma.empty, collections: {} } : IN_TILL);
  const set = Prisma.sql`drawer_session_id = ${s.id}::uuid, drawer_id = ${s.drawerId}::uuid`;
  const branch = Prisma.sql`${s.branchId}::uuid`;
  await tx.$executeRaw(Prisma.sql`UPDATE pos_ticket_payments y SET ${set} FROM pos_tickets t
    WHERE t.id = y.ticket_id AND t.account_id = y.account_id AND t.branch_id = ${branch} AND y.status IN (${Prisma.join(PAID_STATUSES)}) ${w.payments}`);
  await tx.$executeRaw(Prisma.sql`UPDATE pos_refunds SET ${set} WHERE id IN (
    SELECT r.id FROM pos_refunds r LEFT JOIN sales s ON s.id = r.sale_id AND s.branch_id = r.branch_id WHERE r.branch_id = ${branch} ${w.refunds}
    UNION SELECT r.id FROM pos_refunds r JOIN sales s ON s.id = r.sale_id AND s.branch_id = r.branch_id WHERE r.branch_id = ${branch} ${lateRefund(p)})`);
  await tx.posAccountEntry.updateMany({ where: { branchId: s.branchId, kind: 'COLLECTION', ...w.collections }, data: { drawerSessionId: s.id, drawerId: s.drawerId } });
  await tx.$executeRaw(Prisma.sql`UPDATE expenses SET drawer_session_id = ${s.id}::uuid
    WHERE branch_id = ${branch} AND business_date = ${p.day}::date AND payment_method = 'CASH_REGISTER' AND deleted_at IS NULL AND drawer_session_id IS NULL`);
}

/**
 * Sayım, açılışa yazılmamış ödemeyi günceller. Aynı ödemeyi silen işlem önce
 * adisyonu, sonra kasa kilidini alır; aynı sıra izlenmezse ikisi birbirini bekler.
 */
export async function lockUnassigned(tx: Tx, branchId: string) {
  await tx.$queryRaw(Prisma.sql`SELECT t.id FROM pos_tickets t
    WHERE t.branch_id = ${branchId}::uuid
      AND (t.status = 'OPEN' OR t.closed_at >= (SELECT min(o.business_date)::timestamp - interval '1 day' FROM pos_drawer_sessions o
        WHERE o.branch_id = ${branchId}::uuid AND o.closed_at IS NULL))
      AND EXISTS (SELECT FROM pos_ticket_payments y WHERE y.ticket_id = t.id AND y.account_id = t.account_id
        AND y.drawer_session_id IS NULL AND y.status = 'SUCCESS')
    ORDER BY t.id FOR UPDATE`);
}

/** Sayımda aranan para: nakit, kart, mobil ve bahşişi çekmeceden ödenen her tahsilat. */
const COUNTED = ['CASH', 'CARD', 'MOBILE'];

/**
 * Günün hiçbir açılışa yazılmamış parası. `uncounted` kasada aranır, kasa açılıp
 * sayılmadan gün bitmez. `noTill` sayılmaz: beyan sistem tutarına eşit alınır.
 * Geçmiş günün kasası artık açılamaz; onun kart satırları da `noTill` olur.
 */
export async function loose(tx: Tx, p: Period, past: boolean) {
  const rows = await tenderRows(tx, p.site.id, and(dayWindow(p), UNASSIGNED));
  const inTill = <T extends { terminalId: string | null }>(r: T, kinds: (string | null)[]) => (!!r.terminalId || kinds.includes('CASH')) && kinds.some(k => COUNTED.includes(k ?? ''));
  const counted = {
    payments: (y: Rows['payments'][number]) => !y.noTill && (COUNTED.includes(y.kind) || y.tip > 0),
    refunds: (r: Rows['refunds'][number]) => inTill(r, r.parts.map(x => x.kind)),
    collections: (c: Rows['collections'][number]) => inTill(c, [c.method]),
  };
  const pick = (want: boolean): Rows => {
    const must = (needed: boolean, cash: boolean) => (needed && (cash || !past)) === want;
    return { payments: rows.payments.filter(y => must(counted.payments(y), y.kind === 'CASH')),
      refunds: rows.refunds.filter(r => must(counted.refunds(r), r.parts.some(x => x.kind === 'CASH'))),
      collections: rows.collections.filter(c => must(counted.collections(c), c.method === 'CASH')) };
  };
  const size = (r: Rows) => r.payments.length + r.refunds.length + r.collections.length;
  const uncounted = pick(true), noTill = pick(false);
  return { uncounted: { count: size(uncounted), rows: moneyRows(uncounted) }, noTill: { count: size(noTill), rows: moneyRows(noTill) } };
}

/** Bu türler satışın tutarına girmez (ikram, indirim); fiş toplamıyla karşılaştırılan paya da girmez. */
const OUTSIDE_RECEIPT = ['UNPAID', 'STAFF_POINTS', 'LOYALTY'];
export interface Share {
  total: number | null; cash: number | null; card: number | null; mobile: number | null; other: number | null; refund: number | null;
  /** Yalnız birden çok birimde dolu: farklı birimler toplanmaz. */
  currencyTotals: { currency: string; total: number }[];
}
/** Z payı: açılışta alınan adisyon parası, bahşiş ve cari tahsilat hariç, iadeler düşülmüş. */
export function share({ payments, refunds }: Pick<MoneyRows, 'payments' | 'refunds'>, currency: string): Share {
  const rows = [...payments.filter(p => !OUTSIDE_RECEIPT.includes(p.kind)).map(p => ({ kind: p.kind, amount: p.amount, currency: currencyCode(p.currency || currency) })),
    ...refunds.filter(r => r.status === 'SUCCESS').map(r => ({ kind: r.kind, amount: -r.amount, currency: currencyCode(r.currency || currency) }))].filter(r => r.amount);
  const units = [...new Set(rows.map(r => r.currency))].sort();
  if (units.length > 1) {
    return { total: null, cash: null, card: null, mobile: null, other: null, refund: null,
      currencyTotals: units.map(c => ({ currency: c, total: money(sum(rows.filter(r => r.currency === c), r => r.amount)) })) };
  }
  const of = (kind: string) => money(sum(rows.filter(r => r.kind === kind), r => r.amount));
  const total = money(sum(rows, r => r.amount)), cash = of('CASH'), card = of('CARD'), mobile = of('MOBILE');
  return { total, cash, card, mobile, other: money(total - cash - card - mobile), refund: money(-sum(rows, r => Math.min(0, r.amount))), currencyTotals: [] };
}
