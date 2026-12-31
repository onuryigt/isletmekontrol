/**
 * Hangi malzemeyi saymalı (docs/sozlesme/sayim-onerisi.md).
 *
 * Deponun bütün kartını saymak yerine, kayıt ile gerçek arasında en çok para
 * birikmiş olabilecek malzemeler seçilir: stoğu eksiye düşenler, önceki
 * sayımlarda çok fark verenler ve son sayımdan beri çok çıkanlar. Yalnız okur.
 */
import { Prisma } from '@prisma/client';

import type { Tx } from '../db/prisma.service';
import { type StockBranch } from './stock-common';

/** Hiç sayılmamış malzemede bakılan geçmiş. */
export const NEVER_DAYS = 90;
/** Bu kadar gün içinde sayılan malzeme, stoğu eksi değilse yeniden önerilmez. */
export const FRESH_DAYS = 7;
export const LIMIT = 10;
/** Seçilenler tahmini farkın bu kadarını kapsayınca liste kesilir. */
const COVER = 0.8;
/** Sayım geçmişi hiç yoksa sıralama yalnız çıkan tutara göredir; oranın kendisi sonucu değiştirmez. */
const DEFAULT_RATE = 0.05;
const HISTORY = 3;
const DAY_MS = 86_400_000;

const r3 = (n: number) => Math.round(n * 1000) / 1000;

export interface PastCount {
  at: Date;
  diff: number;
  /** Bir önceki sayımdan bu yana çıkan; önceki sayım yoksa null. */
  used: number | null;
}

export interface CountCandidate {
  productId: string;
  stock: number;
  /** Son sayımdan (yoksa son 90 günde) beri çıkan miktar. */
  used: number;
  unitCost: number | null;
  /** Yeniden eskiye onaylı sayımlar. */
  past: PastCount[];
}

export interface CountPick extends CountCandidate {
  negative: boolean;
  /** Son sayımdan bu yana geçen gün; hiç sayılmadıysa null. */
  days: number | null;
  usedValue: number | null;
}

/** Çıkan miktarın ne kadarı sayımda fark olarak görüldü. */
function rateOf(list: readonly CountCandidate[]): number | null {
  let diff = 0;
  let used = 0;
  for (const c of list) {
    for (const p of c.past) {
      if (!p.used) continue;
      // Farklı birimler ancak tutar olarak toplanır.
      diff += Math.abs(p.diff) * (c.unitCost ?? 0);
      used += p.used * (c.unitCost ?? 0);
    }
  }
  return used > 0 ? Math.min(1, diff / used) : null;
}

/** Bir deponun sayılacak malzemeleri, en önemlisi başta. `share`: seçilenlerin, çıkan toplam tutardaki payı. */
export function pickCounts(all: readonly CountCandidate[], now: Date): { items: CountPick[]; share: number | null } {
  const pooled = rateOf(all) ?? DEFAULT_RATE;
  const rows = all.map((c) => {
    const days = c.past.length ? Math.floor((now.getTime() - c.past[0].at.getTime()) / DAY_MS) : null;
    const usedValue = c.unitCost === null ? null : Math.round(c.used * c.unitCost);
    // Kendi oranı en az iki aralıkla konuşur; tek sayım rastlantı olabilir.
    const own = c.past.filter((p) => p.used).length >= 2 ? rateOf([c]) : null;
    return { ...c, days, usedValue, negative: c.stock < 0, score: (usedValue ?? 0) * (own ?? pooled) };
  });
  const due = rows
    .filter((r) => r.negative || (r.score > 0 && (r.days === null || r.days >= FRESH_DAYS)))
    .sort((a, b) => Number(b.negative) - Number(a.negative) || b.score - a.score || a.productId.localeCompare(b.productId));
  const total = due.reduce((s, r) => s + r.score, 0);
  const items: CountPick[] = [];
  let covered = 0;
  for (const { score, ...r } of due) {
    if (items.length >= LIMIT || (!r.negative && covered >= total * COVER)) break;
    items.push(r);
    covered += score;
  }
  const value = (list: readonly { usedValue: number | null }[]) => list.reduce((s, r) => s + (r.usedValue ?? 0), 0);
  const whole = value(rows);
  return { items, share: whole > 0 ? Math.round((value(items) / whole) * 100) : null };
}

/** `branches` stok görme izninin süzgecinden geçmiş olmalı; `db.run` içinde çağrılır. */
export async function countSuggestions(tx: Tx, branches: (StockBranch & { seesCost: boolean })[], warehouseId: string | undefined, now = new Date()) {
  const branchOf = new Map(branches.map((b) => [b.id, b]));
  const warehouses = await tx.stockWarehouse.findMany({ where: { branchId: { in: branches.map((b) => b.id) }, archivedAt: null, ...(warehouseId ? { id: warehouseId } : {}) }, select: { id: true, name: true, branchId: true } });
  if (!warehouses.length) return { warehouses: [] };
  const ids = Prisma.sql`${warehouses.map((w) => w.id)}::uuid[]`;
  const since = new Date(now.getTime() - NEVER_DAYS * DAY_MS);
  // Geri alınan üretimin malzemesi ve iptal edilen gönderim depoya artı hareketle döner; eksi olanı ürünün ya da alan deponun düşümüdür.
  const out = Prisma.sql`(m.type IN ('SALE', 'SALE_REVERSAL', 'WASTE', 'WASTE_REVERSAL', 'PRODUCTION_CONSUME', 'TRANSFER_OUT') OR (m.type IN ('PRODUCTION_REVERSAL', 'TRANSFER_REVERSAL') AND m.quantity > 0))`;
  const rows = await tx.$queryRaw<{ warehouse_id: string; product_id: string; stock: number; used: number; past: { at: string; diff: number; used: number | null }[] | null }[]>(Prisma.sql`
    WITH counted AS (
      SELECT c.warehouse_id, l.product_id, c.snapshot_at AS at, COALESCE(l.correction, 0) AS diff,
        LEAD(c.snapshot_at) OVER w AS prev_at, ROW_NUMBER() OVER w AS n
      FROM stock_count_lines l JOIN stock_counts c ON c.id = l.count_id
      WHERE c.warehouse_id = ANY(${ids}) AND c.status = 'APPROVED' AND c.archived_at IS NULL AND c.snapshot_at IS NOT NULL
        AND l.approved AND l.counted_quantity IS NOT NULL
      WINDOW w AS (PARTITION BY c.warehouse_id, l.product_id ORDER BY c.snapshot_at DESC, c.id)
    ), past AS (
      SELECT c.warehouse_id, c.product_id, MAX(c.at) AS last_at, jsonb_agg(jsonb_build_object('at', to_char(c.at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'diff', c.diff::float8,
        'used', CASE WHEN c.prev_at IS NULL THEN NULL ELSE (
          SELECT GREATEST(0, COALESCE(-SUM(m.quantity), 0))::float8 FROM stock_movements m
          WHERE m.product_id = c.product_id AND m.warehouse_id = c.warehouse_id AND m.created_at > c.prev_at AND m.created_at <= c.at AND ${out}
        ) END) ORDER BY c.n) AS past
      FROM counted c WHERE c.n <= ${HISTORY} GROUP BY 1, 2
    )
    SELECT v.warehouse_id::text AS warehouse_id, v.product_id::text AS product_id, v.quantity::float8 AS stock, p.past,
      (SELECT GREATEST(0, COALESCE(-SUM(m.quantity), 0))::float8 FROM stock_movements m
        WHERE m.product_id = v.product_id AND m.warehouse_id = v.warehouse_id AND m.created_at > COALESCE(p.last_at, ${since}) AND ${out}) AS used
    FROM stock_levels v LEFT JOIN past p ON p.warehouse_id = v.warehouse_id AND p.product_id = v.product_id
    WHERE v.warehouse_id = ANY(${ids})
      -- Süren sayımın içindeki malzeme zaten sayılıyor.
      AND NOT EXISTS (SELECT 1 FROM stock_count_lines l JOIN stock_counts c ON c.id = l.count_id
        WHERE c.warehouse_id = v.warehouse_id AND l.product_id = v.product_id AND c.archived_at IS NULL AND c.status IN ('OPEN', 'SUBMITTED'))`);
  const products = new Map(
    (await tx.stockProduct.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.product_id))] }, archivedAt: null }, select: { id: true, name: true, lastCost: true, unit: { select: { abbreviation: true } } } })).map((p) => [p.id, p]),
  );
  const result = warehouses.map((w) => {
    const branch = branchOf.get(w.branchId)!;
    const candidates: CountCandidate[] = rows
      .filter((r) => r.warehouse_id === w.id && products.has(r.product_id))
      .map((r) => {
        const cost = products.get(r.product_id)!.lastCost;
        return { productId: r.product_id, stock: r3(r.stock), used: r3(r.used), unitCost: cost && cost.gt(0) ? Number(cost) : null, past: (r.past ?? []).map((p) => ({ at: new Date(p.at), diff: r3(p.diff), used: p.used })) };
      });
    const { items, share } = pickCounts(candidates, now);
    return {
      warehouse: { id: w.id, name: w.name },
      branch: { id: branch.id, name: branch.name },
      /** Hareketi olup alış fiyatı bilinmeyen: tutarı hesaplanamadığı için sıraya giremez. */
      unpriced: candidates.filter((c) => c.unitCost === null && c.used > 0 && c.stock >= 0).length,
      share,
      items: items.map((i) => {
        const p = products.get(i.productId)!;
        const off = i.past.filter((x) => x.diff !== 0);
        const net = r3(off.reduce((s, x) => s + x.diff, 0));
        return {
          product: { id: p.id, name: p.name, unit: p.unit.abbreviation },
          negative: i.negative,
          stock: i.stock,
          lastCountAt: i.past[0]?.at ?? null,
          days: i.days,
          used: i.used,
          usedValue: branch.seesCost ? i.usedValue : null,
          /** Son sayımların kaçında fark çıktı ve toplamı. */
          past: { counts: i.past.length, short: off.filter((x) => x.diff < 0).length, over: off.filter((x) => x.diff > 0).length, net, value: branch.seesCost && i.unitCost !== null ? Math.round(net * i.unitCost) : null },
        };
      }),
    };
  });
  return { warehouses: result.filter((w) => w.items.length).sort((a, b) => a.branch.name.localeCompare(b.branch.name, 'tr') || a.warehouse.name.localeCompare(b.warehouse.name, 'tr')) };
}
