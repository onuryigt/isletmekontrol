/**
 * Satıştaki seçenek kalemleri. Seçenek kendi tutarıyla ayrı kalem yazılır ama
 * ayrı ürün değildir: rapor adetleri seçeneği saymaz, tutarını sayar.
 */
import { Prisma } from '@prisma/client';
import type { Tx } from '../../db/prisma.service';
import { isFeeItem } from '../delivery-fee';
import { optionNote } from '../mirror';

const NOTE_LIMIT = 300; // Satış kaydı kalem notunu bu uzunlukta keser.

export interface OptionRef {
  ticketId: string;
  productKey: string;
  quantity: number;
  parentName: string;
}
interface Item { productKey: string | null; note: string | null; quantity: number | Prisma.Decimal }

/**
 * Seçenek kalemi: notu üst ürünü söyler ve adisyonda karşılığı olan, henüz eşleşmemiş bir
 * seçenek satırı vardır. `lines`: fişin ayrı kalem yazılan seçenek satırları.
 */
export function optionItems<I extends Item, L extends OptionRef>(items: I[], lines: L[]): Map<I, L> {
  const waiting = [...lines];
  const found = new Map<I, L>();
  if (!waiting.length) return found;
  for (const item of items) {
    const note = item.note?.trim();
    if (!note) continue;
    const fits = (l: L) => l.productKey === item.productKey && optionNote(l.parentName).slice(0, NOTE_LIMIT).trim() === note;
    let at = waiting.findIndex(l => fits(l) && l.quantity === Number(item.quantity));
    if (at < 0) at = waiting.findIndex(fits);
    if (at >= 0) found.set(item, waiting.splice(at, 1)[0]);
  }
  return found;
}

/** Satışlardaki seçenek kalemleri. Notlu kalem yoksa seçenek de yoktur, adisyon okunmaz. */
export async function soldOptions<I extends Item>(tx: Tx, branchId: string, range: { from: Date; to: Date }, sales: { externalId: string; items: I[] }[]): Promise<Set<I>> {
  // Teslimat ücreti de ürün değildir: adedi sayılmaz, tutarı sayılır.
  const options = new Set<I>(sales.flatMap(s => s.items.filter(isFeeItem)));
  if (!sales.some(s => s.items.some(i => i.note?.trim()))) return options;
  const byTicket = new Map<string, OptionRef[]>();
  for (const line of await tx.$queryRaw<OptionRef[]>(Prisma.sql`
    SELECT l.ticket_id AS "ticketId", l.product_key AS "productKey", l.quantity::float8 AS quantity, u.name AS "parentName"
    FROM pos_tickets t
    JOIN pos_ticket_lines l ON l.ticket_id = t.id AND l.account_id = t.account_id
    JOIN pos_ticket_lines u ON u.id = l.parent_line_id AND u.account_id = l.account_id
    WHERE t.branch_id = ${branchId}::uuid AND t.closed_at >= ${range.from} AND t.closed_at < ${range.to}
      AND l.removed_at IS NULL AND l.kind IN ('PORTION', 'OPTION') AND l.as_sale_line
    ORDER BY l.ticket_id, l.sort_order, l.created_at, l.id
  `)) {
    const list = byTicket.get(line.ticketId);
    if (list) list.push(line);
    else byTicket.set(line.ticketId, [line]);
  }
  for (const s of sales) for (const item of optionItems(s.items, byTicket.get(s.externalId) ?? []).keys()) options.add(item);
  return options;
}
