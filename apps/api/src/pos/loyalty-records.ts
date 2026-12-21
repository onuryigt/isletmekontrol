import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import type { Tx } from '../db/prisma.service';
import { toCsv } from '../reports/csv';

/** Kayıt listelerinde en uzun aralık: bir yıl (gün sınırı yuvarlamaları için bir gün pay). */
export const MAX_RANGE_DAYS = 367;

export type Range = { gte?: Date; lt?: Date };

/** `from`/`to` ISO anlarıdır; istemci işletmenin yerel gün sınırlarını gönderir. */
export function rangeOf(from?: string, to?: string): Range {
  const gte = from ? new Date(from) : undefined;
  const lt = to ? new Date(to) : undefined;
  if (gte && lt) {
    if (lt <= gte) throw new BadRequestException('Bitiş, başlangıçtan sonra olmalı.');
    if (lt.getTime() - gte.getTime() > MAX_RANGE_DAYS * 86_400_000) throw new BadRequestException('Tarih aralığı en çok bir yıl olabilir.');
  }
  return { ...(gte ? { gte } : {}), ...(lt ? { lt } : {}) };
}

export const hasRange = (r: Range) => !!(r.gte || r.lt);

export const CARD_SORTS = ['name', 'balance', 'visits', 'createdAt', 'lastVisit'] as const;
export type CardSort = (typeof CARD_SORTS)[number];

export function cardOrder(sort: CardSort = 'name', dir: 'asc' | 'desc' = sort === 'name' ? 'asc' : 'desc'): Prisma.LoyaltyMemberOrderByWithRelationInput[] {
  const key = { name: 'name', balance: 'balance', visits: 'visitCount', createdAt: 'createdAt', lastVisit: 'lastVisitAt' }[sort];
  const first = sort === 'lastVisit' ? { lastVisitAt: { sort: dir, nulls: 'last' as const } } : { [key]: dir };
  return [first, { id: 'asc' }];
}

export interface ProductRow {
  itemId: string | null;
  name: string;
  category: string | null;
  quantity: number;
  uses: number;
  discount: number;
}

/**
 * Ürün bazında sadakat indirimi. Kaynak, kasadaki sadakat ödemelerinin kalem
 * dağıtımıdır; iade edilen kısım düşülür. Dağıtımı olmayan (adisyonun geneline
 * uygulanan yüzde indirim) ödemeler tek bir "Adisyon geneli" satırında toplanır,
 * böylece toplam hiçbir zaman ödemelerden farklı olmaz.
 */
export async function productTotals(tx: Tx, accountId: string, businessId: string, range: Range, categoryId?: string) {
  const rows = await tx.$queryRaw<{ itemId: string | null; name: string; category: string | null; quantity: string | null; uses: bigint; discount: bigint }[]>(Prisma.sql`
    WITH pay AS (
      SELECT p.id, p.amount, p.amount - p.refunded_amount AS net, p.allocation
      FROM pos_ticket_payments p
      JOIN pos_tickets t ON t.account_id = p.account_id AND t.id = p.ticket_id
      WHERE p.account_id = ${accountId}::uuid AND t.business_id = ${businessId}::uuid
        AND p.kind = 'LOYALTY' AND p.status = 'SUCCESS' AND p.amount > 0
        ${range.gte ? Prisma.sql`AND p.created_at >= ${range.gte}` : Prisma.empty}
        ${range.lt ? Prisma.sql`AND p.created_at < ${range.lt}` : Prisma.empty}
    ), parts AS (
      SELECT pay.id, (a->>'menuItemId')::uuid AS item_id, a->>'name' AS name, a->>'categoryName' AS category_name,
             (a->>'quantity')::numeric AS quantity,
             round(COALESCE((a->>'amount')::numeric, pay.amount) * pay.net / pay.amount) AS discount
      FROM pay CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(pay.allocation) = 'array' AND jsonb_array_length(pay.allocation) > 0 THEN pay.allocation ELSE '[]'::jsonb END) a
      UNION ALL
      SELECT pay.id, NULL, NULL, NULL, NULL, pay.net FROM pay
      WHERE jsonb_typeof(pay.allocation) IS DISTINCT FROM 'array' OR jsonb_array_length(pay.allocation) = 0
    )
    SELECT parts.item_id AS "itemId", COALESCE(mi.name, max(parts.name), 'Adisyon geneli') AS name,
           COALESCE(c.name, max(parts.category_name)) AS category,
           sum(parts.quantity)::text AS quantity, count(DISTINCT parts.id) AS uses, sum(parts.discount)::bigint AS discount
    FROM parts
    LEFT JOIN pos_menu_items mi ON mi.id = parts.item_id AND mi.business_id = ${businessId}::uuid
    LEFT JOIN pos_menu_categories c ON c.id = mi.menu_category_id
    ${categoryId ? Prisma.sql`WHERE mi.menu_category_id = ${categoryId}::uuid` : Prisma.empty}
    GROUP BY parts.item_id, mi.name, c.name
    HAVING sum(parts.discount) <> 0
    ORDER BY sum(parts.discount) DESC, 2 ASC
    LIMIT 500
  `);
  const items: ProductRow[] = rows.map((r) => ({
    itemId: r.itemId, name: r.name, category: r.category,
    quantity: r.quantity === null ? 0 : Number(r.quantity), uses: Number(r.uses), discount: Number(r.discount),
  }));
  return { items, total: items.reduce((n, r) => n + r.discount, 0) };
}

export interface CardExportRow {
  name: string;
  phone: string | null;
  code: string;
  balance: number;
  visitCount: number;
  earnedTotal: number;
  redeemedTotal: number;
  lastVisitAt: Date | null;
  createdAt: Date;
  archivedAt: Date | null;
  posWallet: { email: string | null; verifiedAt: Date | null; consentAt: Date | null } | null;
}

/** Kampanya izni olmayan üyenin e-postası dosyaya hiç yazılmaz (KVKK). */
export function cardsCsv(rows: CardExportRow[]) {
  return toCsv<CardExportRow>([
    { header: 'Müşteri', value: (r) => r.name },
    { header: 'Telefon', value: (r) => r.phone },
    { header: 'Kart kodu', value: (r) => r.code },
    { header: 'Bakiye', value: (r) => r.balance },
    { header: 'Ziyaret', value: (r) => r.visitCount },
    { header: 'Toplam kazanım', value: (r) => r.earnedTotal },
    { header: 'Toplam kullanım', value: (r) => r.redeemedTotal },
    { header: 'E-posta (izinli)', value: (r) => (r.posWallet?.consentAt ? r.posWallet.email : null) },
    { header: 'E-posta doğrulandı', value: (r) => (r.posWallet?.consentAt ? !!r.posWallet.verifiedAt : null) },
    { header: 'Kampanya izni', value: (r) => !!r.posWallet?.consentAt },
    { header: 'Son ziyaret', value: (r) => r.lastVisitAt },
    { header: 'Kayıt', value: (r) => r.createdAt },
    { header: 'Kart durumu', value: (r) => (r.archivedAt ? 'Arşivde' : 'Etkin') },
  ], rows);
}
