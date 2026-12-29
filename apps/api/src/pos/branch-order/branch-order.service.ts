import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';

import type { Access } from '../../access/access';
import { audit } from '../../audit/audit';
import { PrismaService, type Tx } from '../../db/prisma.service';
import { coveredBranch } from '../../finance/finance-common';
import { tmsg } from '../../i18n/msg';
import { PosEventsService } from '../events.service';
import { arrange, branchFavorites, branchOrders } from './branch-order';
import type { BranchFavoriteDto, BranchOrderDto } from './branch-order.dto';

@Injectable()
export class BranchOrderService {
  constructor(private readonly db: PrismaService, private readonly events: PosEventsService) {}

  list(access: Access, branchId: string) {
    return this.db.run(access, async (tx) => {
      const branch = await coveredBranch(tx, access, branchId, ['POS_MANAGE']);
      return this.view(tx, branch);
    });
  }

  async set(access: Access, dto: BranchOrderDto) {
    const { branchId, categoryId, itemIds } = dto;
    const result = await this.db.run(access, async (tx) => {
      const branch = await coveredBranch(tx, access, branchId, ['POS_MANAGE']);
      const category = categoryId ? await tx.posMenuCategory.findFirst({ where: { id: categoryId, businessId: branch.businessId, archivedAt: null }, select: { name: true } }) : null;
      if (categoryId && !category) throw new NotFoundException({ statusCode: 404, code: 'POS_CATEGORY_NOT_FOUND', message: tmsg('Kategori bu işletmede bulunamadı.') });
      const known = await tx.posMenuItem.count({ where: { id: { in: itemIds }, businessId: branch.businessId, menuCategoryId: categoryId, archivedAt: null } });
      if (known !== itemIds.length) throw new BadRequestException({ statusCode: 400, code: 'POS_ITEM_ORDER_INVALID', message: tmsg('Sıralamada bu kategoride olmayan ürün var.') });
      const meta = { categoryId, category: category?.name ?? null };
      if (itemIds.length) {
        await tx.$executeRaw`
          INSERT INTO pos_branch_item_orders (account_id, branch_id, category_id, item_ids)
          VALUES (${access.accountId}::uuid, ${branchId}::uuid, ${categoryId}::uuid, ${itemIds}::uuid[])
          ON CONFLICT (branch_id, category_id) DO UPDATE SET item_ids = EXCLUDED.item_ids, updated_at = CURRENT_TIMESTAMP`;
        await audit(tx, access, { action: 'pos.branch_item_order_set', entityType: 'BRANCH', entityId: branchId, meta: { ...meta, items: itemIds.length } });
      } else if ((await tx.posBranchItemOrder.deleteMany({ where: { branchId, categoryId } })).count) {
        await audit(tx, access, { action: 'pos.branch_item_order_cleared', entityType: 'BRANCH', entityId: branchId, meta });
      }
      return this.view(tx, branch);
    });
    this.events.publish(branchId, { type: 'menu' });
    return result;
  }

  favorites(access: Access, branchId: string) {
    return this.db.run(access, async (tx) => {
      await coveredBranch(tx, access, branchId, ['POS_MANAGE']);
      return { favorites: await branchFavorites(tx, branchId) };
    });
  }

  /** İşletmenin seçimiyle aynı olan seçim ayrı tutulmaz: ürün sonradan merkezde değişirse şube onu izler. */
  async setFavorite(access: Access, { branchId, itemId, favorite }: BranchFavoriteDto) {
    const result = await this.db.run(access, async (tx) => {
      const branch = await coveredBranch(tx, access, branchId, ['POS_MANAGE']);
      const item = await tx.posMenuItem.findFirst({ where: { id: itemId, businessId: branch.businessId, archivedAt: null }, select: { name: true, favorite: true } });
      if (!item) throw new NotFoundException({ statusCode: 404, code: 'POS_ITEM_NOT_FOUND', message: tmsg('Ürün bulunamadı.') });
      const changed = item.favorite === favorite
        ? (await tx.posBranchFavorite.deleteMany({ where: { branchId, itemId } })).count
        : await tx.$executeRaw`
            INSERT INTO pos_branch_favorites AS f (account_id, branch_id, item_id, favorite)
            VALUES (${access.accountId}::uuid, ${branchId}::uuid, ${itemId}::uuid, ${favorite})
            ON CONFLICT (branch_id, item_id) DO UPDATE SET favorite = EXCLUDED.favorite, updated_at = CURRENT_TIMESTAMP
            WHERE f.favorite <> EXCLUDED.favorite`;
      if (changed) await audit(tx, access, { action: 'pos.branch_favorite_set', entityType: 'BRANCH', entityId: branchId, meta: { itemId, name: item.name, favorite } });
      return { favorites: await branchFavorites(tx, branchId) };
    });
    this.events.publish(branchId, { type: 'menu' });
    return result;
  }

  /** Yalnız şubenin kendi sırası olan kategoriler; dizide kategorinin bugünkü bütün ürünleri vardır. */
  private async view(tx: Tx, branch: { id: string; businessId: string }) {
    const orders = await branchOrders(tx, branch.id);
    const items = orders.length
      ? arrange(await tx.posMenuItem.findMany({ where: { businessId: branch.businessId, archivedAt: null }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }], select: { id: true, menuCategoryId: true, sortOrder: true } }), orders)
      : [];
    return { categories: orders.map(({ categoryId }) => ({ categoryId, itemIds: items.filter((i) => i.menuCategoryId === categoryId).map((i) => i.id) })) };
  }
}
