/**
 * Rapor aboneliğinin stok bölümleri: kritik seviyenin altındaki ve eldeki
 * ürünler, şube şube. Kişinin stok görme izni olan şubeler yazılır; hiçbiri
 * yoksa null döner ve bölüm e-postaya girmez. Miktarlar okunduğu andadır,
 * özetin dönemine bağlı değildir. Kurallar stok durumu sayfasıyla aynıdır:
 * kritik seviye şube toplamına bakar, şubenin hiç taşımadığı ürün sayılmaz.
 */
import { Prisma } from '@prisma/client';

import type { Access } from '../access/access';
import type { Tx } from '../db/prisma.service';
import { currencyCode } from '../sales/currency';
import { type Dec, isCritical, valueOf, ZERO } from './stock';
import { effectiveCritical, loadBranchLevels } from './stock-branch-levels';
import { visibleBranches } from './stock-common';

export interface StockDigestRow {
  business: string;
  branch: string;
  name: string;
  code: string;
  category: string;
  unit: string;
  quantity: number;
  criticalLevel: number | null;
  critical: boolean;
  /** Son alış fiyatıyla değer (kuruş); fiyatı bilinmiyorsa null. */
  value: number | null;
  currency: string;
}

export async function stockDigest(tx: Tx, access: Access, scope: { businessId: string | null; branchIds: string[] }): Promise<StockDigestRow[] | null> {
  if (!access.has('STOCK_VIEW')) return null;
  const wanted = new Set(scope.branchIds);
  const branches = (await visibleBranches(tx, access, ['STOCK_VIEW'], { businessId: scope.businessId ?? undefined })).filter((b) => wanted.has(b.id));
  if (!branches.length) return null;
  const branchIds = branches.map((b) => b.id);
  const businessIds = [...new Set(branches.map((b) => b.businessId))];
  const [products, levels, overrides, businesses] = await Promise.all([
    tx.stockProduct.findMany({
      where: { businessId: { in: businessIds }, archivedAt: null },
      select: { id: true, businessId: true, name: true, code: true, criticalLevel: true, lastCost: true, unit: { select: { abbreviation: true } }, category: { select: { name: true } } },
      orderBy: [{ category: { sortOrder: 'asc' } }, { name: 'asc' }],
    }),
    tx.stockLevel.findMany({ where: { warehouse: { branchId: { in: branchIds }, archivedAt: null }, product: { archivedAt: null } }, select: { productId: true, quantity: true, warehouse: { select: { branchId: true } } } }),
    loadBranchLevels(tx, { businessIds, branchIds }),
    tx.business.findMany({ where: { id: { in: businessIds } }, select: { id: true, currency: true } }),
  ]);
  const currency = new Map(businesses.map((b) => [b.id, currencyCode(b.currency)]));
  const totals = new Map<string, Dec>();
  for (const l of levels) {
    const key = `${l.warehouse.branchId}|${l.productId}`;
    totals.set(key, (totals.get(key) ?? ZERO).add(l.quantity));
  }
  const rows: StockDigestRow[] = [];
  for (const b of branches) {
    for (const p of products) {
      const total = p.businessId === b.businessId ? totals.get(`${b.id}|${p.id}`) : undefined;
      if (!total) continue;
      const level = effectiveCritical(overrides, b.id, p.id, p);
      const critical = isCritical(total, level);
      if (total.isZero() && !critical) continue;
      rows.push({
        business: b.businessName, branch: b.name, name: p.name, code: p.code, category: p.category.name, unit: p.unit.abbreviation,
        quantity: Number(total), criticalLevel: level ? Number(level) : null, critical, value: valueOf(total, p.lastCost), currency: currency.get(b.businessId) ?? 'TRY',
      });
    }
  }
  return rows;
}

/** Kritik ürünler, en çok eksilen önce. */
export const criticalRows = (rows: StockDigestRow[]) =>
  rows.filter((r) => r.critical).sort((a, b) => a.quantity / (a.criticalLevel || 1) - b.quantity / (b.criticalLevel || 1) || a.name.localeCompare(b.name, 'tr'));

export interface StockPeriodRow {
  business: string;
  branch: string;
  name: string;
  code: string;
  category: string;
  unit: string;
  /** Satıştan düşen (reçete), zayi ve sayımla bulunan miktar; stoktan çıkan artı. */
  sold: number;
  waste: number;
  /** Sayım farkı: eksik çıkan eksi, fazla çıkan artı. */
  counted: number;
  /** Tutarlar kuruş; fiyatı bilinmeyen hareket varsa null. */
  usedValue: number | null;
  countedValue: number | null;
  currency: string;
}

/**
 * Dönemin tüketimi ve sayım farkı, şube × ürün. Tüketim, stok tüketim
 * raporuyla aynıdır: satıştan düşen + zayi − sayım farkı. Dönem içinde
 * arşivlenen şube de yazılır; hareketi olmayan şube satır tutmaz.
 */
export async function stockPeriodDigest(tx: Tx, access: Access, scope: { businessId: string | null; branchIds: string[] }, period: { from: string; to: string }): Promise<StockPeriodRow[] | null> {
  if (!access.has('STOCK_VIEW')) return null;
  const wanted = new Set(scope.branchIds);
  const branches = (await visibleBranches(tx, access, ['STOCK_VIEW'], { businessId: scope.businessId ?? undefined, includeArchived: true })).filter((b) => wanted.has(b.id));
  if (!branches.length) return null;
  const sums = await tx.$queryRaw<{ branch_id: string; product_id: string; sold: Prisma.Decimal; waste: Prisma.Decimal; counted: Prisma.Decimal; value: Prisma.Decimal; counted_value: Prisma.Decimal; unpriced: boolean; counted_unpriced: boolean }[]>(Prisma.sql`
    SELECT "branch_id", "product_id",
           -COALESCE(SUM("quantity") FILTER (WHERE "type" IN ('SALE', 'SALE_REVERSAL')), 0) AS sold,
           -COALESCE(SUM("quantity") FILTER (WHERE "type" IN ('WASTE', 'WASTE_REVERSAL')), 0) AS waste,
           COALESCE(SUM("quantity") FILTER (WHERE "type" = 'COUNT_CORRECTION'), 0) AS counted,
           -COALESCE(SUM("quantity" * "unit_cost"), 0) AS value,
           COALESCE(SUM("quantity" * "unit_cost") FILTER (WHERE "type" = 'COUNT_CORRECTION'), 0) AS counted_value,
           BOOL_OR("unit_cost" IS NULL) AS unpriced,
           COALESCE(BOOL_OR("unit_cost" IS NULL) FILTER (WHERE "type" = 'COUNT_CORRECTION'), false) AS counted_unpriced
    FROM "stock_movements"
    WHERE "branch_id" IN (${Prisma.join(branches.map((b) => Prisma.sql`${b.id}::uuid`))})
      AND "business_date" BETWEEN ${period.from}::date AND ${period.to}::date
      AND "type" IN ('SALE', 'SALE_REVERSAL', 'WASTE', 'WASTE_REVERSAL', 'COUNT_CORRECTION')
    GROUP BY "branch_id", "product_id"`);
  if (!sums.length) return [];
  const [products, businesses] = await Promise.all([
    tx.stockProduct.findMany({ where: { id: { in: [...new Set(sums.map((r) => r.product_id))] } }, select: { id: true, name: true, code: true, unit: { select: { abbreviation: true } }, category: { select: { name: true } } } }),
    tx.business.findMany({ where: { id: { in: [...new Set(branches.map((b) => b.businessId))] } }, select: { id: true, currency: true } }),
  ]);
  const productOf = new Map(products.map((p) => [p.id, p]));
  const currency = new Map(businesses.map((b) => [b.id, currencyCode(b.currency)]));
  return branches.flatMap((b) =>
    sums
      .filter((r) => r.branch_id === b.id)
      .flatMap((r): StockPeriodRow[] => {
        const p = productOf.get(r.product_id);
        if (!p) return [];
        return [{
          business: b.businessName, branch: b.name, name: p.name, code: p.code, category: p.category.name, unit: p.unit.abbreviation,
          sold: Number(r.sold), waste: Number(r.waste), counted: Number(r.counted),
          usedValue: r.unpriced ? null : Math.round(Number(r.value)), countedValue: r.counted_unpriced ? null : Math.round(Number(r.counted_value)),
          currency: currency.get(b.businessId) ?? 'TRY',
        }];
      }),
  );
}

export const usedQuantity = (r: StockPeriodRow) => Math.round((r.sold + r.waste - r.counted) * 10_000) / 10_000;

/** Tüketimi olan ürünler, tutarı büyük olan önce; tutarı bilinmeyen sonda. */
export const usageRows = (rows: StockPeriodRow[]) =>
  rows.filter((r) => r.sold || r.waste || r.counted).sort((a, b) => (b.usedValue ?? -Infinity) - (a.usedValue ?? -Infinity) || a.name.localeCompare(b.name, 'tr'));

/** Sayımda fark çıkan ürünler: en çok eksilen önce, fazla çıkan ve tutarı bilinmeyen sonda. */
export const countRows = (rows: StockPeriodRow[]) =>
  rows.filter((r) => r.counted).sort((a, b) => (a.countedValue ?? Infinity) - (b.countedValue ?? Infinity) || a.name.localeCompare(b.name, 'tr'));
