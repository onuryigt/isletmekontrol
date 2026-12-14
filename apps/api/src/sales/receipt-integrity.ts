import { Prisma } from '@prisma/client';
import { allocate, vatOf } from '../pos/money';

const sql = Prisma.sql;
export interface ReceiptTax {
  k: string;
  sign: number;
  total: number;
  service: number;
  tax: number | null;
  rates: { bp: number | null; gross: number; vat: number }[];
}

/** Matrahı yuvarlanmış vergiden geri hesaplama. Servisin oran payları fiş kaydında yoksa
 * fiyat motorundaki gibi nete dağıt. Kaynaktaki farkı bir orana mal etmeden ayrı tut. */
export function taxParts(f: ReceiptTax) {
  const shares = allocate(f.service, f.rates.map(r => Math.max(0, r.gross)));
  const parts = f.rates.map((r, i) => {
    const gross = r.gross + shares[i];
    const tax = r.bp === null ? 0 : r.vat + vatOf(shares[i], r.bp);
    return { bp: r.bp, base: f.sign * (gross - tax), tax: tax ? f.sign * tax : 0 };
  });
  const gross = parts.reduce((sum, r) => sum + r.base + r.tax, 0);
  const vat = parts.reduce((sum, r) => sum + r.tax, 0);
  const delta = f.tax === null ? 0 : f.sign * f.tax - vat;
  return { parts, delta, difference: f.sign * f.total - gross };
}

// Aynı satıştaki satır türlerini birleştirirken iptal, zayi ve taslaklardan ciro oluşmaz.
// Taşınan ve geri alınan satırlar eski masada tekrar sayılmaz.
export const receiptLines = sql`JOIN LATERAL (
  SELECT l.id, l.name, l.product_key, l.product_code, l.category, l.quantity, l.unit_price,
    l.total, l.gross_total, l.discount_total, l.discount_name, l.discount_reason, l.tax_rate_bp,
    l.treat, l.in_bundle, l.non_revenue, l.staff_ref, l.staff_name, l.note,
    false AS deleted, false AS waste, NULL::boolean AS sent, NULL::text AS removed_by
  FROM sale_items l WHERE l.account_id=s.account_id AND l.sale_id=s.id
  UNION ALL
  SELECT r.id, r.name, r.product_key, r.product_code, r.category, r.quantity, r.unit_price,
    0, r.total, 0, NULL, NULL, NULL, false, false, false, r.staff_ref, r.staff_name, COALESCE(r.note,r.reason),
    true, r.waste, r.sent_to_kitchen, r.removed_by_name
  FROM sale_removed_items r WHERE r.account_id=s.account_id AND r.sale_id=s.id
  UNION ALL
  SELECT l.id, l.name, l.product_key, l.code, l.category_name, l.quantity, l.unit_price,
    0, l.total, 0, NULL, NULL, l.tax_rate_bp, false, false, false, 'i:' || l.added_by_membership_id::text, l.added_by_name, l.remove_note,
    true, false, false, l.removed_by_name
  FROM pos_tickets t JOIN pos_ticket_lines l ON l.account_id=t.account_id AND l.ticket_id=t.id
  WHERE t.account_id=s.account_id AND t.branch_id=s.branch_id AND t.sale_id=s.id
    AND l.parent_line_id IS NULL AND l.removed_at IS NOT NULL AND l.remove_kind='DRAFT'
) i ON true`;

export function kitchenLabel(deleted: boolean, sent: boolean | null) {
  if (!deleted) return 'Onaylandı';
  if (sent === false) return 'Mutfağa gönderilmeden silindi';
  return sent ? 'Gönderildikten sonra silindi' : 'Gönderim bilgisi yok';
}

export const deliveryPlatform = sql`(SELECT COALESCE(o.platform,d.channel)
  FROM pos_tickets t JOIN pos_deliveries d ON d.account_id=t.account_id AND d.ticket_id=t.id AND d.branch_id=t.branch_id
  LEFT JOIN pos_external_orders o ON o.account_id=d.account_id AND o.delivery_id=d.id AND o.branch_id=d.branch_id
  WHERE t.account_id=s.account_id AND t.branch_id=s.branch_id AND t.sale_id=s.id ORDER BY o.created_at LIMIT 1)`;

// Eski fişlerde yalnız kalemde bulunan adı veya sebebi, indirim toplamı tutuyorsa kullan.
// Rapor ve kalem bağlantısı aynı fişleri bulmalı.
export function discountKey(by: string) {
  if (by === 'staff') return sql`COALESCE(s.staff_name, 'Garson bilgisi yok')`;
  const field = by === 'reason' ? sql`NULLIF(i.discount_reason, '')` : sql`NULLIF(i.discount_name, '')`;
  const fromItems = sql`(
    SELECT string_agg(DISTINCT ${field}, ' + ' ORDER BY ${field})
    FROM sale_items i WHERE i.account_id = s.account_id AND i.sale_id = s.id AND i.discount_total > 0 AND NOT i.treat
    HAVING SUM(i.discount_total) = s.discount_total
  )`;
  return by === 'reason' ? sql`COALESCE(NULLIF(s.discount_reason, ''), ${fromItems}, 'Sebep girilmemiş')`
    : sql`COALESCE(NULLIF(s.discount_name, ''), ${fromItems}, 'Manuel İndirim')`;
}
