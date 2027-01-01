/** "Yanına ister misiniz?" önerisinin sonucu: kaç siparişte gösterildi, kaçında alındı, ne kazandırdı. */
import { Prisma } from '@prisma/client';
import type { Tx } from '../../db/prisma.service';
import type { CartLineDto } from '../delivery/delivery.dto';

/** Bu kadar siparişte gösterilip hiç alınmayan öneri değiştirilmeye değer. */
export const IGNORED_AFTER = 20;

/**
 * Misafirin sayfasından gelen liste olduğu gibi yazılmaz: gösterilen ürün bu işletmede gerçekten birine öneri olmalı,
 * alınan ürün hem gösterilmiş hem sepette olmalı.
 */
export async function orderOffers(tx: Tx, businessId: string, sent: { shown?: string[]; taken?: string[] } | undefined, lines: CartLineDto[]) {
  const ids = [...new Set((sent?.shown ?? []).map((id) => id.toLowerCase()))];
  if (!ids.length) return {};
  const linked = new Set((await tx.posItemSuggestion.findMany({ where: { businessId, suggestedItemId: { in: ids } }, distinct: ['suggestedItemId'], select: { suggestedItemId: true } })).map((r) => r.suggestedItemId));
  const offersShown = ids.filter((id) => linked.has(id));
  const cart = new Set(lines.map((l) => l.menuItemId.toLowerCase())), took = new Set((sent?.taken ?? []).map((id) => id.toLowerCase()));
  return { offersShown, offersTaken: offersShown.filter((id) => took.has(id) && cart.has(id)) };
}

export interface OfferReport {
  /** Öneri gösterilen ve en az bir öneri alınan sipariş; masa ve kiosk ayrı. */
  channels: { kiosk: boolean; orders: number; taken: number }[];
  /** Öneriden eklenen ödenmiş ürünlerin tutarı; iade edilen adet düşülür. */
  revenue: number;
  /** `ignored`: yeterince gösterilip hiç alınmadı; `beside`: şu an hangi ürünlerin yanında öneriliyor (en çok 3). */
  products: { itemId: string; name: string; shown: number; taken: number; revenue: number; ignored: boolean; beside: { itemId: string; name: string }[] }[];
}

/** Reddedilen ve yanıt bekleyen masa siparişi sayılmaz. Hiç öneri gösterilmediyse `null`. */
export async function offerReport(tx: Tx, s: { accountId: string; businessId: string; branchId: string }, range: { fromAt: Date; until: Date }): Promise<OfferReport | null> {
  const at = Prisma.sql`r.account_id = ${s.accountId}::uuid AND r.branch_id = ${s.branchId}::uuid AND r.status = 'APPROVED' AND r.created_at >= ${range.fromAt} AND r.created_at < ${range.until} AND cardinality(r.offers_shown) > 0`;
  const channels = await tx.$queryRaw<OfferReport['channels']>(Prisma.sql`
    SELECT r.kiosk, count(*)::int AS orders, (count(*) FILTER (WHERE cardinality(r.offers_taken) > 0))::int AS taken FROM pos_qr_requests r WHERE ${at} GROUP BY 1 ORDER BY 1`);
  if (!channels.length) return null;
  const rows = await tx.$queryRaw<{ id: string; name: string; shown: number; taken: number; revenue: number }[]>(Prisma.sql`
    WITH seen AS (
      SELECT o.id, count(*)::int AS shown, (count(*) FILTER (WHERE o.id = ANY(r.offers_taken)))::int AS taken
      FROM pos_qr_requests r CROSS JOIN LATERAL unnest(r.offers_shown) AS o(id) WHERE ${at} GROUP BY 1
    ), sold AS (
      -- Satır kendi adisyonundan okunur: masa birleşince sipariş eski adisyonda, satır yenisindedir. İade satırın kendi adediyle düşer.
      SELECT l.menu_item_id AS id, sum(round(l.total * GREATEST(0, 1 - COALESCE(back.quantity, 0) / NULLIF(l.quantity, 0)))) AS revenue
      FROM pos_qr_requests r CROSS JOIN LATERAL unnest(r.line_ids) AS own(id)
      JOIN pos_ticket_lines l ON l.id = own.id AND l.menu_item_id = ANY(r.offers_taken) AND l.removed_at IS NULL AND NOT l.treat
      JOIN pos_tickets t ON t.id = l.ticket_id AND t.status = 'PAID'
      LEFT JOIN LATERAL (
        SELECT sum((x->>'quantity')::numeric) AS quantity FROM pos_refunds f CROSS JOIN LATERAL jsonb_array_elements(f.lines) x
        WHERE f.ticket_id = t.id AND t.refunded_total > 0 AND x->>'lineId' = l.id::text) back ON true
      WHERE ${at} GROUP BY 1
    )
    SELECT seen.id, i.name, seen.shown, seen.taken, COALESCE(sold.revenue, 0)::float8 AS revenue
    FROM seen JOIN pos_menu_items i ON i.id = seen.id LEFT JOIN sold ON sold.id = seen.id ORDER BY seen.taken DESC, seen.shown DESC, i.name`);
  const links = await tx.posItemSuggestion.findMany({
    where: { businessId: s.businessId, suggestedItemId: { in: rows.map((r) => r.id) }, item: { archivedAt: null } },
    orderBy: [{ sortOrder: 'asc' }, { itemId: 'asc' }], select: { suggestedItemId: true, item: { select: { id: true, name: true } } },
  });
  return {
    channels, revenue: rows.reduce((n, r) => n + r.revenue, 0),
    products: rows.map(({ id, ...r }) => ({ itemId: id, ...r, ignored: r.shown >= IGNORED_AFTER && !r.taken,
      beside: links.filter((l) => l.suggestedItemId === id).slice(0, 3).map((l) => ({ itemId: l.item.id, name: l.item.name })) })),
  };
}
