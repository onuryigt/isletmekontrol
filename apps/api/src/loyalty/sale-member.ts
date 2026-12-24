import { Prisma } from '@prisma/client';

/** Satışın sadakat ödemesi (`lpay`) ve kazanımı (`earn`). */
const LINKS = {
  FEW: Prisma.sql`
  LEFT JOIN LATERAL (
    SELECT min(p.loyalty_member_id::text)::uuid AS member_id FROM pos_ticket_payments p
    WHERE p.account_id = t.account_id AND p.ticket_id = t.id AND p.loyalty_tx_id IS NOT NULL
      AND p.kind = 'LOYALTY' AND p.status IN ('SUCCESS', 'RETURNED')
  ) lpay ON t.id IS NOT NULL
  LEFT JOIN LATERAL (
    SELECT min(e.member_id::text)::uuid AS member_id FROM loyalty_transactions e
    WHERE e.account_id = s.account_id AND e.business_id = s.business_id AND e.sale_id = COALESCE(t.sale_id, s.id)
      AND e.kind = 'EARN' AND e.reversed_at IS NULL
  ) earn ON true`,
  BULK: Prisma.sql`
  LEFT JOIN (
    SELECT p.account_id, p.ticket_id, min(p.loyalty_member_id::text)::uuid AS member_id
    FROM pos_ticket_payments p WHERE p.loyalty_tx_id IS NOT NULL AND p.kind = 'LOYALTY' AND p.status IN ('SUCCESS', 'RETURNED')
    GROUP BY 1, 2
  ) lpay ON lpay.account_id = t.account_id AND lpay.ticket_id = t.id
  LEFT JOIN (
    SELECT e.account_id, e.business_id, e.sale_id, min(e.member_id::text)::uuid AS member_id
    FROM loyalty_transactions e WHERE e.sale_id IS NOT NULL AND e.kind = 'EARN' AND e.reversed_at IS NULL
    GROUP BY 1, 2, 3
  ) earn ON earn.account_id = s.account_id AND earn.business_id = s.business_id AND earn.sale_id = COALESCE(t.sale_id, s.id)`,
};

/**
 * Satışın sadakat üyesi. `sales s` tablosuna eklenir; üyenin kimliği `SALE_MEMBER_ID` ile okunur.
 * Sıra kasadaki sadakat adisyonlarıyla aynıdır: adisyonun dondurduğu üye, sadakat ödemesinin
 * üyesi, yazılan kazanım, fişteki müşteri (kart kodu ya da telefon). İade fişi asıl adisyonun
 * üyesine sayılır. Kayıttan önceki fiş, aynı telefonu sonradan alan üyeye bağlanmaz.
 *
 * `BULK` dönemin bütün satışlarını tarayan rapor içindir: bağlar bir kez toplanıp eşleştirilir.
 * `FEW` az sayıda satış seçen sorgu içindir: bağ satış başına dizinden okunur. Sonuç aynıdır.
 */
export const saleMemberJoin = (scan: 'BULK' | 'FEW') => Prisma.sql`
  JOIN sales_sources src ON src.id = s.source_id
  LEFT JOIN pos_tickets t ON src.kind = 'POS' AND t.account_id = s.account_id
    AND t.id = CASE WHEN s.external_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(:|$)' THEN split_part(s.external_id, ':', 1)::uuid END
  ${LINKS[scan]}
  CROSS JOIN LATERAL (SELECT COALESCE(t.customer_ref, s.customer_ref) AS v) cref
  LEFT JOIN LATERAL (
    SELECT r.id FROM loyalty_members r
    WHERE r.account_id = s.account_id AND r.business_id = s.business_id AND r.deleted_at IS NULL
      AND r.created_at <= COALESCE(t.opened_at, s.opened_at, s.sold_at)
      AND ((left(cref.v, 2) = 'c:' AND r.code = substr(cref.v, 3)) OR (left(cref.v, 2) = 'p:' AND r.phone_hash = substr(cref.v, 3)))
    LIMIT 1
  ) ref ON cref.v IS NOT NULL`;

export const SALE_MEMBER_ID = Prisma.sql`COALESCE((t.loyalty_snapshot->>'memberId')::uuid, lpay.member_id, earn.member_id, ref.id)`;
