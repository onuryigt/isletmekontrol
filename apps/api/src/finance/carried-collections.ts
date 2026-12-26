/**
 * Günler arası adisyon tahsilatı (docs/pos-8.md). Bir kısmı ödenmiş adisyon
 * sonraki güne kalınca para alındığı günün kasasında, satış ise adisyonun
 * kapandığı gündedir. Aradaki tutar kapanışta ayrı kaydedilir ve gösterilir;
 * fark yalnız gerçek açığı ya da fazlayı verir. Ciro, KDV, Z ve sayım değişmez.
 */
import { Prisma } from '@prisma/client';

import type { Tx } from '../db/prisma.service';
import { allocatePayments, type LineDef, type RevenueSource, type TillPayment } from './finance';

/** Tutarlar kuruştur. */
export interface CarriedCollections {
  /** `open - earlier`: günün parasının fiş toplamını aşan kısmı; eksi ise fiş toplamının önceden alınmış kısmı. */
  total: number;
  /** O gün alınan, gün biterken açık kalan adisyonların tahsilatı. */
  open: number;
  /** O gün kapanan adisyonların önceki günlerde alınmış tahsilatı. */
  earlier: number;
  tickets: { ticketId: string; number: number; open: number; earlier: number }[];
  /** `total` tutarının ödeme türlerine dağılımı (panelden girilen kapanışın kalemleri için). */
  payments: TillPayment[];
}

/**
 * Aralığın günler arası tahsilatı. Yalnız iki durum sayılır: aralıkta alınıp
 * satışı sonraya kalan ve satışı aralıkta olup önceden alınan ödeme. Başka her
 * uyuşmazlık farkta kalır. Bahşiş sayılmaz. Ödenmez, personel puanı ve sadakat
 * satışın toplamından zaten düşülür, para değildir. İadesi yapılan ödeme brüt
 * alınır: iade kendi gününün satışında ve ödemesindedir.
 *
 * Açık adisyonda geri verilen ödeme (`RETURNED`) satışa hiç girmez: alındığı günde
 * `open`, geri verildiği günde `earlier` sayılır. İkisi aynı gündeyse iz bırakmaz.
 */
export async function carriedCollections(tx: Tx, branchId: string, { from, to }: { from: Date; to: Date }): Promise<CarriedCollections | null> {
  const taken = Prisma.sql`COALESCE(y.settled_at, y.created_at)`;
  const rows = await tx.$queryRaw<{ ticketId: string; number: number; earlier: boolean; method: string; label: string; amount: number }[]>(Prisma.sql`
    SELECT t.id AS "ticketId", t.number, ${taken} < ${from} AS earlier, y.kind::text AS method, y.name AS label, SUM(y.amount)::float8 AS amount
    FROM pos_tickets t
    JOIN pos_ticket_payments y ON y.ticket_id = t.id AND y.account_id = t.account_id
    LEFT JOIN sales x ON x.id = t.sale_id AND x.account_id = t.account_id AND x.status = 'COMPLETED'
    WHERE t.branch_id = ${branchId}::uuid AND y.status IN ('SUCCESS', 'PENDING_DEVICE_VOID')
      AND y.kind NOT IN ('UNPAID', 'STAFF_POINTS', 'LOYALTY') AND y.amount <> 0
      AND ((${taken} >= ${from} AND ${taken} < ${to} AND (t.status = 'OPEN' OR x.sold_at >= ${to}))
        OR (${taken} < ${from} AND x.sold_at >= ${from} AND x.sold_at < ${to}))
    GROUP BY 1, 2, 3, 4, 5
    UNION ALL
    SELECT t.id, t.number, ${taken} < ${from}, y.kind::text, y.name, SUM(y.amount)::float8
    FROM pos_refunds r
    JOIN pos_tickets t ON t.id = r.ticket_id AND t.account_id = r.account_id
    JOIN pos_ticket_payments y ON y.ticket_id = t.id AND y.account_id = t.account_id AND y.status = 'RETURNED'
      AND y.id = (r.payments->0->>'paymentId')::uuid
    WHERE r.branch_id = ${branchId}::uuid AND r.kind = 'OPEN_RETURN'
      AND y.kind NOT IN ('UNPAID', 'STAFF_POINTS', 'LOYALTY') AND y.amount <> 0
      AND ((${taken} >= ${from} AND ${taken} < ${to} AND r.created_at >= ${to})
        OR (${taken} < ${from} AND r.created_at >= ${from} AND r.created_at < ${to}))
    GROUP BY 1, 2, 3, 4, 5
    ORDER BY 2, 1, 4, 5`);
  if (!rows.length) return null;
  const out: CarriedCollections = { total: 0, open: 0, earlier: 0, tickets: [], payments: [] };
  for (const r of rows) {
    const side = r.earlier ? 'earlier' : 'open';
    const signed = r.earlier ? -r.amount : r.amount;
    let ticket = out.tickets.find((t) => t.ticketId === r.ticketId);
    if (!ticket) out.tickets.push((ticket = { ticketId: r.ticketId, number: r.number, open: 0, earlier: 0 }));
    ticket[side] += r.amount;
    out[side] += r.amount;
    out.total += signed;
    const payment = out.payments.find((p) => p.method === r.method && p.label === r.label);
    if (payment) payment.amount += signed;
    else out.payments.push({ method: r.method, label: r.label, amount: signed });
  }
  return out;
}

/** Yanıtlardaki biçim. */
export const carriedView = (c: CarriedCollections | null | undefined) => (c ? { total: c.total, open: c.open, earlier: c.earlier, tickets: c.tickets } : null);

/**
 * Satıştan okunan sistem tarafına tahsilatı ekler: kalemler o gün alınan parayı
 * gösterir, `total` fiş toplamı olarak kalır. Elle ciroda adisyon yoktur.
 */
export function withCarried<S extends { source: RevenueSource; byLine: Map<string, number>; unallocated: number }>(
  system: S | null,
  carried: CarriedCollections | null,
  lines: LineDef[],
): (S & { carried?: CarriedCollections }) | null {
  if (!system || !carried || system.source !== 'TILL') return system;
  const share = allocatePayments(lines, carried.payments);
  const byLine = new Map(system.byLine);
  for (const [id, amount] of share.byLine) byLine.set(id, (byLine.get(id) ?? 0) + amount);
  return { ...system, byLine, unallocated: system.unallocated + share.unallocated, carried };
}
