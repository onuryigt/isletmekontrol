import { Prisma } from '@prisma/client';

/**
 * Fişteki müşteri alanının ("c:<kart kodu>", "p:<telefon özeti>") üyesi; kimliği `REF_MEMBER_ID`.
 * `owner` satırın takma adıdır (account_id ve business_id oradan okunur). Kayıttan (`at`) önceki
 * fiş, aynı telefonu sonradan alan üyeye bağlanmaz. Kod ve etkin telefon işletmede tektir: satır çoğalmaz.
 *
 * Değerler `OFFSET 0` ile önce ayrı hesaplanır. Satır güvenliği açıkken veritabanı, içinde metin
 * işlevi ya da COALESCE geçen koşulu dizinle aramaz; her fiş için bütün tabloyu okurdu.
 */
export const memberOfRef = (owner: Prisma.Sql, ref: Prisma.Sql, at: Prisma.Sql) => Prisma.sql`
  CROSS JOIN LATERAL (
    SELECT ${at} AS at, CASE WHEN left(v, 2) = 'c:' THEN substr(v, 3) END AS code, CASE WHEN left(v, 2) = 'p:' THEN substr(v, 3) END AS phone
    FROM (SELECT ${ref} AS v) x OFFSET 0
  ) who
  LEFT JOIN loyalty_members by_code ON by_code.account_id = ${owner}.account_id AND by_code.business_id = ${owner}.business_id
    AND by_code.code = who.code AND by_code.deleted_at IS NULL AND by_code.created_at <= who.at
  LEFT JOIN loyalty_members by_phone ON by_phone.account_id = ${owner}.account_id AND by_phone.business_id = ${owner}.business_id
    AND by_phone.phone_hash = who.phone AND by_phone.deleted_at IS NULL AND by_phone.created_at <= who.at`;

export const REF_MEMBER_ID = Prisma.sql`COALESCE(by_code.id, by_phone.id)`;

/**
 * Satışın sadakat üyesi. `sales s` tablosuna eklenir; üyenin kimliği `SALE_MEMBER_ID` ile okunur.
 * Sıra kasadaki sadakat adisyonlarıyla aynıdır: adisyonun dondurduğu üye, sadakat ödemesinin
 * üyesi, yazılan kazanım (satış başına en çok bir), fişteki müşteri. İade fişi asıl adisyonun
 * üyesine sayılır.
 */
export const SALE_MEMBER_JOIN = Prisma.sql`
  JOIN sales_sources src ON src.id = s.source_id
  CROSS JOIN LATERAL (
    SELECT CASE WHEN src.kind = 'POS' AND s.external_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(:|$)' THEN split_part(s.external_id, ':', 1)::uuid END AS ticket_id OFFSET 0
  ) origin
  LEFT JOIN pos_tickets t ON t.account_id = s.account_id AND t.id = origin.ticket_id
  CROSS JOIN LATERAL (SELECT COALESCE(t.sale_id, s.id) AS id OFFSET 0) sold
  LEFT JOIN (
    SELECT p.account_id, p.ticket_id, min(p.loyalty_member_id::text)::uuid AS member_id
    FROM pos_ticket_payments p WHERE p.loyalty_tx_id IS NOT NULL AND p.kind = 'LOYALTY' AND p.status IN ('SUCCESS', 'RETURNED')
    GROUP BY 1, 2
  ) lpay ON lpay.account_id = t.account_id AND lpay.ticket_id = t.id
  LEFT JOIN loyalty_transactions earn ON earn.account_id = s.account_id AND earn.business_id = s.business_id AND earn.sale_id = sold.id
    AND earn.kind = 'EARN' AND earn.reversed_at IS NULL
  ${memberOfRef(Prisma.sql`s`, Prisma.sql`COALESCE(t.customer_ref, s.customer_ref)`, Prisma.sql`COALESCE(t.opened_at, s.opened_at, s.sold_at)`)}`;

export const SALE_MEMBER_ID = Prisma.sql`COALESCE((t.loyalty_snapshot->>'memberId')::uuid, lpay.member_id, earn.member_id, ${REF_MEMBER_ID})`;
