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
 * fiyat motorundaki gibi nete dağıt. Kaynaktaki farkı bir orana mal etmeden ayrı tut.
 * Raporlar aynı hesabı veritabanında toplar (`vat-figures.ts`); test ikisini kuruşu kuruşuna karşılaştırır. */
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
  const difference = f.sign * f.total - gross;
  // Oranı bilinmeyen kalem ve kalemlere dağılmayan tutar; fişteki KDV'nin artanı bunlarınsa matraha girer.
  const loose = difference + parts.reduce((sum, r) => sum + (r.bp === null ? r.base : 0), 0);
  return { parts, delta, difference, fromReceipt: f.tax !== null && f.tax > 0 && ownsTax(loose, delta) };
}

/** Fişin kalemlerden artan KDV'si oransız tutarın vergisi olabilir mi: aynı yönde, tutarın %0,5'i ile %50'si arasında. */
const ownsTax = (loose: number, delta: number) => loose * delta > 0 && Math.abs(delta) * 200 >= Math.abs(loose) && Math.abs(delta) * 2 <= Math.abs(loose);
/** Aynı kural, fiş başına tek satırlık sorguda. */
export const ownsTaxSql = (loose: Prisma.Sql, delta: Prisma.Sql) => sql`(${loose} * ${delta} > 0 AND ABS(${delta}) * 200 >= ABS(${loose}) AND ABS(${delta}) * 2 <= ABS(${loose}))`;

// Aynı satıştaki satır türlerini birleştirirken iptal, zayi ve taslaklardan ciro oluşmaz.
// Taşınan ve geri alınan satırlar eski masada tekrar sayılmaz.
function linesFor(ticket: Prisma.Sql) {
  return sql`JOIN LATERAL (
  SELECT l.id, l.name, l.product_key, l.product_code, l.category, l.quantity, l.unit_price,
    l.total, l.gross_total, l.discount_total, l.discount_name, l.discount_reason, l.tax_rate_bp,
    l.treat, l.treat_part, l.in_bundle, l.non_revenue, l.staff_ref, l.staff_name, l.note,
    false AS deleted, false AS waste, NULL::boolean AS sent, NULL::text AS removed_by, false AS draft
  FROM sale_items l WHERE l.account_id=s.account_id AND l.sale_id=s.id
  UNION ALL
  SELECT r.id, r.name, r.product_key, r.product_code, r.category, r.quantity, r.unit_price,
    0, r.total, 0, NULL, NULL, NULL, false, 0, false, false, r.staff_ref, r.staff_name, COALESCE(r.note,r.reason),
    true, r.waste, r.sent_to_kitchen, r.removed_by_name, false
  FROM sale_removed_items r WHERE r.account_id=s.account_id AND r.sale_id=s.id
  UNION ALL
  SELECT l.id, l.name, l.product_key, l.code, l.category_name, l.quantity, l.unit_price,
    0, l.total, 0, NULL, NULL, l.tax_rate_bp, false, 0, false, false, 'i:' || l.added_by_membership_id::text, l.added_by_name, COALESCE(l.remove_note, CASE WHEN l.removed_at IS NULL THEN t.cancel_reason END),
    true, false, false, COALESCE(l.removed_by_name, t.cancelled_by_name), true
  FROM pos_tickets t JOIN pos_ticket_lines l ON l.account_id=t.account_id AND l.ticket_id=t.id
  WHERE t.account_id=s.account_id AND t.branch_id=s.branch_id AND ${ticket}
    AND l.parent_line_id IS NULL AND (l.remove_kind='DRAFT' AND l.removed_at IS NOT NULL
      -- Kaydedilmeden vazgeçilen adisyon: satışı yoktur, kalemleri üstünde kalır.
      OR l.removed_at IS NULL AND t.sale_id IS NULL AND t.status='CANCELLED')
) i ON true`;
}

export const receiptLines = linesFor(sql`t.sale_id=s.id`);

// Son taslak silinince satış yansıması da kalkar. Fiş kimliği uydurmadan yalnız
// silinmiş taslakları, adisyonun iş gününde ve aynı kalem süzgeçleriyle göster.
export function withDraftTickets(account: string, branches: string[], channelKey: string | null) {
  return sql`FROM (
    SELECT id, account_id, branch_id, business_id, business_date, sold_at, type::text, status::text,
      table_key, table_name, receipt_no, external_id, order_type, channel, channel_key, device_key,
      staff_ref, staff_name, discount_total, discount_name, discount_reason, NULL::uuid AS draft_id
    FROM sales WHERE account_id=${account}::uuid AND branch_id=ANY(${branches}::uuid[])
    UNION ALL
    SELECT NULL::uuid, t.account_id, t.branch_id, t.business_id,
      COALESCE(t.business_date, (((t.opened_at AT TIME ZONE 'UTC') AT TIME ZONE COALESCE(br.timezone,b.timezone,'Europe/Istanbul'))
        - make_interval(hours => COALESCE(br.day_cutoff_hour, CASE WHEN target.close_hour<target.open_hour THEN target.close_hour END,0)))::date),
      t.opened_at, 'SALE', CASE t.status WHEN 'PAID' THEN 'COMPLETED' ELSE t.status::text END,
      'pos:' || t.table_id::text, m.name, 'Taslak ' || t.number::text, t.id::text, t.order_type, 'Satış ekranı', ${channelKey}::text, NULL,
      'i:' || COALESCE(t.waiter_membership_id,t.opened_by_membership_id)::text,
      COALESCE(t.waiter_name,t.opened_by_name), 0, NULL, NULL, t.id
    FROM pos_tickets t
    JOIN branches br ON br.account_id=t.account_id AND br.id=t.branch_id AND br.business_id=t.business_id
    JOIN businesses b ON b.account_id=t.account_id AND b.id=t.business_id
    LEFT JOIN branch_sales_targets target ON target.account_id=t.account_id AND target.branch_id=t.branch_id
    LEFT JOIN pos_tables m ON m.account_id=t.account_id AND m.branch_id=t.branch_id AND m.id=t.table_id
    WHERE t.account_id=${account}::uuid AND t.branch_id=ANY(${branches}::uuid[])
      AND t.sale_id IS NULL AND t.status <> 'MERGED'
  ) s JOIN branches br ON br.account_id=s.account_id AND br.id=s.branch_id
      JOIN businesses b ON b.account_id=s.account_id AND b.id=s.business_id
  ${linesFor(sql`(t.sale_id=s.id OR (t.id=s.draft_id AND t.sale_id IS NULL))`)}`;
}

export function kitchenLabel(deleted: boolean, sent: boolean | null) {
  if (!deleted) return 'Onaylandı';
  if (sent === false) return 'Mutfağa gönderilmeden silindi';
  return sent ? 'Gönderildikten sonra silindi' : 'Gönderim bilgisi yok';
}

export const deliveryPlatform = sql`(SELECT COALESCE(o.platform,d.channel)
  FROM pos_tickets t JOIN pos_deliveries d ON d.account_id=t.account_id AND d.ticket_id=t.id AND d.branch_id=t.branch_id
  LEFT JOIN pos_external_orders o ON o.account_id=d.account_id AND o.delivery_id=d.id AND o.branch_id=d.branch_id
  WHERE t.account_id=s.account_id AND t.branch_id=s.branch_id AND t.sale_id=s.id ORDER BY o.created_at LIMIT 1)`;
/** Fişin paketi var mı. Uzun dönemde veritabanı paketleri bir kez okuyup eşleştirir; `deliveryPlatform` fiş başına arar. */
export const isPackage = sql`EXISTS (SELECT 1 FROM pos_tickets t JOIN pos_deliveries d ON d.account_id=t.account_id AND d.ticket_id=t.id AND d.branch_id=t.branch_id
  WHERE t.account_id=s.account_id AND t.branch_id=s.branch_id AND t.sale_id=s.id)`;

/**
 * Fişin platformu `name` mi (paketi yoksa satış kanalına bakılır). Bir yılda her fiş için `deliveryPlatform`
 * aranması yoğun ağda süreyi aşıyordu: önce, veritabanının paketleri bir kez okuyup eşleştirebildiği iki soru
 * sorulur; tek tek arama yalnız hem bu platformda hem başka platformda paketi olan fişe kalır.
 */
export function platformIs(name: string) {
  const labelled = (test: Prisma.Sql) => sql`EXISTS (SELECT 1 FROM pos_tickets t JOIN pos_deliveries d ON d.account_id=t.account_id AND d.ticket_id=t.id AND d.branch_id=t.branch_id
    LEFT JOIN pos_external_orders o ON o.account_id=d.account_id AND o.delivery_id=d.id AND o.branch_id=d.branch_id
    WHERE t.account_id=s.account_id AND t.branch_id=s.branch_id AND t.sale_id=s.id AND COALESCE(o.platform,d.channel) ${test})`;
  return sql`((s.channel = ${name} AND NOT ${isPackage})
    OR (${labelled(sql`= ${name}`)} AND (NOT ${labelled(sql`<> ${name}`)} OR ${deliveryPlatform} = ${name})))`;
}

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
