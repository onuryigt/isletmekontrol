/** A·S-06 (K kod/A:41). Günlük sınır şubeye aittir. Elle "tükendi" işareti ayrı kalır. */
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { addDays, businessDayShift, localClock, zonedInstant, type OpenHours } from '../common/clock';
import { PrismaService, Tx } from '../db/prisma.service';
import { PosEventsService } from './events.service';
import { QTY_SCALE, toMilli } from './money';
import type { StaffCtx, TerminalCtx } from './pos-auth.service';
import { tmsg } from '../i18n/msg';

/** Satış raporlarındaki öncelik sırası: şube kesim saati, gece kapanışı, gece yarısı. */
export function limitDay(timeZone: string, now: Date, cutoffHour: number | null = null, hours: OpenHours | null = null) {
  const shift = cutoffHour !== null ? cutoffHour * 60 : hours ? businessDayShift(hours) : 0;
  const local = localClock(now, timeZone);
  const day = local.minute < shift ? addDays(local.day, -1) : local.day;
  const index = (new Date(day + 'T00:00:00Z').getUTCDay() + 6) % 7;
  return { index, gte: zonedInstant(day, shift, timeZone), lt: zonedInstant(addDays(day, 1), shift, timeZone) };
}

/** Ayrı sayaç tutmadan o gün eklenmiş üst kalemleri sayar. İptal ve çıkarma sınırı geri verir. */
export async function dailyLimits(tx: Tx, ctx: Pick<TerminalCtx, 'accountId' | 'branchId' | 'timezone'>, itemId?: string) {
  const where = { accountId: ctx.accountId, branchId: ctx.branchId };
  const rules = await tx.posDailyLimit.findMany({ where: { ...where, itemId } });
  const result = new Map<string, { limits: number[]; remaining: number | null; start: Date }>();
  if (!rules.length) return result;
  const branch = await tx.branch.findFirstOrThrow({
    where: { id: ctx.branchId, accountId: ctx.accountId },
    select: { dayCutoffHour: true, salesTarget: { select: { openHour: true, closeHour: true } } },
  });
  const { index, gte, lt } = limitDay(ctx.timezone, new Date(), branch.dayCutoffHour, branch.salesTarget);
  const ids = rules.filter(r => r.limits[index] > 0).map(r => r.itemId);
  const sales = ids.length ? await tx.posTicketLine.groupBy({
    by: ['menuItemId'],
    where: {
      accountId: ctx.accountId, menuItemId: { in: ids }, parentLineId: null,
      OR: [{ removedAt: null }, { removeKind: 'WASTE' }],
      createdAt: { gte, lt }, ticket: { ...where, status: { in: ['OPEN', 'PAID'] } },
    },
    _sum: { quantity: true },
  }) : [];
  const used = new Map(sales.map(s => [s.menuItemId, toMilli(Number(s._sum.quantity))]));
  for (const r of rules) {
    const limit = r.limits[index];
    const remaining = limit ? Math.max(0, limit * QTY_SCALE - (used.get(r.itemId) ?? 0)) / QTY_SCALE : null;
    result.set(r.itemId, { limits: r.limits, remaining, start: gte });
  }
  return result;
}

/** Aynı ürünün son hakkını iki terminalin birden kullanmasını satır kilidi önler. */
export async function checkDailyLimit(tx: Tx, ctx: StaffCtx, itemId: string, name: string, delta: number, effects: { menu: boolean }, createdAt?: Date) {
  if (delta < 0) {
    // İade sınırı aşamaz. Birden fazla ürün iptalinde ters sırada kilit almayalım.
    if (!effects.menu && await tx.posDailyLimit.findFirst({
      where: { accountId: ctx.accountId, branchId: ctx.branchId, itemId }, select: { itemId: true },
    })) effects.menu = true;
    return;
  }
  const rows = await tx.$queryRaw<{ item_id: string }[]>`
    SELECT item_id FROM pos_daily_limits
    WHERE account_id = ${ctx.accountId}::uuid AND branch_id = ${ctx.branchId}::uuid AND item_id = ${itemId}::uuid
    FOR UPDATE`;
  if (!rows.length) return;
  effects.menu = true;
  const rule = (await dailyLimits(tx, ctx, itemId)).get(itemId);
  if (!rule) return;
  if (createdAt && createdAt < rule.start) {
    throw new BadRequestException({ statusCode: 400, code: 'POS_QUANTITY_INVALID', message: 'Önceki günün kalemini artırmak için ürünü yeniden ekleyin.' });
  }
  if (rule.remaining !== null && toMilli(delta) > toMilli(rule.remaining)) {
    throw new BadRequestException({ statusCode: 400, code: 'POS_ITEM_UNAVAILABLE', menuItemId: itemId,
      remaining: rule.remaining, soldOut: !rule.remaining, message: tmsg('{name} için günlük sınır aşılamaz. Bugün kalan {remaining}.', { name, remaining: rule.remaining.toLocaleString('tr-TR') }) });
  }
  return rule.start;
}

/**
 * Birden çok ürünün sayacına dokunan işlem, satırları baştan ve hep aynı sırayla kilitler; ters sıralı iki
 * sipariş birbirini beklemez. `consume` ile aynı satırlardır: üst kalemin günlük sınırı (yalnız satışta) ve
 * "kalan adet" satırı. Seçenek ve menü içeriği sayaç düşürmez, kilitlenmez.
 */
export async function lockCounters(tx: Tx, ctx: Pick<StaffCtx, 'accountId' | 'branchId'>, itemIds: (string | null)[], selling: boolean) {
  const ids = [...new Set(itemIds.filter((id): id is string => !!id))];
  if (ids.length < 2) return;
  if (selling) await tx.$queryRaw`
    SELECT item_id FROM pos_daily_limits
    WHERE account_id = ${ctx.accountId}::uuid AND branch_id = ${ctx.branchId}::uuid AND item_id = ANY(${ids}::uuid[])
    ORDER BY item_id FOR UPDATE`;
  await tx.$queryRaw`
    SELECT id FROM pos_stock_outs
    WHERE account_id = ${ctx.accountId}::uuid AND branch_id = ${ctx.branchId}::uuid AND menu_item_id = ANY(${ids}::uuid[])
    ORDER BY menu_item_id FOR UPDATE`;
}

@Injectable()
export class PosDailyLimitsService {
  constructor(private readonly db: PrismaService, private readonly events: PosEventsService) {}

  async save(ctx: StaffCtx, itemId: string, limits: number[]) {
    const { accountId, businessId, branchId } = ctx;
    if (!ctx.access.coversBranch('POS_STOCK_OUT', { id: branchId, businessId })) throw new ForbiddenException('Günlük satış sınırı belirleme yetkiniz yok.');
    await this.db.run({ accountId }, async tx => {
      const item = await tx.posMenuItem.findFirst({ where: { accountId, businessId, id: itemId, archivedAt: null }, select: { id: true } });
      if (!item) throw new NotFoundException('Ürün bulunamadı.');
      const key = { branchId, itemId };
      if (limits.some(Boolean)) {
        await tx.posDailyLimit.upsert({ where: { branchId_itemId: key }, create: { accountId, ...key, limits }, update: { limits } });
      } else await tx.posDailyLimit.deleteMany({ where: { accountId, ...key } });
      await audit(tx, { accountId, userId: ctx.userId }, { action: 'pos.daily_limit', entityType: 'PosMenuItem', entityId: itemId, meta: { branchId, limits, terminal: ctx.terminalName } });
    });
    this.events.publish(branchId, { type: 'menu' });
    return { ok: true };
  }

  // ---- Panel: kasaya gitmeden ürün ayrıntısından ----

  /** Kataloğu düzenleyen ya da şubede "tükendi" yetkisi olan kişi sınırı yönetir. */
  private canManage(access: Access, branch: { id: string; businessId: string }) {
    return access.coversBranch('POS_MANAGE', branch) || access.coversBranch('POS_STOCK_OUT', branch);
  }

  /** Ürünün şube şube günlük sınırı ve bugün kalanı (yalnız kişinin gördüğü şubeler). */
  panelList(access: Access, itemId: string) {
    return this.db.run(access, async tx => {
      const item = await tx.posMenuItem.findFirst({ where: { id: itemId }, select: { id: true, businessId: true, business: { select: { timezone: true } } } });
      if (!item) throw new NotFoundException('Ürün bulunamadı.');
      const branches = (await tx.branch.findMany({ where: { businessId: item.businessId, archivedAt: null }, select: { id: true, name: true, businessId: true, timezone: true }, orderBy: { name: 'asc' } }))
        .filter(b => access.coversBranch('POS_MANAGE', b) || access.coversBranch('POS_STOCK_OUT', b));
      if (!branches.length) throw new ForbiddenException('Bu ürünün şubelerini görme yetkiniz yok.');
      const rows = [];
      for (const b of branches) {
        const rule = (await dailyLimits(tx, { accountId: access.accountId, branchId: b.id, timezone: b.timezone ?? item.business.timezone }, itemId)).get(itemId);
        rows.push({ branchId: b.id, branchName: b.name, limits: rule?.limits ?? [0, 0, 0, 0, 0, 0, 0], remaining: rule?.remaining ?? null, canEdit: this.canManage(access, b) });
      }
      return { branches: rows };
    });
  }

  async panelSave(access: Access, itemId: string, branchId: string, limits: number[]) {
    const { accountId } = access;
    await this.db.run(access, async tx => {
      const item = await tx.posMenuItem.findFirst({ where: { id: itemId, archivedAt: null }, select: { id: true, businessId: true, name: true } });
      if (!item) throw new NotFoundException('Ürün bulunamadı.');
      const branch = await tx.branch.findFirst({ where: { id: branchId, businessId: item.businessId, archivedAt: null }, select: { id: true, businessId: true } });
      if (!branch) throw new NotFoundException('Şube bulunamadı.');
      if (!this.canManage(access, branch)) throw new ForbiddenException('Bu şubede günlük satış sınırı belirleme yetkiniz yok.');
      const key = { branchId, itemId };
      if (limits.some(Boolean)) {
        await tx.posDailyLimit.upsert({ where: { branchId_itemId: key }, create: { accountId, ...key, limits }, update: { limits } });
      } else await tx.posDailyLimit.deleteMany({ where: { accountId, ...key } });
      await audit(tx, access, { action: 'pos.daily_limit', entityType: 'PosMenuItem', entityId: itemId, meta: { branchId, limits, name: item.name, from: 'panel' } });
    });
    this.events.publish(branchId, { type: 'menu' });
    return this.panelList(access, itemId);
  }
}
