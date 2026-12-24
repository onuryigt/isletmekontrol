/**
 * Tedarikçi fiyatları (anlaşma ve teklif): kayıt, liste ve ortak birim
 * fiyatıyla karşılaştırma.
 *
 * Yetki: görmek stok görme ya da yönetimi (fiyat görenler), değiştirmek
 * işletmenin tamamını kapsayan stok yönetimi. Fiyat işletmenindir: işletmenin
 * bir şubesini gören kişi işletmenin fiyatlarını görür.
 */
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { trContains } from '../db/tr-search';
import { tmsg } from '../i18n/msg';
import { dec } from '../stock/stock';
import { actorName, assertSeesBusiness, coveredBusiness, dbDay, iso, requireAny, stockReportDay, todayIn, unitMap, UnitRow, unitsFor, visibleBranches } from '../stock/stock-common';
import { PRICE_READERS, PurchasingService } from './purchasing.service';
import { loadPriceBook, priceIn, rankOffers } from './supplier-prices';
import { ComparePricesQueryDto, CreateSupplierPricesDto, SupplierPriceQueryDto, UpdateSupplierPriceDto } from './supplier-prices.dto';

const LIST_LIMIT = 500;
type Row = Prisma.SupplierPriceGetPayload<object>;

const checkRange = (from: string, to: string | null) => {
  if (to && to < from) throw new BadRequestException('Fiyatın son günü ilk gününden önce olamaz.');
};

@Injectable()
export class SupplierPricesService {
  constructor(
    private readonly db: PrismaService,
    private readonly purchasing: PurchasingService,
  ) {}

  /** Aynı anda gelen iki kayıtta geride kalan yeniden denenir; öne geçeni görüp hangi fiyatla çakıştığını söyler. */
  private async write<T>(access: Access, work: (tx: Tx) => Promise<T>): Promise<T> {
    try {
      return await this.db.run(access, work);
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') return this.db.run(access, work);
      throw e;
    }
  }

  /** İşletmelerin kendi bugünü. */
  private async todays(tx: Tx, businessIds: string[]) {
    const rows = businessIds.length ? await tx.business.findMany({ where: { id: { in: businessIds } }, select: { id: true, timezone: true } }) : [];
    return new Map(rows.map((b) => [b.id, todayIn(b.timezone)]));
  }

  private async views(tx: Tx, access: Access, rows: Row[]) {
    const productIds = [...new Set(rows.map((r) => r.productId))];
    const businessIds = [...new Set(rows.map((r) => r.businessId))];
    const products = new Map((productIds.length ? await tx.stockProduct.findMany({ where: { id: { in: productIds } }, select: { id: true, name: true, code: true, unitId: true } }) : []).map((p) => [p.id, p]));
    const suppliers = new Map((rows.length ? await tx.ledgerParty.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.supplierId))] } }, select: { id: true, name: true, archivedAt: true } }) : []).map((s) => [s.id, s]));
    const todayOf = await this.todays(tx, businessIds);
    const units = await unitMap(tx);
    const book = await loadPriceBook(tx, { businessIds, productIds });
    const unitOf = (u: UnitRow | undefined, id: string) => ({ id, abbreviation: u?.abbreviation ?? '' });
    return rows.map((r) => {
      const p = products.get(r.productId)!;
      const s = suppliers.get(r.supplierId);
      const today = todayOf.get(r.businessId)!;
      const base = priceIn(r, units, p.unitId);
      return {
        id: r.id,
        businessId: r.businessId,
        supplier: { id: r.supplierId, name: s?.name ?? '', archived: !!s?.archivedAt },
        product: { id: r.productId, name: p.name, code: p.code },
        unit: unitOf(units.get(r.unitId), r.unitId),
        unitPrice: Number(r.unitPrice),
        /** Stok birimi başına fiyat; birim artık çevrilemiyorsa null. */
        basePrice: base && Number(base),
        baseUnit: unitOf(units.get(p.unitId), p.unitId),
        validFrom: iso(r.validFrom),
        validTo: r.validTo && iso(r.validTo),
        status: iso(r.validFrom) > today ? ('UPCOMING' as const) : r.validTo && iso(r.validTo) < today ? ('EXPIRED' as const) : ('ACTIVE' as const),
        /** Bugün siparişe yazılacak fiyat bu mu (aynı ürüne daha yeni başlayan fiyat yoksa). */
        current: book.on(r.supplierId, r.productId, today)?.id === r.id,
        note: r.note,
        createdByName: r.createdByName,
        updatedByName: r.updatedByName,
        updatedAt: r.updatedAt.toISOString(),
        canManage: access.coversBusiness('STOCK_MANAGE', r.businessId),
      };
    });
  }

  list(access: Access, q: SupplierPriceQueryDto) {
    return this.db.run(access, async (tx) => {
      requireAny(access, PRICE_READERS);
      const branches = q.businessId ? await assertSeesBusiness(tx, access, q.businessId, PRICE_READERS) : await visibleBranches(tx, access, PRICE_READERS, { includeArchived: true });
      const businessIds = [...new Set(branches.map((b) => b.businessId))];
      const text = q.q?.trim();
      const inScope = { businessId: { in: businessIds } };
      const found = text
        ? await Promise.all([
            tx.stockProduct.findMany({ where: { ...inScope, OR: [trContains('name', text), trContains('code', text)] }, select: { id: true } }),
            tx.ledgerParty.findMany({ where: { ...inScope, ...trContains('name', text) }, select: { id: true } }),
          ])
        : null;
      const status = q.status ?? 'ALL';
      const validity = (today: Date): Prisma.SupplierPriceWhereInput =>
        status === 'UPCOMING' ? { validFrom: { gt: today } } : status === 'EXPIRED' ? { validTo: { lt: today } } : { validFrom: { lte: today }, OR: [{ validTo: null }, { validTo: { gte: today } }] };
      const where: Prisma.SupplierPriceWhereInput = {
        ...inScope,
        archivedAt: null,
        ...(q.supplierId ? { supplierId: q.supplierId } : {}),
        ...(q.productId ? { productId: q.productId } : {}),
        AND: [
          status === 'ALL' ? {} : { OR: [...(await this.todays(tx, businessIds))].map(([businessId, day]) => ({ businessId, ...validity(dbDay(day)) })) },
          found ? { OR: [{ productId: { in: found[0].map((p) => p.id) } }, { supplierId: { in: found[1].map((p) => p.id) } }] } : {},
        ],
      };
      const [count, rows] = [await tx.supplierPrice.count({ where }), await tx.supplierPrice.findMany({ where, orderBy: [{ validFrom: 'desc' }, { createdAt: 'desc' }, { id: 'asc' }], take: LIST_LIMIT })];
      return { items: await this.views(tx, access, rows), count, truncated: count > rows.length };
    });
  }

  /** Tedarikçinin fiyat listesi: satırların hepsi yazılır ya da hiçbiri. */
  create(access: Access, dto: CreateSupplierPricesDto) {
    return this.write(access, async (tx) => {
      requireAny(access, ['STOCK_MANAGE']);
      await coveredBusiness(tx, access, dto.businessId, 'STOCK_MANAGE');
      const supplier = await this.purchasing.supplier(tx, dto.businessId, dto.supplierId);
      if (supplier.archivedAt) throw new BadRequestException(tmsg('{ad} arşivde; fiyat girilemez.', { ad: supplier.name }));
      const business = await tx.business.findUniqueOrThrow({ where: { id: dto.businessId }, select: { timezone: true } });
      const from = dto.validFrom ?? todayIn(business.timezone);
      const to = dto.validTo ?? null;
      const [validFrom, validTo] = [dbDay(from), to ? dbDay(to) : null];
      checkRange(from, to);
      const productIds = dto.lines.map((l) => l.productId);
      const products = new Map((await tx.stockProduct.findMany({ where: { id: { in: productIds }, businessId: dto.businessId }, select: { id: true, name: true, unitId: true, archivedAt: true } })).map((p) => [p.id, p]));
      const units = await unitMap(tx);
      const seen = new Set<string>();
      dto.lines.forEach((l, i) => {
        const p = products.get(l.productId);
        if (!p) throw new BadRequestException(tmsg('{sira}. satır: ürün bulunamadı.', { sira: i + 1 }));
        if (p.archivedAt) throw new BadRequestException(tmsg('{ad} arşivde; fiyat girilemez.', { ad: p.name }));
        if (seen.has(p.id)) throw new BadRequestException(tmsg('{ad} birden çok satırda; ürün başına tek fiyat girin.', { ad: p.name }));
        seen.add(p.id);
        unitsFor(units, l.unitId, p.unitId, p.name);
      });
      const taken = await tx.supplierPrice.findMany({ where: { supplierId: supplier.id, productId: { in: productIds }, validFrom, archivedAt: null }, select: { id: true, productId: true } });
      if (taken.length) this.exists(products.get(taken[0].productId)!.name, from, taken.map((x) => x.id));
      const name = await actorName(tx, access);
      const rows = await tx.supplierPrice.createManyAndReturn({
        data: dto.lines.map((l) => ({ accountId: access.accountId, businessId: dto.businessId, supplierId: supplier.id, productId: l.productId, unitId: l.unitId, unitPrice: dec(l.unitPrice), validFrom, validTo, note: l.note?.trim() || null, createdByName: name, updatedByName: name })),
      });
      await audit(tx, access, { action: 'purchase.price_saved', entityType: 'SUPPLIER_PRICE', entityId: rows[0].id, meta: { supplier: supplier.name, validFrom: from, validTo: to, lineCount: rows.length, cost: dto.lines.map((l) => ({ product: products.get(l.productId)!.name, unitPrice: l.unitPrice, unit: units.get(l.unitId)!.abbreviation })) } });
      return { items: await this.views(tx, access, rows) };
    });
  }

  private exists(product: string, day: string, ids: string[]): never {
    throw new ConflictException({ statusCode: 409, code: 'SUPPLIER_PRICE_EXISTS', message: tmsg('{ad} için bu tedarikçide {gun} günü başlayan bir fiyat zaten var; onu düzeltin ya da başka gün seçin.', { ad: product, gun: day }), priceIds: ids });
  }

  private async load(tx: Tx, access: Access, id: string) {
    requireAny(access, ['STOCK_MANAGE']);
    await tx.$executeRaw(Prisma.sql`SELECT 1 FROM "supplier_prices" WHERE "id" = ${id}::uuid FOR UPDATE`);
    const row = await tx.supplierPrice.findUnique({ where: { id } });
    if (!row || row.archivedAt) throw new NotFoundException('Tedarikçi fiyatı bulunamadı.');
    await coveredBusiness(tx, access, row.businessId, 'STOCK_MANAGE');
    return row;
  }

  update(access: Access, id: string, dto: UpdateSupplierPriceDto) {
    return this.write(access, async (tx) => {
      const row = await this.load(tx, access, id);
      const product = await tx.stockProduct.findUniqueOrThrow({ where: { id: row.productId }, select: { name: true, unitId: true } });
      const from = dto.validFrom ?? iso(row.validFrom);
      const to = dto.validTo === undefined ? row.validTo && iso(row.validTo) : dto.validTo;
      const [validFrom, validTo] = [dbDay(from), to ? dbDay(to) : null];
      checkRange(from, to);
      // Birim değişip fiyat yazılmazsa eski sayı yeni birimin fiyatı sanılırdı.
      if (dto.unitId && dto.unitId !== row.unitId && dto.unitPrice === undefined) throw new BadRequestException('Birimi değiştirirken yeni birimin fiyatını da yazın.');
      if (dto.unitId) unitsFor(await unitMap(tx), dto.unitId, product.unitId, product.name);
      const other = await tx.supplierPrice.findFirst({ where: { id: { not: id }, supplierId: row.supplierId, productId: row.productId, validFrom, archivedAt: null }, select: { id: true } });
      if (other) this.exists(product.name, from, [other.id]);
      const updated = await tx.supplierPrice.update({
        where: { id },
        data: { unitId: dto.unitId ?? row.unitId, unitPrice: dto.unitPrice === undefined ? row.unitPrice : dec(dto.unitPrice), validFrom, validTo, ...(dto.note === undefined ? {} : { note: dto.note?.trim() || null }), updatedByName: await actorName(tx, access) },
      });
      const facts = (r: Row) => ({ unitPrice: Number(r.unitPrice), unitId: r.unitId, validFrom: iso(r.validFrom), validTo: r.validTo && iso(r.validTo) });
      await audit(tx, access, { action: 'purchase.price_saved', entityType: 'SUPPLIER_PRICE', entityId: id, meta: { product: product.name, cost: { before: facts(row), after: facts(updated) } } });
      return (await this.views(tx, access, [updated]))[0];
    });
  }

  remove(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const row = await this.load(tx, access, id);
      await tx.supplierPrice.update({ where: { id }, data: { archivedAt: new Date(), updatedByName: await actorName(tx, access) } });
      await audit(tx, access, { action: 'purchase.price_removed', entityType: 'SUPPLIER_PRICE', entityId: id, meta: { supplierId: row.supplierId, productId: row.productId, validFrom: iso(row.validFrom) } });
      return { id };
    });
  }

  /** Ürün başına geçerli teklifler, stok birimi fiyatıyla sıralı. */
  compare(access: Access, q: ComparePricesQueryDto) {
    return this.db.run(access, async (tx) => {
      requireAny(access, PRICE_READERS);
      const branches = await assertSeesBusiness(tx, access, q.businessId, PRICE_READERS);
      const day = q.day ?? stockReportDay(branches);
      const on = dbDay(day);
      const valid: Prisma.SupplierPriceWhereInput = { businessId: q.businessId, archivedAt: null, validFrom: { lte: on }, OR: [{ validTo: null }, { validTo: { gte: on } }] };
      const suppliers = new Map((await tx.ledgerParty.findMany({ where: { businessId: q.businessId, isSupplier: true, archivedAt: null }, select: { id: true, name: true } })).map((s) => [s.id, s]));
      const priced = await tx.supplierPrice.findMany({ where: { ...valid, ...(q.supplierId ? { supplierId: q.supplierId } : {}), ...(q.productIds ? { productId: { in: q.productIds } } : {}) }, select: { productId: true }, distinct: ['productId'] });
      const products = await tx.stockProduct.findMany({
        where: { businessId: q.businessId, archivedAt: null, id: { in: priced.map((p) => p.productId) } },
        select: { id: true, name: true, code: true, unitId: true, lastCost: true },
        orderBy: { name: 'asc' },
        take: LIST_LIMIT + 1,
      });
      const shown = products.slice(0, LIST_LIMIT);
      const book = await loadPriceBook(tx, { businessIds: [q.businessId], productIds: shown.map((p) => p.id) });
      const units = await unitMap(tx);
      const items = shown.flatMap((p) => {
        const offers = rankOffers(
          book
            .offers(p.id, day)
            .filter((o) => suppliers.has(o.supplierId))
            .map((o) => ({
              priceId: o.id,
              supplierId: o.supplierId,
              supplierName: suppliers.get(o.supplierId)!.name,
              unitPrice: Number(o.unitPrice),
              unit: units.get(o.unitId)?.abbreviation ?? '',
              validFrom: iso(o.validFrom),
              validTo: o.validTo && iso(o.validTo),
              basePrice: priceIn(o, units, p.unitId),
            }))
            .sort((a, b) => a.supplierName.localeCompare(b.supplierName, 'tr')),
        );
        if (!offers.length) return [];
        return [
          {
            product: { id: p.id, name: p.name, code: p.code },
            /** `basePrice` bu birim başınadır. */
            unit: { id: p.unitId, abbreviation: units.get(p.unitId)?.abbreviation ?? '' },
            lastCost: p.lastCost && Number(p.lastCost),
            offers,
            /** En az iki tedarikçi ortak birime çevrilip kıyaslandı mı. */
            comparable: offers.filter((o) => o.basePrice !== null).length > 1,
            bestSupplierId: offers.find((o) => o.best)?.supplierId ?? null,
          },
        ];
      });
      return { day, items, truncated: products.length > shown.length };
    });
  }
}
