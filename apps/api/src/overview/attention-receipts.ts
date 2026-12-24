/**
 * Kasa uyarılarını doğuran adisyonlar: hangi fiş, hangi masa, kim. Sayılar
 * uyarının kendi hesabıyla aynı kümeden gelir (bkz. pos/drawer/report.ts
 * `warnings`). Yetkiyi çağıran denetler; `canOpen` fiş ekranını açabileni söyler.
 */
import type { Tx } from '../db/prisma.service';
import { PAID_STATUSES } from '../pos/payments';
import { currencyCode } from '../sales/currency';
import { type AttentionReceipt, DETAIL_LIMIT } from './attention';

type Receipts = { total: number; items: AttentionReceipt[] };

const linkOf = (saleId: string | null, canOpen: boolean) => (saleId && canOpen ? `/panel/fisler?fis=${saleId}` : null);
/** Yinelenmeyen adlar; hiç yoksa null. */
const joined = (values: (string | null)[]) => [...new Set(values.filter((v): v is string => !!v))].join(', ') || null;

/** Günün ikramlı fişleri, ikramı büyük olan üstte. Kişi: ikram eden, yoksa ödenmez ya da personel alımını alan. */
export async function treatReceipts(tx: Tx, branchId: string, day: string, canOpen: boolean): Promise<Receipts> {
  const where = { branchId, type: 'SALE' as const, status: 'COMPLETED' as const, source: { kind: 'POS' as const }, businessDate: new Date(day), treatTotal: { gt: 0 } };
  const total = await tx.sale.count({ where });
  const sales = await tx.sale.findMany({
    where, orderBy: [{ treatTotal: 'desc' }, { id: 'asc' }], take: DETAIL_LIMIT,
    select: { id: true, externalId: true, receiptNo: true, tableName: true, soldAt: true, treatTotal: true, currency: true, staffName: true, staffMember: { select: { user: { select: { fullName: true } } } } },
  });
  // POS satışının dış kimliği adisyonun kimliğidir.
  const tickets = await tx.posTicket.findMany({
    where: { branchId, id: { in: sales.map((s) => s.externalId) } },
    select: {
      id: true,
      lines: { where: { treat: true, removedAt: null }, select: { treatedByName: true, treatReason: true }, orderBy: { sortOrder: 'asc' } },
      payments: { where: { kind: { in: ['UNPAID', 'STAFF_POINTS'] }, status: { in: PAID_STATUSES } }, select: { takenByName: true, name: true, reason: true, staffName: true }, orderBy: { createdAt: 'asc' } },
    },
  });
  const ticketOf = new Map(tickets.map((t) => [t.id, t]));
  return {
    total,
    items: sales.map((s) => {
      const t = ticketOf.get(s.externalId);
      return {
        kind: 'TREAT', saleId: s.id, ticketId: t?.id ?? null, receiptNo: s.receiptNo, tableName: s.tableName,
        personName: joined([...(t?.lines ?? []).map((l) => l.treatedByName), ...(t?.payments ?? []).map((p) => p.takenByName)]),
        staffName: s.staffMember?.user.fullName ?? s.staffName, at: s.soldAt.toISOString(), minutes: null, amount: s.treatTotal, currency: currencyCode(s.currency),
        reason: joined([...(t?.lines ?? []).map((l) => l.treatReason), ...(t?.payments ?? []).flatMap((p) => [p.name, p.reason, p.staffName])]), link: linkOf(s.id, canOpen),
      };
    }),
  };
}

/** Süresini aşan açık adisyonlar, en eskisi üstte. Kişi masanın garsonudur; atanmadıysa adisyonu açan. */
export async function longOpenReceipts(tx: Tx, branchId: string, staleMinutes: number, now: Date, canOpen: boolean): Promise<Receipts> {
  const where = { branchId, status: 'OPEN' as const, openedAt: { lte: new Date(now.getTime() - staleMinutes * 60_000) } };
  const total = await tx.posTicket.count({ where });
  const tickets = await tx.posTicket.findMany({
    where, orderBy: [{ openedAt: 'asc' }, { id: 'asc' }], take: DETAIL_LIMIT,
    select: { id: true, number: true, saleId: true, openedAt: true, total: true, waiterName: true, openedByName: true, table: { select: { name: true } } },
  });
  const sales = await tx.sale.findMany({ where: { branchId, id: { in: tickets.flatMap((t) => (t.saleId ? [t.saleId] : [])) } }, select: { id: true, currency: true } });
  const saleOf = new Map(sales.map((s) => [s.id, s]));
  const branch = await tx.branch.findUniqueOrThrow({ where: { id: branchId }, select: { business: { select: { currency: true } } } });
  return {
    total,
    items: tickets.map((t) => {
      const sale = t.saleId ? saleOf.get(t.saleId) : undefined;
      return {
        kind: 'OPEN', saleId: sale?.id ?? null, ticketId: t.id, receiptNo: String(t.number), tableName: t.table?.name ?? null,
        personName: t.waiterName ?? t.openedByName, staffName: t.openedByName, at: t.openedAt.toISOString(), minutes: Math.floor((now.getTime() - t.openedAt.getTime()) / 60_000),
        amount: t.total, currency: currencyCode(sale?.currency ?? branch.business.currency), reason: null, link: linkOf(sale?.id ?? null, canOpen),
      };
    }),
  };
}
