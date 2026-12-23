/**
 * Katalogda toplu ürün işlemleri: seçili ürünleri başka kategoriye taşıma,
 * arşivleme ve arşivden çıkarma. Hepsi tek işlemde yapılır; her ürün için
 * tek tek değişiklik kaydı düşülür (ürün geçmişi toplu işte de eksiksiz).
 *
 * Arşivden çıkarmada kısa kodu ya da barkodu o arada başka satıştaki ürüne
 * verilmiş ürünler atlanır ve nedeniyle bildirilir; geri kalanı çıkarılır.
 */
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { actorName } from '../stock/stock-common';
import { barcodeOwner } from './catalog-extras';
import { BulkItemsDto, BulkMoveDto } from './catalog-bulk.dto';
import { escapeLike } from '../db/tr-search';

const PERM = 'POS_MANAGE';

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

  /** İstenen ürünler bu işletmede mi; değilse hiçbirine dokunmadan 404. */
  private async items(tx: Tx, dto: BulkItemsDto) {
    const business = await tx.business.findFirst({ where: { id: dto.businessId, archivedAt: null }, select: { id: true } });
    if (!business) throw new NotFoundException('İşletme bulunamadı.');
    const rows = await tx.posMenuItem.findMany({
      where: { businessId: dto.businessId, id: { in: dto.ids } },
      select: { id: true, name: true, code: true, barcode: true, archivedAt: true, menuCategoryId: true, sortOrder: true, barcodes: { select: { barcode: true } } },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    });
    if (rows.length !== dto.ids.length) throw new NotFoundException('Seçili ürünlerden bazıları bulunamadı; sayfayı yenileyip yeniden deneyin.');
    return rows;
  }

  move(access: Access, dto: BulkMoveDto) {
    this.assertBusiness(access, dto.businessId);
    return this.db.run(access, async (tx) => {
      const rows = await this.items(tx, dto);
      const target = await tx.posMenuCategory.findFirst({ where: { id: dto.menuCategoryId, businessId: dto.businessId }, select: { id: true, name: true, archivedAt: true } });
      if (!target || target.archivedAt) throw new BadRequestException({ statusCode: 400, code: 'POS_CATEGORY_INVALID', message: 'Hedef kategori bulunamadı ya da arşivde.' });
      const moving = rows.filter((r) => r.menuCategoryId !== target.id);
      if (!moving.length) return { moved: 0, category: target.name };
      // Taşınan ürünler hedef kategorinin sonuna, kendi aralarındaki sırayla eklenir.
      const last = await tx.posMenuItem.aggregate({ where: { businessId: dto.businessId, menuCategoryId: target.id }, _max: { sortOrder: true } });
      let next = (last._max.sortOrder ?? -1) + 1;
      const name = await actorName(tx, access);
      for (const r of moving) {
        await tx.posMenuItem.update({ where: { id: r.id }, data: { menuCategoryId: target.id, sortOrder: next++, updatedByName: name } });
        await audit(tx, access, { action: 'pos.item_updated', entityType: 'PosMenuItem', entityId: r.id, meta: { name: r.name, bulk: 'move', fromCategoryId: r.menuCategoryId, toCategoryId: target.id } });
      }
      return { moved: moving.length, category: target.name };
    });
  }

  archive(access: Access, dto: BulkItemsDto) {
    this.assertBusiness(access, dto.businessId);
    return this.db.run(access, async (tx) => {
      const rows = (await this.items(tx, dto)).filter((r) => !r.archivedAt);
      const now = new Date();
      const name = await actorName(tx, access);
      for (const r of rows) {
        await tx.posMenuItem.update({ where: { id: r.id }, data: { archivedAt: now, updatedByName: name } });
        await audit(tx, access, { action: 'pos.item_archived', entityType: 'PosMenuItem', entityId: r.id, meta: { name: r.name, bulk: true } });
      }
      return { archived: rows.length, ids: rows.map((r) => r.id) };
    });
  }

  unarchive(access: Access, dto: BulkItemsDto) {
    this.assertBusiness(access, dto.businessId);
    return this.db.run(access, async (tx) => {
      const rows = (await this.items(tx, dto)).filter((r) => r.archivedAt);
      const name = await actorName(tx, access);
      const restored: string[] = [];
      const skipped: BulkSkip[] = [];
      // Sırayla: az önce geri alınan ürünün kodu ve barkodu sonrakiler için dolu sayılır.
      for (const r of rows) {
        const reason = await this.clash(tx, dto.businessId, r);
        if (reason) {
          skipped.push({ id: r.id, name: r.name, reason });
          continue;
        }
        await tx.posMenuItem.update({ where: { id: r.id }, data: { archivedAt: null, updatedByName: name } });
        await audit(tx, access, { action: 'pos.item_restored', entityType: 'PosMenuItem', entityId: r.id, meta: { name: r.name, bulk: true } });
        restored.push(r.id);
      }
      return { restored: restored.length, ids: restored, skipped };
    });
  }

  /** Arşivdeki ürünün kodu ya da barkodlarından biri satıştaki başka üründe mi. */
  private async clash(tx: Tx, businessId: string, r: { id: string; code: string | null; barcode: string | null; barcodes: { barcode: string }[] }) {
    if (r.code) {
      const hit = await tx.posMenuItem.findFirst({ where: { businessId, archivedAt: null, id: { not: r.id }, code: { equals: escapeLike(r.code), mode: 'insensitive' } }, select: { name: true } });
      if (hit) return `${r.code} kısa kodu "${hit.name}" ürününde kullanılıyor.`;
    }
    for (const code of [...(r.barcode ? [r.barcode] : []), ...r.barcodes.map((b) => b.barcode)]) {
      const owner = await barcodeOwner(tx, businessId, code, r.id);
      if (owner) return `${code} barkodu ${owner} kullanılıyor.`;
    }
    return null;
  }
}
