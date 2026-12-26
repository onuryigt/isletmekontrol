/**
 * Malzemenin satış tüketiminin ürünlere dağılımı.
 *
 * Toplam hareket defterindeki satış düşümüdür (SALE ve SALE_REVERSAL); her
 * fişin düşümü, fişteki ürünlerin reçetelerindeki paya göre bölünür. Defterde
 * hareket fiş başına tek satır olduğundan pay bugünkü reçeteden okunur;
 * reçetesi sonradan değişip malzemeyi kullanmayan ürün "eşleşmeyen"e yazılır.
 */
import { Prisma } from '@prisma/client';

import type { Tx } from '../db/prisma.service';
import { dec, type Dec, ZERO } from './stock';
import type { RecipeShape } from './stock-calc';
import { chosenOptions, itemsConsumption, type RecipeData, type RecipeRow, toShape } from './stock-recipe-data';

/** Aynı içerikli fişler tek satırda: ürün anahtarları, adetleri ve (adetten farklıysa) porsiyonları, düşen miktar (artı: tüketim). */
export interface BreakdownGroup {
  items: [string, number, number?][] | null;
  /** 1 tüketim, -1 geri alma (iade ya da başka güne yazılan satış düzeltmesi). */
  sign: number;
  receipts: number;
  /** Stok biriminin on binde biri. */
  quantity: number;
  value: number;
}

export interface BreakdownRow {
  productKey: string;
  recipeId: string | null;
  /** RECIPE: ürünün kendi reçetesi. OPTION: başka ürünün seçeneği olarak satılan satır. */
  via: 'RECIPE' | 'OPTION';
  soldQuantity: number;
  receipts: number;
  quantity: number;
  value: number;
}

/** Tam sayıyı ağırlıklara böler; parçaların toplamı her zaman bütündür (en büyük artan yöntemi). */
export function splitWhole(total: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (sum <= 0) return weights.map(() => 0);
  const exact = weights.map((w) => (Math.abs(total) * w) / sum);
  const out = exact.map(Math.floor);
  let left = Math.abs(total) - out.reduce((a, b) => a + b, 0);
  const order = exact.map((x, i) => [x - out[i], i] as const).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (let i = 0; left > 0; i = (i + 1) % order.length, left--) out[order[i][1]]++;
  return total < 0 ? out.map((x) => 0 - x) : out;
}

export function distribute(groups: BreakdownGroup[], data: RecipeData, productId: string) {
  const rows = new Map<string, BreakdownRow>();
  const unmatched = { quantity: 0, value: 0, receipts: 0 };
  const shapes = new Map<string, RecipeShape>();
  const shape = (r: RecipeRow) => {
    let s = shapes.get(r.id);
    if (!s) shapes.set(r.id, (s = toShape(r)));
    return s;
  };
  /** Ürün ve fişte seçilen seçenekler → bir adedin payı: aynı ürün her fişte yeniden hesaplanmaz. */
  const units = new Map<string, { weight: number; status: ReturnType<typeof itemsConsumption>['statuses'][number] }>();
  for (const g of groups) {
    const items = (g.items ?? []).map(([productKey, quantity, portions]) => ({ productKey, quantity, portions: portions ?? quantity }));
    const chosen = [...chosenOptions(new Set(items.map((i) => i.productKey)), data.optionsByKey)].sort().join();
    const parts = items.map((item) => {
      const id = JSON.stringify([item.productKey, chosen]);
      let unit = units.get(id);
      if (!unit) {
        // Öteki satırlar adetsiz verilir: tüketime girmez ama seçilen seçenekleri belirler.
        const { out, statuses } = itemsConsumption(items.map((x) => ({ productKey: x.productKey, quantity: x === item ? dec(1) : ZERO })), data, shape);
        units.set(id, (unit = { weight: Number(out.byProduct.get(productId) ?? 0), status: statuses[items.indexOf(item)] }));
      }
      return { item, weight: unit.weight * item.portions, status: unit.status };
    });
    let used = parts.filter((p) => p.weight > 0);
    // Fişte tek ürün varsa düşüm onundur; reçetesi sonradan değişmiş olsa da.
    if (!used.length && parts.length === 1) used = [{ ...parts[0], weight: 1 }];
    if (!used.length) {
      unmatched.quantity += g.quantity;
      unmatched.value += g.value;
      unmatched.receipts += g.receipts;
      continue;
    }
    const quantities = splitWhole(g.quantity, used.map((p) => p.weight));
    const values = splitWhole(g.value, used.map((p) => p.weight));
    used.forEach((p, i) => {
      const key = p.item.productKey;
      const row = rows.get(key) ?? { productKey: key, recipeId: p.status.recipeId ?? null, via: p.status.status === 'OPTION' ? 'OPTION' : 'RECIPE', soldQuantity: 0, receipts: 0, quantity: 0, value: 0 };
      row.soldQuantity += p.item.quantity * g.receipts * g.sign;
      row.receipts += g.receipts;
      row.quantity += quantities[i];
      row.value += values[i];
      rows.set(key, row);
    });
  }
  return { rows: [...rows.values()].sort((a, b) => b.quantity - a.quantity || a.productKey.localeCompare(b.productKey)), unmatched };
}

const uuids = (ids: string[]) => Prisma.sql`ANY(${ids}::uuid[])`;

/** Malzemenin dönemdeki satış düşümü, içeriği aynı olan fişler birleştirilerek. */
export async function breakdownGroups(tx: Tx, productId: string, warehouseIds: string[], from: Date, to: Date): Promise<BreakdownGroup[]> {
  const rows = await tx.$queryRaw<{ items: BreakdownGroup['items']; sign: number; receipts: number; quantity: Dec; value: Dec }[]>(Prisma.sql`
    WITH posted AS (
      SELECT m."source_id" AS sale_id, -SUM(m."quantity") AS quantity, -SUM(m."quantity" * COALESCE(m."unit_cost", 0)) AS value
      FROM "stock_movements" m
      WHERE m."product_id" = ${productId}::uuid AND m."warehouse_id" = ${uuids(warehouseIds)}
        AND m."business_date" BETWEEN ${from} AND ${to} AND m."type" IN ('SALE', 'SALE_REVERSAL')
      GROUP BY m."source_id"
      HAVING SUM(m."quantity") <> 0
    ), content AS (
      SELECT p.quantity, p.value, SIGN(p.quantity)::int AS sign,
        (SELECT jsonb_agg(CASE WHEN i.portions = i.quantity THEN jsonb_build_array(i.key, i.quantity) ELSE jsonb_build_array(i.key, i.quantity, i.portions) END ORDER BY i.key) FROM (
          SELECT si."product_key" AS key, SUM(ABS(si."quantity")) AS quantity, SUM(ABS(si."quantity") * COALESCE(si."portion_milli", 1000) / 1000) AS portions FROM "sale_items" si
          WHERE si."sale_id" = p.sale_id AND si."product_key" IS NOT NULL AND si."quantity" <> 0 GROUP BY si."product_key"
        ) i) AS items
      FROM posted p
    )
    SELECT items, sign, COUNT(*)::int AS receipts, SUM(quantity) AS quantity, SUM(value) AS value FROM content GROUP BY items, sign`);
  return rows.map((r) => ({ items: r.items, sign: r.sign, receipts: Number(r.receipts), quantity: Math.round(Number(r.quantity) * 10_000), value: Math.round(Number(r.value)) }));
}

export interface WithoutRecipeRow {
  productKey: string | null;
  name: string;
  quantity: number;
  receipts: number;
}

/** Dönemde satılıp reçetesi olmadığı için hiçbir malzeme düşmeyen ürünler (düşüm kaydındaki sonuç). */
export async function soldWithoutRecipe(tx: Tx, branchIds: string[], warehouseIds: string[] | null, from: Date, to: Date): Promise<WithoutRecipeRow[]> {
  const rows = await tx.$queryRaw<{ key: string | null; name: string; quantity: number; receipts: number }[]>(Prisma.sql`
    SELECT l->>'key' AS key, MAX(l->>'name') AS name, SUM((l->>'quantity')::numeric * CASE WHEN s."type" = 'RETURN' THEN -1 ELSE 1 END)::float8 AS quantity, COUNT(DISTINCT y."sale_id")::int AS receipts
    FROM "stock_sale_syncs" y JOIN "sales" s ON s."id" = y."sale_id" CROSS JOIN LATERAL jsonb_array_elements(y."lines"::jsonb) l
    WHERE y."branch_id" = ${uuids(branchIds)} AND y."business_date" BETWEEN ${from} AND ${to}
      ${warehouseIds ? Prisma.sql`AND y."warehouse_id" = ${uuids(warehouseIds)}` : Prisma.empty}
      AND y."missing_count" > 0 AND l->>'status' = 'NO_RECIPE'
    GROUP BY 1 ORDER BY 3 DESC, 2`);
  return rows.map((r) => ({ productKey: r.key, name: r.name, quantity: Number(r.quantity), receipts: Number(r.receipts) }));
}

/** Ürün anahtarlarının adı: menü reçetesi, yoksa kasadaki son satış adı. */
export async function productNames(tx: Tx, businessId: string, keys: string[], data: RecipeData): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const k of keys) {
    const r = data.menuByKey.get(k);
    if (r) out.set(k, r.name);
  }
  const rest = keys.filter((k) => !out.has(k));
  if (!rest.length) return out;
  const rows = await tx.$queryRaw<{ key: string; name: string }[]>(Prisma.sql`
    SELECT DISTINCT ON (si."product_key") si."product_key" AS key, si."name" AS name FROM "sale_items" si JOIN "sales" s ON s."id" = si."sale_id"
    WHERE s."business_id" = ${businessId}::uuid AND si."product_key" = ANY(${rest}::text[]) ORDER BY si."product_key", s."sold_at" DESC`);
  for (const r of rows) out.set(r.key, r.name);
  return out;
}
