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
import { TAKEN_STATUSES } from '../payments';
import { dayRows, tenderRows, type Period, type TenderWhere } from './report';
import { money, sum, type Tender } from './rules';
import { inTill, inTillSql, type TillScope } from './tills';

export type MoneyRows = {
  payments: (Tender & { name: string; currency: string | null })[];
  refunds: { paymentId?: string; kind: string; name?: string; amount: number; status: string; currency: string | null }[];
  collections: { method: string | null; amount: number }[];
};
/**
 * Ödemenin sayıldığı an. İfade, pos_ticket_payments_account_id_time_idx dizinindekiyle aynı kalmalıdır.
 * Satır güvenliği altında COALESCE ve saat dilimli zamanla karşılaştırma dizinden aranmaz: sınır `::timestamp` yazılır.
 */
const PAID_AT = Prisma.sql`(CASE WHEN y.settled_at IS NULL THEN y.created_at ELSE y.settled_at END)`;
/** Raporun gün aralığı (dayRows) ile aynı satırlar; ödemeler dizinden bulunur. */
export const tillWindow = (p: Pick<Period, 'from' | 'to'>): TenderWhere => ({ ...dayRows(p),
  payments: Prisma.sql`AND ${PAID_AT} >= ${p.from}::timestamp AND ${PAID_AT} < ${p.to}::timestamp` });

type Rows = Awaited<ReturnType<typeof tenderRows>>;

const DONE = Prisma.sql`NOT EXISTS (SELECT FROM jsonb_array_elements(r.payments) q WHERE q->>'status' IS DISTINCT FROM 'SUCCESS')`;
/** Çok kasalı şubede yalnız bu kasanın satırları. */
const tillRows = (scope: TillScope): TenderWhere => ({ payments: inTillSql(scope, Prisma.sql`y.drawer_id`), refunds: inTillSql(scope, Prisma.sql`r.drawer_id`), collections: inTill(scope) });
const flat = (rows: Rows['refunds']) => rows.flatMap(r => r.parts.map(({ noTill: _, ...p }) => ({ ...p, currency: r.currency })));
/** İadelerin yalnız kasadan çıkan (`till`) ya da hiçbir kasaya girmemiş ödemeye ait parçaları. */
const partsOf = (rows: Rows['refunds'], till: boolean) => flat(rows.map(r => ({ ...r, parts: r.parts.filter(p => p.noTill !== till) })));
const moneyRows = (rows: Rows): MoneyRows => ({ payments: rows.payments, refunds: flat(rows.refunds), collections: rows.collections });
const and = (a: TenderWhere, b: TenderWhere): TenderWhere => ({ payments: Prisma.sql`${a.payments} ${b.payments}`,
  refunds: Prisma.sql`${a.refunds} ${b.refunds}`, collections: { AND: [a.collections, b.collections] } });
const UNASSIGNED: TenderWhere = { payments: Prisma.sql`AND y.drawer_session_id IS NULL`, refunds: Prisma.sql`AND r.drawer_session_id IS NULL AND ${DONE}`,
  collections: { drawerSessionId: null } };
const IN_TILL: TenderWhere = {
  payments: Prisma.sql`AND NOT pos_payment_no_till(y.kind::text, y.source, y.terminal_id)`,
  refunds: Prisma.sql`AND NOT pos_refund_no_till(r.account_id, r.payments, r.terminal_id)`,
  collections: { OR: [{ terminalId: { not: null } }, { method: 'CASH' }] },
};

/** Günün bütün parası; açılışa yazılmış olsun olmasın. */
export const dayMoney = async (tx: Tx, p: Period): Promise<MoneyRows> => moneyRows(await tenderRows(tx, p.site.id, tillWindow(p)));

/** Bir ya da birkaç açılışa yazılmış para. `outside`: aynı iadenin, hiçbir kasaya girmemiş ödemeye ait parçaları. */
export async function sessionMoney(tx: Tx, branchId: string, ids: string[]): Promise<MoneyRows & { outside: MoneyRows['refunds'] }> {
  if (!ids.length) return { payments: [], refunds: [], collections: [], outside: [] };
  const list = Prisma.sql`(${Prisma.join(ids.map(id => Prisma.sql`${id}::uuid`))})`;
  const rows = await tenderRows(tx, branchId, { payments: Prisma.sql`AND y.drawer_session_id IN ${list}`,
    refunds: Prisma.sql`AND r.drawer_session_id IN ${list} AND ${DONE}`, collections: { drawerSessionId: { in: ids } } });
  return { payments: rows.payments, refunds: partsOf(rows.refunds, true), collections: rows.collections, outside: partsOf(rows.refunds, false) };
}

/** Açık kasanın parası: açılışa yazılanlar ve o günün hiçbir açılışa yazılmamış kasa parası. */
export async function openSessionMoney(tx: Tx, p: Period, sessionId: string, scope: TillScope): Promise<MoneyRows> {
  const own = await sessionMoney(tx, p.site.id, [sessionId]);
  const free = await tenderRows(tx, p.site.id, and(and(and(tillWindow(p), UNASSIGNED), IN_TILL), tillRows(scope)));
  return { payments: [...own.payments, ...free.payments], refunds: [...own.refunds, ...partsOf(free.refunds, true)], collections: [...own.collections, ...free.collections] };
}

/**
 * Bankanın, günü kapandıktan sonra onayladığı iadeler. Kapanan gün değişmez;
 * iade sıradaki sayıma yazılır ve geç iade olarak ayrıca gösterilir. Son sayım
 * kendinden öncekileri almıştır; arama o günden geriye gitmez.
 */
const lateRefund = (p: Period, scope: TillScope) => Prisma.sql`${inTillSql(scope, Prisma.sql`r.drawer_id`)} AND r.drawer_session_id IS NULL AND ${DONE} AND s.sold_at < ${p.from}
  AND s.sold_at >= COALESCE((SELECT max(o.business_date) FROM pos_drawer_sessions o
    WHERE o.branch_id = ${p.site.id}::uuid AND o.closed_at IS NOT NULL)::timestamp - interval '1 day', '-infinity')
  AND EXISTS (SELECT FROM pos_drawer_days x WHERE x.account_id = r.account_id AND x.branch_id = r.branch_id
    AND x.business_date = s.business_date AND x.reopened_at IS NULL AND x.closed_at <= s.sold_at)`;
export async function lateRefunds(tx: Tx, p: Period, scope: TillScope) {
  const rows = await tx.$queryRaw<{ payments: Prisma.JsonValue; currency: string | null }[]>(Prisma.sql`
    SELECT r.payments, s.currency FROM pos_refunds r JOIN sales s ON s.id = r.sale_id AND s.branch_id = r.branch_id
    WHERE r.branch_id = ${p.site.id}::uuid ${lateRefund(p, scope)}
  `);
  return rows.flatMap(r => (r.payments as unknown as { paymentId?: string; kind: string; name?: string; amount: number; status: string }[])
    .filter(x => !OUTSIDE_RECEIPT.includes(x.kind)).map(x => ({ ...x, currency: r.currency })));
}

/**
 * Hiçbir açılışa yazılmamış satırları bu açılışa bağlar. `all`: günün tek
 * sayımıdır, kasaya girmeyen para da bugünkü kuralla bu kasada sayılır. `scope`: çok kasalı
 * şubede kasanın payı; kasası bilinmeyen panel gideri hiçbir kasaya yazılmaz, gün toplamından düşer.
 */
export async function assignMoney(tx: Tx, s: PosDrawerSession, p: Period, all: boolean, scope: TillScope) {
  const w = and(and(and(tillWindow(p), UNASSIGNED), all ? { payments: Prisma.empty, refunds: Prisma.empty, collections: {} } : IN_TILL), tillRows(scope));
  const set = Prisma.sql`drawer_session_id = ${s.id}::uuid, drawer_id = ${s.drawerId}::uuid`;
  const branch = Prisma.sql`${s.branchId}::uuid`;
  await tx.$executeRaw(Prisma.sql`UPDATE pos_ticket_payments y SET ${set} FROM pos_tickets t
    WHERE t.id = y.ticket_id AND t.account_id = y.account_id AND t.branch_id = ${branch} AND y.status IN (${Prisma.join(TAKEN_STATUSES)}) ${w.payments}`);
  await tx.$executeRaw(Prisma.sql`UPDATE pos_refunds SET ${set} WHERE id IN (
    SELECT r.id FROM pos_refunds r LEFT JOIN sales s ON s.id = r.sale_id AND s.branch_id = r.branch_id WHERE r.branch_id = ${branch} ${w.refunds}
    UNION SELECT r.id FROM pos_refunds r JOIN sales s ON s.id = r.sale_id AND s.branch_id = r.branch_id WHERE r.branch_id = ${branch} ${lateRefund(p, scope)})`);
  await tx.posAccountEntry.updateMany({ where: { branchId: s.branchId, kind: 'COLLECTION', ...w.collections }, data: { drawerSessionId: s.id, drawerId: s.drawerId } });
  if (!scope) await tx.$executeRaw(Prisma.sql`UPDATE expenses SET drawer_session_id = ${s.id}::uuid
    WHERE branch_id = ${branch} AND business_date = ${p.day}::date AND payment_method = 'CASH_REGISTER' AND deleted_at IS NULL AND drawer_session_id IS NULL`);
}

/**
 * Sayım, açılışa yazılmamış ödemeyi günceller. Aynı ödemeyi silen işlem önce
 * adisyonu, sonra kasa kilidini alır; aynı sıra izlenmezse ikisi birbirini bekler.
 * Açık kasanın gününden eski ödemeler sayıma girmez, okunmaz da.
 */
export async function lockUnassigned(tx: Tx, branchId: string) {
  const oldest = await tx.posDrawerSession.findFirst({ where: { branchId, closedAt: null }, orderBy: { businessDate: 'asc' }, select: { businessDate: true } });
  if (!oldest) return;
  await tx.$queryRaw(Prisma.sql`SELECT t.id FROM pos_tickets t
    WHERE t.branch_id = ${branchId}::uuid AND t.id IN (SELECT y.ticket_id FROM pos_ticket_payments y
      WHERE y.drawer_session_id IS NULL AND y.status IN (${Prisma.join(TAKEN_STATUSES)}) AND ${PAID_AT} >= ${new Date(+oldest.businessDate - 24 * 3600_000)}::timestamp)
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
  const rows = await tenderRows(tx, p.site.id, and(tillWindow(p), UNASSIGNED));
  const counted = {
    payments: (y: Rows['payments'][number]) => !y.noTill && (COUNTED.includes(y.kind) || y.tip > 0),
    refunds: (r: Rows['refunds'][number]) => !r.noTill && r.parts.some(x => !x.noTill && COUNTED.includes(x.kind)),
    collections: (c: Rows['collections'][number]) => c.method === 'CASH' || (!!c.terminalId && COUNTED.includes(c.method ?? '')),
  };
  const pick = (want: boolean): Rows => {
    const must = (needed: boolean, cash: boolean) => (needed && (cash || !past)) === want;
    return { payments: rows.payments.filter(y => must(counted.payments(y), y.kind === 'CASH')),
      refunds: rows.refunds.filter(r => must(counted.refunds(r), r.parts.some(x => x.kind === 'CASH'))),
      collections: rows.collections.filter(c => must(counted.collections(c), c.method === 'CASH')) };
  };
  const size = (r: Rows) => r.payments.length + r.refunds.length + r.collections.length;
  const uncounted = pick(true), noTill = pick(false);
  const view = (r: Rows) => ({ count: size(r), rows: { ...moneyRows(r), refunds: partsOf(r.refunds, true) } });
  /** Kasa başına ayrılmış hali; `tillOf` kasası yazılmamış satırın kasasını söyler. */
  const byTill = (tillOf: (drawerId: string | null) => string) => {
    const ids = new Set([...uncounted.payments, ...uncounted.refunds, ...uncounted.collections].map(r => tillOf(r.drawerId)));
    return [...ids].map(id => {
      const own = <T extends { drawerId: string | null }>(list: T[]) => list.filter(r => tillOf(r.drawerId) === id);
      return { drawerId: id, ...view({ payments: own(uncounted.payments), refunds: own(uncounted.refunds), collections: own(uncounted.collections) }) };
    });
  };
  return { uncounted: { ...view(uncounted), byTill }, noTill: { count: size(noTill), rows: moneyRows(noTill) } };
}

/** Bu türler satışın tutarına girmez (ikram, indirim); fiş toplamıyla karşılaştırılan paya ödemesi de iadesi de girmez. */
const OUTSIDE_RECEIPT = ['UNPAID', 'STAFF_POINTS', 'LOYALTY'];
export interface Share {
  total: number | null; cash: number | null; card: number | null; mobile: number | null; other: number | null; refund: number | null;
  /** Birden çok birimde ya da tek birim işletmenin birimi değilse dolu: farklı birimler toplanmaz. Boşsa tutarlar işletme birimindedir. */
  currencyTotals: { currency: string; total: number }[];
}
/** Z payı: açılışta alınan adisyon parası, bahşiş ve cari tahsilat hariç, iadeler düşülmüş. */
export function share({ payments, refunds }: Pick<MoneyRows, 'payments' | 'refunds'>, currency: string): Share {
  const rows = [...payments.filter(p => !OUTSIDE_RECEIPT.includes(p.kind)).map(p => ({ kind: p.kind, amount: p.amount, currency: currencyCode(p.currency || currency) })),
    ...refunds.filter(r => r.status === 'SUCCESS' && !OUTSIDE_RECEIPT.includes(r.kind)).map(r => ({ kind: r.kind, amount: -r.amount, currency: currencyCode(r.currency || currency) }))].filter(r => r.amount);
  const units = unitsOf(rows);
  const currencyTotals = foreign(units, currency) ? units.map(c => ({ currency: c, total: money(sum(rows.filter(r => r.currency === c), r => r.amount)) })) : [];
  if (units.length > 1) return { total: null, cash: null, card: null, mobile: null, other: null, refund: null, currencyTotals };
  const of = (kind: string) => money(sum(rows.filter(r => r.kind === kind), r => r.amount));
  const total = money(sum(rows, r => r.amount)), cash = of('CASH'), card = of('CARD'), mobile = of('MOBILE');
  return { total, cash, card, mobile, other: money(total - cash - card - mobile), refund: money(-sum(rows, r => Math.min(0, r.amount))), currencyTotals };
}

const unitsOf = (rows: { currency: string }[]) => [...new Set(rows.map(r => r.currency))].sort();
/** Tutarın birimi ayrıca yazılmalı mı: birden çok birim var ya da birim işletmeninki değil. */
const foreign = (units: string[], currency: string) => units.length > 1 || units.some(c => c !== currency);

export interface OutsideTotals { card: number | null; mobile: number | null; currencyTotals: { currency: string; card: number; mobile: number }[] }
/** Kasaya girmeyen kart ve mobil; bahşiş ve cari tahsilat dahil, birimler toplanmadan. */
export function outsideTotals(rows: MoneyRows, currency: string): OutsideTotals {
  const list = [...rows.payments.map(p => ({ kind: p.kind, amount: p.amount + p.tip, currency: currencyCode(p.currency || currency) })),
    ...rows.refunds.filter(r => r.status === 'SUCCESS').map(r => ({ kind: r.kind, amount: -r.amount, currency: currencyCode(r.currency || currency) })),
    ...rows.collections.map(c => ({ kind: c.method, amount: c.amount, currency }))].filter(r => r.kind === 'CARD' || r.kind === 'MOBILE');
  const units = unitsOf(list);
  const of = (kind: string, unit?: string) => money(sum(list.filter(r => r.kind === kind && (!unit || r.currency === unit)), r => r.amount));
  const mixed = units.length > 1;
  return { card: mixed ? null : of('CARD'), mobile: mixed ? null : of('MOBILE'),
    currencyTotals: foreign(units, currency) ? units.map(c => ({ currency: c, card: of('CARD', c), mobile: of('MOBILE', c) })) : [] };
}

export interface Late { count: number; amount: number | null; currencyTotals: { currency: string; total: number }[] }
/** Geç iadelerin özeti; yoksa alan hiç yazılmaz. */
export function lateView(rows: { amount: number; currency: string | null }[], currency: string): { lateRefunds?: Late } {
  if (!rows.length) return {};
  const list = rows.map(r => ({ amount: r.amount, currency: currencyCode(r.currency || currency) }));
  return { lateRefunds: lateTotal(rows.length, list, currency) };
}
/** Günün sayımlarında saklanan geç iadelerin birleşimi. */
export function lateSum(parts: Late[], currency: string): { lateRefunds?: Late } {
  if (!parts.length) return {};
  const list = parts.flatMap(l => l.currencyTotals.length ? l.currencyTotals.map(c => ({ amount: c.total, currency: c.currency })) : [{ amount: l.amount ?? 0, currency }]);
  return { lateRefunds: lateTotal(sum(parts, l => l.count), list, currency) };
}
function lateTotal(count: number, list: { amount: number; currency: string }[], currency: string): Late {
  const units = unitsOf(list);
  return { count, amount: units.length > 1 ? null : money(sum(list, r => r.amount)),
    currencyTotals: foreign(units, currency) ? units.map(c => ({ currency: c, total: money(sum(list.filter(r => r.currency === c), r => r.amount)) })) : [] };
}

/**
 * Payların toplamı fiş toplamıyla karşılaştırılabilir mi: hepsi tek birimde olmalı.
 * Boş payın birimi yoktur.
 */
export function oneUnit(shares: Share[], receipts: string[], currency: string) {
  const units = new Set(receipts);
  for (const x of shares) {
    if (x.total === null) return false;
    if (x.total) units.add(x.currencyTotals[0]?.currency ?? currency);
  }
  return units.size <= 1;
}
