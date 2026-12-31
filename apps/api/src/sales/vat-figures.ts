/**
 * KDV toplamlarının tek hesabı: gün defteri, kasa özeti ve satış analizleri
 * buradan okur, bu yüzden aynı dönemin KDV'si her ekranda aynıdır.
 */
import { Prisma } from '@prisma/client';

import type { Tx } from '../db/prisma.service';
import { ReceiptTax, taxParts } from './receipt-integrity';

const sql = Prisma.sql;
const SALES = sql`FROM sales s`;
const DONE = sql`s.status = 'COMPLETED'`;
const num = (v: unknown) => Number(v ?? 0);

/** `base_<oran>` ve `tax_<oran>` oran başına matrah ve vergidir (oran on binde). */
export type VatFigure = Record<string, number>;
type Row = Record<string, unknown>;

/** `where` satış (`s`) koşuludur, `key` satırın anahtarı. İptal ve açık fişler sayılmaz, iadeler düşülür. */
export async function vatFigures(tx: Tx, where: Prisma.Sql, key: Prisma.Sql): Promise<{ rows: Map<string, VatFigure>; rates: number[] }> {
  // Servis ücreti KDV oranlarına fiş fiş dağıtılır (`taxParts`); yalnız bu fişler tek tek okunur.
  const SHARED = sql`(s.tax_total IS NOT NULL AND s.service_charge <> 0)`;
  const SIGN = sql`(CASE WHEN s.type='RETURN' THEN -1 ELSE 1 END)`;
  const VAT = sql`(i.total - ROUND(i.total::numeric * 10000 / (10000 + i.tax_rate_bp)))`;
  const [tax, plainSales, plainRates] = await Promise.all([
    tx.$queryRaw<ReceiptTax[]>(sql`
      SELECT ${key} AS k, ${SIGN} AS sign, s.total, s.tax_total AS tax, s.service_charge AS service,
        COALESCE((SELECT json_agg(x ORDER BY bp) FROM (
          SELECT i.tax_rate_bp AS bp, SUM(i.total) AS gross,
            SUM(${VAT}) AS vat
          FROM sale_items i WHERE i.account_id=s.account_id AND i.sale_id=s.id GROUP BY i.tax_rate_bp
        ) x), '[]'::json) AS rates
      ${SALES} WHERE ${where} AND ${DONE} AND ${SHARED}`),
    tx.$queryRaw<Row[]>(sql`
      SELECT ${key} AS k, SUM(${SIGN} * s.total)::float8 AS total, COALESCE(SUM(${SIGN} * s.tax_total), 0)::float8 AS tax
      ${SALES} WHERE ${where} AND ${DONE} AND NOT ${SHARED} GROUP BY 1`),
    tx.$queryRaw<{ k: string; day: string; sent: boolean; bp: number | null; gross: number; vat: number }[]>(sql`
      SELECT ${key} AS k, to_char(s.business_date, 'YYYY-MM-DD') AS day, s.tax_total IS NOT NULL AS sent, i.tax_rate_bp AS bp,
        SUM(${SIGN} * i.total)::float8 AS gross, COALESCE(SUM(${SIGN} * ${VAT}), 0)::float8 AS vat
      ${SALES} JOIN sale_items i ON i.sale_id = s.id WHERE ${where} AND ${DONE} AND NOT ${SHARED} GROUP BY 1, 2, 3, 4`),
  ]);
  const rates = [...new Set([...tax.flatMap(f => f.rates), ...plainRates].filter((t) => t.bp !== null).map((t) => num(t.bp)))].sort((a, b) => a - b);
  const rows = new Map<string, VatFigure>();
  const of = (k: unknown) => {
    const id = String(k);
    let row = rows.get(id);
    if (!row) {
      row = { receiptTotal: 0, taxDelta: 0, unallocated: 0, taxBase: 0, tax: 0, taxUnknown: 0 };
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
  // KDV göndermeyen kasalarda eski gün defteri kuralı geçerli. İadeleri düşüp
  // rapor satırındaki aynı gün ve orandaki brüt toplamdan bir kez KDV ayır:
  // birkaç günü tek satırda toplayan rapor da gün defterinin toplamını verir.
  for (const t of tax) {
    const row = of(t.k);
    const { parts, delta, difference } = taxParts(t);
    row.receiptTotal = num(row.receiptTotal) + t.sign * t.total;
    row.taxDelta = num(row.taxDelta) + delta;
    row.taxBase = num(row.taxBase) - delta;
    row.unallocated = num(row.unallocated) + difference;
    row.tax = num(row.tax) + delta;
    for (const part of parts) {
      if (part.bp === null) row.taxUnknown = num(row.taxUnknown) + part.base;
      else addRate(row, part.bp, part.base, part.tax);
    }
  }
  // Servis payı olmayan fişte aynı hesap toplam üzerinde yapılır: fark = fiş toplamı − kalemler, KDV farkı = fişteki vergi − kalemlerin KDV'si.
  for (const p of plainSales) {
    const row = of(p.k);
    row.receiptTotal = num(row.receiptTotal) + num(p.total);
    row.unallocated = num(row.unallocated) + num(p.total);
    row.taxDelta = num(row.taxDelta) + num(p.tax);
    row.taxBase = num(row.taxBase) - num(p.tax);
    row.tax = num(row.tax) + num(p.tax);
  }
  for (const { k, bp, sent, gross, vat: exact } of plainRates) {
    const row = of(k);
    row.unallocated = num(row.unallocated) - gross;
    if (bp === null) {
      row.taxUnknown = num(row.taxUnknown) + gross;
      continue;
    }
    const vat = sent ? exact : Math.round((gross * bp) / (10_000 + bp));
    addRate(row, bp, gross - vat, vat);
    if (!sent) continue;
    row.taxDelta = num(row.taxDelta) - vat;
    row.taxBase = num(row.taxBase) + vat;
    row.tax = num(row.tax) - vat;
  }
  return { rows, rates };
}
