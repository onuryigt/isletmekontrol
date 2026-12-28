/**
 * POS-3 geriye dönük (D3-8): panelde şubenin tükendi listesi. Satış
 * ekranında işaretlenen ürün ve seçenekler kim/ne zaman bilgisiyle listelenir;
 * yönetici panelden işareti kaldırabilir. Kaldırma bütün terminallere `menu`
 * olayıyla anında yansır ve işlem kaydına yazılır.
 *
 * P1 (tükendi yönetimi): panelden de işaretlenir (kapatma sebebiyle), şubenin
 * bütün kataloğu işaretleriyle birlikte okunur (pano) ve işletmenin bütün
 * şubelerindeki işaretler sebebe göre özetlenir (merkez görünümü).
 */
import { Prisma } from '@prisma/client';
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { actorName } from '../stock/stock-common';
import { branchTimeZone, loadBranch } from '../workforce/workplace';
import { inBranchOrder } from './branch-order/branch-order';
import { byItem } from './catalog-rows';
import { counterFields, counterState } from './stock-counter';
import { nextReason, readReason, summarizeReasons } from './stock-out-reasons';
import { PosEventsService } from './events.service';
import { expireStockOuts, reopenInstant } from './stock-out-reopen';
import type { PanelStockOutDto } from './pos3.dto';

const PERM = 'POS_MANAGE';

type MarkRow = { id: string; menuItemId: string | null; optionId: string | null; name: string; remaining: number | null; remainingMilli: number; reason: string | null; setByName: string; createdAt: Date; reopenAt?: Date | null };

const markView = (s: MarkRow) => ({
  id: s.id,
  kind: s.menuItemId ? ('ITEM' as const) : ('OPTION' as const),
  menuItemId: s.menuItemId,
  optionId: s.optionId,
  name: s.name,
  ...counterState(s),
  reason: readReason(s.reason),
  setByName: s.setByName,
  createdAt: s.createdAt,
  reopenAt: s.reopenAt ?? null,
});

@Injectable()
export class PosStockOutAdminService {
  constructor(
    private readonly db: PrismaService,
    private readonly events: PosEventsService,
  ) {}

  private async branch(tx: Tx, access: Access, branchId: string) {
    const b = await loadBranch(tx, branchId, { active: true });
    if (!access.coversBranch(PERM, b)) throw new ForbiddenException('Bu şubenin satış ekranını yönetme yetkiniz yok.');
    return b;
  }

  list(access: Access, branchId: string) {
    return this.db.run(access, async (tx) => {
      const b = await this.branch(tx, access, branchId);
      if ((await expireStockOuts(tx, access.accountId, { branchId: b.id })).length) this.events.publish(b.id, { type: 'menu' });
      const rows = await tx.posStockOut.findMany({ where: { branchId: b.id }, orderBy: [{ createdAt: 'desc' }, { name: 'asc' }] });
      return { branch: { id: b.id, name: b.name, timezone: branchTimeZone(b) }, items: rows.map(markView) };
    });
  }

  async remove(access: Access, id: string) {
    const res = await this.db.run(access, async (tx) => {
      const row = await tx.posStockOut.findUnique({ where: { id } });
      if (!row) throw new NotFoundException('Tükendi işareti bulunamadı; başka biri kaldırmış olabilir.');
      await this.branch(tx, access, row.branchId);
      const removed = await tx.posStockOut.deleteMany({ where: { id, branchId: row.branchId } });
      if (!removed.count) throw new NotFoundException('Tükendi işareti zaten kaldırıldı.');
      await audit(tx, access, {
        action: 'pos.stock_back',
        entityType: row.menuItemId ? 'PosMenuItem' : 'PosOption',
        entityId: row.menuItemId ?? row.optionId!,
        meta: { branchId: row.branchId, name: row.name, by: await actorName(tx, access), from: 'panel' },
      });
      return row.branchId;
    });
    this.events.publish(res, { type: 'menu' });
    return { ok: true };
  }

  /**
   * P1: şubenin bütün satış kataloğu (kategoriler, ürünler, seçenekler) ve
   * işaretleri. Panel bununla yalnız kapalıları değil her şeyi listeleyip kapatır.
   */
  board(access: Access, branchId: string) {
    return this.db.run(access, async (tx) => {
      const b = await this.branch(tx, access, branchId);
      if ((await expireStockOuts(tx, access.accountId, { branchId: b.id })).length) this.events.publish(b.id, { type: 'menu' });
      const categories = await tx.posMenuCategory.findMany({ where: { businessId: b.businessId, archivedAt: null }, select: { id: true, name: true, parentId: true }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] });
      const items = await inBranchOrder(tx, b.id, await tx.posMenuItem.findMany({
        where: { businessId: b.businessId, archivedAt: null, active: true },
        select: { id: true, name: true, menuCategoryId: true, saleUnit: true, sortOrder: true },
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      }));
      const groupsOf = byItem(await tx.posMenuItemOptionGroup.findMany({ where: { itemId: { in: items.map((i) => i.id) } }, select: { itemId: true, groupId: true } }));
      const groups = await tx.posOptionGroup.findMany({
        where: { businessId: b.businessId, archivedAt: null },
        select: { id: true, name: true, options: { where: { archivedAt: null, active: true }, select: { id: true, name: true }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] } },
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      });
      const marks = await tx.posStockOut.findMany({ where: { branchId: b.id }, orderBy: [{ createdAt: 'desc' }, { name: 'asc' }] });
      return {
        branch: { id: b.id, name: b.name, timezone: branchTimeZone(b) },
        categories,
        items: items.map((i) => ({ id: i.id, name: i.name, categoryId: i.menuCategoryId, saleUnit: i.saleUnit, groupIds: groupsOf(i.id).map((o) => o.groupId) })),
        optionGroups: groups.filter((g) => g.options.length),
        marks: marks.map(markView),
      };
    });
  }

  /** P1: panelden tükendi işaretle (sebep ve isteğe bağlı kalan adetle) ya da kaldır. */
  async set(access: Access, dto: PanelStockOutDto) {
    if (!!dto.menuItemId === !!dto.optionId) throw new BadRequestException('Ürün ya da seçenek seçin.');
    if (dto.optionId && dto.remaining != null) throw new BadRequestException('Kalan adet yalnız üründe tutulur.');
    if (!dto.out && dto.reopenTime) throw new BadRequestException('Açılış saati yalnız kapatırken verilir.');
    const res = await this.db.run(access, async (tx) => {
      const b = await this.branch(tx, access, dto.branchId);
      let name: string;
      if (dto.menuItemId) {
        const item = await tx.posMenuItem.findUnique({ where: { id: dto.menuItemId }, select: { businessId: true, name: true, saleUnit: true } });
        if (!item || item.businessId !== b.businessId) throw new NotFoundException('Ürün bulunamadı.');
        if (item.saleUnit !== 'KG' && dto.remaining != null && !Number.isInteger(dto.remaining)) throw new BadRequestException('Kesirli miktar yalnız kilogramla satılan ürünlerde kullanılabilir.');
        name = item.name;
      } else {
        const opt = await tx.posOption.findUnique({ where: { id: dto.optionId! }, select: { name: true, group: { select: { name: true, businessId: true } } } });
        if (!opt || opt.group.businessId !== b.businessId) throw new NotFoundException('Seçenek bulunamadı.');
        name = `${opt.group.name}: ${opt.name}`;
      }
      const where = dto.menuItemId ? { branchId: b.id, menuItemId: dto.menuItemId } : { branchId: b.id, optionId: dto.optionId! };
      const remaining = dto.out && dto.menuItemId ? (dto.remaining ?? null) : null;
      const existing = await tx.posStockOut.findFirst({ where });
      const reason = dto.out ? nextReason(existing?.reason, dto.reason) : null;
      // M20: saat verilmezse yeniden işaretlemede eskisi korunur; null siler.
      const reopenAt = !dto.out ? null : dto.reopenTime ? reopenInstant(new Date(), branchTimeZone(b), dto.reopenTime, !!dto.reopenTomorrow) : dto.reopenTime === null ? null : (existing?.reopenAt ?? null);
      const by = await actorName(tx, access);
      let changed = 0;
      if (dto.out && !existing) {
        // İki kişi aynı anda işaretlerse tekil dizin çakışması 500 olmasın.
        changed = (await tx.posStockOut.createMany({ data: [{ accountId: access.accountId, ...where, name, ...counterFields(remaining), reason, reopenAt, setByMembershipId: access.membershipId, setByName: by }], skipDuplicates: true })).count;
      } else if (dto.out && existing && (counterState(existing).remaining !== remaining || readReason(existing.reason) !== reason || (existing.reopenAt?.getTime() ?? null) !== (reopenAt?.getTime() ?? null))) {
        changed = (await tx.posStockOut.updateMany({ where: { id: existing.id, branchId: b.id }, data: { ...counterFields(remaining), reason, reopenAt, createdAt: new Date(), setByMembershipId: access.membershipId, setByName: by } })).count;
      } else if (!dto.out && existing) {
        changed = (await tx.posStockOut.deleteMany({ where: { id: existing.id, branchId: b.id } })).count;
      }
      if (changed) {
        await audit(tx, access, {
          action: dto.out ? 'pos.stock_out' : 'pos.stock_back',
          entityType: dto.menuItemId ? 'PosMenuItem' : 'PosOption',
          entityId: dto.menuItemId ?? dto.optionId!,
          meta: { branchId: b.id, name, by, from: 'panel', ...(remaining !== null ? { remaining } : {}), ...(reason ? { reason } : {}), ...(reopenAt ? { reopenAt } : {}) },
        });
      }
      return { branchId: b.id, changed: changed > 0, name, reason, reopenAt };
    });
    if (res.changed) this.events.publish(res.branchId, { type: 'menu' });
    return { ok: true, out: dto.out, name: res.name, reason: res.reason, reopenAt: res.reopenAt, changed: res.changed };
  }

  /** M20 zamanlayıcısı: zamanı gelen işaretleri bütün hesaplarda kaldırır; işareti kalkan şube sayısını döner. */
  async reopenDue(now = new Date()) {
    const accounts = await this.db.run({}, (tx) => tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT pos_stock_out_reopen_account_ids AS id FROM pos_stock_out_reopen_account_ids()`));
    let branchCount = 0;
    for (const { id } of accounts) {
      const branches = await this.db.run({ accountId: id }, (tx) => expireStockOuts(tx, id, {}, now));
      if (branches.length) this.events.publish(branches, { type: 'menu' });
      branchCount += branches.length;
    }
    return branchCount;
  }

  /**
   * P1 merkez görünümü: işletmenin yetkili olunan bütün şubelerindeki işaretler,
   * şube ve sebep kırılımıyla. Yetki kapsamı dışındaki şubeler görünmez.
   */
  summary(access: Access, businessId: string) {
    return this.db.run(access, async (tx) => {
      const business = await tx.business.findUnique({ where: { id: businessId }, select: { id: true, name: true, timezone: true, archivedAt: true } });
      if (!business || business.archivedAt) throw new NotFoundException('İşletme bulunamadı.');
      const all = await tx.branch.findMany({ where: { businessId, archivedAt: null }, select: { id: true, name: true, businessId: true, timezone: true }, orderBy: { name: 'asc' } });
      const branches = all.filter((b) => access.coversBranch(PERM, b));
      if (!branches.length) throw new ForbiddenException('Bu işletmede satış ekranını yönettiğiniz şube yok.');
      const rows = await tx.posStockOut.findMany({ where: { branchId: { in: branches.map((b) => b.id) } }, orderBy: [{ createdAt: 'desc' }, { name: 'asc' }] });
      const counts = summarizeReasons(rows);
      const perBranch = new Map(counts.branches.map((c) => [c.branchId, c.count]));
      return {
        business: { id: business.id, name: business.name, timezone: business.timezone },
        total: counts.total,
        reasons: counts.reasons,
        branches: branches.map((b) => ({ id: b.id, name: b.name, timezone: b.timezone ?? business.timezone, count: perBranch.get(b.id) ?? 0 })),
        items: rows.map((r) => ({ ...markView(r), branchId: r.branchId })),
      };
    });
  }
}
