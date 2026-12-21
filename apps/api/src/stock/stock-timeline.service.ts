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
import { TimelineQueryDto } from './stock-timeline.dto';
import { tmsg } from '../i18n/msg';
import { t, type Lang } from '../i18n/dictionary';

const tl = (kurus: number | null | undefined) => (kurus === null || kurus === undefined ? '' : kurus / 100);

@Injectable()
export class StockTimelineService {
  constructor(private readonly db: PrismaService) {}

  private async compute(tx: Tx, access: Access, productId: string, q: TimelineQueryDto) {
    const product = await tx.stockProduct.findUnique({ where: { id: productId }, select: { id: true, name: true, code: true, unitId: true, businessId: true, lastCost: true } });
    if (!product) throw new NotFoundException('Ürün bulunamadı.');
    const branches = await visibleBranches(tx, access, STOCK_READERS, { businessId: product.businessId, branchId: q.branchId, includeArchived: true });
    if (!branches.length) throw new ForbiddenException('Bu işletme yetki alanınızda değil.');
    const allWarehouses = await warehousesOf(tx, branches, { includeArchived: true });
    if (q.warehouseId && !allWarehouses.some((w) => w.id === q.warehouseId)) throw new NotFoundException('Depo bulunamadı.');
    const warehouses = q.warehouseId ? allWarehouses.filter((w) => w.id === q.warehouseId) : allWarehouses;
    const granularity = q.granularity ?? 'week';
    const range = resolveRange(q.from, q.to, stockReportDay(branches), DEFAULT_DAYS[granularity], 731);
    const usedBranches = new Set(warehouses.map((w) => w.branchId));
    const seesCost = branches.filter((b) => usedBranches.has(b.id)).every((b) => access.coversBranch('STOCK_VIEW', b));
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
