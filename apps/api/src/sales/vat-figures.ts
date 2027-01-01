/**
 * KDV toplamlarının tek hesabı: gün defteri, kasa özeti ve satış analizleri
 * buradan okur, bu yüzden aynı dönemin KDV'si her ekranda aynıdır.
 */
import { Prisma } from '@prisma/client';

import type { Tx } from '../db/prisma.service';
import { ownsTaxSql } from './receipt-integrity';

const sql = Prisma.sql;
const SALES = sql`FROM sales s`;
const DONE = sql`s.status = 'COMPLETED'`;
const num = (v: unknown) => Number(v ?? 0);

/**
 * `base_<oran>` ve `tax_<oran>` oran başına matrah ve vergidir (oran on binde).
 * `receiptBase` ve `receiptTax`: kalemi ya da oranı gelmeyen, KDV'si yalnız fişte yazan tutar.
 * Her satırda matrah + KDV + oranı bilinmeyen + dağılmayan = fiş toplamıdır.
 */
export type VatFigure = Record<string, number>;
/** Oranı belli olmayan, KDV'si fişte yazan tutarın satır adı. */
export const RECEIPT_VAT = 'Oranı yazmayan, KDV’si fişte';
/** KDV'si fişte yazan satışların toplamı. `rate` satırı bir oranın brütü ve KDV'si; öteki satır fiş toplamı, KDV farkı ve dağılmayan tutar. */
type SentRow = { k: string; rate: boolean; bp: number | null; gross: number; vat: number; difference: number; ownLoose: number; ownUnknown: number; ownTax: number };

/** `where` satış (`s`) koşuludur, `key` satırın anahtarı. İptal ve açık fişler sayılmaz, iadeler düşülür. */
export async function vatFigures(tx: Tx, where: Prisma.Sql, key: Prisma.Sql): Promise<{ rows: Map<string, VatFigure>; rates: number[] }> {
  // KDV'si fişte yazan satış fiş fiş hesaplanır, servis ücreti oranlara dağıtılır. Hesap `taxParts` ile aynıdır ama
  // veritabanında tek okumada toplanır: bir yılda yüz binlerce fişi tek tek okumak süre sınırını aşıyordu.
  const SENT = sql`s.tax_total IS NOT NULL`;
  const SIGN = sql`(CASE WHEN s.type='RETURN' THEN -1 ELSE 1 END)`;
  const vatIn = (gross: Prisma.Sql, bp: Prisma.Sql) => sql`(${gross} - ROUND(${gross}::numeric * 10000 / (10000 + ${bp})))`;
  const VAT = vatIn(sql`i.total`, sql`i.tax_rate_bp`);
  const LOOSE = sql`(f.difference + f.unknown)`, OWNS = sql`(f.tax > 0 AND ${ownsTaxSql(LOOSE, sql`f.delta`)})`;
  const [sent, plainSales, plainRates] = await Promise.all([
    tx.$queryRaw<SentRow[]>(sql`
      WITH rates AS (
        SELECT s.id, ${key} AS k, ${SIGN} AS sign, s.total, s.tax_total AS tax, s.service_charge::float8 AS service, i.tax_rate_bp AS bp,
          COUNT(i.id) > 0 AS has_items, COALESCE(SUM(i.total), 0)::float8 AS gross, COALESCE(SUM(${VAT}), 0)::float8 AS vat
        ${SALES} LEFT JOIN sale_items i ON i.account_id = s.account_id AND i.sale_id = s.id
        WHERE ${where} AND ${DONE} AND ${SENT} GROUP BY s.id, i.tax_rate_bp
      ), raw AS (
        SELECT r.*, r.service * CASE WHEN SUM(GREATEST(r.gross, 0)) OVER w > 0 THEN GREATEST(r.gross, 0) ELSE 1 END
          / CASE WHEN SUM(GREATEST(r.gross, 0)) OVER w > 0 THEN SUM(GREATEST(r.gross, 0)) OVER w ELSE COUNT(*) OVER w END AS part
        FROM rates r WHERE r.has_items AND r.service <> 0 WINDOW w AS (PARTITION BY r.id)
      ), shares AS (
        -- Aşağı yuvarla, kalan kuruşları en büyük kesirden başlayarak dağıt (allocate).
        SELECT r.*, FLOOR(r.part) + CASE WHEN ROW_NUMBER() OVER (PARTITION BY r.id ORDER BY r.part - FLOOR(r.part) DESC, r.bp DESC NULLS FIRST)
          <= r.service - SUM(FLOOR(r.part)) OVER (PARTITION BY r.id) THEN 1 ELSE 0 END AS share
        FROM raw r
      ), parts AS MATERIALIZED (
        SELECT h.id, h.k, h.sign, h.bp, h.gross + h.share AS gross, h.vat + COALESCE(${vatIn(sql`h.share`, sql`h.bp`)}, 0)::float8 AS vat FROM shares h
        UNION ALL SELECT r.id, r.k, r.sign, r.bp, r.gross, r.vat FROM rates r WHERE r.has_items AND r.service = 0
      ), receipts AS (
        SELECT r.k, r.sign, r.total, r.tax, r.tax - COALESCE(p.vat, 0) AS delta, r.total - COALESCE(p.gross, 0) AS difference, COALESCE(p.unknown, 0) AS unknown
        FROM (SELECT DISTINCT ON (id) id, k, sign, total, tax FROM rates) r
        LEFT JOIN (SELECT id, SUM(gross) AS gross, SUM(vat) AS vat, SUM(gross) FILTER (WHERE bp IS NULL) AS unknown FROM parts GROUP BY id) p ON p.id = r.id
      )
      SELECT p.k, true AS rate, p.bp, SUM(p.sign * p.gross)::float8 AS gross, SUM(p.sign * p.vat)::float8 AS vat, 0::float8 AS difference,
        0::float8 AS "ownLoose", 0::float8 AS "ownUnknown", 0::float8 AS "ownTax"
      FROM parts p GROUP BY p.k, p.bp
      UNION ALL
      SELECT f.k, false, NULL, SUM(f.sign * f.total)::float8, SUM(f.sign * f.delta)::float8, SUM(f.sign * f.difference)::float8,
        COALESCE(SUM(f.sign * ${LOOSE}) FILTER (WHERE ${OWNS}), 0)::float8,
        COALESCE(SUM(f.sign * f.unknown) FILTER (WHERE ${OWNS}), 0)::float8,
        COALESCE(SUM(f.sign * f.delta) FILTER (WHERE ${OWNS}), 0)::float8
      FROM receipts f GROUP BY f.k`),
    tx.$queryRaw<{ k: string; total: number }[]>(sql`
      SELECT ${key} AS k, SUM(${SIGN} * s.total)::float8 AS total ${SALES} WHERE ${where} AND ${DONE} AND NOT ${SENT} GROUP BY 1`),
    tx.$queryRaw<{ k: string; day: string; bp: number | null; gross: number }[]>(sql`
      SELECT ${key} AS k, to_char(s.business_date, 'YYYY-MM-DD') AS day, i.tax_rate_bp AS bp, SUM(${SIGN} * i.total)::float8 AS gross
      ${SALES} JOIN sale_items i ON i.sale_id = s.id WHERE ${where} AND ${DONE} AND NOT ${SENT} GROUP BY 1, 2, 3`),
  ]);
  const rates = [...new Set([...sent, ...plainRates].filter((t) => t.bp !== null).map((t) => num(t.bp)))].sort((a, b) => a - b);
  const rows = new Map<string, VatFigure>();
  const of = (k: unknown) => {
    const id = String(k);
    let row = rows.get(id);
    if (!row) {
      row = { receiptTotal: 0, taxDelta: 0, unallocated: 0, taxBase: 0, tax: 0, taxUnknown: 0, receiptBase: 0, receiptTax: 0 };
      for (const bp of rates) row[`tax_${bp}`] = 0;
      rows.set(id, row);
    }
    return row;
  };
  const addRate = (row: VatFigure, bp: number, base: number, vat: number) => {
    row[`tax_${bp}`] = num(row[`tax_${bp}`]) + vat;
    row[`base_${bp}`] = num(row[`base_${bp}`]) + base;
    row.tax = num(row.tax) + vat;
    row.taxBase = num(row.taxBase) + base;
  };
  /** Oransız tutar matraha geçer; KDV'si `taxDelta` ile zaten toplamdadır. */
  const fromReceipt = (row: VatFigure, loose: number, unknown: number, vat: number) => {
    row.unallocated = num(row.unallocated) - (loose - unknown);
    row.taxUnknown = num(row.taxUnknown) - unknown;
    row.taxBase = num(row.taxBase) + loose;
    row.taxDelta = num(row.taxDelta) - vat;
    row.receiptBase = num(row.receiptBase) + loose - vat;
    row.receiptTax = num(row.receiptTax) + vat;
  };
  for (const t of sent) {
    const row = of(t.k);
    if (t.rate) {
      if (t.bp === null) row.taxUnknown = num(row.taxUnknown) + t.gross;
      else addRate(row, t.bp, t.gross - t.vat, t.vat);
      continue;
    }
    row.receiptTotal = num(row.receiptTotal) + t.gross;
    row.taxDelta = num(row.taxDelta) + t.vat;
    row.taxBase = num(row.taxBase) - t.vat;
    row.unallocated = num(row.unallocated) + t.difference;
    row.tax = num(row.tax) + t.vat;
    fromReceipt(row, t.ownLoose, t.ownUnknown, t.ownTax);
  }
  // KDV göndermeyen kasalarda eski gün defteri kuralı geçerli. İadeleri düşüp
  // rapor satırındaki aynı gün ve orandaki brüt toplamdan bir kez KDV ayır:
  // birkaç günü tek satırda toplayan rapor da gün defterinin toplamını verir.
  for (const p of plainSales) {
    const row = of(p.k);
    row.receiptTotal = num(row.receiptTotal) + p.total;
    row.unallocated = num(row.unallocated) + p.total;
  }
  for (const { k, bp, gross } of plainRates) {
    const row = of(k);
    row.unallocated = num(row.unallocated) - gross;
    if (bp === null) {
      row.taxUnknown = num(row.taxUnknown) + gross;
      continue;
    }
    const vat = Math.round((gross * bp) / (10_000 + bp));
    addRate(row, bp, gross - vat, vat);
  }
  return { rows, rates };
}
