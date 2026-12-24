/**
 * Hazır ürün listesi ("Haftalık bar"): sayım, sipariş ve transferi sırasıyla
 * doldurur. Liste işletmenindir. Arşivlenen ürün listeden gelmez ama yeri
 * silinmez: arşivden geri alınınca listeye döner.
 */
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { tmsg } from '../i18n/msg';
import { nameKey, num, ZERO } from './stock';
import { actorName, assertSeesBusiness, coveredBusiness, coveredWarehouse, requireAny, STOCK_LOOKUP_READERS, unitMap, unitsFor } from './stock-common';
import { CreateProductListDto, PRODUCT_LIST_MAX, ProductListLineDto, ProductListsQueryDto, SaveProductListDto } from './stock-product-lists.dto';

const MAX_LISTS = 100;
const clean = (v: string) => v.trim().replace(/\s+/g, ' ');

const LIST_INCLUDE = {
  lines: {
    orderBy: { sortOrder: 'asc' },
    include: { product: { select: { name: true, code: true, unitId: true, displayUnitId: true, requestable: true, trackLots: true, archivedAt: true, category: { select: { id: true, name: true } } } } },
  },
} satisfies Prisma.StockProductListInclude;
type ListRow = Prisma.StockProductListGetPayload<{ include: typeof LIST_INCLUDE }>;

/** Listenin arşivde olmayan ürünleri, liste sırasıyla. Liste bu işletmenin değilse ya da arşivdeyse reddeder. */
export async function productListIds(tx: Tx, listId: string, businessId: string): Promise<string[]> {
  const list = await tx.stockProductList.findUnique({ where: { id: listId }, select: { businessId: true, archivedAt: true, lines: { where: { product: { archivedAt: null } }, orderBy: { sortOrder: 'asc' }, select: { productId: true } } } });
  if (!list) throw new NotFoundException('Hazır liste bulunamadı.');
  if (list.businessId !== businessId) throw new BadRequestException('Hazır liste bu deponun işletmesine ait değil.');
  if (list.archivedAt) throw new BadRequestException('Hazır liste arşivde.');
  if (!list.lines.length) throw new BadRequestException('Hazır listedeki bütün ürünler arşivde.');
  return list.lines.map((l) => l.productId);
}

@Injectable()
export class StockProductListsService {
  constructor(private readonly db: PrismaService) {}

  list(access: Access, q: ProductListsQueryDto) {
    requireAny(access, STOCK_LOOKUP_READERS);
    return this.db.run(access, async (tx) => {
      await assertSeesBusiness(tx, access, q.businessId, STOCK_LOOKUP_READERS);
      const rows = await tx.stockProductList.findMany({
        where: { businessId: q.businessId, ...(q.includeArchived ? {} : { archivedAt: null }) },
        include: { _count: { select: { lines: { where: { product: { archivedAt: null } } } } } },
      });
      return {
        canManage: access.coversBusiness('STOCK_MANAGE', q.businessId),
        maxLines: PRODUCT_LIST_MAX,
        items: rows
          .sort((a, b) => a.name.localeCompare(b.name, 'tr'))
          .map((r) => ({ id: r.id, name: r.name, note: r.note, productCount: r._count.lines, archived: !!r.archivedAt, updatedByName: r.updatedByName, updatedAt: r.updatedAt })),
      };
    });
  }

  private async view(tx: Tx, access: Access, r: ListRow, onHand?: Map<string, number> | null) {
    const units = await unitMap(tx);
    const lines = r.lines
      .filter((l) => !l.product.archivedAt)
      .map((l) => {
        const stockUnit = units.get(l.product.unitId)!;
        const own = l.unitId ? units.get(l.unitId) : undefined;
        // Kartın birimi başka aileye geçtiyse ya da birim arşivlendiyse eski miktar kullanılamaz.
        const usable = own && !own.archivedAt && own.family === stockUnit.family ? own : null;
        const unit = usable ?? stockUnit;
        return {
          productId: l.productId,
          productName: l.product.name,
          productCode: l.product.code,
          categoryId: l.product.category.id,
          categoryName: l.product.category.name,
          unitId: unit.id,
          unit: unit.abbreviation,
          quantity: usable ? num(l.quantity) : null,
          stockUnitId: stockUnit.id,
          stockUnit: stockUnit.abbreviation,
          displayUnitId: l.product.displayUnitId,
          requestable: l.product.requestable,
          trackLots: l.product.trackLots,
          /** Seçili depodaki miktar (stok birimiyle). Depo seçilmediyse ya da kişi stok görmüyorsa boş. */
          onHand: onHand ? (onHand.get(l.productId) ?? 0) : null,
        };
      });
    return {
      id: r.id,
      businessId: r.businessId,
      name: r.name,
      note: r.note,
      archived: !!r.archivedAt,
      updatedByName: r.updatedByName,
      updatedAt: r.updatedAt,
      canManage: access.coversBusiness('STOCK_MANAGE', r.businessId),
      lines,
      /** Arşivde olduğu için gelmeyen ürünler. Kayıtta gönderilmez; yerleri korunur. */
      hiddenProducts: r.lines.filter((l) => l.product.archivedAt).map((l) => ({ productId: l.productId, productName: l.product.name })),
    };
  }

  private async load(tx: Tx, id: string): Promise<ListRow> {
    const r = await tx.stockProductList.findUnique({ where: { id }, include: LIST_INCLUDE });
    if (!r) throw new NotFoundException('Hazır liste bulunamadı.');
    return r;
  }

  detail(access: Access, id: string, warehouseId?: string) {
    requireAny(access, STOCK_LOOKUP_READERS);
    return this.db.run(access, async (tx) => {
      const r = await this.load(tx, id);
      await assertSeesBusiness(tx, access, r.businessId, STOCK_LOOKUP_READERS);
      let onHand: Map<string, number> | null = null;
      if (warehouseId) {
        const { warehouse, branch } = await coveredWarehouse(tx, access, warehouseId, STOCK_LOOKUP_READERS);
        if (warehouse.businessId !== r.businessId) throw new BadRequestException('Hazır liste bu deponun işletmesine ait değil.');
        if (access.coversBranch('STOCK_VIEW', branch)) {
          const levels = await tx.stockLevel.findMany({ where: { warehouseId, productId: { in: r.lines.map((l) => l.productId) } }, select: { productId: true, quantity: true } });
          onHand = new Map(levels.map((l) => [l.productId, Number(l.quantity ?? ZERO)]));
        }
      }
      return this.view(tx, access, r, onHand);
    });
  }

  /** Aynı işletmenin listeleri sırayla yazılır: ad tekilliği ve tam değiştirme yarışmaz. */
  private lock(tx: Tx, businessId: string) {
    return tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`stock-product-lists:${businessId}`}, 0))`);
  }

  private async assertName(tx: Tx, businessId: string, name: string, exceptId?: string) {
    const others = await tx.stockProductList.findMany({ where: { businessId, archivedAt: null, ...(exceptId ? { id: { not: exceptId } } : {}) }, select: { name: true } });
    if (others.some((o) => nameKey(o.name) === nameKey(name))) throw new ConflictException('Bu adla bir hazır liste zaten var.');
    if (others.length >= MAX_LISTS) throw new BadRequestException(tmsg('Bir işletmede en fazla {sayi} hazır liste olabilir.', { sayi: MAX_LISTS }));
  }

  private async lines(tx: Tx, businessId: string, input: ProductListLineDto[]) {
    const ids = input.map((l) => l.productId.toLowerCase());
    const cards = new Map((await tx.stockProduct.findMany({ where: { id: { in: ids }, businessId }, select: { id: true, name: true, unitId: true, archivedAt: true } })).map((p) => [p.id, p]));
    const units = await unitMap(tx);
    const seen = new Set<string>();
    return input.map((l, i) => {
      const p = cards.get(ids[i]);
      if (!p) throw new BadRequestException(tmsg('{sira}. satır: ürün bulunamadı.', { sira: i + 1 }));
      if (p.archivedAt) throw new BadRequestException(tmsg('{ad} arşivde.', { ad: p.name }));
      if (seen.has(p.id)) throw new BadRequestException(tmsg('{ad} listede iki kez var.', { ad: p.name }));
      seen.add(p.id);
      // Birim her zaman yazılır: kartın stok birimi sonradan değişse de miktarın anlamı değişmez.
      const unitId = l.unitId ?? p.unitId;
      unitsFor(units, unitId, p.unitId, p.name);
      return { productId: p.id, quantity: l.quantity ?? null, unitId };
    });
  }

  create(access: Access, dto: CreateProductListDto) {
    return this.db.run(access, async (tx) => {
      await coveredBusiness(tx, access, dto.businessId, 'STOCK_MANAGE');
      await this.lock(tx, dto.businessId);
      const name = clean(dto.name);
      if (!name) throw new BadRequestException('Liste adı zorunlu.');
      await this.assertName(tx, dto.businessId, name);
      const lines = await this.lines(tx, dto.businessId, dto.lines);
      const { id } = await tx.stockProductList.create({ data: { accountId: access.accountId, businessId: dto.businessId, name, note: dto.note?.trim() || null, updatedByName: await actorName(tx, access) }, select: { id: true } });
      await tx.stockProductListLine.createMany({ data: lines.map((l, sortOrder) => ({ ...l, accountId: access.accountId, listId: id, sortOrder })) });
      await audit(tx, access, { action: 'stock.product_list_saved', entityType: 'STOCK_PRODUCT_LIST', entityId: id, meta: { name, created: true, productCount: lines.length } });
      return this.view(tx, access, await this.load(tx, id));
    });
  }

  /** Listeyi gönderilenle değiştirir. Arşivdeki ürünler ekranda görünmediği için silinmez: önündeki ürünün ardında kalır. */
  update(access: Access, id: string, dto: SaveProductListDto) {
    return this.db.run(access, async (tx) => {
      const { businessId } = await this.load(tx, id);
      await coveredBusiness(tx, access, businessId, 'STOCK_MANAGE');
      await this.lock(tx, businessId);
      const row = await this.load(tx, id);
      if (row.archivedAt) throw new BadRequestException('Hazır liste arşivde.');
      const name = clean(dto.name);
      if (!name) throw new BadRequestException('Liste adı zorunlu.');
      await this.assertName(tx, businessId, name, id);
      const next = await this.lines(tx, businessId, dto.lines);
      const merged = keepHidden(row.lines.map((l) => ({ productId: l.productId, quantity: num(l.quantity), unitId: l.unitId, hidden: !!l.product.archivedAt })), next);
      await tx.stockProductListLine.deleteMany({ where: { listId: id } });
      await tx.stockProductListLine.createMany({ data: merged.map((l, sortOrder) => ({ ...l, accountId: access.accountId, listId: id, sortOrder })) });
      await tx.stockProductList.update({ where: { id }, data: { name, note: dto.note === undefined ? row.note : dto.note?.trim() || null, updatedByName: await actorName(tx, access) } });
      await audit(tx, access, { action: 'stock.product_list_saved', entityType: 'STOCK_PRODUCT_LIST', entityId: id, meta: { name, previousName: row.name, productCount: next.length } });
      return this.view(tx, access, await this.load(tx, id));
    });
  }

  setArchived(access: Access, id: string, archived: boolean) {
    return this.db.run(access, async (tx) => {
      const row = await this.load(tx, id);
      await coveredBusiness(tx, access, row.businessId, 'STOCK_MANAGE');
      await this.lock(tx, row.businessId);
      if (!archived) await this.assertName(tx, row.businessId, row.name, id);
      await tx.stockProductList.update({ where: { id }, data: { archivedAt: archived ? new Date() : null } });
      await audit(tx, access, { action: 'stock.product_list_archived', entityType: 'STOCK_PRODUCT_LIST', entityId: id, meta: { name: row.name, archived } });
      return this.view(tx, access, await this.load(tx, id));
    });
  }
}

interface Line {
  productId: string;
  quantity: number | null;
  unitId: string | null;
}

/** Yeni sıraya eski listenin gizli (arşivdeki) satırlarını, eskiden önlerinde duran ürünün ardına yerleştirir. */
export function keepHidden(old: readonly (Line & { hidden: boolean })[], next: readonly Line[]): Line[] {
  const out = [...next];
  let after: string | null = null;
  for (const { hidden, ...line } of old) {
    if (hidden && !out.some((l) => l.productId === line.productId)) {
      out.splice(after === null ? 0 : out.findIndex((l) => l.productId === after) + 1, 0, line);
      after = line.productId;
    } else if (out.some((l) => l.productId === line.productId)) after = line.productId;
  }
  return out;
}
