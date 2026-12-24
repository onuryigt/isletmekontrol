import { Prisma } from '@prisma/client';
import { FEE_KEY } from '../pos/delivery-fee';

/** Satır adedi (`i`: sale_items). Teslimat ücreti ürün değildir: tutarı sayılır, adedi sayılmaz. */
export const ITEM_UNITS = Prisma.sql`(CASE WHEN i.product_key = ${FEE_KEY} THEN 0 ELSE i.quantity END)`;

/**
 * POS-2b: menü bileşeninin adet başına ek ücreti (menü bölümündeki fiyat
 * farkı), `bx.per_unit`. Satış ekranının adisyonundan okunur: aynı fişte aynı
 * ürün anahtarlı bileşen satırlarının ortalaması × satış satırının adedi.
 * Menü içinde olmayan ya da `when` dışında kalan satırda alt sorgu çalışmaz.
 */
export const bundleExtra = (when = Prisma.sql`TRUE`): Prisma.Sql => Prisma.sql`LEFT JOIN LATERAL (
  SELECT SUM(l.price_delta * l.quantity) / NULLIF(SUM(l.quantity), 0) AS per_unit
  FROM pos_tickets t JOIN pos_ticket_lines l ON l.ticket_id = t.id
  WHERE i.in_bundle AND ${when} AND t.account_id=s.account_id AND l.account_id=t.account_id AND t.branch_id=s.branch_id AND t.sale_id = s.id AND l.kind = 'COMPONENT' AND l.removed_at IS NULL AND l.product_key = i.product_key
) bx ON true`;
export const BUNDLE_EXTRA_SUM = Prisma.sql`COALESCE(SUM(ROUND(bx.per_unit * i.quantity)) FILTER (WHERE i.in_bundle), 0)::float8`;
