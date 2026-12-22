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
import { addDays, localClock } from '../common/clock';
import { PrismaService, Tx } from '../db/prisma.service';
import { productKeyOf } from '../sales/normalized';
import { actorName } from '../stock/stock-common';
import { detectImage } from '../workforce/task-photo-storage';
import { effectivePrice } from './catalog.service';
import { imageKeyFor, imageUrlOf, MAX_ITEM_IMAGE_BYTES, removeImage, saveImage } from './catalog-extras';
import type { ImageUpload } from './catalog-tools.service';
import { CopyCategoryDto } from './d1b.dto';
import { PosEventsService } from './events.service';
import { membersWithAccess } from './members';
import { applyDefaultPrice, applyDuePrices, PriceActor } from './price-schedule';
import { recordPriceChanges } from './sales-bridge';
import { tmsg } from '../i18n/msg';

const PERM = 'POS_MANAGE';
const bad = (code: string, message: string) => new BadRequestException({ statusCode: 400, code, message });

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
      const copy = await this.copyItemIn(tx, access, id, src.menuCategoryId, await actorName(tx, access));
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
          courseNo: c.courseNo,
        },
      });
      let items = 0;
      if (dto.withItems !== false) {
        const who = await actorName(tx, access);
        const list = await tx.posMenuItem.findMany({ where: { menuCategoryId: id, archivedAt: null }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }], select: { id: true } });
        for (const it of list) {
          await this.copyItemIn(tx, access, it.id, row.id, who);
          items += 1;
        }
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
        // menu2: kopya açıklama, alerjen, kalori, servis sırası ve favoriyi taşır (görseller kopyalanmaz).
        courseNo: src.courseNo,
        favorite: src.favorite,
        description: src.description,
        descriptionI18n: jsonOrNull(src.descriptionI18n),
        allergens: src.allergens,
        calories: src.calories,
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
    if (src.prices.length) {
      await tx.posMenuItemPrice.createMany({ data: src.prices.map((p) => ({ accountId: access.accountId, itemId: item.id, branchId: p.branchId, price: p.price, available: p.available, updatedByName: who })) });
    }
    if (src.optionGroups.length) {
      await tx.posMenuItemOptionGroup.createMany({ data: src.optionGroups.map((g) => ({ accountId: access.accountId, itemId: item.id, groupId: g.groupId, sortOrder: g.sortOrder, showWhenOptionIds: g.showWhenOptionIds, hiddenOptionIds: g.hiddenOptionIds })) });
    }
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
   * `canManage`: bakan kişi bu kişinin satış yaptığı şubelerden birini
   * POS_MANAGE ile kapsıyor (PIN belirle/yenile/kaldır yapabilir).
   */
  pinStatus(access: Access, membershipId: string) {
    return this.db.run(access, async (tx) => {
      const [m] = await membersWithAccess(tx, access.accountId, { ids: [membershipId] });
      if (!m) throw new NotFoundException('Kişi bulunamadı ya da pasif.');
      const branches = await tx.branch.findMany({ where: { archivedAt: null }, select: { id: true, businessId: true } });
      const sells = branches.filter((b) => m.access.coversBranch('POS_SELL', b));
      const canManage = sells.some((b) => access.coversBranch(PERM, b));
      // Yönetemediği kişinin PIN durumu gösterilmez (yalnız satış yetkisi olduğu).
      if (!canManage) {
        return { eligible: sells.length > 0, canManage: false, hasPin: null, locked: null, lockedUntil: null, pinSetAt: null, setByName: null, lastUsedAt: null };
      }
      const p = await tx.posStaffPin.findUnique({ where: { membershipId } });
      const now = Date.now();
      const locked = !!p?.lockedUntil && p.lockedUntil.getTime() > now;
      return {
        eligible: sells.length > 0,
        canManage,
        hasPin: !!p,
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
      const b = await tx.posPriceBatch.findFirst({ where: { businessId }, orderBy: { createdAt: 'desc' } });
      return { batch: b && !b.undoneAt ? this.batchView(b) : null };
    });
  }

  undoBatch(access: Access, id: string, now = new Date()) {
    return this.db.run(access, async (tx) => {
      const b = await tx.posPriceBatch.findUnique({ where: { id } });
      if (!b) throw new NotFoundException('Toplu değişiklik bulunamadı.');
      this.assertBusiness(access, b.businessId);
      await lockPriceBatches(tx, b.businessId);
      const claimed = await tx.posPriceBatch.updateMany({ where: { id, undoneAt: null }, data: { undoneAt: now } });
      if (!claimed.count) throw bad('POS_BATCH_UNDONE', tmsg('Bu toplu değişiklik zaten geri alındı.'));
      const latest = await tx.posPriceBatch.findFirst({ where: { businessId: b.businessId }, orderBy: { createdAt: 'desc' }, select: { id: true } });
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
      let branchPrices = 0;
      let branchAvailability = 0;
      const branchSkipped: BranchUndoSkip[] = [];
      const touched = new Set<string>();
      const branchOf = new Map((await tx.branch.findMany({ where: { businessId: b.businessId }, select: { id: true, businessId: true, name: true } })).map((x) => [x.id, x]));
      const entries = (Array.isArray(b.entries) ? b.entries : []) as unknown as PriceBatchEntry[];
      const unlock = await this.lockForUndo(tx, access, b.businessId, entries, branchOf);
      for (const e of entries) {
        const load = () => tx.posMenuItem.findFirst({ where: { id: e.itemId, businessId: b.businessId }, include: { prices: true } });
        let item = await load();
        if (!item) continue;
        const restore = async (list: BranchBatchChange[]) => {
          for (const c of list) {
            const branch = branchOf.get(c.branchId);
            if (!branch) continue;
            const res = await this.restoreBranch(tx, access, a, item!, branch, c, reason, now, `undo-sube-${b.id}`);
            branchPrices += res.price;
            branchAvailability += res.available;
            if (res.price || res.available) touched.add(branch.id);
            if (res.skipped.length) {
              branchSkipped.push(...res.skipped);
              skipped.push(`${item!.name} (${branch.name})`);
            }
          }
        };
        // Kendi fiyatına dönen şube ana fiyattan önce yazılır: o şubenin geçmişine ara fiyat girmez.
        const own = (e.branches ?? []).filter((c) => typeof c.price?.from === 'number');
        if (own.length) {
          await restore(own);
          item = (await load())!;
        }
        let applied = !e.scheduleId;
        if (e.scheduleId) {
          const where = { id: e.scheduleId, itemId: item.id, businessId: b.businessId };
          const c = await tx.posMenuPriceSchedule.updateMany({ where: { ...where, appliedAt: null, cancelledAt: null }, data: { cancelledAt: now } });
          cancelled += c.count;
          applied = !!(await tx.posMenuPriceSchedule.findFirst({ where, select: { appliedAt: true } }))?.appliedAt;
          // Sonradan başka bir fiyat yazılmışsa öncekini yeniden etkinleştirme.
          if ((c.count || (applied && item.price === e.newPrice)) && e.replacedIds?.length && b.effectiveFrom) {
            await tx.posMenuPriceSchedule.updateMany({
              where: { id: { in: e.replacedIds }, itemId: item.id, businessId: b.businessId, effectiveFrom: b.effectiveFrom, appliedAt: null },
              data: { cancelledAt: null },
            });
          }
        }
        if (applied && e.newPrice !== undefined && item.price !== e.price) {
          if (item.price === e.newPrice) {
            await applyDefaultPrice(tx, a, item, e.price, reason, now, `undo-${b.id}`);
            prices += 1;
          } else skipped.push(item.name);
        }
        if (e.newTaxRateBp !== undefined && item.taxRateBp !== e.taxRateBp) {
          if (!item.fiscalTaxGroupId && item.taxRateBp === e.newTaxRateBp) {
            await tx.posMenuItem.update({ where: { id: item.id }, data: { taxRateBp: e.taxRateBp, updatedByName: who } });
            taxes += 1;
          } else if (!skipped.includes(item.name)) skipped.push(item.name);
        }
        const rest = (e.branches ?? []).filter((c) => !own.includes(c));
        if (rest.length) {
          item = (await load())!;
          await restore(rest);
        }
      }
      await unlock();
      if (b.effectiveFrom && b.effectiveFrom <= now) await applyDuePrices(tx, access.accountId, b.businessId, now);
      await tx.posPriceBatch.update({ where: { id: b.id }, data: { undoneByName: who } });
      await audit(tx, access, { action: 'pos.prices_bulk_undone', entityType: 'Business', entityId: b.businessId, meta: { batchId: b.id, prices, taxes, cancelled, skipped: skipped.length, branchPrices, branchAvailability, branchSkipped: branchSkipped.length } });
      if (touched.size) this.events?.publish([...touched], { type: 'menu' });
      return { prices, taxes, cancelled, skipped, branchPrices, branchAvailability, branchSkipped };
    });
  }

  /**
   * Geri alınacak ürünleri ve şube satırlarını kilitler: tam bu sırada elle
   * yazılan fiyat ya önce görülür (ezilmez) ya da geri almadan sonra yazılır.
   * Olmayan şube satırı da kilitlenebilsin diye boş açılır; dönen işlev boş
   * kalanları siler (şubenin personel puanı duran satır kalır).
   */
  private async lockForUndo(tx: Tx, access: Access, businessId: string, entries: PriceBatchEntry[], branchOf: Map<string, { id: string; businessId: string }>) {
    const locked = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM pos_menu_items WHERE business_id = ${businessId}::uuid AND id = ANY(${entries.map((e) => e.itemId)}::uuid[]) ORDER BY id FOR NO KEY UPDATE`;
    const items = new Set(locked.map((r) => r.id));
    const pairs = entries
      .filter((e) => items.has(e.itemId))
      .flatMap((e) => (e.branches ?? []).map((c) => ({ itemId: e.itemId, branchId: c.branchId })))
      .filter((p) => {
        const branch = branchOf.get(p.branchId);
        return !!branch && access.coversBranch(PERM, branch);
      });
    if (!pairs.length) return async () => undefined;
    await tx.posMenuItemPrice.createMany({ data: pairs.map((p) => ({ accountId: access.accountId, ...p })), skipDuplicates: true });
    const where = { itemId: { in: [...new Set(pairs.map((p) => p.itemId))] }, branchId: { in: [...new Set(pairs.map((p) => p.branchId))] } };
    await tx.$queryRaw`
      SELECT id FROM pos_menu_item_prices WHERE item_id = ANY(${where.itemId.in}::uuid[]) AND branch_id = ANY(${where.branchId.in}::uuid[]) ORDER BY id FOR UPDATE`;
    return async () => {
      await tx.posMenuItemPrice.deleteMany({ where: { ...where, price: null, available: true, staffPoints: null } });
    };
  }

  /**
   * Bir şube satırını dosyadan önceki hâline döndürür. Fiyat ve satış durumu
   * ayrı bakılır: dosyanın yazdığı değer duruyorsa döner, sonradan değişmişse
   * kalır ve bildirilir. Zaten eski hâlindeyse yapacak iş yoktur.
   */
  private async restoreBranch(
    tx: Tx,
    access: Access,
    a: PriceActor,
    item: { id: string; name: string; code: string | null; price: number; active: boolean; archivedAt: Date | null; prices: { branchId: string; price: number | null; available: boolean }[] },
    branch: { id: string; businessId: string; name: string },
    c: BranchBatchChange,
    reason: string,
    now: Date,
    tag: string,
  ) {
    const row = item.prices.find((p) => p.branchId === branch.id);
    const current = { price: row?.price ?? null, available: row?.available ?? true };
    const next = { ...current };
    const skipped: BranchUndoSkip[] = [];
    const covered = access.coversBranch(PERM, branch);
    const check = <T extends number | boolean | null>(field: 'price' | 'available', change: { from: T; to: T } | undefined, value: T): boolean => {
      if (!change || value === change.from) return false;
      if (covered && value === change.to) return true;
      skipped.push({ itemId: item.id, itemName: item.name, branchId: branch.id, branchName: branch.name, field, reason: covered ? 'CHANGED' : 'NO_ACCESS', previous: change.from, imported: change.to, current: value });
      return false;
    };
    const price = check('price', c.price, current.price);
    const available = check('available', c.available, current.available);
    if (price) next.price = c.price!.from;
    if (available) next.available = c.available!.from;
    if (price || available) {
      // Satır `lockForUndo` ile hazır ve kilitli; boş kalanı işin sonunda silinir.
      await tx.posMenuItemPrice.update({ where: { itemId_branchId: { itemId: item.id, branchId: branch.id } }, data: { ...next, updatedByName: a.changedByName } });
      await recordPriceChanges(tx, a, [
        {
          branchId: branch.id, externalId: `pos:${item.id}:${branch.id}:${tag}`, productName: item.name, productCode: item.code, category: null,
          oldPrice: effectivePrice(item, current).price, newPrice: effectivePrice(item, next).price, reason, changedById: a.changedById, changedByName: a.changedByName, changedAt: now,
        },
      ]);
    }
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
