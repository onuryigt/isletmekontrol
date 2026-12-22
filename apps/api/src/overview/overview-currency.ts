/**
 * Ana sayfa kartlarının para birimi kuralı (bkz. sales/currency.ts). Bu uçlar
 * 409 vermez: kapsamda birden çok birim varsa birleşik rakamlar null gelir,
 * yerine para birimi başına birer satır (`currencyTotals`) döner.
 */
import { Prisma } from '@prisma/client';

import type { Tx } from '../db/prisma.service';
import { type CurrencyInfo, NO_CURRENCY, resolve } from '../sales/currency';

export interface CurrencyTotal {
  currency: string;
  net: number;
  receipts: number;
}

/** Yanıta eklenen satış birimi alanları. */
export type SalesMoney = CurrencyInfo & { currencyTotals: CurrencyTotal[] };
export const NO_SALES_MONEY: SalesMoney = { ...NO_CURRENCY, currencyTotals: [] };

export const isMixed = (info: CurrencyInfo) => info.currencies.length > 1;

/** Okunan satışların (`s`, durumu ayrılmadan) saklanan para birimleri; satış yoksa null. */
export const FOUND_CURRENCIES = Prisma.sql`ARRAY_AGG(DISTINCT UPPER(BTRIM(s.currency))) FILTER (WHERE BTRIM(s.currency) <> '')`;

/** Tamamlanmış satışların para birimi başına net cirosu ve fiş sayısı (A-Z). `until`: UTC an, yoksa gün sonuna kadar. */
export async function currencyTotals(tx: Tx, windows: { branchId: string; from: string; to: string; until?: Date }[]): Promise<CurrencyTotal[]> {
  if (!windows.length) return [];
  const values = windows.map((w) => Prisma.sql`(${w.branchId}::uuid, ${w.from}::date, ${w.to}::date, (${w.until?.toISOString() ?? null}::timestamptz AT TIME ZONE 'UTC'))`);
  const rows = await tx.$queryRaw<CurrencyTotal[]>(Prisma.sql`
    WITH w(branch_id, d1, d2, until) AS (VALUES ${Prisma.join(values)})
    SELECT UPPER(BTRIM(s.currency)) AS currency,
      SUM((CASE WHEN s.type = 'SALE' THEN 1 ELSE -1 END) * (s.total - s.non_revenue_total))::float8 AS net,
      COUNT(*) FILTER (WHERE s.type = 'SALE')::int AS receipts
    FROM w JOIN sales s ON s.branch_id = w.branch_id AND s.business_date BETWEEN w.d1 AND w.d2 AND (w.until IS NULL OR s.sold_at < w.until)
    WHERE s.status = 'COMPLETED' AND BTRIM(s.currency) <> ''
    GROUP BY 1`);
  return rows.map((r) => ({ currency: r.currency, net: Math.round(Number(r.net)), receipts: Number(r.receipts) })).sort((a, b) => (a.currency < b.currency ? -1 : 1));
}

/** Personel maliyetinin birimi: maliyeti olan şubelerin işletme ayarı, hiç maliyet yoksa kapsamın ortak ayarı. */
export function laborCurrency(branches: { id: string; currency: string }[], costly: ReadonlySet<string>): CurrencyInfo {
  return resolve(branches.filter((b) => costly.has(b.id)).map((b) => b.currency), branches.map((b) => b.currency));
}
