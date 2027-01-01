/**
 * Stok 2 (50. aşama): onaylı envanter sayımı.
 *
 * Depo başına günde tek açık sayım kartı bulunur (aktif ürünler, isteğe bağlı
 * kategoriler). Ürün bazlı ek sayım eski kartı değiştirmez. Sayan kişi miktarları girer ("stokta yok" = 0), kaydeder ve
 * onaya gönderir. Gönderim anı sayımın anıdır: beklenen miktar o anki
 * bakiyedir; onaya kadar geçen satış ve girişler farka karışmaz. Sayım
 * onaylanana kadar stok değişmez. Onayda ("stokları eşitle") onaylanan
 * satırlar için fark kadar sayım düzeltmesi hareketi yazılır; onay
 * kaldırılırsa (gerekçeyle) düzeltmeler ters hareketle geri alınır.
 *
 * Kör sayım: stok görme yetkisi olmayan sayan kişi beklenen miktarı ve
 * farkı görmez. 37. aşamanın kör sayımı (kasa/ürün sayım oturumları) ayrı
 * bir türdür ve değişmedi.
 */
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { BARCODE_ORDER } from '../db/barcodes';
import { PrismaService, Tx } from '../db/prisma.service';
import { CsvColumn } from '../reports/csv';
import { convertQuantity, Dec, dec, num, roundQty, UnitMismatchError, ZERO } from './stock';
import { seesCost } from './cost-access';
import { countDiff } from './stock-calc';
import { countSuggestions } from './stock-count-suggest';
import { countLineWhy } from './stock-count-why';
import { actorName, coveredBranch, coveredWarehouse, dbDay, documentDay, iso, requireAny, resolveRange, stockReportDay, StockBranch, todayIn, unitMap, unitsFor, visibleBranches, workDay } from './stock-common';
import { loadGroups, withDescendants } from './stock-category-tree';
import { StockLedger } from './stock-ledger';
import { productListIds } from './stock-product-lists.service';
import { lockProducts } from './stock-locks';
import { ExportFile, exportFile } from './stock-products.service';
import { CountApproveDto, CountApproveLinesDto, CountCheckQueryDto, CountEntriesDto, CountQueryDto, CountRecountDto, CountSuggestQueryDto, CreateCountsDto, ReasonDto } from './stock2.dto';
import { tmsg } from '../i18n/msg';
import { t, type Lang } from '../i18n/dictionary';
import { escapeLike, foldTr } from '../db/tr-search';
import { labelText } from '../i18n/label-text';

/** Satır ikinci sayım ister mi: fark tutarı (mutlak, kuruş) eşiğe ulaşıyor ve henüz ikinci kez sayılmamış. */
export function needsRecount(diffAmount: number | null, threshold: number | null, recountedAt: Date | null): boolean {
  if (!threshold || diffAmount === null || recountedAt) return false;
  return Math.abs(diffAmount) >= threshold;
}

const COUNT_READERS = ['STOCK_VIEW', 'STOCK_COUNT', 'STOCK_ADJUST'] as const;
const STATUS_LABEL = { OPEN: 'Sayılıyor', SUBMITTED: 'Onay bekliyor', APPROVED: 'Onaylandı' } as const;
const tl = (kurus: number | null) => (kurus === null ? '' : kurus / 100);

const COUNT_INCLUDE = {
  warehouse: { select: { name: true } },
  lines: {
    include: { product: { select: { name: true, code: true, unitId: true, categoryId: true, archivedAt: true, category: { select: { name: true, sortOrder: true } }, barcodes: { select: { barcode: true }, orderBy: BARCODE_ORDER } } } },
  },
} satisfies Prisma.StockCountInclude;
type CountRow = Prisma.StockCountGetPayload<{ include: typeof COUNT_INCLUDE }>;

const matchesProduct = (q: string | undefined, p: { name: string; code: string }) => {
  const text = foldTr(q ?? '');
  return !text || foldTr(p.name).includes(text) || foldTr(p.code).includes(text);
};

@Injectable()
export class StockCountsService {
  constructor(
    private readonly db: PrismaService,
    private readonly ledger: StockLedger,
  ) {}

  /** Depodaki beklenen miktar: bugünkü bakiye − `at` anından sonraki hareketler. */
  private async expectedAt(tx: Tx, warehouseId: string, productIds: string[], at: Date): Promise<Map<string, Dec>> {
    if (!productIds.length) return new Map();
    const [levels, after] = await Promise.all([
      tx.stockLevel.findMany({ where: { warehouseId, productId: { in: productIds } }, select: { productId: true, quantity: true } }),
      tx.stockMovement.groupBy({ by: ['productId'], where: { warehouseId, productId: { in: productIds }, createdAt: { gt: at } }, _sum: { quantity: true } }),
    ]);
    const afterOf = new Map(after.map((a) => [a.productId, a._sum.quantity ?? ZERO]));
    const out = new Map<string, Dec>();
    for (const id of productIds) out.set(id, ZERO);
    for (const l of levels) out.set(l.productId, l.quantity.sub(afterOf.get(l.productId) ?? ZERO));
    for (const [id, q] of afterOf) if (!levels.some((l) => l.productId === id)) out.set(id, q.neg());
    return out;
  }

  private async load(tx: Tx, id: string) {
    const c = await tx.stockCount.findUnique({ where: { id }, include: COUNT_INCLUDE });
    if (!c) throw new NotFoundException('Sayım bulunamadı.');
    return c;
  }

  private async branchFor(tx: Tx, access: Access, c: { branchId: string }, perms: readonly (typeof COUNT_READERS)[number][]) {
    return coveredBranch(tx, access, c.branchId, perms);
  }

  // -------------------------------------------------------------------------
  // Açma
  // -------------------------------------------------------------------------

  /** Aynı deponun kartlarını, onay ve ters kayıtlarını tek sırada işle.
   * İlk istek sırasında kilitlenecek sayım satırı henüz yoktur. */
  private async lockForCount(tx: Tx, access: Access, id: string) {
    await tx.$queryRaw(Prisma.sql`SELECT w.id FROM stock_warehouses w
      JOIN stock_counts c ON c.warehouse_id = w.id AND c.account_id = w.account_id
      WHERE c.id = ${id}::uuid AND w.account_id = ${access.accountId}::uuid FOR NO KEY UPDATE OF w`);
  }

  private async measuredProducts(tx: Tx, id: string, approved = false) {
    const rows = await tx.stockCountLine.findMany({
      where: { countId: id, countedQuantity: { not: null }, ...(approved ? { approved: true } : {}) },
      select: { productId: true },
    });
    return rows.map(l => l.productId);
  }

  /** Gün değişebilir, stok ise aynı depoda sürer. Başka günlerde yalnızca
   * gerçekten ölçülen ortak ürünler birbirinin onayını bekler. */
  private async pendingCard(tx: Tx, c: { id: string; warehouseId: string; countDate: Date }, productIds: string[]) {
    return tx.stockCount.findFirst({
      where: {
        warehouseId: c.warehouseId, archivedAt: null, id: { not: c.id }, status: 'SUBMITTED',
        OR: [{ countDate: c.countDate }, { lines: { some: { productId: { in: productIds }, countedQuantity: { not: null } } } }],
      },
      orderBy: { snapshotAt: 'asc' }, select: { id: true },
    });
  }

  /** Sonraki sayım var ise eski kartı açıp stok düzeltmesini geri almaya izin verme.
   * Belge günü geriye dönük girilebilir. Sırayı gerçek ölçüm ve onay zamanı belirler. */
  private async blockingCard(tx: Tx, c: { id: string; warehouseId: string; countDate: Date; createdAt: Date; approvedAt: Date | null; status: string }) {
    if (c.status === 'OPEN') return this.pendingCard(tx, c, await this.measuredProducts(tx, c.id));
    const conflicts: Prisma.StockCountWhereInput[] = [{
      countDate: c.countDate,
      OR: [{ status: { not: 'APPROVED' } }, { createdAt: { gt: c.createdAt } }, { createdAt: c.createdAt, id: { gt: c.id } }],
    }];
    if (c.status === 'APPROVED') {
      const productId = { in: await this.measuredProducts(tx, c.id, true) };
      const since = { gte: c.approvedAt ?? c.createdAt };
      conflicts.push(
        { status: 'SUBMITTED', snapshotAt: since, lines: { some: { productId, countedQuantity: { not: null } } } },
        { status: 'APPROVED', approvedAt: since, lines: { some: { productId, approved: true, countedQuantity: { not: null } } } },
      );
    }
    return tx.stockCount.findFirst({
      where: { warehouseId: c.warehouseId, archivedAt: null, id: { not: c.id }, OR: conflicts },
      select: { id: true },
    });
  }

  /** Eski sürümden kalmış veya arşivde beklemiş ölçüm, yeni onayı (fark
   * sıfır olsa da) ya da sonradan yazılan sayıma ait hareketi ezemez. */
  private async requireCurrentSnapshot(tx: Tx, c: { id: string; warehouseId: string; snapshotAt: Date | null }, productIds: string[]) {
    const productId = { in: productIds };
    const stale = !c.snapshotAt || await tx.stockCount.findFirst({
      where: { warehouseId: c.warehouseId, id: { not: c.id }, archivedAt: null, status: 'APPROVED',
        approvedAt: { gte: c.snapshotAt }, lines: { some: { productId, approved: true, countedQuantity: { not: null } } } },
      select: { id: true },
    }) || await tx.stockMovement.findFirst({
      where: { warehouseId: c.warehouseId, productId, type: 'COUNT_CORRECTION', createdAt: { gte: c.snapshotAt } },
      select: { id: true },
    });
    if (stale) throw new ConflictException('Bu ölçümden sonra başka bir sayım işlendi. Miktarları yeniden sayın.');
  }

  create(access: Access, dto: CreateCountsDto) {
    requireAny(access, ['STOCK_COUNT']);
    if (dto.productListId && (dto.productIds || dto.categoryIds?.length)) throw new BadRequestException('Hazır liste, kategori ya da ürün seçimiyle birlikte kullanılamaz.');
    return this.db.run(access, async (tx) => {
      const name = await actorName(tx, access);
      const created: string[] = [];
      const skipped: { warehouseId: string; warehouseName: string; countId: string }[] = [];
      const preview: { warehouseId: string; warehouseName: string; branchName: string; lineCount: number }[] = [];
      const results: { warehouseId: string; warehouseName: string; countId: string; outcome: 'CREATED' | 'ADDED' | 'ALREADY' | 'EXISTS'; status: string; added: number }[] = [];
      if (!dto.dryRun) {
        await tx.$queryRaw(Prisma.sql`SELECT id FROM stock_warehouses WHERE account_id = ${access.accountId}::uuid
          AND id IN (${Prisma.join(dto.warehouseIds.map(id => Prisma.sql`${id}::uuid`))}) ORDER BY id FOR NO KEY UPDATE`);
      }
      for (const warehouseId of [...new Set(dto.warehouseIds)]) {
        const { warehouse, branch } = await coveredWarehouse(tx, access, warehouseId, ['STOCK_COUNT'], { active: true });
        const countDate = documentDay(dto.countDate, branch);
        const categoryIds = dto.categoryIds ?? [];
        if (categoryIds.length) {
          const cats = await tx.stockCategory.count({ where: { id: { in: categoryIds }, businessId: warehouse.businessId } });
          if (cats !== new Set(categoryIds).size) throw new BadRequestException('Kategori bu işletmeye ait değil.');
        }
        const groups = categoryIds.length ? withDescendants(await loadGroups(tx, [warehouse.businessId]), categoryIds) : [];
        const productIds = dto.productListId ? await productListIds(tx, dto.productListId, warehouse.businessId) : dto.productIds ? [...new Set(dto.productIds)] : null;
        const found = await tx.stockProduct.findMany({ where: { businessId: warehouse.businessId, archivedAt: null, ...(groups.length ? { categoryId: { in: groups } } : {}), ...(productIds ? { id: { in: productIds } } : {}) }, select: { id: true } });
        // Hazır listenin sırası: kart da bu sırayla açılır.
        const place = new Map(dto.productListId ? productIds!.map((id, i) => [id, i]) : []);
        const products = place.size ? found.sort((a, b) => place.get(a.id)! - place.get(b.id)!) : found;
        if (productIds && products.length !== productIds.length) throw new BadRequestException('Ürün bu işletmede yok ya da arşivde.');
        // Genel kart isteği eskisi gibi yinelenmez. Ürün isteği yalnızca açık kartı genişletir.
        const existing = await tx.stockCount.findFirst({
          where: { warehouseId, countDate, archivedAt: null, ...(productIds ? { status: 'OPEN' as const } : {}) },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { id: true, status: true },
        });
        if (existing) {
          skipped.push({ warehouseId, warehouseName: warehouse.name, countId: existing.id });
          const base = { warehouseId, warehouseName: warehouse.name, countId: existing.id, status: existing.status };
          if (!productIds) results.push({ ...base, outcome: 'EXISTS', added: 0 });
          else {
            const have = new Set((await tx.stockCountLine.findMany({ where: { countId: existing.id, productId: { in: products.map((p) => p.id) } }, select: { productId: true } })).map((l) => l.productId));
            const missing = products.filter((p) => !have.has(p.id));
            if (missing.length && !dto.dryRun) {
              // Listeyle açılmış karta sona eklenir; sırasız kartta kategori sırası sürer.
              const last = (await tx.stockCountLine.aggregate({ where: { countId: existing.id }, _max: { sortOrder: true } }))._max.sortOrder;
              await tx.stockCountLine.createMany({ data: missing.map((p, i) => ({ accountId: access.accountId, countId: existing.id, productId: p.id, sortOrder: last === null ? null : last + 1 + i })) });
              await audit(tx, access, { action: 'stock.count_lines_added', entityType: 'STOCK_COUNT', entityId: existing.id, meta: { branchId: branch.id, warehouse: warehouse.name, countDate: iso(countDate), productIds: missing.map((p) => p.id) } });
            }
            results.push({ ...base, outcome: missing.length ? 'ADDED' : 'ALREADY', added: missing.length });
          }
          continue;
        }
        preview.push({ warehouseId, warehouseName: warehouse.name, branchName: branch.name, lineCount: products.length });
        if (dto.dryRun) continue;
        if (!products.length) throw new BadRequestException(tmsg('{ad}: sayılacak ürün yok.', { ad: warehouse.name }));
        // PostgreSQL now() işlem başlangıcıdır. Kilitte beklemiş bir işlemde de sıralama korunur.
        const last = await tx.stockCount.findFirst({ where: { warehouseId, countDate }, orderBy: { createdAt: 'desc' }, select: { createdAt: true } });
        const createdAt = new Date(Math.max(Date.now(), (last?.createdAt.getTime() ?? 0) + 1));
        const count = await tx.stockCount.create({
          data: { accountId: access.accountId, businessId: warehouse.businessId, branchId: branch.id, warehouseId, countDate, createdAt, categoryIds, productListId: dto.productListId ?? null, note: dto.note?.trim() || null, createdById: access.userId, createdByName: name },
        });
        await tx.stockCountLine.createMany({ data: products.map((p) => ({ accountId: access.accountId, countId: count.id, productId: p.id, sortOrder: place.get(p.id) ?? null })) });
        created.push(count.id);
        results.push({ warehouseId, warehouseName: warehouse.name, countId: count.id, outcome: 'CREATED', status: count.status, added: products.length });
        await audit(tx, access, { action: 'stock.count_opened', entityType: 'STOCK_COUNT', entityId: count.id, meta: { branchId: branch.id, warehouse: warehouse.name, countDate: iso(countDate), lineCount: products.length, ...(dto.productListId ? { productListId: dto.productListId } : {}), ...(productIds ? { productIds } : {}) } });
      }
      return { dryRun: !!dto.dryRun, created, skipped, preview, results };
    });
  }

  // -------------------------------------------------------------------------
  // Liste ve ayrıntı
  // -------------------------------------------------------------------------

  private async listRows(tx: Tx, access: Access, q: CountQueryDto) {
    const branches = await visibleBranches(tx, access, COUNT_READERS, { businessId: q.businessId, branchId: q.branchId, includeArchived: true });
    const range = resolveRange(q.from, q.to, stockReportDay(branches), 30);
    const rows = await tx.stockCount.findMany({
      where: {
        branchId: { in: branches.map((b) => b.id) },
        countDate: { gte: range.from, lte: range.to },
        archivedAt: q.archived ? { not: null } : null,
        ...(q.warehouseId ? { warehouseId: q.warehouseId } : {}),
        ...(q.status ? { status: q.status } : {}),
      },
      include: { warehouse: { select: { name: true } }, _count: { select: { lines: true } } },
      orderBy: [{ countDate: 'desc' }, { createdAt: 'desc' }],
      take: 500,
    });
    const counted = rows.length
      ? await tx.stockCountLine.groupBy({ by: ['countId'], where: { countId: { in: rows.map((r) => r.id) }, countedQuantity: { not: null } }, _count: { _all: true } })
      : [];
    const countedOf = new Map(counted.map((c) => [c.countId, c._count._all]));
    const branchOf = new Map(branches.map((b) => [b.id, b]));
    const items = rows.map((r) => {
      const b = branchOf.get(r.branchId)!;
      const sees = access.coversBranch('STOCK_VIEW', b);
      return {
        id: r.id,
        countDate: iso(r.countDate),
        createdAt: r.createdAt,
        status: r.status,
        statusLabel: labelText(STATUS_LABEL[r.status]),
        branchId: r.branchId,
        branchName: b.name,
        warehouseId: r.warehouseId,
        warehouseName: r.warehouse.name,
        lineCount: r._count.lines,
        countedCount: countedOf.get(r.id) ?? 0,
        diffAmount: sees ? r.diffAmount : null,
        createdByName: r.createdByName,
        submittedByName: r.submittedByName,
        approvedByName: r.approvedByName,
        approvedAt: r.approvedAt,
        archived: !!r.archivedAt,
      };
    });
    // Görülmeyen şubenin onaylı farkı toplama 0 diye girmez: o zaman toplam da gizlidir.
    const hiddenTotal = (branches.length > 0 && !branches.some((b) => access.coversBranch('STOCK_VIEW', b))) || rows.some((r) => r.diffAmount !== null && !access.coversBranch('STOCK_VIEW', branchOf.get(r.branchId)!));
    return { items, range, hiddenTotal };
  }

  list(access: Access, q: CountQueryDto) {
    requireAny(access, COUNT_READERS);
    return this.db.run(access, async (tx) => {
      const { items, range, hiddenTotal } = await this.listRows(tx, access, q);
      return {
        from: range.fromDay,
        to: range.toDay,
        items,
        total: {
          count: items.length,
          open: items.filter((i) => i.status === 'OPEN').length,
          submitted: items.filter((i) => i.status === 'SUBMITTED').length,
          approved: items.filter((i) => i.status === 'APPROVED').length,
          diffAmount: hiddenTotal ? null : items.reduce((s, i) => s + (i.diffAmount ?? 0), 0),
        },
        canCreate: access.has('STOCK_COUNT'),
      };
    });
  }

  /** Hangi malzemeyi saymalı. Beklenen miktarı ve farkı söylediği için stok görme yetkisi ister (kör sayan görmez). */
  suggestions(access: Access, q: CountSuggestQueryDto) {
    requireAny(access, ['STOCK_VIEW']);
    return this.db.run(access, async (tx) => {
      const branches = await visibleBranches(tx, access, ['STOCK_VIEW'], { businessId: q.businessId, branchId: q.branchId });
      return countSuggestions(tx, branches.map((b) => ({ ...b, seesCost: seesCost(access, [b]) })), q.warehouseId);
    });
  }

  async export(access: Access, q: CountQueryDto, lang: Lang = 'tr'): Promise<ExportFile> {
    requireAny(access, COUNT_READERS);
    const { items, range } = await this.db.run(access, (tx) => this.listRows(tx, access, q));
    type Row = (typeof items)[number];
    const columns: CsvColumn<Row>[] = [
      { header: t(lang, 'Sayım tarihi'), value: (r) => r.countDate },
      { header: t(lang, 'Kart ID'), value: (r) => r.id },
      { header: t(lang, 'Şube'), value: (r) => r.branchName },
      { header: t(lang, 'Depo'), value: (r) => r.warehouseName },
      { header: t(lang, 'Durum'), value: (r) => t(lang, r.statusLabel) },
      { header: t(lang, 'Ürün sayısı'), value: (r) => r.lineCount },
      { header: t(lang, 'Sayılan'), value: (r) => r.countedCount },
      { header: t(lang, 'Fark tutarı (TL)'), value: (r) => tl(r.diffAmount) },
      { header: t(lang, 'Açan'), value: (r) => r.createdByName },
      { header: t(lang, 'Onaylayan'), value: (r) => r.approvedByName ?? '' },
    ];
    return exportFile(`envanter-sayimlari-${range.fromDay}_${range.toDay}`, 'Envanter sayımları', q.format, columns, items, { from: range.fromDay, to: range.toDay }, lang);
  }

  private async detailIn(tx: Tx, access: Access, id: string) {
    const c = await this.load(tx, id);
    const branch = await this.branchFor(tx, access, c, COUNT_READERS);
    // Beklenen miktar ve fark stok görme yetkisi ister (kör sayım). Birim maliyet ayrı: stok ekranlarının maliyet kuralı.
    const sees = access.coversBranch('STOCK_VIEW', branch);
    const showCost = seesCost(access, [branch]);
    const units = await unitMap(tx);
    // Açık sayımda beklenen miktar canlıdır (bugünkü bakiye); gönderilmiş sayımda gönderim anınınki.
    const live = sees && c.status === 'OPEN' ? await this.expectedAt(tx, c.warehouseId, c.lines.map((l) => l.productId), new Date()) : null;
    const costs = c.status === 'OPEN' && showCost ? await tx.stockProduct.findMany({ where: { id: { in: c.lines.map((l) => l.productId) } }, select: { id: true, lastCost: true } }) : [];
    const costOf = new Map(costs.map((p) => [p.id, p.lastCost]));
    const recountAmount = await this.recountThreshold(tx, c.businessId);
    const lines = c.lines
      .map((l) => {
        const expected = live ? (live.get(l.productId) ?? ZERO) : l.expectedQuantity;
        const unitCost = c.status === 'OPEN' ? (costOf.get(l.productId) ?? null) : l.unitCost;
        const d = l.countedQuantity !== null && expected !== null ? countDiff(l.countedQuantity, expected, unitCost) : null;
        return {
          id: l.id,
          productId: l.productId,
          productName: l.product.name,
          productCode: l.product.code,
          barcodes: l.product.barcodes.map((b) => b.barcode),
          categoryId: l.product.categoryId,
          categoryName: l.product.category.name,
          categoryOrder: l.product.category.sortOrder,
          /** Hazır listedeki sırası; boşsa kategori sırası. */
          sortOrder: l.sortOrder,
          unitId: l.product.unitId,
          unit: units.get(l.product.unitId)?.abbreviation ?? '',
          countedQuantity: num(l.countedQuantity),
          enteredQuantity: num(l.enteredQuantity),
          enteredUnit: l.enteredUnitId ? (units.get(l.enteredUnitId)?.abbreviation ?? null) : null,
          outOfStock: l.outOfStock,
          countedAt: l.countedAt,
          countedByName: l.countedByName,
          approved: l.approved,
          expectedQuantity: sees ? num(expected) : null,
          diff: sees && d ? Number(d.diff) : null,
          diffAmount: sees && d ? d.amount : null,
          errorRate: sees && d ? d.errorRate : null,
          unitCost: showCost ? num(unitCost) : null,
          correction: sees ? num(l.correction) : null,
          /** İkinci sayım: fark tutarı eşiği aşıyor ve henüz ikinci kez sayılmadı (onay bunu bekler). */
          needsRecount: sees && c.status === 'SUBMITTED' && needsRecount(d?.amount ?? null, recountAmount, l.recountedAt),
          firstCountedQuantity: num(l.firstCountedQuantity),
          firstCountedByName: l.firstCountedByName,
          recountedAt: l.recountedAt,
          recountedByName: l.recountedByName,
        };
      })
      .sort((a, b) => (a.sortOrder ?? Infinity) - (b.sortOrder ?? Infinity) || a.categoryOrder - b.categoryOrder || a.categoryName.localeCompare(b.categoryName, 'tr') || a.productName.localeCompare(b.productName, 'tr'));
    const counted = lines.filter((l) => l.countedQuantity !== null);
    const blocker = c.archivedAt ? null : await this.blockingCard(tx, c);
    return {
      id: c.id,
      countDate: iso(c.countDate),
      status: c.status,
      statusLabel: labelText(STATUS_LABEL[c.status]),
      businessId: c.businessId,
      branchId: c.branchId,
      branchName: branch.name,
      warehouseId: c.warehouseId,
      warehouseName: c.warehouse.name,
      note: c.note,
      /** Kart hazır listeden açıldıysa. Satırlar listenin sırasındadır. */
      productList: c.productListId ? await tx.stockProductList.findUnique({ where: { id: c.productListId }, select: { id: true, name: true } }) : null,
      blind: !sees,
      createdByName: c.createdByName,
      createdAt: c.createdAt,
      submittedAt: c.submittedAt,
      submittedByName: c.submittedByName,
      approvedAt: c.approvedAt,
      approvedByName: c.approvedByName,
      reopenedAt: c.reopenedAt,
      reopenedByName: c.reopenedByName,
      reopenReason: c.reopenReason,
      archived: !!c.archivedAt,
      lines,
      total: {
        lineCount: lines.length,
        countedCount: counted.length,
        approvedCount: lines.filter((l) => l.approved).length,
        diffAmount: sees ? (c.status === 'APPROVED' ? c.diffAmount : counted.reduce((s, l) => s + (l.diffAmount ?? 0), 0)) : null,
        plus: sees ? counted.filter((l) => (l.diff ?? 0) > 0).length : null,
        minus: sees ? counted.filter((l) => (l.diff ?? 0) < 0).length : null,
        recountPending: lines.filter((l) => l.needsRecount).length,
      },
      recountAmount: sees ? recountAmount : null,
      pendingCountId: c.status === 'OPEN' ? blocker?.id ?? null : null,
      can: {
        count: c.status === 'OPEN' && !c.archivedAt && access.coversBranch('STOCK_COUNT', branch),
        submit: !blocker && c.status === 'OPEN' && !c.archivedAt && access.coversBranch('STOCK_COUNT', branch),
        approve: c.status === 'SUBMITTED' && !c.archivedAt && access.coversBranch('STOCK_ADJUST', branch),
        recount: c.status === 'SUBMITTED' && !c.archivedAt && access.coversBranch('STOCK_COUNT', branch),
        reopen: !blocker && c.status !== 'OPEN' && !c.archivedAt && access.coversBranch('STOCK_ADJUST', branch),
        archive: c.status !== 'APPROVED' && (access.coversBranch('STOCK_ADJUST', branch) || (c.status === 'OPEN' && access.coversBranch('STOCK_COUNT', branch))),
      },
    };
  }

  detail(access: Access, id: string) {
    requireAny(access, COUNT_READERS);
    return this.db.run(access, (tx) => this.detailIn(tx, access, id));
  }

  /** Bir satırın farkı nereden geliyor: önceki sayımdan bu yana hareketler ve farkı açıklayabilecek kayıtlar. */
  why(access: Access, id: string, productId: string) {
    requireAny(access, ['STOCK_VIEW']);
    return this.db.run(access, (tx) => countLineWhy(tx, access, id, productId, async (warehouseId, at) => (await this.expectedAt(tx, warehouseId, [productId], at)).get(productId) ?? ZERO));
  }

  async exportOne(access: Access, id: string, format: 'csv' | 'xlsx' | undefined, lang: Lang = 'tr'): Promise<ExportFile> {
    requireAny(access, COUNT_READERS);
    const d = await this.db.run(access, (tx) => this.detailIn(tx, access, id));
    type Row = (typeof d.lines)[number];
    const columns: CsvColumn<Row>[] = [
      { header: t(lang, 'Kategori'), value: (r) => r.categoryName },
      { header: t(lang, 'Stok kodu'), value: (r) => r.productCode },
      { header: t(lang, 'Ürün'), value: (r) => r.productName },
      { header: t(lang, 'Birim'), value: (r) => r.unit },
      { header: t(lang, 'Sayılan'), value: (r) => r.countedQuantity ?? '' },
      ...(d.blind
        ? []
        : ([
            { header: t(lang, 'Beklenen'), value: (r) => r.expectedQuantity ?? '' },
            { header: t(lang, 'Fark'), value: (r) => r.diff ?? '' },
            { header: t(lang, 'Fark tutarı (TL)'), value: (r) => tl(r.diffAmount) },
          ] as CsvColumn<Row>[])),
      { header: t(lang, 'Sayan'), value: (r) => r.countedByName ?? '' },
    ];
    return exportFile(`sayim-${d.warehouseName}-${d.countDate}`.replace(/[^\w.-]+/g, '-'), 'Sayım', format, columns, d.lines, { countId: id }, lang);
  }

  // -------------------------------------------------------------------------
  // Sayma
  // -------------------------------------------------------------------------

  private async editable(tx: Tx, access: Access, id: string) {
    await this.lockForCount(tx, access, id);
    const c = await tx.stockCount.findUnique({ where: { id }, select: { id: true, branchId: true, businessId: true, warehouseId: true, countDate: true, createdAt: true, status: true, archivedAt: true } });
    if (!c) throw new NotFoundException('Sayım bulunamadı.');
    const branch = await coveredBranch(tx, access, c.branchId, ['STOCK_COUNT']);
    if (c.archivedAt) throw new BadRequestException('Arşivdeki sayım değiştirilemez.');
    if (c.status !== 'OPEN') throw new ConflictException('Sayım onaya gönderilmiş; değiştirmek için onayı kaldırın.');
    return { c, branch };
  }

  /** Sayılan miktarları kaydeder (art arda okutmada "ekle"). Listede olmayan ürün eklenir. */
  enter(access: Access, id: string, dto: CountEntriesDto) {
    requireAny(access, ['STOCK_COUNT']);
    return this.db.run(access, async (tx) => {
      const { c } = await this.editable(tx, access, id);
      const units = await unitMap(tx);
      const name = await actorName(tx, access);
      const ids = [...new Set(dto.entries.map((e) => e.productId))];
      const cards = await tx.stockProduct.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, businessId: true, unitId: true, archivedAt: true } });
      const cardOf = new Map(cards.map((p) => [p.id, p]));
      const existing = await tx.stockCountLine.findMany({ where: { countId: id, productId: { in: ids } } });
      const lineOf = new Map(existing.map((l) => [l.productId, l]));
      for (const e of dto.entries) {
        const p = cardOf.get(e.productId);
        if (!p || p.businessId !== c.businessId) throw new BadRequestException('Ürün bulunamadı.');
        let line = lineOf.get(p.id);
        if (!line) {
          if (p.archivedAt) throw new BadRequestException(tmsg('{ad} arşivde.', { ad: p.name }));
          line = await tx.stockCountLine.create({ data: { accountId: access.accountId, countId: id, productId: p.id } });
          lineOf.set(p.id, line);
        }
        let counted: Dec | null = null;
        let entered: Dec | null = null;
        let enteredUnitId: string | null = null;
        if (e.outOfStock) {
          counted = ZERO;
        } else if (e.quantity !== null && e.quantity !== undefined) {
          const unitId = e.unitId ?? p.unitId;
          const { from, to } = unitsFor(units, unitId, p.unitId, p.name);
          let base: Dec;
          try {
            base = convertQuantity(e.quantity, from, to);
          } catch (err) {
            if (err instanceof UnitMismatchError) throw new BadRequestException(tmsg('{ad}: birim çevrilemedi.', { ad: p.name }));
            throw err;
          }
          counted = e.add && line.countedQuantity !== null ? roundQty(line.countedQuantity.add(base)) : base;
          entered = dec(e.quantity);
          enteredUnitId = unitId;
        }
        const updated = await tx.stockCountLine.update({
          where: { id: line.id },
          data: {
            countedQuantity: counted,
            enteredQuantity: entered,
            enteredUnitId,
            outOfStock: !!e.outOfStock,
            countedAt: counted === null ? null : new Date(),
            countedByName: counted === null ? null : name,
            // Açık sayımda yeniden sayma, önceki ikinci sayım izini geçersiz kılar.
            approved: false,
            firstCountedQuantity: null,
            firstCountedByName: null,
            recountedAt: null,
            recountedByName: null,
          },
        });
        lineOf.set(p.id, updated);
      }
      return { saved: dto.entries.length, lines: [...lineOf.values()].map((l) => ({ productId: l.productId, countedQuantity: num(l.countedQuantity), outOfStock: l.outOfStock })) };
    });
  }

  /** Hızlı sayım: barkod ya da stok koduyla ürünü bulur. */
  scan(access: Access, id: string, code: string) {
    requireAny(access, ['STOCK_COUNT']);
    return this.db.run(access, async (tx) => {
      const c = await tx.stockCount.findUnique({ where: { id }, select: { branchId: true, businessId: true } });
      if (!c) throw new NotFoundException('Sayım bulunamadı.');
      await coveredBranch(tx, access, c.branchId, ['STOCK_COUNT']);
      const text = code.trim();
      if (!text) throw new BadRequestException('Barkod ya da stok kodu yazın.');
      const p = await tx.stockProduct.findFirst({
        where: { businessId: c.businessId, archivedAt: null, OR: [{ barcodes: { some: { barcode: text } } }, { code: { equals: escapeLike(text), mode: 'insensitive' } }] },
        select: { id: true, name: true, code: true, unitId: true },
      });
      if (!p) throw new NotFoundException('Bu barkodla ürün bulunamadı.');
      const units = await unitMap(tx);
      const line = await tx.stockCountLine.findFirst({ where: { countId: id, productId: p.id }, select: { countedQuantity: true } });
      return { productId: p.id, name: p.name, code: p.code, unitId: p.unitId, unit: units.get(p.unitId)?.abbreviation ?? '', countedQuantity: line ? num(line.countedQuantity) : null, onList: !!line };
    });
  }

  /** Onaya gönder: beklenen miktar ve maliyet bu ana göre dondurulur. */
  submit(access: Access, id: string) {
    requireAny(access, ['STOCK_COUNT']);
    return this.db.run(access, async (tx) => {
      const { c, branch } = await this.editable(tx, access, id);
      const lines = await tx.stockCountLine.findMany({ where: { countId: id }, select: { id: true, productId: true, countedQuantity: true } });
      const measured = lines.filter(l => l.countedQuantity !== null).map(l => l.productId);
      if (!measured.length) throw new BadRequestException('Henüz hiçbir ürün sayılmadı.');
      if (await this.pendingCard(tx, c, measured)) throw new ConflictException('Önce bu depoda bekleyen sayımı onaylayın veya arşivleyin.');
      // Bakiye ve hareketler aynı andan okunsun: ürünlere o sırada başka hareket yazılmaz.
      await lockProducts(tx, lines.map((l) => l.productId));
      const now = new Date();
      const expected = await this.expectedAt(tx, c.warehouseId, lines.map((l) => l.productId), now);
      const costs = await tx.stockProduct.findMany({ where: { id: { in: lines.map((l) => l.productId) } }, select: { id: true, lastCost: true } });
      const costOf = new Map(costs.map((p) => [p.id, p.lastCost]));
      for (const l of lines) await tx.stockCountLine.update({ where: { id: l.id }, data: { expectedQuantity: expected.get(l.productId) ?? ZERO, unitCost: costOf.get(l.productId) ?? null } });
      const name = await actorName(tx, access);
      await tx.stockCount.update({ where: { id }, data: { status: 'SUBMITTED', snapshotAt: now, submittedAt: now, submittedByName: name } });
      await audit(tx, access, { action: 'stock.count_submitted', entityType: 'STOCK_COUNT', entityId: id, meta: { branchId: branch.id, counted: lines.filter((l) => l.countedQuantity !== null).length, lineCount: lines.length } });
      return this.detailIn(tx, access, id);
    });
  }

  /** İkinci sayım eşiği (kuruş; stok ayarı). Boş: kapalı. */
  private async recountThreshold(tx: Tx, businessId: string): Promise<number | null> {
    const s = await tx.stockSettings.findUnique({ where: { businessId }, select: { recountAmount: true } });
    return s?.recountAmount ?? null;
  }

  /**
   * İkinci sayım (onay bekleyen sayımda): satırın sayılan miktarı yenisiyle
   * değişir, ilk sayım ve sayan saklanır. Satır onayı kalkar (yönetici yeni
   * farkı görüp yeniden onaylar).
   */
  recount(access: Access, id: string, dto: CountRecountDto) {
    requireAny(access, ['STOCK_COUNT']);
    return this.db.run(access, async (tx) => {
      await this.lockForCount(tx, access, id);
      const c = await tx.stockCount.findUnique({ where: { id }, select: { id: true, branchId: true, businessId: true, status: true, archivedAt: true } });
      if (!c) throw new NotFoundException('Sayım bulunamadı.');
      const branch = await coveredBranch(tx, access, c.branchId, ['STOCK_COUNT']);
      if (c.archivedAt) throw new BadRequestException('Arşivdeki sayım değiştirilemez.');
      if (c.status !== 'SUBMITTED') throw new ConflictException('İkinci sayım yalnız onay bekleyen sayımda yapılır.');
      const line = await tx.stockCountLine.findFirst({ where: { countId: id, productId: dto.productId }, include: { product: { select: { name: true, unitId: true } } } });
      if (!line || line.countedQuantity === null) throw new BadRequestException('Bu ürün sayımda sayılmamış.');
      const units = await unitMap(tx);
      const unitId = dto.unitId ?? line.product.unitId;
      const { from, to } = unitsFor(units, unitId, line.product.unitId, line.product.name);
      let base: Dec;
      try {
        base = convertQuantity(dto.quantity, from, to);
      } catch (err) {
        if (err instanceof UnitMismatchError) throw new BadRequestException(tmsg('{ad}: birim çevrilemedi.', { ad: line.product.name }));
        throw err;
      }
      const name = await actorName(tx, access);
      const first = line.firstCountedQuantity ?? line.countedQuantity;
      await tx.stockCountLine.update({
        where: { id: line.id },
        data: {
          firstCountedQuantity: first,
          firstCountedByName: line.firstCountedByName ?? line.countedByName,
          countedQuantity: base,
          enteredQuantity: dec(dto.quantity),
          enteredUnitId: unitId,
          outOfStock: base.isZero() && line.outOfStock,
          countedAt: new Date(),
          countedByName: name,
          recountedAt: new Date(),
          recountedByName: name,
          approved: false,
        },
      });
      await audit(tx, access, { action: 'stock.count_recounted', entityType: 'STOCK_COUNT', entityId: id, meta: { branchId: branch.id, product: line.product.name, first: Number(first), second: Number(base) } });
      return this.detailIn(tx, access, id);
    });
  }

  private async approvable(tx: Tx, access: Access, id: string) {
    await this.lockForCount(tx, access, id);
    const c = await tx.stockCount.findUnique({ where: { id } });
    if (!c) throw new NotFoundException('Sayım bulunamadı.');
    const branch = await coveredBranch(tx, access, c.branchId, ['STOCK_ADJUST']);
    if (c.archivedAt) throw new BadRequestException('Arşivdeki sayım değiştirilemez.');
    return { c, branch };
  }

  /** Satır onayı (yalnızca onay bekleyen sayımda). */
  approveLines(access: Access, id: string, dto: CountApproveLinesDto) {
    requireAny(access, ['STOCK_ADJUST']);
    return this.db.run(access, async (tx) => {
      const { c } = await this.approvable(tx, access, id);
      if (c.status !== 'SUBMITTED') throw new ConflictException('Satırlar yalnızca onay bekleyen sayımda onaylanır.');
      await tx.stockCountLine.updateMany({ where: { countId: id, ...(dto.productIds.length ? { productId: { in: dto.productIds } } : {}), countedQuantity: { not: null } }, data: { approved: dto.approved } });
      return this.detailIn(tx, access, id);
    });
  }

  /**
   * Stokları eşitle: onaylanan sayılmış satırlar için fark kadar sayım
   * düzeltmesi yazılır. Beklenen miktar gönderim anına göredir.
   */
  approve(access: Access, id: string, dto: CountApproveDto) {
    requireAny(access, ['STOCK_ADJUST']);
    return this.db.run(access, async (tx) => {
      const { c, branch } = await this.approvable(tx, access, id);
      if (c.status !== 'SUBMITTED') throw new ConflictException(c.status === 'APPROVED' ? 'Sayım zaten onaylanmış.' : 'Önce sayımı onaya gönderin.');
      if (dto.approveAll) await tx.stockCountLine.updateMany({ where: { countId: id, countedQuantity: { not: null } }, data: { approved: true } });
      const lines = await tx.stockCountLine.findMany({ where: { countId: id, approved: true, countedQuantity: { not: null } } });
      if (!lines.length) throw new BadRequestException('Onaylanmış satır yok; satırları onaylayın ya da tümünü onaylayarak eşitleyin.');
      await lockProducts(tx, lines.map((l) => l.productId));
      await this.requireCurrentSnapshot(tx, c, lines.map(l => l.productId));
      const expected = await this.expectedAt(tx, c.warehouseId, lines.map((l) => l.productId), c.snapshotAt!);
      // İkinci sayım zorunluluğu: fark tutarı eşiği aşan satır ikinci kez sayılmadan eşitlenmez.
      const recountAmount = await this.recountThreshold(tx, c.businessId);
      const pending = lines.filter((l) => needsRecount(countDiff(l.countedQuantity!, expected.get(l.productId) ?? ZERO, l.unitCost).amount, recountAmount, l.recountedAt));
      if (pending.length) {
        const names = await tx.stockProduct.findMany({ where: { id: { in: pending.map((l) => l.productId) } }, select: { id: true, name: true } });
        throw new ConflictException({
          statusCode: 409,
          code: 'RECOUNT_REQUIRED',
          message: tmsg('{sayi} satırın sayım farkı {miktar} TL eşiğini aşıyor; eşitlemeden önce bu ürünler ikinci kez sayılmalı: {liste}.', { sayi: pending.length, miktar: (recountAmount! / 100).toLocaleString('tr-TR'), liste: names.map((n) => n.name).sort((a, b) => a.localeCompare(b, 'tr')).join(', ') }),
          productIds: pending.map((l) => l.productId),
        });
      }
      const name = await actorName(tx, access);
      const inputs = [];
      let amount = 0;
      for (const l of lines) {
        const exp = expected.get(l.productId) ?? ZERO;
        const d = countDiff(l.countedQuantity!, exp, l.unitCost);
        amount += d.amount ?? 0;
        await tx.stockCountLine.update({ where: { id: l.id }, data: { expectedQuantity: exp, correction: d.diff } });
        if (!d.diff.isZero())
          inputs.push({
            warehouseId: c.warehouseId,
            productId: l.productId,
            type: 'COUNT_CORRECTION' as const,
            quantity: d.diff,
            unitCost: l.unitCost ?? undefined,
            businessDate: c.countDate,
            sourceType: 'STOCK_COUNT',
            sourceId: c.id,
            note: `Sayım ${iso(c.countDate)}`,
          });
      }
      await this.ledger.post(tx, { accountId: access.accountId, userId: access.userId, name }, inputs, { allowNegative: true });
      await tx.stockCount.update({ where: { id }, data: { status: 'APPROVED', approvedAt: new Date(), approvedById: access.userId, approvedByName: name, diffAmount: amount } });
      await audit(tx, access, { action: 'stock.count_approved', entityType: 'STOCK_COUNT', entityId: id, meta: { branchId: branch.id, countDate: iso(c.countDate), lines: lines.length, corrections: inputs.length, diffAmount: amount } });
      return this.detailIn(tx, access, id);
    });
  }

  /** Onayı kaldır: düzeltmeler ters hareketle geri alınır, sayım yeniden açılır. */
  reopen(access: Access, id: string, dto: ReasonDto) {
    requireAny(access, ['STOCK_ADJUST']);
    return this.db.run(access, async (tx) => {
      const { c, branch } = await this.approvable(tx, access, id);
      if (c.status === 'OPEN') throw new ConflictException('Sayım zaten açık.');
      if (await this.blockingCard(tx, c)) throw new ConflictException('Bu depoda daha yeni bir sayım var. Önce o kartı inceleyin.');
      const name = await actorName(tx, access);
      let reversed = 0;
      if (c.status === 'APPROVED') {
        const posted = await tx.stockMovement.groupBy({ by: ['productId'], where: { sourceType: 'STOCK_COUNT', sourceId: id }, _sum: { quantity: true } });
        const inputs = posted
          .filter((p) => !(p._sum.quantity ?? ZERO).isZero())
          .map((p) => ({ warehouseId: c.warehouseId, productId: p.productId, type: 'COUNT_CORRECTION' as const, quantity: (p._sum.quantity ?? ZERO).neg(), businessDate: c.countDate, sourceType: 'STOCK_COUNT', sourceId: id, note: `Sayım onayı kaldırıldı: ${dto.reason.trim()}` }));
        await this.ledger.post(tx, { accountId: access.accountId, userId: access.userId, name }, inputs, { allowNegative: true });
        reversed = inputs.length;
      }
      // Yeni gönderimde satır onayları ve zorunlu ikinci ölçüm yeniden alınır.
      await tx.stockCountLine.updateMany({
        where: { countId: id },
        data: { approved: false, correction: null, expectedQuantity: null, unitCost: null,
          firstCountedQuantity: null, firstCountedByName: null, recountedAt: null, recountedByName: null },
      });
      await tx.stockCount.update({
        where: { id },
        data: { status: 'OPEN', snapshotAt: null, submittedAt: null, submittedByName: null, diffAmount: null, approvedAt: null, approvedById: null, approvedByName: null, reopenedAt: new Date(), reopenedByName: name, reopenReason: dto.reason.trim() },
      });
      await audit(tx, access, { action: 'stock.count_reopened', entityType: 'STOCK_COUNT', entityId: id, meta: { branchId: branch.id, from: c.status, reversed, reason: dto.reason.trim() } });
      return this.detailIn(tx, access, id);
    });
  }

  setArchived(access: Access, id: string, archived: boolean) {
    requireAny(access, ['STOCK_COUNT', 'STOCK_ADJUST']);
    return this.db.run(access, async (tx) => {
      await this.lockForCount(tx, access, id);
      const c = await tx.stockCount.findUnique({ where: { id } });
      if (!c) throw new NotFoundException('Sayım bulunamadı.');
      const branch = await coveredBranch(tx, access, c.branchId, ['STOCK_COUNT', 'STOCK_ADJUST']);
      if (!access.coversBranch('STOCK_ADJUST', branch) && !(c.status === 'OPEN' && access.coversBranch('STOCK_COUNT', branch))) throw new ForbiddenException('Onaya gönderilmiş sayımı yalnızca stok düzeltme yetkisi olanlar arşivler.');
      if (c.status === 'APPROVED') throw new ConflictException('Onaylanmış sayım arşivlenemez; önce onayı kaldırın.');
      if (!!c.archivedAt === archived) return this.detailIn(tx, access, id);
      if (!archived) {
        if (c.status === 'SUBMITTED') {
          const products = await this.measuredProducts(tx, id);
          if (await this.pendingCard(tx, c, products)) throw new ConflictException('Önce bu depoda bekleyen sayımı onaylayın veya arşivleyin.');
          await this.requireCurrentSnapshot(tx, c, products);
        }
        const clash = await tx.stockCount.findFirst({
          where: {
            warehouseId: c.warehouseId, countDate: c.countDate, archivedAt: null,
            // Eski bir ölçüm, arşivdeyken onaylanmış düzeltmeler üzerine uygulanamaz.
            OR: [{ status: { not: 'APPROVED' } }, { createdAt: { gt: c.createdAt } },
              ...(c.status === 'SUBMITTED' ? [{ approvedAt: { gte: c.snapshotAt ?? c.createdAt } }] : [])],
          }, select: { id: true },
        });
        if (clash) throw new ConflictException('Bu depoda aynı gün için devam eden veya daha yeni bir sayım var.');
      }
      await tx.stockCount.update({ where: { id }, data: { archivedAt: archived ? new Date() : null } });
      await audit(tx, access, { action: 'stock.count_archived', entityType: 'STOCK_COUNT', entityId: id, meta: { branchId: branch.id, countDate: iso(c.countDate), archived } });
      return this.detailIn(tx, access, id);
    });
  }

  // -------------------------------------------------------------------------
  // Sayım kontrolü
  // -------------------------------------------------------------------------

  /** Kartlar açılma sırasında gelir. Depoda her ürünün son dolu ölçümü
   * kullanılır. Yeni kartta henüz sayılmamış bir satır eskisini silmez. */
  private dailyRows(cards: CountRow[]) {
    const depots = new Map<string, { card: CountRow; lines: Map<string, CountRow['lines'][number]> }>();
    for (const card of cards) {
      const lines = depots.get(card.warehouseId)?.lines ?? new Map<string, CountRow['lines'][number]>();
      for (const line of card.lines) {
        if (line.countedQuantity !== null || !lines.has(line.productId)) lines.set(line.productId, line);
      }
      depots.set(card.warehouseId, { card, lines });
    }
    return [...depots.values()];
  }

  private async checkRows(tx: Tx, access: Access, q: CountCheckQueryDto, branch: StockBranch) {
    const date = dbDay(q.date);
    const orderBy: Prisma.StockCountOrderByWithRelationInput[] = [{ createdAt: 'asc' }, { id: 'asc' }];
    const cards = await tx.stockCount.findMany({ where: { branchId: branch.id, warehouseId: q.warehouseId, countDate: date, archivedAt: null }, include: COUNT_INCLUDE, orderBy });
    const daily = this.dailyRows(cards);
    const counts = daily.map(d => d.card);
    const units = await unitMap(tx);
    const warehouses = counts.map((c) => ({ id: c.warehouseId, name: c.warehouse.name, countId: c.id, status: c.status }));
    const productIds = [...new Set(daily.flatMap(d => [...d.lines.keys()]))];
    // Önceki onaylı sayım gününde de ek kartlar olabilir.
    const previous = new Map<string, (typeof daily)[number]>();
    for (const c of counts) {
      const where = { warehouseId: c.warehouseId, status: 'APPROVED' as const, archivedAt: null };
      const prev = await tx.stockCount.findFirst({ where: { ...where, countDate: { lt: date } }, orderBy: { countDate: 'desc' }, select: { countDate: true } });
      if (prev) {
        // Kısmi onayda reddedilmiş ölçüm önceki onaylı miktarı değiştirmez.
        const day = await tx.stockCount.findMany({
          where: { ...where, countDate: prev.countDate }, orderBy,
          include: { ...COUNT_INCLUDE, lines: { ...COUNT_INCLUDE.lines, where: { approved: true } } },
        });
        const [row] = this.dailyRows(day);
        if (row) previous.set(c.warehouseId, row);
      }
    }
    const consumed = new Map<string, Dec>();
    for (const c of counts) {
      const prev = previous.get(c.warehouseId);
      if (!prev) continue;
      const rows = await tx.stockMovement.groupBy({
        by: ['productId'],
        where: { warehouseId: c.warehouseId, type: { in: ['SALE', 'SALE_REVERSAL', 'WASTE', 'WASTE_REVERSAL'] }, businessDate: { gt: prev.card.countDate, lte: date } },
        _sum: { quantity: true },
      });
      for (const r of rows) consumed.set(`${c.warehouseId}|${r.productId}`, (r._sum.quantity ?? ZERO).neg());
    }
    const products = await tx.stockProduct.findMany({ where: { id: { in: productIds } }, select: { id: true, name: true, code: true, unitId: true, lastCost: true, category: { select: { name: true, sortOrder: true } } } });
    const sees = access.coversBranch('STOCK_VIEW', branch);
    const live = new Map<string, Map<string, Dec>>();
    if (sees) for (const c of counts.filter((x) => x.status === 'OPEN')) live.set(c.id, await this.expectedAt(tx, c.warehouseId, c.lines.map((l) => l.productId), new Date()));
    return {
      date: q.date,
      warehouses,
      blind: !sees,
      items: products
        .filter((p) => matchesProduct(q.q, p))
        .map((p) => {
          let counted = ZERO;
          let expected = ZERO;
          let any = false;
          const cells = daily.map(({ card: c, lines }) => {
            const l = lines.get(p.id);
            const exp = l ? (live.get(l.countId)?.get(p.id) ?? l.expectedQuantity) : null;
            if (l?.countedQuantity !== null && l?.countedQuantity !== undefined) {
              any = true;
              counted = counted.add(l.countedQuantity);
              expected = expected.add(exp ?? ZERO);
            }
            const prev = previous.get(c.warehouseId)?.lines.get(p.id);
            return {
              warehouseId: c.warehouseId,
              counted: l ? num(l.countedQuantity) : null,
              expected: sees && l ? num(exp) : null,
              diff: sees && l && l.countedQuantity !== null && exp !== null ? Number(roundQty(l.countedQuantity.sub(exp))) : null,
              previousCounted: prev ? num(prev.countedQuantity) : null,
              consumed: num(consumed.get(`${c.warehouseId}|${p.id}`) ?? null),
            };
          });
          const d = any ? countDiff(counted, expected, p.lastCost) : null;
          return {
            productId: p.id,
            productName: p.name,
            productCode: p.code,
            categoryName: p.category.name,
            categoryOrder: p.category.sortOrder,
            unit: units.get(p.unitId)?.abbreviation ?? '',
            cells,
            counted: any ? Number(counted) : null,
            expected: sees && any ? Number(expected) : null,
            diff: sees && d ? Number(d.diff) : null,
            diffAmount: sees && d ? d.amount : null,
            errorRate: sees && d ? d.errorRate : null,
          };
        })
        .sort((a, b) => a.categoryOrder - b.categoryOrder || a.productName.localeCompare(b.productName, 'tr')),
    };
  }

  /** Şube ve gün için bütün depoların sayımı yan yana, önceki sayım ve aradaki tüketimle. */
  check(access: Access, q: CountCheckQueryDto) {
    requireAny(access, COUNT_READERS);
    return this.db.run(access, async (tx) => {
      const branch = await coveredBranch(tx, access, q.branchId, COUNT_READERS);
      const r = await this.checkRows(tx, access, q, branch);
      const sees = !r.blind;
      // Tekrarlayan farklar: son 5 onaylı sayımın en az 3'ünde eksik çıkan ürünler.
      let recurring: { productId: string; productName: string; times: number; total: number; amount: number }[] = [];
      if (sees) {
        const approved = { branchId: branch.id, warehouseId: q.warehouseId, status: 'APPROVED' as const, archivedAt: null };
        // Aynı depoda bir günde birkaç kart varsa eksik sayısı yalnız bir artar.
        const recent = await tx.stockCount.groupBy({
          by: ['warehouseId', 'countDate'], where: { ...approved, countDate: { lte: dbDay(q.date) } },
          orderBy: [{ countDate: 'desc' }, { warehouseId: 'asc' }], take: 5,
        });
        if (recent.length >= 3) {
          const lines = await tx.stockCountLine.findMany({
            where: { count: { ...approved, OR: recent.map(({ warehouseId, countDate }) => ({ warehouseId, countDate })) }, correction: { not: null } },
            select: { productId: true, correction: true, unitCost: true, product: { select: { name: true, code: true } }, count: { select: { warehouseId: true, countDate: true } } },
          });
          const net = new Map<string, { productId: string; productName: string; qty: Dec; amount: number }>();
          for (const l of lines) {
            if (!matchesProduct(q.q, l.product)) continue;
            const key = `${l.count.warehouseId}|${iso(l.count.countDate)}|${l.productId}`;
            const day = net.get(key) ?? { productId: l.productId, productName: l.product.name, qty: ZERO, amount: 0 };
            day.qty = day.qty.add(l.correction!);
            day.amount += l.unitCost ? Math.round(Number(l.correction!.mul(l.unitCost))) : 0;
            net.set(key, day);
          }
          const agg = new Map<string, { productId: string; productName: string; times: number; total: number; amount: number }>();
          for (const d of net.values()) {
            if (!d.qty.isNegative() || d.qty.isZero()) continue;
            const a = agg.get(d.productId) ?? { productId: d.productId, productName: d.productName, times: 0, total: 0, amount: 0 };
            a.times++;
            a.total += Number(d.qty);
            a.amount += d.amount;
            agg.set(d.productId, a);
          }
          recurring = [...agg.values()].filter((a) => a.times >= 3).sort((a, b) => a.amount - b.amount);
        }
      }
      return {
        ...r,
        branchId: branch.id,
        branchName: branch.name,
        today: workDay(branch),
        recurring,
        total: {
          diffAmount: sees ? r.items.reduce((s, i) => s + (i.diffAmount ?? 0), 0) : null,
          // Alış fiyatı bilinmediği için tutara girmeyen farklı ürünler.
          unpriced: sees ? r.items.filter((i) => i.diff && i.diffAmount === null).length : null,
          products: r.items.length, counted: r.items.filter((i) => i.counted !== null).length,
        },
      };
    });
  }

  async exportCheck(access: Access, q: CountCheckQueryDto, lang: Lang = 'tr'): Promise<ExportFile> {
    requireAny(access, COUNT_READERS);
    const r = await this.db.run(access, async (tx) => this.checkRows(tx, access, q, await coveredBranch(tx, access, q.branchId, COUNT_READERS)));
    type Row = (typeof r.items)[number];
    const columns: CsvColumn<Row>[] = [
      { header: t(lang, 'Kategori'), value: (x) => x.categoryName },
      { header: t(lang, 'Stok kodu'), value: (x) => x.productCode },
      { header: t(lang, 'Ürün'), value: (x) => x.productName },
      { header: t(lang, 'Birim'), value: (x) => x.unit },
      ...r.warehouses.map((w, i) => ({ header: t(lang, '{depo} sayılan', { depo: w.name }), value: (x: Row) => x.cells[i].counted ?? '' })),
      { header: t(lang, 'Toplam sayılan'), value: (x) => x.counted ?? '' },
      ...(r.blind
        ? []
        : ([
            { header: t(lang, 'Beklenen'), value: (x) => x.expected ?? '' },
            { header: t(lang, 'Fark'), value: (x) => x.diff ?? '' },
            { header: t(lang, 'Fark tutarı (TL)'), value: (x) => tl(x.diffAmount) },
            { header: t(lang, 'Hata oranı (%)'), value: (x) => x.errorRate ?? '' },
          ] as CsvColumn<Row>[])),
    ];
    return exportFile(`sayim-kontrol-${q.date}`, 'Sayım kontrol', q.format, columns, r.items, { branchId: q.branchId, date: q.date, warehouseId: q.warehouseId, q: q.q }, lang);
  }
}
