/**
 * Stok 2 (50. aşama): tüketim raporları.
 *
 * Tüketim raporu: ürün başına dönem başı bakiye, hareket türüne göre giriş
 * ve çıkış miktarları, dönem sonu bakiye ve maliyet tutarları (hareketin
 * yazıldığı andaki birim maliyetle). Kullanım raporu: satıştan (reçeteden)
 * düşülen, zayi ve sayımla bulunan tüketim dönem dönem (gün, hafta, ay,
 * yıl); sayım farkı reçete sapmasını gösterir.
 */
import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { PrismaService, Tx } from '../db/prisma.service';
import { buckets } from '../reports/buckets';
import { CsvColumn } from '../reports/csv';
import { MOVEMENT_TYPE_KEYS, MOVEMENT_TYPES, MovementType } from './stock';
import { iso, requireAny, resolveRange, stockReportDay, STOCK_READERS, unitMap, visibleBranches, warehousesOf } from './stock-common';
import { ExportFile, exportFile } from './stock-products.service';
import { groupScope, loadGroups, rollUp } from './stock-category-tree';
import { ConsumptionQueryDto, UsageExportQueryDto, UsageQueryDto } from './stock2.dto';
import { t, type Lang } from '../i18n/dictionary';
import { trMatch } from '../db/tr-search';
import { labelText } from '../i18n/label-text';

const r4 = (n: number) => Math.round(n * 10_000) / 10_000;
const tl = (kurus: number | null) => (kurus === null ? '' : kurus / 100);
const SALE_TYPES = ['SALE', 'SALE_REVERSAL'];
const WASTE_TYPES = ['WASTE', 'WASTE_REVERSAL'];

interface Agg {
  productId: string;
  type: MovementType;
  quantity: number;
  value: number;
  unpriced: number;
}

@Injectable()
export class StockReportsService {
  constructor(private readonly db: PrismaService) {}

  private async scope(tx: Tx, access: Access, q: ConsumptionQueryDto) {
    const branches = await visibleBranches(tx, access, STOCK_READERS, { businessId: q.businessId, branchId: q.branchId, includeArchived: true });
    const warehouses = (await warehousesOf(tx, branches, { includeArchived: true })).filter((w) => !q.warehouseId || w.id === q.warehouseId);
    const range = resolveRange(q.from, q.to, stockReportDay(branches), 30, 731);
    const text = q.q?.trim();
    const businessIds = [...new Set(branches.map((b) => b.businessId))];
    const categoryIds = await groupScope(tx, businessIds, q.categoryId);
    const filter = Prisma.sql`
      ${categoryIds ? Prisma.sql`AND p."category_id" = ANY(${categoryIds}::uuid[])` : Prisma.empty}
      ${q.productId ? Prisma.sql`AND m."product_id" = ${q.productId}::uuid` : Prisma.empty}
      ${text ? Prisma.sql`AND (${trMatch(Prisma.sql`p."name"`, text)} OR ${trMatch(Prisma.sql`p."code"`, text)})` : Prisma.empty}`;
    // Ürün kartına yalnız süzgeç bakıyorsa gidilir: istatistiği eski tabloda binlerce ürünle eşleme saniyeler sürer.
    const from = Prisma.sql`"stock_movements" m ${q.categoryId || text ? Prisma.sql`JOIN "stock_products" p ON p."id" = m."product_id"` : Prisma.empty}`;
    const wh = warehouses.length ? Prisma.join(warehouses.map((w) => Prisma.sql`${w.id}::uuid`)) : null;
    return { branches, warehouses, range, from, filter, wh, businessIds };
  }

  private async rows(tx: Tx, access: Access, q: ConsumptionQueryDto) {
    const s = await this.scope(tx, access, q);
    if (!s.wh) return { ...s, items: [], types: [] as MovementType[] };
    const [opening, moves] = await Promise.all([
      tx.$queryRaw<{ product_id: string; quantity: Prisma.Decimal; value: Prisma.Decimal }[]>(Prisma.sql`
        SELECT m."product_id", SUM(m."quantity") AS quantity, SUM(m."quantity" * COALESCE(m."unit_cost", 0)) AS value
        FROM ${s.from}
        WHERE m."warehouse_id" IN (${s.wh}) AND m."business_date" < ${s.range.from} ${s.filter}
        GROUP BY m."product_id"`),
      tx.$queryRaw<{ product_id: string; type: MovementType; quantity: Prisma.Decimal; value: Prisma.Decimal; unpriced: bigint }[]>(Prisma.sql`
        SELECT m."product_id", m."type", SUM(m."quantity") AS quantity, SUM(m."quantity" * COALESCE(m."unit_cost", 0)) AS value,
               SUM(CASE WHEN m."unit_cost" IS NULL THEN 1 ELSE 0 END) AS unpriced
        FROM ${s.from}
        WHERE m."warehouse_id" IN (${s.wh}) AND m."business_date" BETWEEN ${s.range.from} AND ${s.range.to} ${s.filter}
        GROUP BY m."product_id", m."type"`),
    ]);
    const aggs: Agg[] = moves.map((m) => ({ productId: m.product_id, type: m.type, quantity: Number(m.quantity), value: Math.round(Number(m.value)), unpriced: Number(m.unpriced) }));
    const ids = [...new Set([...opening.map((o) => o.product_id), ...aggs.map((a) => a.productId)])];
    const products = ids.length ? await tx.stockProduct.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, code: true, unitId: true, lastCost: true, category: { select: { id: true, name: true } } } }) : [];
    const units = await unitMap(tx);
    const openOf = new Map(opening.map((o) => [o.product_id, o]));
    const types = MOVEMENT_TYPE_KEYS.filter((t) => aggs.some((a) => a.type === t));
    const items = products
      .map((p) => {
        const mine = aggs.filter((a) => a.productId === p.id);
        const byType = Object.fromEntries(types.map((t) => [t, { in: 0, out: 0, value: 0 }])) as Record<MovementType, { in: number; out: number; value: number }>;
        for (const a of mine) {
          const cell = byType[a.type];
          if (a.quantity >= 0) cell.in = r4(cell.in + a.quantity);
          else cell.out = r4(cell.out - a.quantity);
          cell.value += a.value;
        }
        const openQty = Number(openOf.get(p.id)?.quantity ?? 0);
        const net = mine.reduce((sum, a) => sum + a.quantity, 0);
        const sum = (list: string[]) => mine.filter((a) => list.includes(a.type));
        const consumed = sum([...SALE_TYPES, ...WASTE_TYPES, 'COUNT_CORRECTION']);
        return {
          productId: p.id,
          productName: p.name,
          productCode: p.code,
          categoryId: p.category.id,
          categoryName: p.category.name,
          unit: units.get(p.unitId)?.abbreviation ?? '',
          opening: r4(openQty),
          openingValue: Math.round(Number(openOf.get(p.id)?.value ?? 0)),
          byType,
          totalIn: r4(mine.filter((a) => a.quantity > 0).reduce((x, a) => x + a.quantity, 0)),
          totalOut: r4(-mine.filter((a) => a.quantity < 0).reduce((x, a) => x + a.quantity, 0)),
          closing: r4(openQty + net),
          consumption: r4(-consumed.reduce((x, a) => x + a.quantity, 0)),
          consumptionValue: -consumed.reduce((x, a) => x + a.value, 0),
          purchaseValue: sum(['PURCHASE', 'PURCHASE_REVERSAL']).reduce((x, a) => x + a.value, 0),
          closingValue: p.lastCost ? Math.round((openQty + net) * Number(p.lastCost)) : null,
          unpriced: mine.reduce((x, a) => x + a.unpriced, 0) > 0,
        };
      })
      .sort((a, b) => a.categoryName.localeCompare(b.categoryName, 'tr') || a.productName.localeCompare(b.productName, 'tr'));
    return { ...s, items, types };
  }

  consumption(access: Access, q: ConsumptionQueryDto) {
    requireAny(access, STOCK_READERS);
    return this.db.run(access, async (tx) => {
      const r = await this.rows(tx, access, q);
      return {
        from: r.range.fromDay,
        to: r.range.toDay,
        types: r.types.map((t) => ({ key: t, label: labelText(MOVEMENT_TYPES[t].label), direction: MOVEMENT_TYPES[t].direction })),
        warehouses: r.warehouses.map((w) => ({ id: w.id, name: w.name, branchId: w.branchId })),
        items: r.items,
        /** Grup toplamları; üst grup altındakileri kapsar. Birimleri farklı olduğundan miktar toplanmaz. */
        categoryTotals: rollUp(await loadGroups(tx, r.businessIds), r.items, (i) => i.categoryId, () => ({ products: 0, consumptionValue: 0, purchaseValue: 0, closingValue: 0, unpricedCount: 0 }), (sum, i) => {
          sum.products += 1;
          sum.consumptionValue += i.consumptionValue;
          sum.purchaseValue += i.purchaseValue;
          sum.closingValue += i.closingValue ?? 0;
          sum.unpricedCount += i.unpriced || (i.closingValue === null && i.closing !== 0) ? 1 : 0;
        }),
        total: {
          products: r.items.length,
          consumptionValue: r.items.reduce((s, i) => s + i.consumptionValue, 0),
          purchaseValue: r.items.reduce((s, i) => s + i.purchaseValue, 0),
          closingValue: r.items.reduce((s, i) => s + (i.closingValue ?? 0), 0),
          byType: Object.fromEntries(r.types.map((t) => [t, r.items.reduce((s, i) => s + i.byType[t].value, 0)])),
        },
      };
    });
  }

  async exportConsumption(access: Access, q: ConsumptionQueryDto, lang: Lang = 'tr'): Promise<ExportFile> {
    requireAny(access, STOCK_READERS);
    const r = await this.db.run(access, (tx) => this.rows(tx, access, q));
    type Row = (typeof r.items)[number];
    const columns: CsvColumn<Row>[] = [
      { header: t(lang, 'Kategori'), value: (x) => x.categoryName },
      { header: t(lang, 'Stok kodu'), value: (x) => x.productCode },
      { header: t(lang, 'Ürün'), value: (x) => x.productName },
      { header: t(lang, 'Birim'), value: (x) => x.unit },
      { header: t(lang, 'Dönem başı'), value: (x) => x.opening },
      ...r.types.flatMap((ty) => {
        const label = t(lang, MOVEMENT_TYPES[ty].label);
        const dir = MOVEMENT_TYPES[ty].direction;
        const cols: CsvColumn<Row>[] = [];
        if (dir !== 'OUT') cols.push({ header: t(lang, '{hareket} giriş', { hareket: label }), value: (x) => x.byType[ty].in });
        if (dir !== 'IN') cols.push({ header: t(lang, '{hareket} çıkış', { hareket: label }), value: (x) => x.byType[ty].out });
        return cols;
      }),
      { header: t(lang, 'Dönem sonu'), value: (x) => x.closing },
      { header: t(lang, 'Tüketim'), value: (x) => x.consumption },
      { header: t(lang, 'Tüketim maliyeti (TL)'), value: (x) => tl(x.consumptionValue) },
      { header: t(lang, 'Alış tutarı (TL)'), value: (x) => tl(x.purchaseValue) },
      { header: t(lang, 'Dönem sonu değeri (TL)'), value: (x) => tl(x.closingValue) },
    ];
    return exportFile(`stok-tuketim-${r.range.fromDay}_${r.range.toDay}`, 'Tüketim', q.format, columns, r.items, { from: r.range.fromDay, to: r.range.toDay }, lang);
  }

  /** Kullanım raporu: dönem dönem reçeteden, zayi ve sayımla bulunan tüketim. */
  usage(access: Access, q: UsageQueryDto) {
    requireAny(access, STOCK_READERS);
    return this.db.run(access, async (tx) => {
      const { range, cells: _cells, ...r } = await this.usageRows(tx, access, q);
      return { from: range.fromDay, to: range.toDay, ...r, /** Yetenek: dönem sütunlu dosya (`usage/export`). */ periodExport: true, /** Yetenek: ürün satırında "neden değişti" (`products/:id/usage-why`). */ why: true };
    });
  }

  /**
   * Kullanım tablosunun dosyası: her ürünün satırında gün, hafta ya da ay
   * sütunları ve ekrandaki toplamlar. Aynı satırlardan hesaplanır; dönem
   * sütunlarının toplamı ekrandaki miktara eşittir. Son satır yalnız tutarların
   * toplamıdır (birimleri farklı miktarlar toplanmaz).
   */
  async exportUsage(access: Access, q: UsageExportQueryDto, lang: Lang = 'tr'): Promise<ExportFile> {
    requireAny(access, STOCK_READERS);
    const r = await this.db.run(access, (tx) => this.usageRows(tx, access, q));
    const measure = q.measure ?? 'actual';
    type Item = (typeof r.items)[number];
    type Row = { item: Item | null };
    // Miktar 4 basamaklıdır: iki basamağa yuvarlanırsa sütunların toplamı tutmaz.
    const digits = 4;
    const columns: CsvColumn<Row>[] = [
      { header: t(lang, 'Stok kodu'), value: ({ item }) => item?.productCode ?? '' },
      { header: t(lang, 'Ürün'), value: ({ item }) => item?.productName ?? t(lang, 'Toplam') },
      { header: t(lang, 'Birim'), value: ({ item }) => item?.unit ?? '' },
      ...usagePeriods(r.range.from, r.range.to, r.period).map((p): CsvColumn<Row> => ({ header: p.label, digits, value: ({ item }) => (item ? (r.cells.get(`${item.productId}|${p.key}`)?.[measure] ?? 0) : '') })),
      ...USAGE_MEASURES.filter((m) => m.key === measure).concat(USAGE_MEASURES.filter((m) => m.key !== measure)).map((m): CsvColumn<Row> => ({ header: `${t(lang, 'Toplam')}: ${t(lang, m.label)}`, digits, value: ({ item }) => (item ? item[m.key] : '') })),
      { header: t(lang, 'Tüketim maliyeti (TL)'), value: ({ item }) => tl(item ? item.actualValue : (r.total?.actualValue ?? 0)) },
    ];
    return exportFile(`stok-kullanim-${r.period}-${r.range.fromDay}_${r.range.toDay}`, 'Tüketim', q.format, columns, [...r.items.map((item) => ({ item })), { item: null }], { from: r.range.fromDay, to: r.range.toDay, period: r.period, measure }, lang);
  }

  private async usageRows(tx: Tx, access: Access, q: UsageQueryDto) {
    const s = await this.scope(tx, access, q);
    const period = q.period ?? 'day';
    const blank = () => ({ recipe: 0, waste: 0, count: 0, recipeValue: 0, wasteValue: 0, countValue: 0 });
    /** Ürün|dönem → miktarlar. */
    const cells = new Map<string, { recipe: number; waste: number; count: number; actual: number }>();
    if (!s.wh) return { range: s.range, cells, period, threshold: null, periods: [], items: [], total: null };
    const rows = await tx.$queryRaw<{ period: string; product_id: string; type: string; quantity: Prisma.Decimal; value: Prisma.Decimal }[]>(Prisma.sql`
      SELECT to_char(date_trunc(${period}, m."business_date"::timestamp), 'YYYY-MM-DD') AS period, m."product_id", m."type",
             SUM(m."quantity") AS quantity, SUM(m."quantity" * COALESCE(m."unit_cost", 0)) AS value
      FROM ${s.from}
      WHERE m."warehouse_id" IN (${s.wh}) AND m."business_date" BETWEEN ${s.range.from} AND ${s.range.to}
        AND m."type" IN ('SALE', 'SALE_REVERSAL', 'WASTE', 'WASTE_REVERSAL', 'COUNT_CORRECTION') ${s.filter}
      GROUP BY 1, m."product_id", m."type"
      ORDER BY 1`);
    const bucket = (type: string) => (SALE_TYPES.includes(type) ? 'recipe' : WASTE_TYPES.includes(type) ? 'waste' : 'count');
    const periods = new Map<string, ReturnType<typeof blank>>();
    const byProduct = new Map<string, ReturnType<typeof blank>>();
    for (const r of rows) {
      const k = bucket(r.type);
      const qty = -Number(r.quantity);
      const val = -Math.round(Number(r.value));
      const cell = cells.get(`${r.product_id}|${r.period}`) ?? { recipe: 0, waste: 0, count: 0, actual: 0 };
      cell[k] = r4(cell[k] + qty);
      cell.actual = r4(cell.actual + qty);
      cells.set(`${r.product_id}|${r.period}`, cell);
      for (const [map, key] of [
        [periods, r.period],
        [byProduct, r.product_id],
      ] as const) {
        const cur = map.get(key) ?? blank();
        cur[k] = r4(cur[k] + qty);
        cur[`${k}Value`] += val;
        map.set(key, cur);
      }
    }
    const products = byProduct.size ? await tx.stockProduct.findMany({ where: { id: { in: [...byProduct.keys()] } }, select: { id: true, name: true, code: true, unitId: true } }) : [];
    const units = await unitMap(tx);
    const rate = (count: number, recipe: number) => (recipe > 0 ? Math.round((count / recipe) * 1000) / 10 : null);
    // 49–50: sapma eşiği (işletmenin stok ayarı; kapsamda tek işletme yoksa varsayılan).
    const threshold = await usageThreshold(tx, [...new Set(s.branches.map((b) => b.businessId))]);
    const items = products
      .map((p) => {
        const v = byProduct.get(p.id)!;
        const deviation = rate(v.count, v.recipe);
        return { productId: p.id, productName: p.name, productCode: p.code, unit: units.get(p.unitId)?.abbreviation ?? '', ...v, actual: r4(v.recipe + v.waste + v.count), actualValue: v.recipeValue + v.wasteValue + v.countValue, deviation, overThreshold: overUsageThreshold(deviation, threshold) };
      })
      .sort((a, b) => b.actualValue - a.actualValue);
    const list = [...periods.entries()].map(([p, v]) => ({ period: p, ...v, actual: r4(v.recipe + v.waste + v.count), actualValue: v.recipeValue + v.wasteValue + v.countValue, deviation: rate(v.countValue, v.recipeValue) }));
    const sum = (k: 'recipeValue' | 'wasteValue' | 'countValue') => list.reduce((x, p) => x + p[k], 0);
    return {
      range: s.range,
      cells,
      period,
      threshold,
      periods: list,
      items,
      total: { recipeValue: sum('recipeValue'), wasteValue: sum('wasteValue'), countValue: sum('countValue'), actualValue: sum('recipeValue') + sum('wasteValue') + sum('countValue'), deviation: rate(sum('countValue'), sum('recipeValue')) },
    };
  }
}

const USAGE_MEASURES = [
  { key: 'actual', label: 'Tüketim' },
  { key: 'recipe', label: 'Satıştan düşen' },
  { key: 'waste', label: 'Zayi' },
  { key: 'count', label: 'Sayım farkı' },
] as const;

/** Aralıktaki bütün dönemler, hareketi olmayanlar da; anahtar sorgudaki `date_trunc` günüyle aynıdır. */
export function usagePeriods(from: Date, to: Date, period: 'day' | 'week' | 'month' | 'year'): { key: string; label: string }[] {
  if (period !== 'year') {
    return buckets(from, to, period).map((b) => {
      const key = period === 'month' ? `${b.key}-01` : b.key;
      return { key, label: period === 'day' ? b.key : period === 'month' ? b.key : `${b.from} / ${b.to}` };
    });
  }
  const out: { key: string; label: string }[] = [];
  for (let y = from.getUTCFullYear(); y <= to.getUTCFullYear(); y++) out.push({ key: `${y}-01-01`, label: String(y) });
  return out;
}

/** Tüketim raporunda ürün sapma eşiği varsayılanı (%). */
export const USAGE_DEVIATION_DEFAULT = 10;

/** Sapma (sayım farkı / reçeteden, %) eşiği aştı mı: mutlak değer eşiğe eşit ya da büyük. Eşik yoksa hiçbir satır işaretlenmez. */
export function overUsageThreshold(deviation: number | null, threshold: number | null): boolean {
  return threshold !== null && deviation !== null && Math.abs(deviation) >= threshold;
}

async function usageThreshold(tx: Tx, businessIds: string[]): Promise<number | null> {
  if (businessIds.length !== 1) return USAGE_DEVIATION_DEFAULT;
  const row = await tx.stockSettings.findUnique({ where: { businessId: businessIds[0] }, select: { usageDeviationAlert: true } });
  return row ? row.usageDeviationAlert : USAGE_DEVIATION_DEFAULT;
}
