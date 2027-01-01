/**
 * Bugün ne kadar üretmeli (docs/sozlesme/uretim-onerisi.md).
 *
 * Yarı mamulün haftanın aynı günlerinde şubede ne kadar gittiği ortalanır;
 * bugünün kalanı ve seçilen sonraki günler toplanır, eldeki stok ile açık iş
 * emirlerinden çıkacak miktar düşülür. Kullanım güvenilir bilinmiyorsa sayı
 * uydurulmaz. Yalnız okur.
 */
import { Prisma } from '@prisma/client';

import { addDays } from '../common/clock';
import type { Tx } from '../db/prisma.service';
import { dec } from '../stock/stock';
import { loadConsumption } from '../stock/stock-consumption';
import { type StockBranch, todayIn } from '../stock/stock-common';
import { extraCostOf } from '../stock/stock-recipe-data';
import { isoWeekday } from '../workforce/availability';
import { requirementOf, snapshotOf } from './production';

export const LOOKBACK_WEEKS = 8;
/** Haftanın aynı gününden bundan az gün izlendiyse bütün günlerin ortalaması kullanılır. */
export const MIN_SAME_DAYS = 3;
/** Bundan az gün izlenen ürün için sayı verilmez. */
export const MIN_DAYS = 7;
/** Eksik, ihtiyacın bu kadarından azsa ortalamanın gürültüsüdür. */
const MIN_SHARE = 0.05;
const LIMIT = 100;

const r3 = (n: number) => Math.round(n * 1000) / 1000;

export interface ExpectedDay {
  day: string;
  quantity: number;
  /** Ortalamaya giren gün sayısı. */
  basis: number;
  /** Haftanın aynı günlerinden mi, bütün günlerden mi. */
  sameWeekday: boolean;
}

/**
 * `used`: gün başına çıkan miktar. Ortalama, ürünün ilk kullanıldığı günden
 * başlar (menüye yeni giren ürün eski günlerin sıfırıyla düşmesin); bugün girmez.
 */
export function expectedUse(used: ReadonlyMap<string, number>, today: string, days: number): ExpectedDay[] | null {
  const since = [...used].filter(([day, q]) => q > 0 && day < today).map(([day]) => day).sort()[0];
  if (!since) return null;
  const past: { day: string; quantity: number }[] = [];
  for (let i = 1; i <= LOOKBACK_WEEKS * 7; i++) {
    const day = addDays(today, -i);
    if (day < since) break;
    past.push({ day, quantity: Math.max(0, used.get(day) ?? 0) });
  }
  if (past.length < MIN_DAYS) return null;
  const mean = (list: typeof past) => list.reduce((a, d) => a + d.quantity, 0) / list.length;
  return Array.from({ length: days }, (_, i) => {
    const day = addDays(today, i);
    const same = past.filter((d) => isoWeekday(d.day) === isoWeekday(day));
    const basis = same.length >= MIN_SAME_DAYS ? same : past;
    return { day, quantity: r3(mean(basis)), basis: basis.length, sameWeekday: basis === same };
  });
}

export interface Need {
  /** Bugünün kalanı ve sonraki günler. */
  need: number;
  missing: number;
  batches: number;
  quantity: number;
  /** Eldeki, bugünün kalanına da yetmiyor. */
  today: boolean;
}

/**
 * Eldekinin, son günü geldiğinde kullanılmadan kalacak kısmı: bugün bitecek mal
 * yarının ihtiyacını karşılamaz. `lots` kullanılabilir partiler (`last` son
 * günü), `use` gün gün beklenen kullanım; önce son günü yakın olan gider.
 */
export function expiringUnused(lots: { quantity: number; last: string }[], use: { day: string; quantity: number }[]): number {
  const left = lots.map((l) => ({ ...l })).sort((a, b) => (a.last < b.last ? -1 : a.last > b.last ? 1 : 0));
  for (const d of use) {
    let need = d.quantity;
    for (const l of left) {
      if (l.last < d.day) continue;
      const take = Math.min(need, l.quantity);
      l.quantity -= take;
      need -= take;
    }
  }
  const end = use.at(-1)!.day;
  return r3(left.filter((l) => l.last < end).reduce((a, l) => a + l.quantity, 0));
}

/** Eksik miktar tam sefere yukarı yuvarlanır; eksik yoksa null. */
export function productionNeed(p: { expected: ExpectedDay[]; usedToday: number; stock: number; open: number; expiring?: number; yieldQuantity: number }): Need | null {
  const [first, ...next] = p.expected;
  const rest = Math.max(0, first.quantity - Math.max(0, p.usedToday));
  const need = r3(rest + next.reduce((a, d) => a + d.quantity, 0));
  const missing = r3(need - Math.max(0, p.stock - (p.expiring ?? 0)) - p.open);
  if (need <= 0 || missing <= 0 || missing < need * MIN_SHARE) return null;
  const batches = Math.max(1, Math.ceil(r3(missing / p.yieldQuantity)));
  return { need, missing, batches, quantity: r3(batches * p.yieldQuantity), today: Math.max(0, p.stock) + p.open < rest };
}

/** `branches` izin süzgecinden geçmiş olmalı; `db.run` içinde çağrılır. */
export async function productionSuggestions(tx: Tx, branches: StockBranch[], days: number, now = new Date()) {
  const empty = { days, items: [], unknown: 0 };
  const businessIds = [...new Set(branches.map((b) => b.businessId))];
  if (!branches.length) return empty;
  const recipes = await tx.stockRecipe.findMany({
    where: { businessId: { in: businessIds }, kind: 'SEMI', archivedAt: null, stockProductId: { not: null }, lines: { some: { optionId: null } } },
    include: { lines: { where: { optionId: null }, orderBy: { sortOrder: 'asc' } } },
  });
  const cards = new Map(
    (await tx.stockProduct.findMany({ where: { id: { in: recipes.map((r) => r.stockProductId!) }, archivedAt: null }, select: { id: true, name: true, shelfLifeDays: true, unit: { select: { abbreviation: true } } } })).map((c) => [c.id, c]),
  );
  const usable = recipes.filter((r) => cards.has(r.stockProductId!) && r.yieldQuantity.gt(0));
  if (!usable.length) return empty;
  const productIds = usable.map((r) => r.stockProductId!);
  const branchIds = Prisma.sql`${branches.map((b) => b.id)}::uuid[]`;
  const today = new Map(branches.map((b) => [b.id, todayIn(b.tz, now)]));
  const oldest = addDays([...today.values()].sort()[0], -LOOKBACK_WEEKS * 7);

  // Çıkış: satış, üretimde malzeme olarak kullanım ve başka şubeye gönderim. Zayi ve şube içi depo aktarımı değil.
  const moves = await tx.$queryRaw<{ branch_id: string; product_id: string; day: string; used: number }[]>(Prisma.sql`
    -- Geri almalar bir kez okunur: satır başına aranırsa süre üretim kaydının karesiyle büyür.
    WITH u AS MATERIALIZED (SELECT DISTINCT r.source_id, r.product_id FROM stock_movements r WHERE r.branch_id = ANY(${branchIds}) AND r.product_id = ANY(${productIds}::uuid[]) AND r.type = 'PRODUCTION_REVERSAL' AND r.created_at >= ${oldest}::date - interval '1 day')
    SELECT m.branch_id::text AS branch_id, m.product_id::text AS product_id, to_char(m.business_date, 'YYYY-MM-DD') AS day, -SUM(m.quantity)::float8 AS used
    FROM stock_movements m LEFT JOIN stock_transfers t ON m.source_type = 'STOCK_TRANSFER' AND t.id = m.source_id
    WHERE m.branch_id = ANY(${branchIds}) AND m.product_id = ANY(${productIds}::uuid[]) AND m.business_date >= ${oldest}::date
      AND (m.type IN ('SALE', 'SALE_REVERSAL')
        -- Geri alınan üretim hiç olmamış sayılır; başka gün geri alındıysa kullanım günü şişmesin.
        OR (m.type = 'PRODUCTION_CONSUME' AND NOT EXISTS (SELECT 1 FROM u WHERE u.source_id = m.source_id AND u.product_id = m.product_id))
        OR (m.type IN ('TRANSFER_OUT', 'TRANSFER_REVERSAL') AND t.source_branch_id = m.branch_id AND t.target_branch_id <> m.branch_id))
    GROUP BY 1, 2, 3`);
  const usedOf = new Map<string, Map<string, number>>();
  for (const m of moves) {
    const k = `${m.branch_id}|${m.product_id}`;
    usedOf.set(k, (usedOf.get(k) ?? new Map<string, number>()).set(m.day, m.used));
  }
  const pairs = branches.flatMap((branch) =>
    usable.filter((r) => r.businessId === branch.businessId && usedOf.has(`${branch.id}|${r.stockProductId}`)).map((recipe) => ({ branch, recipe, productId: recipe.stockProductId!, key: `${branch.id}|${recipe.stockProductId}` })),
  );
  if (!pairs.length) return empty;

  const [outlook, levels, blocked, orders] = await Promise.all([
    // Satışı stoktan düşmemiş şubenin kullanımı eksiktir. Miktar bu sonucu değiştirmez.
    loadConsumption(tx, pairs.map((p) => ({ branchId: p.branch.id, businessId: p.branch.businessId, productId: p.productId, tz: p.branch.tz, quantity: dec(1) })), now),
    tx.$queryRaw<{ key: string; quantity: number }[]>(Prisma.sql`
      SELECT w.branch_id::text || '|' || l.product_id::text AS key, SUM(l.quantity)::float8 AS quantity FROM stock_levels l JOIN stock_warehouses w ON w.id = l.warehouse_id
      WHERE w.branch_id = ANY(${branchIds}) AND l.product_id = ANY(${[...new Set([...productIds, ...usable.flatMap((r) => r.lines.map((l) => l.productId))])]}::uuid[]) GROUP BY 1`),
    // Süresi geçmiş, karantinadaki ve geri çağrılan parti kullanılamaz.
    tx.stockLot.findMany({ where: { branchId: { in: branches.map((b) => b.id) }, productId: { in: productIds }, remaining: { gt: 0 } }, select: { branchId: true, productId: true, remaining: true, expiryDate: true, recallId: true, quarantinedAt: true } }),
    tx.productionWorkOrder.findMany({ where: { productId: { in: productIds }, status: { in: ['PLANNED', 'IN_PROGRESS', 'PAUSED'] } }, select: { productId: true, status: true, plannedDate: true, plannedQuantity: true, producedQuantity: true, outputWarehouseId: true } }),
  ]);
  const level = new Map(levels.map((l) => [l.key, l.quantity]));
  const branchOfWarehouse = new Map((await tx.stockWarehouse.findMany({ where: { id: { in: [...new Set(orders.map((o) => o.outputWarehouseId))] } }, select: { id: true, branchId: true } })).map((w) => [w.id, w.branchId]));

  let unknown = 0;
  const found: { p: (typeof pairs)[number]; n: Need; expected: ExpectedDay[]; usedToday: number; stock: number; open: number; late: number; expiring: number }[] = [];
  pairs.forEach((p, i) => {
    const day = today.get(p.branch.id)!;
    const used = usedOf.get(p.key)!;
    const life = cards.get(p.productId)!.shelfLifeDays;
    // Raf ömründen uzun gün için üretilmez.
    const horizon = life === null ? days : Math.min(days, life + 1);
    const expected = outlook[i].state === 'SALES_NOT_DEDUCTED' ? null : expectedUse(used, day, horizon);
    if (!expected) {
      unknown += 1;
      return;
    }
    const lots = blocked.filter((l) => l.branchId === p.branch.id && l.productId === p.productId).map((l) => ({ ...l, last: l.expiryDate?.toISOString().slice(0, 10) ?? null }));
    const usable = lots.filter((l) => !l.recallId && !l.quarantinedAt && !(l.last && l.last < day));
    const lost = lots.filter((l) => !usable.includes(l)).reduce((a, l) => a + Number(l.remaining), 0);
    const stock = r3(Math.max(0, (level.get(p.key) ?? 0) - lost));
    const last = expected.at(-1)!.day;
    const mine = orders.filter((o) => o.productId === p.productId && branchOfWarehouse.get(o.outputWarehouseId) === p.branch.id && o.plannedDate.toISOString().slice(0, 10) <= last);
    // Günü geçmiş ve hiç başlatılmamış emir unutulmuştur: gelecek sayılmaz, ayrıca söylenir.
    const forgotten = (o: (typeof orders)[number]) => o.status === 'PLANNED' && o.plannedDate.toISOString().slice(0, 10) < day;
    const left = (rows: typeof orders) => r3(rows.reduce((a, o) => a + Math.max(0, Number(o.plannedQuantity) - Number(o.producedQuantity)), 0));
    const open = left(mine.filter((o) => !forgotten(o)));
    const late = left(mine.filter(forgotten));
    const usedToday = r3(Math.max(0, used.get(day) ?? 0));
    const expiring = Math.min(stock, expiringUnused(usable.flatMap((l) => (l.last ? [{ quantity: Number(l.remaining), last: l.last }] : [])), expected.map((d, j) => ({ day: d.day, quantity: j ? d.quantity : Math.max(0, d.quantity - usedToday) }))));
    const n = productionNeed({ expected, usedToday, stock, open, expiring, yieldQuantity: Number(p.recipe.yieldQuantity) });
    if (n) found.push({ p, n, expected, usedToday, stock, open, late, expiring });
  });
  found.sort((a, b) => Number(b.n.today) - Number(a.n.today) || b.n.missing / b.n.need - a.n.missing / a.n.need || a.p.recipe.name.localeCompare(b.p.recipe.name, 'tr'));
  const rows = found.slice(0, LIMIT);

  const materialIds = [...new Set(rows.flatMap((f) => f.p.recipe.lines.map((l) => l.productId)))];
  const materials = new Map((await tx.stockProduct.findMany({ where: { id: { in: materialIds } }, select: { id: true, name: true } })).map((m) => [m.id, m.name]));
  // Reçetenin o şubedeki son iş emri: depo ve hat aynı gelsin.
  const recent = rows.length
    ? await tx.productionWorkOrder.findMany({ where: { recipeId: { in: rows.map((f) => f.p.recipe.id) }, branchId: { in: branches.map((b) => b.id) } }, orderBy: { createdAt: 'desc' }, distinct: ['recipeId', 'branchId'], select: { recipeId: true, branchId: true, sourceWarehouseId: true, outputWarehouseId: true, lineId: true } })
    : [];
  return {
    days,
    unknown,
    items: rows.map(({ p, n, expected, usedToday, stock, open, late, expiring }) => {
      const card = cards.get(p.productId)!;
      const required = requirementOf(snapshotOf(p.recipe.yieldQuantity, p.recipe.lines, extraCostOf(p.recipe)), dec(n.quantity));
      const last = recent.find((o) => o.recipeId === p.recipe.id && o.branchId === p.branch.id);
      return {
        recipe: { id: p.recipe.id, name: p.recipe.name },
        product: { id: card.id, name: card.name, unit: card.unit.abbreviation },
        branch: { id: p.branch.id, name: p.branch.name },
        quantity: n.quantity,
        batches: n.batches,
        yieldQuantity: Number(p.recipe.yieldQuantity),
        need: n.need,
        missing: n.missing,
        today: n.today,
        usedToday,
        stock,
        open,
        late,
        /** Eldekinin, son günü geldiğinde kullanılmadan kalacak kısmı. */
        expiring,
        expected,
        /** Şubede yetmeyen malzemeler. */
        short: [...required].filter(([id, q]) => q.gt(level.get(`${p.branch.id}|${id}`) ?? 0)).map(([id]) => materials.get(id) ?? '').filter(Boolean),
        last: last ? { sourceWarehouseId: last.sourceWarehouseId, outputWarehouseId: last.outputWarehouseId, lineId: last.lineId } : null,
      };
    }),
  };
}
