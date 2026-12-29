/**
 * İkram ve ödenmez tutarının tek tanımı (`i`: sale_items, `s`: sales). İkram
 * raporu, olağandışı ikram raporu ve şüpheli işlem kuralı buradan okur; üçü
 * aynı fişte aynı ikramı görür.
 */
import { Prisma } from '@prisma/client';

import { idList } from '../db/id-list';
import type { Tx } from '../db/prisma.service';
import { FREE_ITEM_REASON } from '../pos/mirror';

const sql = Prisma.sql;

/** İkram satırının liste değeri. */
export const TREAT_VALUE = sql`COALESCE(i.gross_total, ROUND(i.unit_price * i.quantity)::float8)`;
/** Ücretsiz ürün kuponu: satırın bir adedi indirimle bedavadır, geri kalanı satıştır. */
export const FREE_ITEM = sql`(NOT i.treat AND COALESCE(i.discount_reason, '') = ${FREE_ITEM_REASON})`;
/** Satırda ikram var mı (ikram satırı, ücretsiz ürün kuponu ya da bir kısmı ödenmeze düşen satır). */
export const TREATED = sql`(i.treat OR i.treat_part > 0 OR ${FREE_ITEM})`;
/** İkram satırının liste değeri; bir kısmı ödenmeze düşen satırda o kısım, ikramı olmayan satırda 0. */
export const LINE_TREAT_VALUE = sql`(CASE WHEN i.treat THEN ${TREAT_VALUE} ELSE i.treat_part END)`;
/** `TREATED` satırın ikram değeri ve adedi; kuponda yalnız bedava verilen bir adet, kısmi ödenmezde yalnız değer. */
export const TREATED_VALUE = sql`(CASE WHEN i.treat THEN ${TREAT_VALUE} ELSE i.treat_part + CASE WHEN ${FREE_ITEM} THEN LEAST(i.discount_total, ROUND(${TREAT_VALUE} / NULLIF(i.quantity, 0))) ELSE 0 END END)`;
export const TREATED_QTY = sql`(CASE WHEN i.treat THEN i.quantity WHEN ${FREE_ITEM} THEN 1 ELSE 0 END)`;

/** Fişin ikram değeri. */
export const SALE_TREAT = sql`COALESCE((SELECT SUM(${TREATED_VALUE}) FROM sale_items i WHERE i.sale_id = s.id AND ${TREATED}), 0)::float8`;
/**
 * Fişin "Ödenmez" tutarı. Satış ekranı bu ödemeyi satış kaydına yazmaz, kalemlere
 * paylaştırıp ikrama ekler; tutar adisyonun ödemesinden okunur (ikramı olmayan
 * fişte adisyona bakılmaz). Başka kasada ödeme satırıdır.
 */
export const SALE_UNPAID = sql`(COALESCE((SELECT SUM(p.amount) FROM sale_payments p WHERE p.sale_id = s.id AND p.method = 'UNPAID'), 0)
  + CASE WHEN s.treat_total > 0 THEN COALESCE((SELECT SUM(pp.amount) FROM pos_tickets pt JOIN pos_ticket_payments pp ON pp.ticket_id = pt.id
      WHERE pt.id = CASE WHEN s.external_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN s.external_id::uuid END
        AND pt.account_id = s.account_id AND pt.branch_id = s.branch_id AND pp.kind = 'UNPAID' AND pp.status IN ('SUCCESS', 'PENDING_DEVICE_VOID')), 0) ELSE 0 END)::float8`;

export interface TreatTotals {
  treatValue: number;
  unpaidValue: number;
}

/**
 * Verilen fişlerin ikram ve ödenmez tutarı; ikisi de olmayan fiş haritada yoktur.
 *
 * Fişler önce tek başına bulunur (`MATERIALIZED`), tutarlar sonra hesaplanır. Tek sorguda
 * tutar süzgeci fiş okumasına iner; alt sorguların maliyeti birleştirme yollarının farkını
 * önemsizleştirir ve planlayıcı listeyi her fiş için baştan tarayan iç içe döngüyü seçebilir.
 */
export async function treatTotalsOf(tx: Tx, saleIds: string[]): Promise<Map<string, TreatTotals>> {
  if (!saleIds.length) return new Map();
  const rows = await tx.$queryRaw<{ id: string; treat: number; unpaid: number }[]>(sql`
    WITH picked AS MATERIALIZED (
      SELECT s.id, s.account_id, s.branch_id, s.external_id, s.treat_total
      FROM ${idList(saleIds)} JOIN sales s ON s.id = w.id WHERE s.status = 'COMPLETED' AND s.type = 'SALE'
    ), totals AS MATERIALIZED (SELECT s.id::text AS id, ${SALE_TREAT} AS treat, ${SALE_UNPAID} AS unpaid FROM picked s)
    SELECT * FROM totals x
    WHERE x.treat > 0 OR x.unpaid > 0`);
  return new Map(rows.map((r) => [r.id, { treatValue: Number(r.treat), unpaidValue: Number(r.unpaid) }]));
}

/** `treatTotalsOf`, yalnız ikram ya da ödenmez kuralı açık şubelerin fişleri için; kural yoksa sorgu yapılmaz. */
export function flaggedTreats(
  tx: Tx,
  sales: { id: string; branchId: string }[],
  ruleOf: { get(branchId: string): { treatEnabled: boolean; unpaidEnabled: boolean } | undefined },
): Promise<Map<string, TreatTotals>> {
  return treatTotalsOf(tx, sales.filter((s) => { const r = ruleOf.get(s.branchId); return r?.treatEnabled || r?.unpaidEnabled; }).map((s) => s.id));
}
