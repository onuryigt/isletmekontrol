/**
 * Katalogda toplu ürün işlemleri: seçili ürünleri başka kategoriye taşıma,
 * arşivleme ve arşivden çıkarma. Hepsi tek işlemde yapılır; her ürün için
 * tek tek değişiklik kaydı düşülür (ürün geçmişi toplu işte de eksiksiz).
 *
 * Arşivden çıkarmada kısa kodu ya da barkodu o arada başka satıştaki ürüne
 * verilmiş ürünler atlanır ve nedeniyle bildirilir; geri kalanı çıkarılır.
 */
import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';

import { Access } from '../access/access';
import { auditMany } from '../audit/audit';
import { idList } from '../db/id-list';
import { PrismaService, Tx } from '../db/prisma.service';
import { actorName } from '../stock/stock-common';
import { openBusiness, selectedIds } from './bulk-selection';
import { BARCODE_ORDER } from './catalog-extras';
import { BulkItemsDto, BulkMoveDto } from './catalog-bulk.dto';
import { byItem } from './catalog-rows';
import { trackMenu } from './menu-changes';
import { lockItems } from './price-writer';

const PERM = 'POS_MANAGE';
/** Binlerce ürün birkaç sorguda yazılır; süre yine de varsayılan 5 saniyeye bırakılmaz. */
const LONG = { timeoutMs: 60_000 };

export interface BulkSkip {
  id: string;
  name: string;
  reason: string;
}

@Injectable()
export class PosCatalogBulkService {
  constructor(private readonly db: PrismaService) {}

  private assertBusiness(access: Access, businessId: string) {
    if (!access.coversBusiness(PERM, businessId)) throw new ForbiddenException('Bu işletmenin satış kataloğunu düzenleme yetkiniz yok.');
  }

  /** İstenen ürünler, kilitli; biri bu işletmede değilse hiçbirine dokunmadan 404. */
  private async items(tx: Tx, access: Access, dto: BulkItemsDto) {
    await openBusiness(tx, dto.businessId);
    const ids = await selectedIds(tx, access.accountId, dto);
    await lockItems(tx, access.accountId, ids);
    return tx.posMenuItem.findMany({
      where: { businessId: dto.businessId, id: { in: ids } },
      select: { id: true, name: true, code: true, barcode: true, archivedAt: true, menuCategoryId: true, sortOrder: true },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    });
  }

  /** Arşiv durumunu tek sorguda yazar. */
  private async setArchived(tx: Tx, access: Access, businessId: string, ids: string[], at: Date | null, name: string | null) {
    if (!ids.length) return;
    await trackMenu(tx, { accountId: access.accountId, businessId }, { id: access.membershipId, name }, ids, () => tx.$executeRaw`
      UPDATE pos_menu_items i SET archived_at = ${at}::timestamp, updated_by_name = ${name}, updated_at = ${new Date()}::timestamp
      FROM ${idList(ids)} WHERE i.id = w.id AND i.account_id = ${access.accountId}::uuid AND i.business_id = ${businessId}::uuid`);
  }

  move(access: Access, dto: BulkMoveDto) {
    this.assertBusiness(access, dto.businessId);
    return this.db.run(access, async (tx) => {
      const rows = await this.items(tx, access, dto);
      const target = await tx.posMenuCategory.findFirst({ where: { id: dto.menuCategoryId, businessId: dto.businessId }, select: { id: true, name: true, archivedAt: true } });
      if (!target || target.archivedAt) throw new BadRequestException({ statusCode: 400, code: 'POS_CATEGORY_INVALID', message: 'Hedef kategori bulunamadı ya da arşivde.' });
      const moving = rows.filter((r) => r.menuCategoryId !== target.id);
      if (!moving.length) return { moved: 0, category: target.name };
      // Taşınan ürünler hedef kategorinin sonuna, kendi aralarındaki sırayla eklenir.
      const last = await tx.posMenuItem.aggregate({ where: { businessId: dto.businessId, menuCategoryId: target.id }, _max: { sortOrder: true } });
      const next = (last._max.sortOrder ?? -1) + 1;
      const order = moving.map((r, i) => ({ id: r.id, at: next + i }));
      await tx.$executeRaw`
        UPDATE pos_menu_items i SET menu_category_id = ${target.id}::uuid, sort_order = v.at, updated_by_name = ${await actorName(tx, access)}, updated_at = ${new Date()}::timestamp
        FROM jsonb_to_recordset(${JSON.stringify(order)}::jsonb) AS v(id uuid, at int)
        WHERE i.id = v.id AND i.account_id = ${access.accountId}::uuid AND i.business_id = ${dto.businessId}::uuid`;
      await auditMany(tx, access, moving.map((r) => ({ action: 'pos.item_updated', entityType: 'PosMenuItem', entityId: r.id, meta: { name: r.name, bulk: 'move', fromCategoryId: r.menuCategoryId, toCategoryId: target.id } })));
      return { moved: moving.length, category: target.name };
    }, LONG);
  }

  archive(access: Access, dto: BulkItemsDto) {
    this.assertBusiness(access, dto.businessId);
    return this.db.run(access, async (tx) => {
      const rows = (await this.items(tx, access, dto)).filter((r) => !r.archivedAt);
      await this.setArchived(tx, access, dto.businessId, rows.map((r) => r.id), new Date(), await actorName(tx, access));
      await auditMany(tx, access, rows.map((r) => ({ action: 'pos.item_archived', entityType: 'PosMenuItem', entityId: r.id, meta: { name: r.name, bulk: true } })));
      return { archived: rows.length, ids: rows.map((r) => r.id) };
    }, LONG);
  }

  unarchive(access: Access, dto: BulkItemsDto) {
    this.assertBusiness(access, dto.businessId);
    return this.db.run(access, async (tx) => {
      const rows = (await this.items(tx, access, dto)).filter((r) => r.archivedAt);
      const taken = await this.takenCodes(tx, dto.businessId);
      const restored: typeof rows = [];
      const skipped: BulkSkip[] = [];
      // Sırayla: az önce geri alınan ürünün kodu ve barkodu sonrakiler için dolu sayılır.
      for (const r of rows) {
        const reason = taken.clash(r);
        if (reason) skipped.push({ id: r.id, name: r.name, reason });
        else {
          taken.add(r);
          restored.push(r);
        }
      }
      await this.setArchived(tx, access, dto.businessId, restored.map((r) => r.id), null, await actorName(tx, access));
      await auditMany(tx, access, restored.map((r) => ({ action: 'pos.item_restored', entityType: 'PosMenuItem', entityId: r.id, meta: { name: r.name, bulk: true } })));
      return { restored: restored.length, ids: restored.map((r) => r.id), skipped };
    }, LONG);
  }

  /**
   * Satıştaki ürünlerin kısa kodları ve barkodları (ek barkod ve porsiyon dahil),
   * bir kez okunur; ek barkodun ürünü ayrı eşlenir (bkz. catalog-rows). Kurallar `checkUnique` ve `barcodeOwner` ile aynıdır.
   */
  private async takenCodes(tx: Tx, businessId: string) {
    const [live, extras, portions] = await Promise.all([
      tx.posMenuItem.findMany({ where: { businessId, archivedAt: null }, select: { id: true, name: true, code: true, barcode: true } }),
      tx.posMenuItemBarcode.findMany({ where: { businessId }, orderBy: BARCODE_ORDER, select: { itemId: true, barcode: true } }),
      tx.posOption.findMany({ where: { archivedAt: null, barcode: { not: null }, group: { businessId } }, select: { name: true, barcode: true } }),
    ]);
    const extraOf = byItem(extras);
    const codes = new Map<string, string>();
    const barcodes = new Map<string, string>();
    const set = (key: string | null, owner: string) => key && !barcodes.has(key) && barcodes.set(key, owner);
    const add = (r: { id: string; name: string; code: string | null; barcode: string | null }) => {
      if (r.code && !codes.has(r.code.toLowerCase())) codes.set(r.code.toLowerCase(), r.name);
      set(r.barcode, `"${r.name}" ürününde`);
      for (const b of extraOf(r.id)) set(b.barcode, `"${r.name}" ürününde (ek barkod)`);
    };
    for (const r of live) add(r);
    for (const p of portions) set(p.barcode, `"${p.name}" porsiyonunda`);
    /** Arşivdeki ürünün kodu ya da barkodlarından biri satıştaki başka üründe mi. */
    const clash = (r: { id: string; code: string | null; barcode: string | null }) => {
      const owner = r.code && codes.get(r.code.toLowerCase());
      if (owner) return `${r.code} kısa kodu "${owner}" ürününde kullanılıyor.`;
      for (const code of [...(r.barcode ? [r.barcode] : []), ...extraOf(r.id).map((b) => b.barcode)]) {
        const at = barcodes.get(code);
        if (at) return `${code} barkodu ${at} kullanılıyor.`;
      }
      return null;
    };
    return { add, clash };
  }
}
