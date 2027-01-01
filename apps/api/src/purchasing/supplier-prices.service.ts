/**
 * Tedarikçi fiyatları (anlaşma ve teklif): kayıt, liste ve ortak birim
 * fiyatıyla karşılaştırma.
 *
 * Yetki: görmek stok görme ya da yönetimi (fiyat görenler), değiştirmek
 * işletmenin tamamını kapsayan stok yönetimi. Fiyat işletmenindir: işletmenin
 * bir şubesini gören kişi işletmenin fiyatlarını görür.
 */
import { intlLocale } from '../finance/finance-i18n';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { trContains } from '../db/tr-search';
import { codeKeyOf, pickMatch, suggestProduct } from '../finance/line-matches';
import { activeRules, supplierRef } from '../finance/line-matches.service';
import { t } from '../i18n/dictionary';
import { currentLanguage } from '../i18n/language';
import { tmsg } from '../i18n/msg';
import { cellText, dec, Dec, MAX_IMPORT_ROWS, nameKey, normalizeCode } from '../stock/stock';
import { actorName, assertSeesBusiness, coveredBusiness, dbDay, iso, requireAny, stockReportDay, todayIn, unitMap, UnitRow, unitsFor, visibleBranches } from '../stock/stock-common';
import { exportFile, type ExportFile } from '../stock/stock-products.service';
import { PRICE_READERS, PurchasingService } from './purchasing.service';
import { loadPriceBook, PRICE_COLUMNS, priceCell, priceIn, rankOffers } from './supplier-prices';
import { ComparePricesQueryDto, CreateSupplierPricesDto, ImportSupplierPricesDto, PriceTemplateQueryDto, SupplierPriceQueryDto, UpdateSupplierPriceDto } from './supplier-prices.dto';

const LIST_LIMIT = 500;
/** Eşleşmeyen satırlarda benzer kart yalnız bu kadar satır için aranır (uzun dosyada bekletmesin). */
const HINT_LIMIT = 200;

interface PriceImportRow {
  row: number;
  code: string;
  name: string;
  action: 'CREATE' | 'UPDATE' | 'SKIP' | 'ERROR';
  messages: string[];
  data?: { productId: string; unitId: string; unitPrice: Dec; note: string | null; priceId?: string };
}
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
  private async write<T>(access: Access, work: (tx: Tx) => Promise<T>, timeoutMs?: number): Promise<T> {
    const options = timeoutMs ? { timeoutMs } : undefined;
    try {
      return await this.db.run(access, work, options);
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') return this.db.run(access, work, options);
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

  /**
   * Tedarikçinin fiyat listesi dosyası. Kart sırasıyla stok kodundan, barkoddan,
   * bu tedarikçide öğrenilmiş satır eşleşmesinden ve addan bulunur; eşleşmenin
   * çarpanı (1 koli = 12 adet) fiyata da uygulanır. `dryRun` hiçbir şey yazmaz.
   * Yazarken hatalı satırlar atlanır ve raporda kalır.
   */
  import(access: Access, dto: ImportSupplierPricesDto) {
    return this.write(
      access,
      async (tx) => {
        requireAny(access, ['STOCK_MANAGE']);
        await coveredBusiness(tx, access, dto.businessId, 'STOCK_MANAGE');
        const supplier = await this.purchasing.supplier(tx, dto.businessId, dto.supplierId);
        if (supplier.archivedAt) throw new BadRequestException(tmsg('{ad} arşivde; fiyat girilemez.', { ad: supplier.name }));
        const business = await tx.business.findUniqueOrThrow({ where: { id: dto.businessId }, select: { timezone: true } });
        const from = dto.validFrom ?? todayIn(business.timezone);
        const to = dto.validTo ?? null;
        checkRange(from, to);
        const rows = await this.planImport(tx, dto, from, to);
        const of = (action: PriceImportRow['action']) => rows.filter((r) => r.action === action);
        const [created, updated] = [of('CREATE'), of('UPDATE')];
        if (!dto.dryRun && created.length + updated.length) {
          const name = await actorName(tx, access);
          const [validFrom, validTo] = [dbDay(from), to ? dbDay(to) : null];
          let first = updated[0]?.data!.priceId;
          if (created.length) {
            const made = await tx.supplierPrice.createManyAndReturn({
              select: { id: true },
              data: created.map(({ data: d }) => ({ accountId: access.accountId, businessId: dto.businessId, supplierId: supplier.id, productId: d!.productId, unitId: d!.unitId, unitPrice: d!.unitPrice, validFrom, validTo, note: d!.note, createdByName: name, updatedByName: name })),
            });
            first ??= made[0].id;
          }
          for (const { data: d } of updated) await tx.supplierPrice.update({ where: { id: d!.priceId }, data: { unitId: d!.unitId, unitPrice: d!.unitPrice, validTo, ...(d!.note ? { note: d!.note } : {}), updatedByName: name } });
          await audit(tx, access, { action: 'purchase.price_saved', entityType: 'SUPPLIER_PRICE', entityId: first!, meta: { supplier: supplier.name, validFrom: from, validTo: to, import: true, lineCount: created.length + updated.length, created: created.length, updated: updated.length } });
        }
        return {
          dryRun: dto.dryRun,
          summary: { total: rows.length, create: created.length, update: updated.length, skip: of('SKIP').length, error: of('ERROR').length },
          rows: rows.map(({ data: _data, ...r }) => r),
        };
      },
      120_000,
    );
  }

  private async planImport(tx: Tx, dto: ImportSupplierPricesDto, from: string, to: string | null): Promise<PriceImportRow[]> {
    const lang = currentLanguage();
    const say = (text: string, vars?: Record<string, string | number>) => t(lang, text, vars);
    const units = await unitMap(tx);
    const products = await tx.stockProduct.findMany({ where: { businessId: dto.businessId }, select: { id: true, name: true, code: true, unitId: true, displayUnitId: true, archivedAt: true, barcodes: { select: { barcode: true } } } });
    const rules = await activeRules(tx, dto.businessId);
    const supplier = await supplierRef(tx, dto.businessId, { taxId: null, partyId: dto.supplierId });
    const book = await loadPriceBook(tx, { businessIds: [dto.businessId], supplierIds: [dto.supplierId] });
    const sameDay = new Map((await tx.supplierPrice.findMany({ where: { businessId: dto.businessId, supplierId: dto.supplierId, validFrom: dbDay(from), archivedAt: null } })).map((p) => [p.productId, p]));
    const byId = new Map(products.map((p) => [p.id, p]));
    const open = products.filter((p) => !p.archivedAt);
    const byCode = new Map(products.map((p) => [p.code, p]));
    const byName = new Map(open.map((p) => [nameKey(p.name), p]));
    const byBarcode = new Map(products.flatMap((p) => p.barcodes.map((b) => [codeKeyOf(b.barcode), p] as const)));
    const candidates = open.map((p) => ({ id: p.id, name: p.name, code: p.code, barcodes: p.barcodes.map((b) => b.barcode) }));
    const unitByKey = new Map<string, UnitRow>();
    for (const u of units.values()) if (!u.archivedAt) for (const k of [u.abbreviation, u.name]) if (!unitByKey.has(nameKey(k))) unitByKey.set(nameKey(k), u);
    const money = new Intl.NumberFormat(intlLocale(lang), { minimumFractionDigits: 2, maximumFractionDigits: 6 });
    const priceText = (price: Dec, unitId: string) => `${money.format(Number(price) / 100)} TL / ${units.get(unitId)?.abbreviation ?? ''}`;
    const seen = new Map<string, number>();
    let hints = 0;

    return dto.rows.map((cells, i): PriceImportRow => {
      const row = i + 2; // 1. satır başlıktır.
      const name = cellText(cells.name).replace(/\s+/g, ' ');
      const code = cellText(cells.code);
      const supplierCode = cellText(cells.supplierCode);
      const barcode = cellText(cells.barcode);
      const fail = (message: string, p?: { name: string; code: string }): PriceImportRow => ({ row, code: p?.code ?? code, name: p?.name ?? name, action: 'ERROR', messages: [message] });
      if (!code && !supplierCode && !barcode && !name) return fail(say('Satırda ürün adı, kodu ya da barkodu yok.'));

      const cardCode = code ? normalizeCode(code) : null;
      const direct = (cardCode && byCode.get(cardCode)) || (barcode && byBarcode.get(codeKeyOf(barcode))) || undefined;
      const learned = pickMatch(rules, supplier, { name, barcode, code: supplierCode || code });
      const rule = learned && (!direct || learned.rule.productId === direct.id) && byId.get(learned.rule.productId) ? learned.rule : null;
      const product = direct ?? (rule ? byId.get(rule.productId)! : byName.get(nameKey(name)));
      if (!product) {
        const near = name && hints++ < HINT_LIMIT ? suggestProduct({ name }, candidates) : null;
        return fail(near ? say('Bu ürüne ait stok kartı bulunamadı. {ad} olabilir: satıra {kod} stok kodunu yazın.', { ad: near.name, kod: near.code }) : say('Bu ürüne ait stok kartı bulunamadı. Stok kodunu ya da barkodunu yazın.'));
      }
      if (product.archivedAt) return fail(say('Bu ürün arşivde. Önce arşivden geri alın.'), product);
      const price = priceCell(cells.unitPrice);
      const done = (action: PriceImportRow['action'], message: string, data?: PriceImportRow['data']): PriceImportRow => ({
        row, code: product.code, name: product.name, action, data,
        messages: [message, ...(name && nameKey(name) !== nameKey(product.name) ? [say('Dosyadaki adı: {ad}.', { ad: name })] : [])],
      });
      if (price === null) return done('SKIP', say('Fiyat yazılmamış.'));
      if (price === 'invalid') return fail(say('Birim fiyat sıfırdan büyük bir sayı olmalı.'), product);
      const earlier = seen.get(product.id);
      if (earlier) return fail(say('Bu ürün dosyada {satir}. satırda da var.', { satir: earlier }), product);

      const unitText = cellText(cells.unit);
      const written = unitText ? unitByKey.get(nameKey(unitText)) : undefined;
      // Çarpanlı eşleşmede satırın birimi tedarikçinin ambalajıdır (koli); fiyat eşleşmenin birimine bölünür.
      // Yazılan birim ürünün birimine çevrilebiliyorsa (gramla tutulan üründe kg) ambalaj değildir, fiyat olduğu gibi alınır.
      const plain = !!written && written.family === units.get(product.unitId)?.family;
      const multiplier = rule && Number(rule.multiplier) !== 1 && !plain ? rule.multiplier : null;
      if (unitText && !written && !multiplier) return fail(say('"{birim}" adında ya da kısaltmasında bir stok birimi yok.', { birim: unitText }), product);
      const unitId = multiplier ? rule!.unitId : (written?.id ?? rule?.unitId ?? product.displayUnitId ?? product.unitId);
      if (units.get(unitId)?.family !== units.get(product.unitId)?.family) return fail(say('"{birim}" bu ürünün birimine çevrilemez.', { birim: unitText || (units.get(unitId)?.abbreviation ?? '') }), product);
      const unitPrice = multiplier ? price.div(multiplier).toDecimalPlaces(6) : price;
      if (!unitPrice.gt(0)) return fail(say('Birim fiyat sıfırdan büyük bir sayı olmalı.'), product);
      const note = cellText(cells.note);
      if (note.length > 300) return fail(say('Not en çok 300 karakter olabilir.'), product);
      seen.set(product.id, row);

      const current = sameDay.get(product.id) ?? book.on(dto.supplierId, product.id, from);
      const same = current && current.unitId === unitId && current.unitPrice.eq(unitPrice) && (current.validTo ? iso(current.validTo) : null) === to;
      if (same && (!note || !sameDay.has(product.id))) return done('SKIP', say('Geçerli fiyatla aynı: {fiyat}.', { fiyat: priceText(unitPrice, unitId) }));
      const text = current && !current.unitPrice.eq(unitPrice)
        ? say('{eski} yerine {yeni}.', { eski: priceText(current.unitPrice, current.unitId), yeni: priceText(unitPrice, unitId) })
        : `${priceText(unitPrice, unitId)}.`;
      return done(sameDay.has(product.id) ? 'UPDATE' : 'CREATE', text, { productId: product.id, unitId, unitPrice, note: note || null, priceId: sameDay.get(product.id)?.id });
    });
  }

  /**
   * Doldurulacak fiyat listesi: bu tedarikçinin fiyat verdiği ya da sipariş
   * edilen ürünler, geçerli fiyatlarıyla. Hiçbiri yoksa bütün stok kartları.
   */
  async template(access: Access, q: PriceTemplateQueryDto): Promise<ExportFile> {
    const { rows, supplier } = await this.db.run(access, async (tx) => {
      requireAny(access, ['STOCK_MANAGE']);
      await coveredBusiness(tx, access, q.businessId, 'STOCK_MANAGE');
      const supplier = await this.purchasing.supplier(tx, q.businessId, q.supplierId);
      const business = await tx.business.findUniqueOrThrow({ where: { id: q.businessId }, select: { timezone: true } });
      const today = todayIn(business.timezone);
      const known = async () => {
        const priced = await tx.supplierPrice.findMany({ where: { businessId: q.businessId, supplierId: supplier.id, archivedAt: null }, select: { productId: true }, distinct: ['productId'] });
        const ordered = await tx.purchaseOrderLine.findMany({ where: { order: { businessId: q.businessId, supplierId: supplier.id } }, select: { productId: true }, distinct: ['productId'] });
        return [...new Set([...priced, ...ordered].map((x) => x.productId))];
      };
      const ids = q.productIds?.length ? q.productIds : await known();
      const products = await tx.stockProduct.findMany({
        where: { businessId: q.businessId, archivedAt: null, ...(ids.length ? { id: { in: ids } } : {}) },
        select: { id: true, code: true, name: true, unitId: true, displayUnitId: true, barcodes: { select: { barcode: true }, take: 1 } },
        orderBy: [{ category: { sortOrder: 'asc' } }, { name: 'asc' }],
        take: MAX_IMPORT_ROWS,
      });
      const units = await unitMap(tx);
      const book = await loadPriceBook(tx, { businessIds: [q.businessId], supplierIds: [supplier.id] });
      return {
        supplier,
        rows: products.map((p) => {
          const price = q.blank === 'true' ? null : book.on(supplier.id, p.id, today);
          return { code: p.code, supplierCode: '', barcode: p.barcodes[0]?.barcode ?? '', name: p.name, unit: units.get(price?.unitId ?? p.displayUnitId ?? p.unitId)?.abbreviation ?? '', unitPrice: price ? Number(price.unitPrice) / 100 : '', note: '' };
        }),
      };
    });
    const lang = currentLanguage();
    return exportFile('tedarikci-fiyat-listesi', 'Fiyat listesi', q.format, PRICE_COLUMNS.map((c) => ({ header: t(lang, c.header), value: (r: (typeof rows)[number]) => r[c.key] })), rows, { businessId: q.businessId, supplierId: supplier.id }, lang);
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
