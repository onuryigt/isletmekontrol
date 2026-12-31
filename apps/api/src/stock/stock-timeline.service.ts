/**
 * Stok 2 (ikinci tur): ürün ayrıntısında zamana göre giriş / tüketim / zayi.
 *
 * Kaynak hareket defteridir (`stock_movements`): ürünün görülen depolardaki
 * hareketleri işletme gününe (`business_date`) göre dönemlere dağıtılır.
 * Sınıflama tüketim raporuyla aynıdır (`stock-timeline.ts`). Maliyet
 * tutarları yalnız seçilen bütün şubelerde stok değerini görebilene döner.
 */
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { PrismaService, Tx } from '../db/prisma.service';
import { CsvColumn } from '../reports/csv';
import { MOVEMENT_TYPE_KEYS, MovementType } from './stock';
import { requireAny, resolveRange, stockReportDay, STOCK_READERS, unitMap, visibleBranches, warehousesOf } from './stock-common';
import { ExportFile, exportFile } from './stock-products.service';
import { buildTimeline, DEFAULT_DAYS, IN_KEYS, IN_LABELS, MAX_PERIODS, OUT_KEYS, OUT_LABELS, TimelinePeriod } from './stock-timeline';
import { loadRecipeData } from './stock-recipe-data';
import { breakdownGroups, type BreakdownGroup, distribute, groupsWithout, productNames, removedFrom, soldBesides, soldWithoutRecipe } from './stock-breakdown';
import { previousRange } from '../network/network.logic';
import { usageWhy, type UsageSide } from './usage-why';
import { BreakdownQueryDto, TimelineQueryDto } from './stock-timeline.dto';
import { tmsg } from '../i18n/msg';
import { t, type Lang } from '../i18n/dictionary';

const tl = (kurus: number | null | undefined) => (kurus === null || kurus === undefined ? '' : kurus / 100);

@Injectable()
export class StockTimelineService {
  constructor(private readonly db: PrismaService) {}

  /** Ürün, görülen şubeler ve depolar: ürün grafiği ile ürünlere dağılım aynı kapsamı kullanır. */
  private async scope(tx: Tx, access: Access, productId: string, q: BreakdownQueryDto) {
    const product = await tx.stockProduct.findUnique({ where: { id: productId }, select: { id: true, name: true, code: true, unitId: true, businessId: true, lastCost: true } });
    if (!product) throw new NotFoundException('Ürün bulunamadı.');
    const branches = await visibleBranches(tx, access, STOCK_READERS, { businessId: product.businessId, branchId: q.branchId, includeArchived: true });
    if (!branches.length) throw new ForbiddenException('Bu işletme yetki alanınızda değil.');
    const allWarehouses = await warehousesOf(tx, branches, { includeArchived: true });
    if (q.warehouseId && !allWarehouses.some((w) => w.id === q.warehouseId)) throw new NotFoundException('Depo bulunamadı.');
    const warehouses = q.warehouseId ? allWarehouses.filter((w) => w.id === q.warehouseId) : allWarehouses;
    const usedBranches = new Set(warehouses.map((w) => w.branchId));
    const seesCost = branches.filter((b) => usedBranches.has(b.id)).every((b) => access.coversBranch('STOCK_VIEW', b));
    return { product, branches, allWarehouses, warehouses, seesCost };
  }

  /**
   * Malzemenin satış tüketimi hangi üründen geldi. Satırların ve eşleşmeyenin
   * toplamı, grafikteki satış çıkışına (`out.sale`) tam eşittir. Reçetesiz
   * satılan ürünler malzeme düşmez; adetleriyle ayrı döner.
   */
  breakdown(access: Access, productId: string, q: BreakdownQueryDto) {
    requireAny(access, STOCK_READERS);
    return this.db.run(access, async (tx) => {
      const { product, branches, warehouses, seesCost } = await this.scope(tx, access, productId, q);
      const range = resolveRange(q.from, q.to, stockReportDay(branches), 30, 731);
      const data = await loadRecipeData(tx, product.businessId);
      const warehouseIds = warehouses.map((w) => w.id);
      const { rows, unmatched } = distribute(await breakdownGroups(tx, product.id, warehouseIds, range.from, range.to), data, product.id);
      const without = await soldWithoutRecipe(tx, branches.map((b) => b.id), q.warehouseId ? warehouseIds : null, range.from, range.to);
      const names = await productNames(tx, product.businessId, rows.map((r) => r.productKey), data);
      const total = rows.reduce((s, r) => s + r.quantity, unmatched.quantity);
      const value = rows.reduce((s, r) => s + r.value, unmatched.value);
      const share = (n: number) => (total > 0 ? Math.round((n / total) * 1000) / 10 : null);
      return {
        product: { id: product.id, name: product.name, code: product.code, unit: (await unitMap(tx)).get(product.unitId)?.abbreviation ?? '' },
        from: range.fromDay,
        to: range.toDay,
        branches: branches.map((b) => ({ id: b.id, name: b.name })),
        seesCost,
        /** Dönemin satış tüketimi: `items` ve `unmatched` toplamı. */
        total: { quantity: total / 10_000, value: seesCost ? value : null },
        items: rows.map((r) => ({ ...r, name: names.get(r.productKey) ?? r.productKey, soldQuantity: Math.round(r.soldQuantity * 1000) / 1000, quantity: r.quantity / 10_000, value: seesCost ? r.value : null, share: share(r.quantity) })),
        /** Reçetesi sonradan değiştiği ya da fişi silindiği için ürüne bağlanamayan düşüm. */
        unmatched: { quantity: unmatched.quantity / 10_000, value: seesCost ? unmatched.value : null, receipts: unmatched.receipts, share: share(unmatched.quantity) },
        withoutRecipe: { count: without.length, quantity: Math.round(without.reduce((s, r) => s + r.quantity, 0) * 1000) / 1000, items: without.slice(0, 200) },
      };
    }, { snapshot: true, timeoutMs: 30_000 });
  }

  /**
   * Gerçek kullanım (satış düşümü + zayi + sayım farkı) neden değişti: dönem,
   * hemen önceki eşit uzunluktaki dönemle kıyaslanır. Toplamlar kullanım
   * raporundaki (`GET /stock/usage`) satırla aynıdır.
   */
  usageWhy(access: Access, productId: string, q: BreakdownQueryDto) {
    requireAny(access, STOCK_READERS);
    return this.db.run(access, async (tx) => {
      const { product, branches, warehouses, seesCost } = await this.scope(tx, access, productId, q);
      const range = resolveRange(q.from, q.to, stockReportDay(branches), 30, 731);
      const previous = previousRange(range.fromDay, range.toDay);
      const data = await loadRecipeData(tx, product.businessId);
      const warehouseIds = warehouses.map((w) => w.id);
      const read = async (from: Date, to: Date, posted: BreakdownGroup[]): Promise<UsageSide & { value: number }> => {
        const { rows, unmatched } = distribute(posted, data, product.id, removed);
        const other = await tx.$queryRaw<{ waste: Prisma.Decimal | null; count: Prisma.Decimal | null; value: Prisma.Decimal | null }[]>(Prisma.sql`
          SELECT -SUM(m."quantity") FILTER (WHERE m."type" IN ('WASTE', 'WASTE_REVERSAL')) AS waste,
                 -SUM(m."quantity") FILTER (WHERE m."type" = 'COUNT_CORRECTION') AS count,
                 -SUM(m."quantity" * COALESCE(m."unit_cost", 0)) AS value
          FROM "stock_movements" m
          WHERE m."product_id" = ${product.id}::uuid AND m."warehouse_id" = ANY(${warehouseIds}::uuid[]) AND m."business_date" BETWEEN ${from} AND ${to}
            AND m."type" IN ('SALE', 'SALE_REVERSAL', 'WASTE', 'WASTE_REVERSAL', 'COUNT_CORRECTION')`);
        const milli = (n: Prisma.Decimal | null) => Math.round(Number(n ?? 0) * 10_000);
        return { products: rows.map((r) => ({ key: r.productKey, soldQuantity: r.soldQuantity, quantity: r.quantity })), unmatched: unmatched.quantity, waste: milli(other[0].waste), count: milli(other[0].count), value: Math.round(Number(other[0].value ?? 0)) };
      };
      const day = (d: string) => new Date(`${d}T00:00:00.000Z`);
      const [postedBefore, postedAfter] = [await breakdownGroups(tx, product.id, warehouseIds, day(previous.from), day(previous.to)), await breakdownGroups(tx, product.id, warehouseIds, range.from, range.to)];
      const removed = removedFrom([...postedBefore, ...postedAfter], data, product.id);
      const before = await read(day(previous.from), day(previous.to), postedBefore);
      const after = await read(range.from, range.to, postedAfter);
      // Malzeme reçeteye sonradan eklendiyse ya da çıkarıldıysa düşmediği satışların adedi de okunur.
      const keys = [...new Set([...before.products, ...after.products].map((p) => p.key))];
      const withSold = async (side: typeof before, from: Date, to: Date): Promise<UsageSide> => {
        const extra = soldBesides(await groupsWithout(tx, product.id, warehouseIds, keys, from, to), data, product.id, removed);
        return { ...side, products: keys.map((key) => { const p = side.products.find((x) => x.key === key); return { key, soldQuantity: (p?.soldQuantity ?? 0) + (extra.get(key) ?? 0), quantity: p?.quantity ?? 0 }; }) };
      };
      const why = usageWhy(await withSold(before, day(previous.from), day(previous.to)), await withSold(after, range.from, range.to));
      const names = await productNames(tx, product.businessId, why.items.map((i) => i.key), data);
      const settings = await tx.stockSettings.findUnique({ where: { businessId: product.businessId }, select: { deductSince: true } });
      const since = settings?.deductSince?.toISOString().slice(0, 10) ?? null;
      const qty = (n: number) => n / 10_000;
      const all = <K extends string>(o: Record<K, number>) => Object.fromEntries(Object.entries<number>(o).map(([k, v]) => [k, qty(v)])) as Record<K, number>;
      const sold = (s: { soldQuantity: number; quantity: number }) => ({ soldQuantity: Math.round(s.soldQuantity * 1000) / 1000, quantity: qty(s.quantity) });
      return {
        product: { id: product.id, name: product.name, code: product.code, unit: (await unitMap(tx)).get(product.unitId)?.abbreviation ?? '' },
        from: range.fromDay,
        to: range.toDay,
        previous,
        seesCost,
        before: { ...all(why.before), value: seesCost ? before.value : null },
        after: { ...all(why.after), value: seesCost ? after.value : null },
        diff: qty(why.diff),
        effects: all(why.effects),
        items: why.items.map((i) => ({ key: i.key, name: names.get(i.key) ?? i.key, before: sold(i.before), after: sold(i.after), diff: qty(i.diff), soldEffect: qty(i.soldEffect), perItemEffect: qty(i.perItemEffect) })),
        rest: { count: why.rest.count, diff: qty(why.rest.diff) },
        /** Satıştan düşüm önceki dönem başladıktan sonra açıldıysa o gün: önceki dönem eksik sayılmıştır. */
        deductSince: since && since > previous.from && since <= range.toDay ? since : null,
      };
    }, { snapshot: true, timeoutMs: 30_000 });
  }

  private async compute(tx: Tx, access: Access, productId: string, q: TimelineQueryDto) {
    const { product, branches, allWarehouses, warehouses, seesCost } = await this.scope(tx, access, productId, q);
    const granularity = q.granularity ?? 'week';
    const range = resolveRange(q.from, q.to, stockReportDay(branches), DEFAULT_DAYS[granularity], 731);
    const units = await unitMap(tx);

    let opening = 0;
    let sums: { day: string; type: MovementType; quantity: number; value: number }[] = [];
    if (warehouses.length) {
      const wh = Prisma.join(warehouses.map((w) => Prisma.sql`${w.id}::uuid`));
      const [open, rows] = await Promise.all([
        tx.$queryRaw<{ quantity: Prisma.Decimal | null }[]>(Prisma.sql`
          SELECT SUM(m."quantity") AS quantity FROM "stock_movements" m
          WHERE m."product_id" = ${product.id}::uuid AND m."warehouse_id" IN (${wh}) AND m."business_date" < ${range.from}`),
        tx.$queryRaw<{ day: string; type: MovementType; quantity: Prisma.Decimal; value: Prisma.Decimal }[]>(Prisma.sql`
          SELECT to_char(m."business_date", 'YYYY-MM-DD') AS day, m."type", SUM(m."quantity") AS quantity,
                 SUM(m."quantity" * COALESCE(m."unit_cost", 0)) AS value
          FROM "stock_movements" m
          WHERE m."product_id" = ${product.id}::uuid AND m."warehouse_id" IN (${wh})
            AND m."business_date" BETWEEN ${range.from} AND ${range.to}
          GROUP BY 1, m."type", (m."quantity" >= 0)`),
      ]);
      opening = Number(open[0]?.quantity ?? 0);
      sums = rows.filter((r) => MOVEMENT_TYPE_KEYS.includes(r.type)).map((r) => ({ day: r.day, type: r.type, quantity: Number(r.quantity), value: Number(r.value) }));
    }
    const t = buildTimeline({ from: range.fromDay, to: range.toDay, granularity, opening, sums, seesCost });
    if (!t) throw new BadRequestException(tmsg('Bu aralık {sayi} dönemden uzun; aralığı daraltın ya da haftalık / aylık görünümü seçin.', { sayi: MAX_PERIODS }));
    const unit = units.get(product.unitId)?.abbreviation ?? '';
    return {
      product: { id: product.id, name: product.name, code: product.code, unit },
      granularity,
      from: range.fromDay,
      to: range.toDay,
      branches: branches.map((b) => ({ id: b.id, name: b.name })),
      warehouses: allWarehouses.map((w) => ({ id: w.id, name: w.name, branchId: w.branchId, archived: !!w.archivedAt })),
      seesCost,
      ...t,
      closingValue: seesCost && product.lastCost !== null ? Math.round(t.closing * Number(product.lastCost)) : null,
    };
  }

  timeline(access: Access, productId: string, q: TimelineQueryDto) {
    requireAny(access, STOCK_READERS);
    return this.db.run(access, (tx) => this.compute(tx, access, productId, q));
  }

  async export(access: Access, productId: string, q: TimelineQueryDto, lang: Lang = 'tr'): Promise<ExportFile> {
    requireAny(access, STOCK_READERS);
    const r = await this.db.run(access, (tx) => this.compute(tx, access, productId, q));
    const columns: CsvColumn<TimelinePeriod>[] = [
      { header: t(lang, 'Dönem başı'), value: (p) => p.from },
      { header: t(lang, 'Dönem sonu'), value: (p) => p.to },
      ...IN_KEYS.map((k): CsvColumn<TimelinePeriod> => ({ header: `${t(lang, IN_LABELS[k])} (${r.product.unit})`, value: (p) => p.in[k] })),
      ...OUT_KEYS.map((k): CsvColumn<TimelinePeriod> => ({ header: `${t(lang, OUT_LABELS[k])} (${r.product.unit})`, value: (p) => p.out[k] })),
      { header: t(lang, 'Toplam giriş ({birim})', { birim: r.product.unit }), value: (p) => p.totalIn },
      { header: t(lang, 'Toplam çıkış ({birim})', { birim: r.product.unit }), value: (p) => p.totalOut },
      { header: t(lang, 'Tüketim ({birim})', { birim: r.product.unit }), value: (p) => p.consumption },
      { header: t(lang, 'Dönem sonu bakiye ({birim})', { birim: r.product.unit }), value: (p) => p.balance },
      ...(r.seesCost
        ? ([
            { header: t(lang, 'Alış tutarı (TL)'), value: (p) => tl(p.value?.purchase) },
            { header: t(lang, 'Tüketim maliyeti (TL)'), value: (p) => tl(p.value?.consumption) },
            { header: t(lang, 'Zayi maliyeti (TL)'), value: (p) => tl(p.value?.waste) },
          ] satisfies CsvColumn<TimelinePeriod>[])
        : []),
    ];
    const safeCode = r.product.code.replace(/[^\w-]+/g, '_');
    return exportFile(`stok-zaman-${safeCode}-${r.from}_${r.to}`, 'Zaman çizelgesi', q.format, columns, r.periods, { productId, from: r.from, to: r.to, granularity: r.granularity }, lang);
  }
}
