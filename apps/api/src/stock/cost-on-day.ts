/**
 * Malzemenin satış günündeki maliyeti: maliyet geçmişi (`stock_cost_records`)
 * ve geçmişten günün fiyatı. Satış raporu ve ana sayfa aynı kuralı kullanır.
 */
import { Prisma } from '@prisma/client';

import type { Tx } from '../db/prisma.service';

/** Stok kartının maliyet geçmişi kaydı (stock_cost_records). */
export interface CostHistoryRow {
  productId: string;
  /** YYYY-AA-GG */
  day: string;
  unitCost: number;
  /** Kartın hiçbir kaydı yokken geçerli olan fiyatı (ilk kayıttan önceki günler için). */
  previousCost: number | null;
}

/**
 * Kartın verilen gündeki birim maliyeti: o güne kadarki son maliyet kaydı.
 * O günden önce kayıt yoksa kartın kayıtlardan önceki fiyatı; o da yoksa
 * `undefined` (çağıran kartın bugünkü maliyetine düşer).
 * `history` kart başına güne göre artan sırada olmalıdır.
 */
export function costOnDay(history: CostHistoryRow[] | undefined, day: string): number | null | undefined {
  if (!history?.length) return undefined;
  // O güne kadarki kayıt sayısı (ikiye bölerek aranır; bir yılda yüzlerce kayıt olabilir).
  let lo = 0;
  let hi = history.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (history[mid].day <= day) lo = mid + 1;
    else hi = mid;
  }
  if (lo) return history[lo - 1].unitCost > 0 ? history[lo - 1].unitCost : null;
  const first = history[0];
  return first.previousCost !== null && first.previousCost > 0 ? first.previousCost : undefined;
}

/** Geçmişi kart başına gruplar ve güne göre sıralar. */
export function groupCostHistory(rows: CostHistoryRow[]): Map<string, CostHistoryRow[]> {
  const out = new Map<string, CostHistoryRow[]>();
  for (const r of rows) {
    const list = out.get(r.productId) ?? [];
    list.push(r);
    out.set(r.productId, list);
  }
  for (const list of out.values()) list.sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
  return out;
}

/**
 * Verilen kartların bütün geçerli maliyet geçmişi. Fiyatı değiştirmeyen kayıt
 * atlanır; bitiş günü aranmaz, çünkü kayıtlardan önceki fiyat daha eski
 * günlerde kullanılır.
 *
 * Kayıttaki "önceki maliyet" kartın o anki fiyatıdır: iptal edilen bir alıştan
 * ya da daha geç tarihli bir kayıttan gelmiş olabilir. Kayıtlardan önceki
 * fiyatı yalnız karta ilk yazılan kayıt (sonradan iptal edilse de) bilir; bu
 * yüzden geriye tarihli kayıt, tarihinden önceki günleri değiştirmez.
 */
export async function loadCostHistory(tx: Tx, businessId: string, productIds: string[]): Promise<Map<string, CostHistoryRow[]>> {
  if (!productIds.length) return new Map();
  const rows = await tx.$queryRaw<{ product_id: string; day: string; unit_cost: number; previous_cost: number | null }[]>(Prisma.sql`
    WITH own AS (
      SELECT r.id, r.product_id, r.effective_date, r.created_at, r.unit_cost, r.status,
        FIRST_VALUE(r.previous_cost) OVER (PARTITION BY r.product_id ORDER BY r.created_at, r.effective_date, r.id) AS start_cost
      FROM stock_cost_records r
      WHERE r.business_id = ${businessId}::uuid AND r.product_id = ANY(${productIds}::uuid[])
    )
    SELECT product_id::text AS product_id, effective_date::text AS day, unit_cost::float8 AS unit_cost, start_cost::float8 AS previous_cost
    FROM (
      SELECT o.*, LAG(o.unit_cost) OVER (PARTITION BY o.product_id ORDER BY o.effective_date, o.created_at, o.id) AS before
      FROM own o WHERE o.status = 'ACTIVE'
    ) x
    WHERE before IS NULL OR before <> unit_cost
    ORDER BY product_id, effective_date, created_at, id`);
  return groupCostHistory(rows.map((r) => ({ productId: r.product_id, day: r.day, unitCost: Number(r.unit_cost), previousCost: r.previous_cost === null ? null : Number(r.previous_cost) })));
}

/**
 * Kartların o günün sonundaki fiyatı. Fiyat geçmişindeki son geçerli kayıt;
 * geçmişe yazılmayan üretim ve parçalama daha yeniyse onunki. O güne kadar
 * kaydı olmayan kartta o gün bitmeden yazılmış son fiyatlı hareket, o da yoksa
 * kayıtlardan önceki fiyat. İptal edilen alışın fiyatı ve
 * parçalamada 0 pay verilen parçanın 0 lirası fiyat sayılmaz: kart da onları
 * kullanmaz.
 */
export async function costsAt(tx: Tx, productIds: string[], day: Date): Promise<Map<string, number>> {
  if (!productIds.length) return new Map();
  type Row = { product_id: string; cost: Prisma.Decimal; day: Date; written?: Date };
  const [records, made] = await Promise.all([
    tx.$queryRaw<Row[]>(Prisma.sql`
      SELECT DISTINCT ON (r."product_id") r."product_id", r."unit_cost" AS cost, r."effective_date" AS day, r."created_at" AS written FROM "stock_cost_records" r
      WHERE r."product_id" = ANY(${productIds}::uuid[]) AND r."status" = 'ACTIVE' AND r."effective_date" <= ${day}
      ORDER BY r."product_id", r."effective_date" DESC, r."created_at" DESC`),
    tx.$queryRaw<Row[]>(Prisma.sql`
      SELECT DISTINCT ON (m."product_id") m."product_id", m."unit_cost" AS cost, m."business_date" AS day, m."created_at" AS written FROM "stock_movements" m
      WHERE m."product_id" = ANY(${productIds}::uuid[]) AND m."type" = 'PRODUCTION_OUTPUT' AND m."unit_cost" > 0 AND m."business_date" <= ${day}
      ORDER BY m."product_id", m."business_date" DESC, m."created_at" DESC`),
  ]);
  const out = new Map(records.map((r) => [r.product_id, r]));
  for (const m of made) {
    // Aynı gün hem alış hem üretim varsa kartta kalan, sonra yazılandır.
    const r = out.get(m.product_id);
    if (!r || r.day < m.day || (+r.day === +m.day && r.written! < m.written!)) out.set(m.product_id, m);
  }
  const missing = () => productIds.filter((id) => !out.has(id));
  /** O güne kadarki son fiyatlı hareket; `written`: o gün bitmeden yazılmış olanlar. Sonradan geçmiş tarihle yazılan yeni fiyatı taşır. */
  const moved = async (ids: string[], written: boolean) => {
    if (!ids.length) return;
    const end = new Date(day.getTime() + 86_400_000);
    const rows = await tx.$queryRaw<Row[]>(Prisma.sql`
      SELECT DISTINCT ON (m."product_id") m."product_id", m."unit_cost" AS cost, m."business_date" AS day FROM "stock_movements" m
      WHERE m."product_id" = ANY(${ids}::uuid[]) AND m."unit_cost" > 0 AND m."business_date" <= ${day} AND m."type" <> 'PURCHASE_REVERSAL' ${written ? Prisma.sql`AND m."created_at" < ${end}` : Prisma.empty}
        AND NOT EXISTS (SELECT 1 FROM "stock_entries" e WHERE m."source_type" = 'STOCK_ENTRY' AND e."id" = m."source_id" AND e."status" = 'CANCELLED')
        -- Satış ve zayi, o an kartta duran fiyatı taşır: iptal edilen alışınkiyse o da sayılmaz.
        AND NOT (m."quantity" < 0 AND EXISTS (SELECT 1 FROM "stock_cost_records" c WHERE c."product_id" = m."product_id" AND c."status" = 'CANCELLED' AND c."unit_cost" = m."unit_cost" AND c."created_at" <= m."created_at"))
      ORDER BY m."product_id", m."business_date" DESC, m."created_at" DESC`);
    for (const r of rows) out.set(r.product_id, r);
  };
  // Kartın ilk kaydındaki eski fiyat o günden sonra başlamış olabilir: günün kendi hareketi önce gelir.
  await moved(missing(), true);
  const rest = missing();
  if (rest.length) {
    // Karta ilk yazılan kayıt (sonradan iptal edilse de) ondan önceki fiyatı bilir.
    const start = await tx.$queryRaw<Row[]>(Prisma.sql`
      SELECT * FROM (
        SELECT DISTINCT ON (r."product_id") r."product_id", r."previous_cost" AS cost, r."effective_date" AS day FROM "stock_cost_records" r
        WHERE r."product_id" = ANY(${rest}::uuid[])
        ORDER BY r."product_id", r."created_at", r."effective_date", r."id"
      ) x WHERE x.cost > 0`);
    for (const r of start) out.set(r.product_id, r);
    await moved(missing(), false);
  }
  return new Map([...out.values()].map((r) => [r.product_id, Number(r.cost)]));
}
