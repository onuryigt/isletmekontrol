/**
 * Şubenin zayi sınırı: son 30 tam günde zayi maliyeti cironun en çok yüzde
 * kaçı olsun (docs/sozlesme/zayi-siniri.md). Oran maliyeti ve ciroyu birlikte
 * anlatır: yalnız ikisini de gören kişiye döner. Sınırı stoku yöneten yazar.
 */
import { ForbiddenException, Injectable } from '@nestjs/common';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { addDays } from '../common/clock';
import { PrismaService, Tx } from '../db/prisma.service';
import type { PermissionKey } from '../access/permissions';
import { dayOf, eachDay } from '../finance/finance';
import { dbDate, FinBranch, latestToday, revenueDays, visibleBranches } from '../finance/finance-common';
import { seesCost } from './cost-access';
import { requireAny } from './stock-common';
import { SaveWasteLimitsDto, WasteLimitQueryDto } from './stock.dto';
import { LIMIT_WINDOW_DAYS, wasteLimitOf } from './waste-limits';

const READERS = ['STOCK_VIEW', 'STOCK_WASTE'] as const;
const REVENUE_READERS = ['SALES_VIEW', 'FINANCE_VIEW'] as const;
const covers = (access: Access, perms: readonly PermissionKey[], b: FinBranch) => perms.some((p) => access.coversBranch(p, b));

@Injectable()
export class WasteLimitsService {
  constructor(private readonly db: PrismaService) {}

  private async branches(tx: Tx, access: Access, branchId?: string) {
    return (await visibleBranches(tx, access, REVENUE_READERS)).filter((b) => (!branchId || b.id === branchId) && covers(access, READERS, b) && seesCost(access, [b]));
  }

  list(access: Access, q: WasteLimitQueryDto, now = new Date()) {
    requireAny(access, READERS);
    return this.db.run(access, async (tx) => {
      const branches = await this.branches(tx, access, q.branchId);
      // Bugün bitmedi: yarım ciroya tam günün zayisi bölünmesin.
      const to = addDays(latestToday(branches, now), -1);
      const from = addDays(to, 1 - LIMIT_WINDOW_DAYS);
      if (!branches.length) return { from, to, items: [] };
      const ids = branches.map((b) => b.id);
      const [wastes, limits] = await Promise.all([
        tx.stockWaste.findMany({ where: { branchId: { in: ids }, status: 'ACTIVE', wasteDate: { gte: dbDate(from), lte: dbDate(to) } }, select: { branchId: true, wasteDate: true, productId: true, costAmount: true } }),
        tx.branchWasteLimit.findMany({ where: { branchId: { in: ids } } }),
      ]);
      const revenue = await revenueDays(tx, branches, from, to, access.moduleEnabled('SALES'));
      const days = eachDay(from, to);
      const found = branches.map((b) => {
        const net = new Map(days.flatMap((d) => { const n = revenue.of(b.id, d).net; return n === null ? [] : [[d, n] as const]; }));
        const permille = limits.find((l) => l.branchId === b.id)?.limitPermille ?? null;
        return { b, permille, r: wasteLimitOf(wastes.filter((w) => w.branchId === b.id).map((w) => ({ day: dayOf(w.wasteDate), productId: w.productId, cost: w.costAmount })), net, permille) };
      });
      const names = new Map((await tx.stockProduct.findMany({ where: { id: { in: [...new Set(found.flatMap((f) => f.r.products.map((p) => p.productId)))] } }, select: { id: true, name: true } })).map((p) => [p.id, p.name]));
      return {
        from,
        to,
        items: found.map(({ b, permille, r }) => ({
          branchId: b.id,
          branchName: b.name,
          currency: b.currency,
          limitPct: permille === null ? null : permille / 10,
          ...r,
          products: r.products.map((p) => ({ ...p, name: names.get(p.productId) ?? '' })),
          canEdit: access.coversBranch('STOCK_MANAGE', b),
        })),
      };
    });
  }

  async save(access: Access, dto: SaveWasteLimitsDto) {
    await this.db.run(access, async (tx) => {
      const open = new Map((await this.branches(tx, access)).map((b) => [b.id, b]));
      // Aynı şube iki kez gelirse son değer geçerlidir.
      for (const [branchId, limitPct] of new Map(dto.items.map((i) => [i.branchId, i.limitPct]))) {
        const b = open.get(branchId);
        if (!b || !access.coversBranch('STOCK_MANAGE', b)) throw new ForbiddenException('Zayi sınırını, stoku yöneten ve ciroyu görebilen kişi yazar.');
        const where = { branchId };
        const before = (await tx.branchWasteLimit.findUnique({ where }))?.limitPermille ?? null;
        const limitPermille = limitPct === null ? null : Math.round(limitPct * 10);
        if (before === limitPermille) continue;
        if (limitPermille === null) await tx.branchWasteLimit.deleteMany({ where });
        else {
          const data = { limitPermille, updatedById: access.userId };
          await tx.branchWasteLimit.upsert({ where, create: { ...data, ...where, accountId: access.accountId }, update: data });
        }
        await audit(tx, access, { action: 'stock.waste_limit_saved', entityType: 'branch', entityId: branchId, meta: { branch: b.name, from: before === null ? null : before / 10, to: limitPct } });
      }
    });
    return { ok: true };
  }
}
