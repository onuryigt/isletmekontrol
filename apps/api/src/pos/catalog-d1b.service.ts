/**
 * D1b (geriye dönük düzeltme): satış kataloğunun ekleri.
 *
 * - Kopyalama: ürün ve kategori "… (kopya)" adıyla kopyalanır. Ürün kopyası
 *   fiyatı, şube fiyatlarını, bekleyen ileri tarihli fiyatları, seçim grubu
 *   bağlarını (koşullarıyla) ve menü bölümlerini alır; kısa kod, barkodlar
 *   ve görsel kopyalanmaz (işletmede tekil olmaları gerekir). Kategori kopyası
 *   ayarlarını ve istenirse arşivde olmayan ürünlerini alır.
 * - Satış özeti: ürünün son N gündeki satışı (gün gün) ve kataloğun ürün
 *   başına satış özeti (kategori görünümünde adet ve pay için).
 * - Kategori görseli: ürün görseliyle aynı saklama ve aynı herkese açık adres.
 * - Toplu fiyatın geri alınması: son toplu değişiklik (toplu fiyat ya da Excel
 *   ile fiyat; ileri tarihli olanlar dahil) tek adımda geri alınır. Excel'in
 *   şube sütunlarıyla değişen şube fiyatı ve satış durumu da döner. Sonradan
 *   elle değiştirilmiş ürünlere ve şube satırlarına dokunulmaz, bildirilir.
 */
import { BadRequestException, ForbiddenException, Injectable, NotFoundException, Optional, PayloadTooLargeException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { changeRows, rowsOf, type ChangeRow } from '../audit/changes';
import { addDays, localClock } from '../common/clock';
import { PrismaService, Tx } from '../db/prisma.service';
import { productKeyOf } from '../sales/normalized';
import { actorName } from '../stock/stock-common';
import { detectImage } from '../workforce/task-photo-storage';
import { lockLists } from './price-lists/foreign-list';
import { CUSTOM_KEY_LIKE } from './custom-item';
import { type CustomDay, customSuggestions } from './custom-suggestions';
import { applicable, type PriceDay, priceDays, steadyCandidates, steadyPrices } from './steady-prices';
import { imageKeyFor, imageUrlOf, MAX_ITEM_IMAGE_BYTES, removeImage, saveImage } from './catalog-extras';
import type { ImageUpload } from './catalog-tools.service';
import { CopyCategoryDto } from './d1b.dto';
import { PosEventsService } from './events.service';
import { membersWithAccess } from './members';
import { editor, noteNewItems } from './menu-changes';
import { isQrOnly } from './pin';
import { pinRight } from './pin-rights';
import { applyDuePrices } from './price-schedule';
import { PriceActor, PricedItem, pricedItems, PriceWriter, saveTaxRates } from './price-writer';
import { tmsg } from '../i18n/msg';
import { UNKNOWN_DAYS, unknownBarcodes } from './unknown-barcodes';

const PERM = 'POS_MANAGE';
const bad = (code: string, message: string) => new BadRequestException({ statusCode: 400, code, message });

/** Şube farklarını merkeze döndürme (`branch-reset.service`): aynı tabloda durur, kendi uçlarından geri alınır. */
export const BRANCH_RESET = 'BRANCH_RESET';
const PRICE_BATCH = { source: { not: BRANCH_RESET } };

/** Excel'in şube sütunuyla değişen şube satırı; yalnız değişen alan yazılır. */
export interface BranchBatchChange {
  branchId: string;
  /** Şubenin kendi fiyatı; null: ürünün ana fiyatı geçerlidir. */
  price?: { from: number | null; to: number | null };
  available?: { from: boolean; to: boolean };
}

/** Geri alınamayan şube alanı: sonradan değişmiş ya da kişinin o şubede yetkisi yok. */
export interface BranchUndoSkip {
  itemId: string;
  itemName: string;
  branchId: string;
  branchName: string;
  field: 'price' | 'available';
  /** `NO_ACCESS`: kişi o şubenin fiyatını göremez, değerler null döner. */
  reason: 'CHANGED' | 'NO_ACCESS';
  previous: number | boolean | null;
  imported: number | boolean | null;
  current: number | boolean | null;
}

/** Toplu değişiklikte bir ürünün önceki ve yeni hâli. */
export interface PriceBatchEntry {
  itemId: string;
  name: string;
  /** Önceki varsayılan fiyat ve KDV. */
  price: number;
  taxRateBp: number;
  newPrice?: number;
  newTaxRateBp?: number;
  /** Fiyat ileri tarihe yazıldıysa kaydı. */
  scheduleId?: string;
  /** Aynı ana yazılmış, bu işlemle iptal edilen fiyatlar. */
  replacedIds?: string[];
  /** Aynı dosyayla değişen şube satırları. */
  branches?: BranchBatchChange[];
}

/** Toplu değişikliğin işlem kaydındaki satırları: ürün ve şube bazında eski ve yeni değer. */
export const batchRows = (entries: PriceBatchEntry[]): ChangeRow[] =>
  entries.flatMap((e) => [
    ...rowsOf({ item: e.name }, e, { price: e.newPrice, taxRateBp: e.newTaxRateBp }),
    ...(e.branches ?? []).flatMap((c) => rowsOf({ item: e.name, branchId: c.branchId }, { price: c.price?.from, available: c.available?.from }, { price: c.price?.to, available: c.available?.to })),
  ]);

/** Kopyanın adı: "Ad (kopya)", doluysa "Ad (kopya 2)"…; en çok `max` karakter. */
export function copyName(name: string, n: number, max: number): string {
  const tail = n <= 1 ? ' (kopya)' : ` (kopya ${n})`;
  return `${name.slice(0, Math.max(1, max - tail.length)).trimEnd()}${tail}`;
}

const jsonOrNull = (v: unknown) => (v === null || v === undefined ? Prisma.DbNull : (v as Prisma.InputJsonValue));

/** Toplu yazma ve geri alma, işletme içinde aynı sırayı görmeli. */
export async function lockPriceBatches(tx: Tx, businessId: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'pos-price-batches:' + businessId}, 0))`;
}

export function salesPeriod(now: Date, days: number, timezone: string) {
  const today = localClock(now, timezone).day;
  return { today, from: addDays(today, 1 - days) };
}

@Injectable()
export class PosCatalogD1bService {
  constructor(
    private readonly db: PrismaService,
    @Optional() private readonly events?: PosEventsService,
  ) {}

  private assertBusiness(access: Access, businessId: string) {
    if (!access.coversBusiness(PERM, businessId)) throw new ForbiddenException('Bu işletmenin satış kataloğunu düzenleme yetkiniz yok.');
  }

  private async business(tx: Tx, businessId: string) {
    const business = await tx.business.findFirst({ where: { id: businessId, archivedAt: null }, select: { timezone: true } });
    if (!business) throw new NotFoundException('İşletme bulunamadı.');
    return business;
  }

  /** Okuma: işletmeyi ya da şubelerinden birini kapsayan POS_MANAGE. Görülen şubeler döner. */
  private async readable(tx: Tx, access: Access, businessId: string, now: Date, days: number) {
    const { timezone } = await this.business(tx, businessId);
    const branches = await tx.branch.findMany({ where: { businessId, archivedAt: null }, select: { id: true, businessId: true } });
    const visible = branches.filter((b) => access.coversBranch(PERM, b)).map((b) => b.id);
    if (!access.coversBusiness(PERM, businessId) && !visible.length) throw new ForbiddenException('Bu işletmenin satış kataloğunu görme yetkiniz yok.');
    const { today, from } = salesPeriod(now, days, timezone);
    const day = Prisma.sql`COALESCE(s.business_date, ((s.sold_at AT TIME ZONE 'UTC') AT TIME ZONE ${timezone})::date)`;
    const scope = Prisma.sql`s.account_id = ${access.accountId}::uuid AND i.account_id = s.account_id
      AND s.business_id = ${businessId}::uuid AND s.branch_id = ANY(${visible}::uuid[])
      AND s.status = 'COMPLETED' AND ${day} BETWEEN ${from}::date AND ${today}::date`;
    return { today, day, scope, visible };
  }

  // ---- Kopyalama ----

  copyItem(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const src = await tx.posMenuItem.findUnique({ where: { id }, select: { id: true, businessId: true, archivedAt: true, menuCategoryId: true } });
      if (!src) throw new NotFoundException('Ürün bulunamadı.');
      this.assertBusiness(access, src.businessId);
      if (src.archivedAt) throw bad('POS_ITEM_ARCHIVED', tmsg('Arşivdeki ürün kopyalanmaz; önce arşivden geri alın.'));
      const who = await actorName(tx, access);
      const copy = await this.copyItemIn(tx, access, id, src.menuCategoryId, who);
      await noteNewItems(tx, { accountId: access.accountId, businessId: src.businessId }, editor(access, who), [copy.id]);
      await audit(tx, access, { action: 'pos.item_copied', entityType: 'PosMenuItem', entityId: copy.id, meta: { from: id, name: copy.name } });
      return copy;
    });
  }

  copyCategory(access: Access, id: string, dto: CopyCategoryDto) {
    return this.db.run(access, async (tx) => {
      const c = await tx.posMenuCategory.findUnique({ where: { id } });
      if (!c) throw new NotFoundException('Kategori bulunamadı.');
      this.assertBusiness(access, c.businessId);
      if (c.archivedAt) throw bad('POS_CATEGORY_INVALID', tmsg('Arşivdeki kategori kopyalanmaz; önce arşivden geri alın.'));
      const names = new Set((await tx.posMenuCategory.findMany({ where: { businessId: c.businessId }, select: { name: true } })).map((x) => x.name.toLocaleLowerCase('tr')));
      let n = 1;
      while (names.has(copyName(c.name, n, 60).toLocaleLowerCase('tr'))) n += 1;
      const max = await tx.posMenuCategory.aggregate({ where: { businessId: c.businessId }, _max: { sortOrder: true } });
      const parentOk = c.parentId ? await tx.posMenuCategory.findFirst({ where: { id: c.parentId, archivedAt: null }, select: { id: true } }) : null;
      const row = await tx.posMenuCategory.create({
        data: {
          accountId: access.accountId,
          businessId: c.businessId,
          name: copyName(c.name, n, 60),
          color: c.color,
          productCategoryId: c.productCategoryId,
          parentId: parentOk ? c.parentId : null,
          printLabel: c.printLabel,
          showOnPos: c.showOnPos,
          nameI18n: jsonOrNull(c.nameI18n),
          kind: c.kind,
          sortOrder: (max._max.sortOrder ?? -1) + 1,
          // menu2: görünürlük ve servis sırası kopyaya geçer (kopya kardeş olur; seviye artmaz).
          showOnQr: c.showOnQr,
          showOnKiosk: c.showOnKiosk,
          showOnApp: c.showOnApp,
          courseNo: c.courseNo,
        },
      });
      let items = 0;
      if (dto.withItems !== false) {
        const who = await actorName(tx, access);
        const list = await tx.posMenuItem.findMany({ where: { menuCategoryId: id, archivedAt: null }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }], select: { id: true } });
        const copies: string[] = [];
        for (const it of list) copies.push((await this.copyItemIn(tx, access, it.id, row.id, who)).id);
        items = copies.length;
        await noteNewItems(tx, { accountId: access.accountId, businessId: row.businessId }, { id: access.membershipId, name: who }, copies);
      }
      await audit(tx, access, { action: 'pos.menu_category_copied', entityType: 'PosMenuCategory', entityId: row.id, meta: { from: id, name: row.name, items } });
      return { ...row, copiedItems: items };
    });
  }

  private async copyItemIn(tx: Tx, access: Access, id: string, categoryId: string | null, who: string | null) {
    const src = await tx.posMenuItem.findUniqueOrThrow({
      where: { id },
      include: {
        prices: true,
        optionGroups: { orderBy: { sortOrder: 'asc' } },
        setSlots: { orderBy: { sortOrder: 'asc' } },
        priceSchedules: { where: { appliedAt: null, cancelledAt: null, channel: null } },
      },
    });
    let n = 1;
    let name = copyName(src.name, n, 120);
    while (await tx.posMenuItem.findUnique({ where: { businessId_productKey: { businessId: src.businessId, productKey: productKeyOf(name, null) } }, select: { id: true } })) {
      n += 1;
      name = copyName(src.name, n, 120);
    }
    const max = await tx.posMenuItem.aggregate({ where: { businessId: src.businessId, menuCategoryId: categoryId }, _max: { sortOrder: true } });
    const item = await tx.posMenuItem.create({
      data: {
        accountId: access.accountId,
        businessId: src.businessId,
        menuCategoryId: categoryId,
        productCategoryId: src.productCategoryId,
        name,
        productKey: productKeyOf(name, null),
        price: src.price,
        taxRateBp: src.taxRateBp,
        color: src.color,
        active: src.active,
        kind: src.kind,
        printLabel: src.printLabel,
        fiscalTaxGroupId: src.fiscalTaxGroupId,
        saleUnit: src.saleUnit,
        nameI18n: jsonOrNull(src.nameI18n),
        splitOptionsPerUnit: src.splitOptionsPerUnit,
        printAsSingleLine: src.printAsSingleLine,
        openPrice: src.openPrice,
        sortOrder: (max._max.sortOrder ?? -1) + 1,
        updatedByName: who,
        // menu2: kopya açıklama, alerjen, kalori, hazırlama süresi, servis sırası ve favoriyi taşır (görseller kopyalanmaz).
        courseNo: src.courseNo,
        favorite: src.favorite,
        description: src.description,
        descriptionI18n: jsonOrNull(src.descriptionI18n),
        allergens: src.allergens,
        calories: src.calories,
        prepMinutes: src.prepMinutes,
        saleWindow: jsonOrNull(src.saleWindow),
      },
    });
    // Kanal fiyatı ürün kimliğine bağlıdır. Kopyanın kendi hedefi olur.
    const channels = await tx.posChannelPrice.findMany({
      where: { target: `item:${src.id}`, branch: { businessId: src.businessId, archivedAt: null } },
      select: { branchId: true, channel: true, price: true },
    });
    if (channels.length) {
      await tx.posChannelPrice.createMany({ data: channels.map((c) => ({ ...c, accountId: access.accountId, target: `item:${item.id}` })) });
    }
    // Kur aynı anda değişirse kopya eski kurun fiyatıyla kalmasın.
    await lockLists(tx, src.businessId);
    const listed = await tx.posPriceListPrice.findMany({ where: { target: `item:${src.id}`, list: { businessId: src.businessId } }, select: { listId: true, price: true, foreignPrice: true } });
    if (listed.length) await tx.posPriceListPrice.createMany({ data: listed.map((l) => ({ ...l, accountId: access.accountId, target: `item:${item.id}` })) });
    if (src.prices.length) {
      await tx.posMenuItemPrice.createMany({ data: src.prices.map((p) => ({ accountId: access.accountId, itemId: item.id, branchId: p.branchId, price: p.price, available: p.available, taxRateBp: p.taxRateBp, updatedByName: who })) });
    }
    if (src.optionGroups.length) {
      await tx.posMenuItemOptionGroup.createMany({ data: src.optionGroups.map((g) => ({ accountId: access.accountId, itemId: item.id, groupId: g.groupId, sortOrder: g.sortOrder, showWhenOptionIds: g.showWhenOptionIds, hiddenOptionIds: g.hiddenOptionIds, hiddenBranchIds: g.hiddenBranchIds, minSelect: g.minSelect, maxSelect: g.maxSelect })) });
    }
    const suggestions = await tx.posItemSuggestion.findMany({ where: { itemId: src.id }, select: { suggestedItemId: true, sortOrder: true } });
    if (suggestions.length) {
      await tx.posItemSuggestion.createMany({ data: suggestions.map((s) => ({ ...s, accountId: access.accountId, businessId: src.businessId, itemId: item.id })) });
    }
    const tags = await tx.posMenuItemTag.findMany({ where: { itemId: src.id }, select: { tagId: true } });
    if (tags.length) await tx.posMenuItemTag.createMany({ data: tags.map((t) => ({ ...t, accountId: access.accountId, businessId: src.businessId, itemId: item.id })) });
    if (src.setSlots.length) {
      await tx.posSetMenuItemSlot.createMany({ data: src.setSlots.map((s) => ({ accountId: access.accountId, setItemId: item.id, slotId: s.slotId, alternativeGroup: s.alternativeGroup, sortOrder: s.sortOrder })) });
    }
    if (src.priceSchedules.length) {
      await tx.posMenuPriceSchedule.createMany({
        data: src.priceSchedules.map((s) => ({ accountId: access.accountId, businessId: src.businessId, itemId: item.id, branchId: s.branchId, price: s.price, effectiveFrom: s.effectiveFrom, reason: s.reason, createdById: access.membershipId, createdByName: who })),
      });
    }
    return item;
  }

  // ---- Satış özeti ----

  /** Ürünün son `days` gündeki satışı: toplam, gün gün (görülen şubeler). */
  itemSales(access: Access, id: string, days = 30, now = new Date()) {
    return this.db.run(access, async (tx) => {
      const item = await tx.posMenuItem.findUnique({ where: { id }, select: { id: true, businessId: true, productKey: true } });
      if (!item) throw new NotFoundException('Ürün bulunamadı.');
      const { today, day, scope, visible } = await this.readable(tx, access, item.businessId, now, days);
      if (!visible.length) return { days, today, quantity: 0, revenue: 0, receipts: 0, daily: [] };
      const rows = await tx.$queryRaw<{ day: Date; quantity: number; revenue: number; receipts: number }[]>(Prisma.sql`
        SELECT ${day} AS day,
          COALESCE(SUM(CASE WHEN s.type = 'RETURN' THEN -i.quantity ELSE i.quantity END), 0)::float8 AS quantity,
          COALESCE(SUM(CASE WHEN s.type = 'RETURN' THEN -i.total ELSE i.total END), 0)::float8 AS revenue,
          COUNT(DISTINCT s.id)::int AS receipts
        FROM sale_items i JOIN sales s ON s.id = i.sale_id
        WHERE ${scope} AND i.product_key = ${item.productKey}
        GROUP BY 1 ORDER BY 1`);
      const daily = rows.map((r) => ({ day: r.day.toISOString().slice(0, 10), quantity: Number(r.quantity), revenue: Number(r.revenue), receipts: Number(r.receipts) }));
      return {
        days, today,
        quantity: Math.round(daily.reduce((a, r) => a + r.quantity, 0) * 1000) / 1000,
        revenue: daily.reduce((a, r) => a + r.revenue, 0),
        receipts: daily.reduce((a, r) => a + r.receipts, 0),
        daily,
      };
    });
  }

  /** Kataloğun ürün başına son `days` gün satışı (kategori görünümünde adet ve pay sütunları). */
  menuSales(access: Access, businessId: string, days = 30, now = new Date()) {
    return this.db.run(access, async (tx) => {
      const { scope, visible } = await this.readable(tx, access, businessId, now, days);
      const items = await tx.posMenuItem.findMany({ where: { businessId }, select: { id: true, productKey: true } });
      if (!visible.length || !items.length) return { days, items: [] };
      const rows = await tx.$queryRaw<{ key: string; quantity: number; revenue: number }[]>(Prisma.sql`
        SELECT i.product_key AS key,
          COALESCE(SUM(CASE WHEN s.type = 'RETURN' THEN -i.quantity ELSE i.quantity END), 0)::float8 AS quantity,
          COALESCE(SUM(CASE WHEN s.type = 'RETURN' THEN -i.total ELSE i.total END), 0)::float8 AS revenue
        FROM sale_items i JOIN sales s ON s.id = i.sale_id
        WHERE ${scope} AND i.product_key = ANY(${items.map((i) => i.productKey)}::text[])
        GROUP BY 1`);
      const byKey = new Map(rows.map((r) => [r.key, r]));
      return {
        days,
        items: items.filter((i) => byKey.has(i.productKey)).map((i) => ({ itemId: i.id, quantity: Number(byKey.get(i.productKey)!.quantity), revenue: Number(byKey.get(i.productKey)!.revenue) })),
      };
    });
  }

  /** Kasada okutulup hiçbir üründe bulunamayan barkodlar, kişinin gördüğü şubelerden. */
  unknownBarcodes(access: Access, businessId: string) {
    return this.db.run(access, async (tx) => ({ days: UNKNOWN_DAYS, items: await unknownBarcodes(tx, businessId, await this.managedBranches(tx, access, businessId)) }));
  }

  /** Listede bir daha gösterilmez (menüye eklenmeyecek ürün); `hidden: false` geri alır. */
  hideBarcode(access: Access, businessId: string, barcode: string, hidden: boolean) {
    return this.db.run(access, async (tx) => {
      const branches = await this.managedBranches(tx, access, businessId);
      await tx.posUnknownBarcode.updateMany({ where: { branchId: { in: branches.map((b) => b.id) }, barcode }, data: { hidden } });
      return { ok: true };
    });
  }

  private async managedBranches(tx: Tx, access: Access, businessId: string) {
    await this.business(tx, businessId);
    const all = await tx.branch.findMany({ where: { businessId, archivedAt: null }, select: { id: true, businessId: true, name: true } });
    const visible = all.filter((b) => access.coversBranch(PERM, b));
    if (!access.coversBusiness(PERM, businessId) && !visible.length) throw new ForbiddenException('Bu işletmenin satış kataloğunu görme yetkiniz yok.');
    return visible;
  }

  /** Fiyatı satışta sorulan ama son 60 günde hep aynı yazılan ürünler: tek onayla fiyatı sabitlenir. */
  steadyPrices(access: Access, businessId: string, days = 60, now = new Date()) {
    return this.db.run(access, async (tx) => {
      this.assertBusiness(access, businessId);
      const { scope, day } = await this.readable(tx, access, businessId, now, days);
      const items = await steadyCandidates(tx, businessId);
      if (!items.length) return { days, items: [] };
      const rows = await tx.$queryRaw<(Omit<PriceDay, 'day'> & { day: Date })[]>(priceDays(day, scope, items.map((i) => i.productKey)));
      const found = steadyPrices(rows.map((r) => ({ ...r, day: r.day.toISOString().slice(0, 10) })), items);
      return { days, items: await applicable(tx, businessId, found, items) };
    }, { timeoutMs: 20_000 });
  }

  /** Fiyat sorulmaya devam etsin: bu fiyat bir daha önerilmez; `null` geri alır. Ürünün kendisi değişmez. */
  keepPrice(access: Access, businessId: string, itemId: string, price: number | null) {
    return this.db.run(access, async (tx) => {
      this.assertBusiness(access, businessId);
      const n = await tx.$executeRaw`UPDATE pos_menu_items SET kept_price = ${price}::int WHERE id = ${itemId}::uuid AND business_id = ${businessId}::uuid AND account_id = ${access.accountId}::uuid AND open_price AND archived_at IS NULL`;
      if (!n) throw new NotFoundException('Ürün bulunamadı.');
      return { ok: true };
    });
  }

  /** Kasada adı elle yazılıp sık satılan ürünler (son 60 gün): menüye eklenmeli ya da menüden seçilmeli. */
  customSales(access: Access, businessId: string, days = 60, now = new Date()) {
    return this.db.run(access, async (tx) => {
      const { scope, visible, day } = await this.readable(tx, access, businessId, now, days);
      if (!visible.length) return { days, items: [] };
      const rows = await tx.$queryRaw<(Omit<CustomDay, 'day'> & { day: Date })[]>(Prisma.sql`
        SELECT i.product_key AS key, max(i.name) AS name, ${day} AS day, i.unit_price AS price, i.tax_rate_bp AS "taxRateBp", count(DISTINCT s.id)::int AS sales
        FROM sale_items i JOIN sales s ON s.id = i.sale_id
        WHERE ${scope} AND s.type <> 'RETURN' AND i.unit_price > 0 AND NOT i.treat AND i.product_key LIKE ${CUSTOM_KEY_LIKE}
        GROUP BY i.product_key, 3, i.unit_price, i.tax_rate_bp`);
      if (!rows.length) return { days, items: [] };
      const { timezone } = await this.business(tx, businessId);
      const menu = await tx.posMenuItem.findMany({ where: { businessId, archivedAt: null }, select: { id: true, name: true, createdAt: true } });
      return { days, items: customSuggestions(rows.map((r) => ({ ...r, day: r.day.toISOString().slice(0, 10) })), menu.map((i) => ({ id: i.id, name: i.name, createdDay: localClock(i.createdAt, timezone).day }))) };
    }, { timeoutMs: 20_000 });
  }

  // ---- Kategori görseli ----

  async setCategoryImage(access: Access, id: string, file: ImageUpload | undefined) {
    if (!file || !file.buffer?.length) throw new BadRequestException('Görsel seçin.');
    if (file.size > MAX_ITEM_IMAGE_BYTES || file.buffer.length > MAX_ITEM_IMAGE_BYTES) {
      throw new PayloadTooLargeException({ statusCode: 413, code: 'FILE_TOO_LARGE', message: 'Kategori görseli en fazla 2 MB olabilir.' });
    }
    const image = detectImage(file.buffer);
    if (!image) throw bad('PHOTO_TYPE', tmsg('Yalnızca JPEG, PNG ya da WebP görsel yüklenebilir.'));
    const key = imageKeyFor(access.accountId, randomUUID(), image.ext);
    const before = await this.db.run(access, async (tx) => {
      const c = await tx.posMenuCategory.findUnique({ where: { id }, select: { id: true, name: true, businessId: true } });
      if (!c) throw new NotFoundException('Kategori bulunamadı.');
      this.assertBusiness(access, c.businessId);
      return c;
    });
    await saveImage(key, file.buffer);
    let old: string | null = null;
    try {
      await this.db.run(access, async (tx) => {
        old = (await tx.posMenuCategory.findUnique({ where: { id }, select: { imageKey: true } }))?.imageKey ?? null;
        await tx.posMenuCategory.update({ where: { id }, data: { imageKey: key } });
        await audit(tx, access, { action: 'pos.menu_category_image_set', entityType: 'PosMenuCategory', entityId: id, meta: { name: before.name } });
      });
    } catch (e) {
      await removeImage(key);
      throw e;
    }
    await removeImage(old);
    return { imageUrl: imageUrlOf(key) };
  }

  async removeCategoryImage(access: Access, id: string) {
    const old = await this.db.run(access, async (tx) => {
      const c = await tx.posMenuCategory.findUnique({ where: { id }, select: { id: true, name: true, businessId: true, imageKey: true } });
      if (!c) throw new NotFoundException('Kategori bulunamadı.');
      this.assertBusiness(access, c.businessId);
      if (!c.imageKey) return null;
      await tx.posMenuCategory.update({ where: { id }, data: { imageKey: null } });
      await audit(tx, access, { action: 'pos.menu_category_image_removed', entityType: 'PosMenuCategory', entityId: id, meta: { name: c.name } });
      return c.imageKey;
    });
    await removeImage(old);
    return { imageUrl: null };
  }

  // ---- menu2 (M40): ürünün kiosk görseli ----

  /** Kioskta ürün görselinden ayrı gösterilecek görsel; ürün görseliyle aynı klasör ve doğrulama. */
  async setItemKioskImage(access: Access, id: string, file: ImageUpload | undefined) {
    if (!file || !file.buffer?.length) throw new BadRequestException('Görsel seçin.');
    if (file.size > MAX_ITEM_IMAGE_BYTES || file.buffer.length > MAX_ITEM_IMAGE_BYTES) {
      throw new PayloadTooLargeException({ statusCode: 413, code: 'FILE_TOO_LARGE', message: 'Kiosk görseli en fazla 2 MB olabilir.' });
    }
    const image = detectImage(file.buffer);
    if (!image) throw bad('PHOTO_TYPE', tmsg('Yalnızca JPEG, PNG ya da WebP görsel yüklenebilir.'));
    const key = imageKeyFor(access.accountId, randomUUID(), image.ext);
    const before = await this.db.run(access, async (tx) => {
      const i = await tx.posMenuItem.findUnique({ where: { id }, select: { id: true, name: true, businessId: true } });
      if (!i) throw new NotFoundException('Ürün bulunamadı.');
      this.assertBusiness(access, i.businessId);
      return i;
    });
    await saveImage(key, file.buffer);
    let old: string | null = null;
    try {
      await this.db.run(access, async (tx) => {
        old = (await tx.posMenuItem.findUnique({ where: { id }, select: { kioskImageKey: true } }))?.kioskImageKey ?? null;
        await tx.posMenuItem.update({ where: { id }, data: { kioskImageKey: key } });
        await audit(tx, access, { action: 'pos.item_kiosk_image_set', entityType: 'PosMenuItem', entityId: id, meta: { name: before.name } });
      });
    } catch (e) {
      await removeImage(key);
      throw e;
    }
    await removeImage(old);
    return { kioskImageUrl: imageUrlOf(key) };
  }

  async removeItemKioskImage(access: Access, id: string) {
    const old = await this.db.run(access, async (tx) => {
      const i = await tx.posMenuItem.findUnique({ where: { id }, select: { id: true, name: true, businessId: true, kioskImageKey: true } });
      if (!i) throw new NotFoundException('Ürün bulunamadı.');
      this.assertBusiness(access, i.businessId);
      if (!i.kioskImageKey) return null;
      await tx.posMenuItem.update({ where: { id }, data: { kioskImageKey: null } });
      await audit(tx, access, { action: 'pos.item_kiosk_image_removed', entityType: 'PosMenuItem', entityId: id, meta: { name: i.name } });
      return i.kioskImageKey;
    });
    await removeImage(old);
    return { kioskImageUrl: null };
  }

  // ---- Kişi kartı: satış ekranı PIN'inin durumu ----

  /**
   * Kişi kartındaki "Satış ekranı PIN'i" satırı (A·P-129). PIN'in kendisi
   * yalnız özetiyle saklanır, hiçbir yanıtta dönmez; burada yalnız durumu.
   * `canManage`: bakan kişi PIN'i belirleyebilir, yenileyebilir ve
   * kaldırabilir (kural `pin-rights`tadır).
   */
  pinStatus(access: Access, membershipId: string) {
    return this.db.run(access, async (tx) => {
      const [m] = await membersWithAccess(tx, access.accountId, { ids: [membershipId] });
      if (!m) throw new NotFoundException('Kişi bulunamadı ya da pasif.');
      const branches = await tx.branch.findMany({ where: { archivedAt: null }, select: { id: true, businessId: true } });
      const sells = branches.filter((b) => m.access.coversBranch('POS_SELL', b));
      const canManage = pinRight(access, m, branches) === 'OK';
      // Yönetemediği kişinin PIN durumu gösterilmez (yalnız satış yetkisi olduğu).
      if (!canManage) {
        return { eligible: sells.length > 0, canManage: false, hasPin: null, qrOnly: null, locked: null, lockedUntil: null, pinSetAt: null, setByName: null, lastUsedAt: null };
      }
      const p = await tx.posStaffPin.findUnique({ where: { membershipId } });
      const now = Date.now();
      const locked = !!p?.lockedUntil && p.lockedUntil.getTime() > now;
      return {
        eligible: sells.length > 0,
        canManage,
        hasPin: !!p && !isQrOnly(p),
        qrOnly: isQrOnly(p),
        locked,
        lockedUntil: locked ? p!.lockedUntil : null,
        pinSetAt: p?.updatedAt ?? null,
        setByName: p?.setByName ?? null,
        lastUsedAt: p?.lastUsedAt ?? null,
      };
    });
  }

  // ---- Toplu fiyatın geri alınması ----

  private batchView(b: { id: string; source: string; reason: string | null; effectiveFrom: Date | null; entries: unknown; createdByName: string | null; createdAt: Date }) {
    const entries = (Array.isArray(b.entries) ? b.entries : []) as PriceBatchEntry[];
    const branches = entries.flatMap((e) => e.branches ?? []);
    return {
      id: b.id,
      source: b.source,
      reason: b.reason,
      effectiveFrom: b.effectiveFrom,
      createdByName: b.createdByName,
      createdAt: b.createdAt,
      itemCount: entries.length,
      priceCount: entries.filter((e) => e.newPrice !== undefined).length,
      taxCount: entries.filter((e) => e.newTaxRateBp !== undefined).length,
      scheduledCount: entries.filter((e) => !!e.scheduleId).length,
      branchPriceCount: branches.filter((c) => c.price).length,
      branchAvailabilityCount: branches.filter((c) => c.available).length,
    };
  }

  /** İşletmenin geri alınabilecek son toplu fiyat değişikliği (yoksa null). */
  lastBatch(access: Access, businessId: string) {
    this.assertBusiness(access, businessId);
    return this.db.run(access, async (tx) => {
      await this.business(tx, businessId);
      const b = await tx.posPriceBatch.findFirst({ where: { businessId, ...PRICE_BATCH }, orderBy: { createdAt: 'desc' } });
      return { batch: b && !b.undoneAt ? this.batchView(b) : null };
    });
  }

  async undoBatch(access: Access, id: string, now = new Date()) {
    const { result, publish } = await this.db.run(access, async (tx) => {
      const b = await tx.posPriceBatch.findFirst({ where: { id, ...PRICE_BATCH } });
      if (!b) throw new NotFoundException('Toplu değişiklik bulunamadı.');
      this.assertBusiness(access, b.businessId);
      await lockPriceBatches(tx, b.businessId);
      const claimed = await tx.posPriceBatch.updateMany({ where: { id, undoneAt: null }, data: { undoneAt: now } });
      if (!claimed.count) throw bad('POS_BATCH_UNDONE', tmsg('Bu toplu değişiklik zaten geri alındı.'));
      const latest = await tx.posPriceBatch.findFirst({ where: { businessId: b.businessId, ...PRICE_BATCH }, orderBy: { createdAt: 'desc' }, select: { id: true } });
      if (latest?.id !== b.id) throw bad('POS_BATCH_NOT_LATEST', tmsg('Yalnız en son toplu değişiklik geri alınır.'));
      // Zamanı gelmiş ileri tarihli fiyatlar önce uygulanır; geri alma onları da kapsar.
      await applyDuePrices(tx, access.accountId, b.businessId, now);
      const who = await actorName(tx, access);
      const a = { accountId: access.accountId, businessId: b.businessId, changedById: access.membershipId, changedByName: who };
      const reason = 'Toplu değişiklik geri alındı';
      let prices = 0;
      let taxes = 0;
      let cancelled = 0;
      const skipped: string[] = [];
      const all = (Array.isArray(b.entries) ? b.entries : []) as unknown as PriceBatchEntry[];
      // Bekleyen ileri tarihli fiyatlar iptal edilir; uygulanmış olanların fiyatı geri alınır.
      const ownIds = async (ids: { id: string; itemId: string }[]) => {
        const rows = new Map((await tx.posMenuPriceSchedule.findMany({ where: { id: { in: ids.map((x) => x.id) }, businessId: b.businessId }, select: { id: true, itemId: true } })).map((x) => [x.id, x.itemId]));
        return ids.filter((x) => rows.get(x.id) === x.itemId).map((x) => x.id);
      };
      const schedules = await ownIds(all.flatMap((e) => (e.scheduleId ? [{ id: e.scheduleId, itemId: e.itemId }] : [])));
      const stopped = new Set(schedules.length ? (await tx.posMenuPriceSchedule.updateManyAndReturn({ where: { id: { in: schedules }, appliedAt: null, cancelledAt: null }, data: { cancelledAt: now }, select: { id: true } })).map((x) => x.id) : []);
      const done = new Set(schedules.length ? (await tx.posMenuPriceSchedule.findMany({ where: { id: { in: schedules }, appliedAt: { not: null } }, select: { id: true } })).map((x) => x.id) : []);
      let branchPrices = 0;
      let branchAvailability = 0;
      const branchSkipped: BranchUndoSkip[] = [];
      const touched = new Set<string>();
      const branchOf = new Map((await tx.branch.findMany({ where: { businessId: b.businessId }, select: { id: true, businessId: true, name: true } })).map((x) => [x.id, x]));
      let items = await pricedItems(tx, a, all.map((e) => e.itemId));
      const unlock = await this.lockBranchRows(tx, access, all.filter((e) => items.has(e.itemId)), branchOf);
      // Şube satırları kilitlenirken kaydedilmiş fiyatlar da görülsün.
      if (unlock) items = await pricedItems(tx, a, all.map((e) => e.itemId));
      const entries = all.filter((e) => items.has(e.itemId));
      const w = await PriceWriter.open(tx, a);
      const rates: { id: string; rate: number }[] = [];
      const revived: { id: string; itemId: string }[] = [];
      const rows: ChangeRow[] = [];
      for (const e of entries) {
        const item = items.get(e.itemId)!;
        const restore = (list: BranchBatchChange[]) => {
          for (const c of list) {
            const branch = branchOf.get(c.branchId);
            if (!branch) continue;
            const res = this.restoreBranch(w, access, a, item, branch, c, reason, now, `undo-sube-${b.id}`);
            branchPrices += res.price;
            branchAvailability += res.available;
            if (res.price || res.available) touched.add(branch.id);
            rows.push(...rowsOf({ item: item.name, branchId: branch.id }, { price: c.price?.to, available: c.available?.to }, { price: res.price ? c.price!.from : undefined, available: res.available ? c.available!.from : undefined }));
            if (res.skipped.length) {
              branchSkipped.push(...res.skipped);
              skipped.push(`${item.name} (${branch.name})`);
            }
          }
        };
        // Kendi fiyatına dönen şube ana fiyattan önce yazılır: o şubenin geçmişine ara fiyat girmez.
        const own = (e.branches ?? []).filter((c) => typeof c.price?.from === 'number');
        restore(own);
        const applied = !e.scheduleId || done.has(e.scheduleId);
        if (e.scheduleId) {
          const count = stopped.has(e.scheduleId);
          if (count) cancelled += 1;
          // Sonradan başka bir fiyat yazılmışsa öncekini yeniden etkinleştirme.
          if (count || (applied && item.price === e.newPrice)) revived.push(...(e.replacedIds ?? []).map((id) => ({ id, itemId: item.id })));
        }
        if (applied && e.newPrice !== undefined && item.price !== e.price) {
          if (item.price === e.newPrice) {
            w.setDefault(a, item, e.price, { reason, at: now, tag: `undo-${b.id}` });
            rows.push({ item: item.name, field: 'price', before: e.newPrice, after: e.price });
            prices += 1;
          } else skipped.push(item.name);
        }
        if (e.newTaxRateBp !== undefined && item.taxRateBp !== e.taxRateBp) {
          if (!item.fiscalTaxGroupId && item.taxRateBp === e.newTaxRateBp) {
            rates.push({ id: item.id, rate: e.taxRateBp });
            rows.push({ item: item.name, field: 'taxRateBp', before: e.newTaxRateBp, after: e.taxRateBp });
            taxes += 1;
          } else if (!skipped.includes(item.name)) skipped.push(item.name);
        }
        restore((e.branches ?? []).filter((c) => !own.includes(c)));
      }
      if (revived.length && b.effectiveFrom) {
        await tx.posMenuPriceSchedule.updateMany({ where: { id: { in: await ownIds(revived) }, effectiveFrom: b.effectiveFrom, appliedAt: null }, data: { cancelledAt: null } });
      }
      await w.flush();
      await saveTaxRates(tx, a, rates, who);
      if (unlock) await unlock();
      if (b.effectiveFrom && b.effectiveFrom <= now) await applyDuePrices(tx, access.accountId, b.businessId, now);
      await tx.posPriceBatch.update({ where: { id: b.id }, data: { undoneByName: who } });
      await audit(tx, access, { action: 'pos.prices_bulk_undone', entityType: 'Business', entityId: b.businessId, meta: { batchId: b.id, prices, taxes, cancelled, skipped: skipped.length, branchPrices, branchAvailability, branchSkipped: branchSkipped.length, ...changeRows(rows) } });
      return { result: { prices, taxes, cancelled, skipped, branchPrices, branchAvailability, branchSkipped }, publish: [...touched] };
    }, { timeoutMs: 60_000 });
    if (publish.length) this.events?.publish(publish, { type: 'menu' });
    return result;
  }

  /**
   * Geri alınacak şube satırlarını kilitler (ürünler `pricedItems` ile kilitli):
   * tam bu sırada elle yazılan fiyat ya önce görülür (ezilmez) ya da geri
   * almadan sonra yazılır. Olmayan şube satırı da kilitlenebilsin diye boş
   * açılır; dönen işlev boş kalanları siler (şubenin personel puanı ya da KDV oranı duran satır
   * kalır). Kilitlenecek satır yoksa null.
   */
  private async lockBranchRows(tx: Tx, access: Access, entries: PriceBatchEntry[], branchOf: Map<string, { id: string; businessId: string }>) {
    const pairs = entries.flatMap((e) => (e.branches ?? []).map((c) => ({ item: e.itemId, branch: c.branchId }))).filter((p) => {
      const branch = branchOf.get(p.branch);
      return !!branch && access.coversBranch(PERM, branch);
    });
    if (!pairs.length) return null;
    const rows = Prisma.sql`jsonb_to_recordset(${JSON.stringify(pairs)}::jsonb) AS v(item uuid, branch uuid)`;
    await tx.$executeRaw`
      INSERT INTO pos_menu_item_prices (id, account_id, item_id, branch_id, created_at, updated_at)
      SELECT gen_random_uuid(), ${access.accountId}::uuid, v.item, v.branch, ${new Date()}::timestamp, ${new Date()}::timestamp FROM ${rows} ORDER BY v.item, v.branch
      ON CONFLICT (item_id, branch_id) DO NOTHING`;
    await tx.$executeRaw`
      SELECT p.id FROM ${rows} JOIN pos_menu_item_prices p ON p.item_id = v.item AND p.branch_id = v.branch
      WHERE p.account_id = ${access.accountId}::uuid ORDER BY p.item_id, p.branch_id FOR UPDATE OF p`;
    return async () => {
      // `CASE`: bkz. applyBranchPrices.
      await tx.$executeRaw`
        DELETE FROM pos_menu_item_prices p USING ${rows}
        WHERE p.item_id = v.item AND p.branch_id = v.branch AND p.account_id = ${access.accountId}::uuid
          AND CASE WHEN p.staff_points IS NULL AND p.tax_rate_bp IS NULL AND p.price IS NULL AND p.available THEN true ELSE false END`;
    };
  }

  /**
   * Bir şube satırını dosyadan önceki hâline döndürür. Fiyat ve satış durumu
   * ayrı bakılır: dosyanın yazdığı değer duruyorsa döner, sonradan değişmişse
   * kalır ve bildirilir. Zaten eski hâlindeyse yapacak iş yoktur.
   */
  private restoreBranch(w: PriceWriter, access: Access, a: PriceActor, item: PricedItem, branch: { id: string; businessId: string; name: string }, c: BranchBatchChange, reason: string, now: Date, tag: string) {
    const row = item.prices.find((p) => p.branchId === branch.id);
    const current = { price: row?.price ?? null, available: row?.available ?? true };
    const next = { ...current };
    const skipped: BranchUndoSkip[] = [];
    const covered = access.coversBranch(PERM, branch);
    const check = <T extends number | boolean | null>(field: 'price' | 'available', change: { from: T; to: T } | undefined, value: T): boolean => {
      if (!change || value === change.from) return false;
      if (covered && value === change.to) return true;
      skipped.push({ itemId: item.id, itemName: item.name, branchId: branch.id, branchName: branch.name, field, ...(covered
        ? { reason: 'CHANGED', previous: change.from, imported: change.to, current: value }
        : { reason: 'NO_ACCESS', previous: null, imported: null, current: null }) });
      return false;
    };
    const price = check('price', c.price, current.price);
    const available = check('available', c.available, current.available);
    if (price) next.price = c.price!.from;
    if (available) next.available = c.available!.from;
    if (price || available) w.restoreBranch(a, item, branch.id, next, { reason, at: now, tag });
    return { price: price ? 1 : 0, available: available ? 1 : 0, skipped };
  }
}

/** Toplu değişikliği kaydeder (değişen ürün yoksa yazılmaz). */
export async function recordPriceBatch(
  tx: Tx,
  access: Access,
  v: { businessId: string; source: 'BULK' | 'IMPORT'; reason: string | null; effectiveFrom: Date | null; createdByName: string | null; entries: PriceBatchEntry[] },
): Promise<string | null> {
  if (!v.entries.length) return null;
  const row = await tx.posPriceBatch.create({
    data: {
      accountId: access.accountId,
      businessId: v.businessId,
      source: v.source,
      reason: v.reason,
      effectiveFrom: v.effectiveFrom,
      entries: v.entries as unknown as Prisma.InputJsonValue,
      createdById: access.membershipId,
      createdByName: v.createdByName,
    },
  });
  return row.id;
}
