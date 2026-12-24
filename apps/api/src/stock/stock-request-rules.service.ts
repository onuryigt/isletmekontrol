/**
 * Ürün talebi sipariş kurallarının kaydı ve talebe uygulanması. Kuralı tedarik
 * deposunun şubesinde stok yöneten (STOCK_MANAGE) yazar; şubeye özel kural
 * genel kuralın yerine geçer. Hesap `stock-request-rules.ts` içindedir.
 */
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, type StockProductRequestRule } from '@prisma/client';

import { Access } from '../access/access';
import type { PermissionKey } from '../access/permissions';
import { audit } from '../audit/audit';
import { formatHm, parseHm } from '../common/clock';
import { PrismaService, Tx } from '../db/prisma.service';
import { t, type Lang } from '../i18n/dictionary';
import { seesTransferCost } from './cost-access';
import { dec, Dec } from './stock';
import { actorName, coveredWarehouse, iso, requireAny, unitMap, visibleBranches } from './stock-common';
import { checkOrder, deliveryDays, OrderCheck, OrderRule, violationView, type RuleMode, type Violation } from './stock-request-rules';
import type { RequestRuleDto } from './stock-shipping.dto';

const MANAGERS = ['STOCK_MANAGE'] as const satisfies readonly PermissionKey[];
const RULE_READERS = ['STOCK_MANAGE', 'STOCK_TRANSFER'] as const satisfies readonly PermissionKey[];

const ruleOf = (r: StockProductRequestRule): OrderRule => ({ mode: r.mode as RuleMode, weekdays: r.weekdays, leadDays: r.leadDays, cutoffMinute: r.cutoffMinute, minAmount: r.minAmount });
const cutoffText = (m: number | null) => (m === null ? null : formatHm(m));

/** Tedarik deposunun bu şubeye geçerli kuralı. */
async function effectiveRule(tx: Tx, supplyWarehouseId: string, branchId: string): Promise<OrderRule | null> {
  const rows = await tx.stockProductRequestRule.findMany({ where: { supplyWarehouseId, OR: [{ branchId }, { branchId: null }] } });
  const row = rows.find((r) => r.branchId) ?? rows[0];
  return row ? ruleOf(row) : null;
}

/** Kuralın ve kart maliyetinin para birimi: tedarik eden işletmenin birimi. */
const currencyOf = async (tx: Tx, businessId: string) => (await tx.business.findUniqueOrThrow({ where: { id: businessId }, select: { currency: true } })).currency;

export interface OrderSides {
  supplyWarehouseId: string;
  supplyBranchId: string;
  supplyBusinessId: string;
  branchId: string;
  businessId: string;
  /** Talep eden şubenin saat dilimi. */
  tz: string;
}

/** Talebin kurala göre durumu. `now` verilirse o ana göre (birleşen talepler açıldıkları ana göre ölçülür). */
export async function orderCheck(tx: Tx, o: OrderSides, neededDate: Date | null, lines: readonly { productId: string; unitId: string; quantity: Dec }[], now = new Date()): Promise<OrderCheck & { rule: OrderRule | null; currency: string }> {
  const rule = await effectiveRule(tx, o.supplyWarehouseId, o.branchId);
  const currency = await currencyOf(tx, o.supplyBusinessId);
  const units = await unitMap(tx);
  const cards = new Map((await tx.stockProduct.findMany({ where: { id: { in: lines.map((l) => l.productId) } }, select: { id: true, name: true, unitId: true, lastCost: true, requestPackQuantity: true } })).map((p) => [p.id, p]));
  const checked = checkOrder(rule, {
    neededDate: neededDate ? iso(neededDate) : null,
    now,
    tz: o.tz,
    currency,
    lines: lines.map((l) => {
      const p = cards.get(l.productId)!;
      return { productId: p.id, productName: p.name, quantity: dec(l.quantity), unit: units.get(l.unitId)!, stockUnit: units.get(p.unitId)!, cost: p.lastCost, pack: p.requestPackQuantity };
    }),
  });
  return { ...checked, rule, currency };
}

export const seesOrderCost = (access: Access, o: Omit<OrderSides, 'tz' | 'supplyWarehouseId'>) =>
  seesTransferCost(access, { sourceBranchId: o.supplyBranchId, sourceBusinessId: o.supplyBusinessId, targetBranchId: o.branchId, targetBusinessId: o.businessId });

/**
 * Kurala uymayan talebi durdurur: engelleyen ihlalde her zaman, uyarıda yalnız
 * ekran sorulmasını istediyse (`confirm: false`). Alanı bilmeyen eski ekran
 * uyarıda durmaz; uyarı talebin üstünde kalır.
 */
export function refuseOrder(lang: Lang, violations: readonly Violation[], confirm: boolean | undefined, seesCost: boolean) {
  const blocked = violations.some((v) => v.blocking);
  if (!blocked && (confirm !== false || !violations.length)) return;
  const views = violations.map((v) => violationView(lang, v, seesCost));
  throw new ConflictException({
    statusCode: 409,
    code: blocked ? 'REQUEST_RULE_BLOCKED' : 'REQUEST_RULES',
    message: [t(lang, 'Talep sipariş kurallarına uymuyor.'), ...(blocked ? views.filter((v) => v.blocking) : views).map((v) => v.message)].join(' '),
    violations: views,
  });
}

@Injectable()
export class StockRequestRulesService {
  constructor(private readonly db: PrismaService) {}

  private async views(tx: Tx, access: Access, rows: StockProductRequestRule[]) {
    const warehouses = new Map((await tx.stockWarehouse.findMany({ where: { id: { in: rows.map((r) => r.supplyWarehouseId) } }, select: { id: true, name: true, branch: { select: { id: true, name: true, businessId: true, business: { select: { currency: true } } } } } })).map((w) => [w.id, w]));
    const branches = new Map((await tx.branch.findMany({ where: { id: { in: rows.map((r) => r.branchId).filter((x): x is string => !!x) } }, select: { id: true, name: true } })).map((b) => [b.id, b.name]));
    return rows.map((r) => {
      const w = warehouses.get(r.supplyWarehouseId)!;
      return {
        id: r.id,
        supplyWarehouseId: r.supplyWarehouseId,
        supplyWarehouseName: w.name,
        supplyBranchName: w.branch.name,
        branchId: r.branchId,
        branchName: r.branchId ? (branches.get(r.branchId) ?? '') : null,
        mode: r.mode as RuleMode,
        weekdays: r.weekdays,
        leadDays: r.leadDays,
        cutoffTime: cutoffText(r.cutoffMinute),
        minAmount: r.minAmount,
        currency: w.branch.business.currency,
        note: r.note,
        updatedByName: r.updatedByName,
        updatedAt: r.updatedAt,
        canEdit: MANAGERS.some((p) => access.coversBranch(p, w.branch)),
      };
    });
  }

  list(access: Access) {
    // Talep açan kuralı buradan değil katalogdan okur (yalnız kendi şubesine geçerli olanı).
    requireAny(access, RULE_READERS);
    return this.db.run(access, async (tx) => {
      const branches = await visibleBranches(tx, access, RULE_READERS);
      const warehouses = await tx.stockWarehouse.findMany({ where: { branchId: { in: branches.map((b) => b.id) }, archivedAt: null }, select: { id: true } });
      const rows = await tx.stockProductRequestRule.findMany({ where: { supplyWarehouseId: { in: warehouses.map((w) => w.id) } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
      return { items: await this.views(tx, access, rows) };
    });
  }

  save(access: Access, dto: RequestRuleDto) {
    requireAny(access, MANAGERS);
    return this.db.run(access, async (tx) => {
      const { warehouse } = await coveredWarehouse(tx, access, dto.supplyWarehouseId, MANAGERS, { active: true });
      const branchId = dto.branchId ?? null;
      if (branchId) {
        const b = await tx.branch.findUnique({ where: { id: branchId }, select: { archivedAt: true } });
        if (!b) throw new NotFoundException('Şube bulunamadı.');
        if (b.archivedAt) throw new BadRequestException('Arşivlenmiş şubeye kayıt girilemez.');
      }
      const data = {
        mode: dto.mode,
        weekdays: [...new Set(dto.weekdays ?? [])].sort((a, b) => a - b),
        leadDays: dto.leadDays ?? 0,
        cutoffMinute: dto.cutoffTime ? parseHm(dto.cutoffTime) : null,
        minAmount: dto.minAmount ?? null,
        note: dto.note?.trim() || null,
        updatedByName: await actorName(tx, access),
      };
      // Aynı kuralı aynı anda ilk kez yazan iki kişi: ikincisi birincinin satırını günceller.
      await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`stock-request-rule:${warehouse.id}`}, 0))`);
      const old = await tx.stockProductRequestRule.findFirst({ where: { supplyWarehouseId: warehouse.id, branchId } });
      const row = old
        ? await tx.stockProductRequestRule.update({ where: { id: old.id }, data })
        : await tx.stockProductRequestRule.create({ data: { ...data, accountId: access.accountId, supplyWarehouseId: warehouse.id, branchId } });
      const { updatedByName: _name, ...meta } = data;
      await audit(tx, access, { action: 'stock.request_rule_saved', entityType: 'STOCK_REQUEST_RULE', entityId: row.id, meta: { warehouse: warehouse.name, branchId, before: old ? ruleOf(old) : null, ...meta } as unknown as Prisma.InputJsonObject });
      return (await this.views(tx, access, [row]))[0];
    });
  }

  async remove(access: Access, id: string) {
    requireAny(access, MANAGERS);
    await this.db.run(access, async (tx) => {
      const row = await tx.stockProductRequestRule.findUnique({ where: { id } });
      if (!row) throw new NotFoundException('Sipariş kuralı bulunamadı.');
      const { warehouse } = await coveredWarehouse(tx, access, row.supplyWarehouseId, MANAGERS);
      await tx.stockProductRequestRule.delete({ where: { id } });
      await audit(tx, access, { action: 'stock.request_rule_removed', entityType: 'STOCK_REQUEST_RULE', entityId: id, meta: { warehouse: warehouse.name, branchId: row.branchId, before: ruleOf(row) } as unknown as Prisma.InputJsonObject });
    });
  }
}

/** Talep formunun takvimi: geçerli kural ve yetişilecek ilk teslim günleri. */
export async function orderCalendar(tx: Tx, supply: { id: string; businessId: string }, branch: { id: string; tz: string }, now = new Date()) {
  const rule = await effectiveRule(tx, supply.id, branch.id);
  if (!rule) return null;
  return { mode: rule.mode, weekdays: rule.weekdays, leadDays: rule.leadDays, cutoffTime: cutoffText(rule.cutoffMinute), minAmount: rule.minAmount, currency: await currencyOf(tx, supply.businessId), timezone: branch.tz, days: deliveryDays(rule, now, branch.tz, 14) };
}
