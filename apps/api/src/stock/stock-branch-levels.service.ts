import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { requestKey } from '../db/request-repeat';
import { adjustedBefore } from './adjust-repeat';
import { CsvColumn } from '../reports/csv';
import { ADJUST_REASONS, convertQuantity, Dec, dec, isCritical, num, UnitMismatchError, valueOf, ZERO } from './stock';
import { effectiveLevels, levelCoverage, levelKey, levelState, loadBranchLevels } from './stock-branch-levels';
import { ADVICE_WINDOW_DAYS, adviceOf, loadUsage } from './level-advice';
import { ADVICE_MAX_LINES, ApplyLevelAdviceDto, BulkAdjustDto, CriticalQueryDto, CriticalTransferDto, CriticalTransferQueryDto, MatrixQueryDto, SetBranchLevelsDto } from './stock-branch-levels.dto';
import { actorName, assertSeesBusiness, coveredBranch, coveredWarehouse, dbDay, iso, requireAny, StockBranch, todayIn, unitMap, UnitRow, unitView, visibleBranches, workDay } from './stock-common';
import { groupScope } from './stock-category-tree';
import { StockLedger } from './stock-ledger';
import { StockRequestsService } from './stock-requests.service';
import { ExportFile, exportFile } from './stock-products.service';
import { requestLanguage } from '../i18n/language';
import { tmsg } from '../i18n/msg';
import { t, type Lang } from '../i18n/dictionary';
import { escapeLike, trContains } from '../db/tr-search';

const PRODUCT_LIMIT = 3000;
const tlCost = (cost: number | null) => (cost === null ? '' : Math.round(cost) / 100);
const tl = (kurus: number | null) => (kurus === null ? '' : kurus / 100);

export type CellStatus = 'CRITICAL' | 'OVER' | 'OK' | 'NONE';

const STATUS_LABEL: Record<CellStatus, string> = { CRITICAL: 'Kritik', OVER: 'Azaminin üstünde', OK: 'Yeterli', NONE: 'Hareket yok' };

const PRODUCT_SELECT = {
  id: true,
  name: true,
  code: true,
  businessId: true,
  unitId: true,
  displayUnitId: true,
  criticalLevel: true,
  maxLevel: true,
  lastCost: true,
  shelfLifeDays: true,
  archivedAt: true,
  category: { select: { id: true, name: true, sortOrder: true } },
} satisfies Prisma.StockProductSelect;

type ProductRow = Prisma.StockProductGetPayload<{ select: typeof PRODUCT_SELECT }>;

/**
 * İkinci tur stok: şubeye özel kritik/azami seviye, şube × ürün stok matrisi,
 * şubeler geneli kritik liste ve stok durumu tablosundan toplu düzeltme.
 */
@Injectable()
export class StockBranchLevelsService {
  constructor(
    private readonly db: PrismaService,
    private readonly ledger: StockLedger,
    private readonly requests: StockRequestsService,
  ) {}

  // --- Ortak okuma ---

  /** Görünen şubelerden tek işletmeyi seçer (stok durumu sayfasıyla aynı kural). */
  private async scope(tx: Tx, access: Access, businessId: string | undefined, branchId?: string) {
    const all = await visibleBranches(tx, access, ['STOCK_VIEW'], { branchId });
    const businesses = [...new Map(all.map((b) => [b.businessId, { id: b.businessId, name: b.businessName }])).values()];
    if (businessId && !businesses.some((b) => b.id === businessId)) {
      if (branchId) throw new BadRequestException('Şube bu işletmeye ait değil.');
      throw new ForbiddenException('Bu işletme yetki alanınızda değil.');
    }
    const chosen = businessId ?? businesses[0]?.id ?? null;
    return { businessId: chosen, businesses, branches: all.filter((b) => b.businessId === chosen) };
  }

  /** `left`: verilen şubelerin depolarında stok kalan arşivli ürünler de (ya da yalnız onlar) gelir. */
  private async products(tx: Tx, businessId: string, q: { categoryId?: string; q?: string }, left?: { mode?: 'include' | 'only'; branchIds: string[] }) {
    const text = q.q?.trim();
    const categoryIds = await groupScope(tx, [businessId], q.categoryId);
    const archived: Prisma.StockProductWhereInput = { archivedAt: { not: null }, levels: { some: { quantity: { not: 0 }, warehouse: { branchId: { in: left?.branchIds ?? [] }, archivedAt: null } } } };
    return tx.stockProduct.findMany({
      where: {
        businessId,
        AND: [left?.mode === 'only' ? archived : left?.mode === 'include' ? { OR: [{ archivedAt: null }, archived] } : { archivedAt: null }],
        ...(categoryIds ? { categoryId: { in: categoryIds } } : {}),
        ...(text
          ? { OR: [trContains('name', text), trContains('code', text), trContains('brand', text), { barcodes: { some: { barcode: { contains: escapeLike(text) } } } }] }
          : {}),
      },
      select: PRODUCT_SELECT,
      orderBy: [{ category: { sortOrder: 'asc' } }, { name: 'asc' }],
      take: PRODUCT_LIMIT + 1,
    });
  }

  /** Ürün başına şube toplamı (şubenin arşivlenmemiş bütün depoları). Ürün şubede hiç taşınmadıysa anahtar yoktur. */
  private async branchTotals(tx: Tx, branchIds: string[], productIds: string[]) {
    const out = new Map<string, Map<string, Dec>>();
    if (!branchIds.length || !productIds.length) return out;
    const levels = await tx.stockLevel.findMany({
      where: { productId: { in: productIds }, warehouse: { branchId: { in: branchIds }, archivedAt: null } },
      select: { productId: true, quantity: true, warehouse: { select: { branchId: true } } },
    });
    for (const l of levels) {
      const m = out.get(l.productId) ?? new Map<string, Dec>();
      m.set(l.warehouse.branchId, (m.get(l.warehouse.branchId) ?? ZERO).add(l.quantity));
      out.set(l.productId, m);
    }
    return out;
  }

  /** Şube satırının depoları: ürünün kaydı olan her açık depo ve miktarı; satış deposu önce. */
  private async warehousesOf(tx: Tx, rows: readonly { productId: string; branchId: string }[]) {
    const out = new Map<string, { id: string; name: string; quantity: number }[]>();
    if (!rows.length) return out;
    const wanted = new Set(rows.map((r) => levelKey(r.branchId, r.productId)));
    const levels = await tx.stockLevel.findMany({
      where: { productId: { in: [...new Set(rows.map((r) => r.productId))] }, warehouse: { branchId: { in: [...new Set(rows.map((r) => r.branchId))] }, archivedAt: null } },
      orderBy: [{ warehouse: { isSales: 'desc' } }, { warehouse: { sortOrder: 'asc' } }, { warehouse: { name: 'asc' } }],
      select: { productId: true, quantity: true, warehouse: { select: { id: true, name: true, branchId: true } } },
    });
    for (const l of levels) {
      const key = levelKey(l.warehouse.branchId, l.productId);
      if (!wanted.has(key)) continue;
      out.set(key, [...(out.get(key) ?? []), { id: l.warehouse.id, name: l.warehouse.name, quantity: Number(l.quantity) }]);
    }
    return out;
  }

  private cell(card: ProductRow, branchId: string, per: Map<string, Dec>, overrides: Awaited<ReturnType<typeof loadBranchLevels>>) {
    const eff = effectiveLevels(card, overrides.get(levelKey(branchId, card.id)));
    const carried = per.has(branchId);
    const quantity = per.get(branchId) ?? ZERO;
    const status: CellStatus = !carried ? 'NONE' : isCritical(quantity, eff.critical) ? 'CRITICAL' : eff.max && quantity.gt(eff.max) ? 'OVER' : 'OK';
    return { eff, quantity, status };
  }

  /** Listedeki ürünlerin kaçında kritik seviye var (süzülen "yalnız kritik" listesinden bağımsız). */
  private coverage(list: ProductRow[], branchIds: string[], totals: Map<string, Map<string, Dec>>, overrides: Awaited<ReturnType<typeof loadBranchLevels>>) {
    return levelCoverage(list.map((p) => levelState(p, branchIds.map((id) => ({ override: overrides.get(levelKey(id, p.id)), carried: !!totals.get(p.id)?.has(id) })))));
  }

  // --- Şubeye özel seviye ---

  private async levelsView(tx: Tx, access: Access, productId: string) {
    const p = await tx.stockProduct.findUnique({ where: { id: productId }, select: { ...PRODUCT_SELECT, archivedAt: true } });
    if (!p) throw new NotFoundException('Ürün bulunamadı.');
    const branches = (await assertSeesBusiness(tx, access, p.businessId, ['STOCK_VIEW', 'STOCK_MANAGE'])).filter((b) => !b.archived);
    const units = await unitMap(tx);
    const overrides = await loadBranchLevels(tx, { productIds: [p.id], branchIds: branches.map((b) => b.id) });
    const totals = (await this.branchTotals(tx, branches.map((b) => b.id), [p.id])).get(p.id) ?? new Map<string, Dec>();
    const unit = units.get(p.unitId)!;
    const display = p.displayUnitId ? units.get(p.displayUnitId) : undefined;
    const rows = branches.map((b) => {
      const o = overrides.get(levelKey(b.id, p.id));
      const { eff, quantity, status } = this.cell(p, b.id, totals, overrides);
      return {
        branchId: b.id,
        branchName: b.name,
        criticalLevel: num(o?.criticalLevel),
        maxLevel: num(o?.maxLevel),
        effectiveCritical: num(eff.critical),
        effectiveMax: num(eff.max),
        criticalSource: eff.criticalSource,
        maxSource: eff.maxSource,
        monitoringOff: eff.monitoringOff,
        quantity: Number(quantity),
        status,
        canEdit: access.coversBranch('STOCK_MANAGE', b),
        updatedByName: o?.updatedByName ?? null,
        updatedAt: o?.updatedAt ?? null,
      };
    });
    return {
      product: { id: p.id, name: p.name, code: p.code, archived: !!p.archivedAt, unit: unitView(unit), displayUnit: display ? unitView(display) : null, criticalLevel: num(p.criticalLevel), maxLevel: num(p.maxLevel) },
      branches: rows,
      canEdit: !p.archivedAt && rows.some((r) => r.canEdit),
    };
  }

  /** Ürünün şube şube kritik/azami seviyeleri: ezme, etkin değer ve şimdiki miktar. */
  branchLevels(access: Access, productId: string) {
    requireAny(access, ['STOCK_VIEW', 'STOCK_MANAGE']);
    return this.db.run(access, (tx) => this.levelsView(tx, access, productId));
  }

  /**
   * Şube ezmelerini yazar. Her iki alan boşsa ezme silinir (kart değeri geçer).
   * Her şube için o şubeyi kapsayan STOCK_MANAGE gerekir.
   */
  setBranchLevels(access: Access, productId: string, dto: SetBranchLevelsDto) {
    requireAny(access, ['STOCK_MANAGE']);
    return this.db.run(access, async (tx) => ({ changed: await this.writeLevels(tx, access, productId, dto.levels), ...(await this.levelsView(tx, access, productId)) }));
  }

  /** `maxLevel` verilmemiş (undefined) satırda şubenin azamisi korunur mu: `keepMax`. Değişen şube sayısını döner. */
  private async writeLevels(tx: Tx, access: Access, productId: string, levels: SetBranchLevelsDto['levels'], keepMax = false) {
    const p = await tx.stockProduct.findUnique({ where: { id: productId }, select: { id: true, name: true, businessId: true, criticalLevel: true, maxLevel: true, archivedAt: true } });
    if (!p) throw new NotFoundException('Ürün bulunamadı.');
    await assertSeesBusiness(tx, access, p.businessId, ['STOCK_VIEW', 'STOCK_MANAGE']);
    if (p.archivedAt) throw new BadRequestException('Arşivlenmiş ürünün seviyeleri değiştirilemez.');
    const ids = levels.map((l) => l.branchId);
    if (new Set(ids).size !== ids.length) throw new BadRequestException('Aynı şube birden çok kez gönderildi.');
    const branches: StockBranch[] = [];
    for (const l of levels) {
      const b = await coveredBranch(tx, access, l.branchId, ['STOCK_MANAGE'], { active: true });
      if (b.businessId !== p.businessId) throw new BadRequestException(tmsg('{ad} şubesi bu ürünün işletmesine ait değil.', { ad: b.name }));
      branches.push(b);
    }
    const before = await loadBranchLevels(tx, { productIds: [p.id], branchIds: ids });
    const name = await actorName(tx, access);
    const changes: { branchId: string; branch: string; before: { critical: number | null; max: number | null }; after: { critical: number | null; max: number | null } }[] = [];
    for (const [i, l] of levels.entries()) {
      const b = branches[i];
      const old = before.get(levelKey(b.id, p.id));
      const critical = l.criticalLevel === undefined || l.criticalLevel === null ? null : dec(l.criticalLevel);
      const max = l.maxLevel === undefined || l.maxLevel === null ? (keepMax ? (old?.maxLevel ?? null) : null) : dec(l.maxLevel);
      const eff = effectiveLevels(p, { criticalLevel: critical, maxLevel: max });
      if (eff.critical && eff.max && eff.max.lt(eff.critical)) throw new BadRequestException(tmsg('{ad}: azami seviye kritik seviyeden küçük olamaz.', { ad: b.name }));
      const was = { critical: num(old?.criticalLevel), max: num(old?.maxLevel) };
      const now = { critical: num(critical), max: num(max) };
      if (was.critical === now.critical && was.max === now.max) continue;
      if (critical === null && max === null) {
        await tx.stockBranchLevel.deleteMany({ where: { branchId: b.id, productId: p.id } });
      } else {
        await tx.stockBranchLevel.upsert({
          where: { branchId_productId: { branchId: b.id, productId: p.id } },
          create: { accountId: access.accountId, businessId: p.businessId, branchId: b.id, productId: p.id, criticalLevel: critical, maxLevel: max, updatedByName: name },
          update: { criticalLevel: critical, maxLevel: max, updatedByName: name },
        });
      }
      changes.push({ branchId: b.id, branch: b.name, before: was, after: now });
    }
    if (changes.length) {
      await audit(tx, access, { action: 'stock.branch_levels_set', entityType: 'STOCK_PRODUCT', entityId: p.id, meta: { product: p.name, changes } });
    }
    return changes.length;
  }

  // --- Kullanıma göre kritik seviye (docs/sozlesme/kritik-seviye-onerisi.md) ---

  advice(access: Access, q: CriticalQueryDto, now = new Date()) {
    requireAny(access, ['STOCK_VIEW']);
    return this.db.run(access, async (tx) => {
      const { businessId, branches: scoped } = await this.scope(tx, access, q.businessId, q.branchId);
      const branches = scoped.filter((b) => !b.archived);
      const counts = { LOW: 0, MISSING: 0, HIGH: 0 };
      if (!businessId || !branches.length) return { windowDays: ADVICE_WINDOW_DAYS, counts, unknownBranches: [], items: [] };
      const list = (await this.products(tx, businessId, q)).slice(0, PRODUCT_LIMIT);
      const branchIds = branches.map((b) => b.id);
      const habitBranches = await visibleBranches(tx, access, ['STOCK_VIEW', 'STOCK_MANAGE'], { businessId, includeArchived: true });
      const usage = await loadUsage(tx, { businessId, branches, habitBranchIds: habitBranches.map((b) => b.id), products: new Set(list.map((p) => p.id)), now });
      const [units, totals, overrides] = await Promise.all([unitMap(tx), this.branchTotals(tx, branchIds, [...new Set(usage.rows.map((r) => r.productId))]), loadBranchLevels(tx, { businessIds: [businessId], branchIds })]);
      const cards = new Map(list.map((p) => [p.id, p]));
      const branchOf = new Map(branches.map((b) => [b.id, b]));
      const found = usage.rows.flatMap((u) => {
        const p = cards.get(u.productId)!;
        const b = branchOf.get(u.branchId)!;
        const unit = units.get(p.unitId)!;
        const { eff, quantity } = this.cell(p, b.id, totals.get(p.id) ?? new Map<string, Dec>(), overrides);
        if (eff.monitoringOff) return [];
        const a = adviceOf({ byWeekday: u.byWeekday, waitDays: u.waitDays, waitKnown: u.waitKnown, gapDays: u.gapDays, shelfLifeDays: p.shelfLifeDays, critical: num(eff.critical), max: num(eff.max), whole: unit.family === 'PIECE' });
        return a ? [{ productId: p.id, name: p.name, code: p.code, unit: unitView(unit), branchId: b.id, branchName: b.name, quantity: Number(quantity), criticalLevel: num(eff.critical), maxLevel: num(eff.max), waitDays: u.waitDays, supplierName: u.supplierName, waitKnown: u.waitKnown, source: u.source, waitBasis: u.waitBasis, canEdit: access.coversBranch('STOCK_MANAGE', b), ...a }] : [];
      });
      for (const f of found) counts[f.kind] += 1;
      const rank = { LOW: 0, MISSING: 1, HIGH: 2 };
      // Önce malı önce bitecek olan; gereğinden çok yazılanlarda en uzun yeten.
      const order = (f: (typeof found)[number]) => (f.kind === 'HIGH' ? -(f.criticalLevel! / f.perDay) : f.quantity / f.perDay);
      found.sort((a, b) => rank[a.kind] - rank[b.kind] || order(a) - order(b) || a.name.localeCompare(b.name, 'tr') || a.branchName.localeCompare(b.branchName, 'tr'));
      return { windowDays: ADVICE_WINDOW_DAYS, counts, unknownBranches: usage.unknownBranches, items: found.slice(0, ADVICE_MAX_LINES) };
    });
  }

  /** Tek şubeli işletmede ürün kartına yazılır: şubeye özel seviye orada hiçbir ekranda görünmez. */
  applyAdvice(access: Access, dto: ApplyLevelAdviceDto) {
    requireAny(access, ['STOCK_MANAGE']);
    return this.db.run(access, async (tx) => {
      const byProduct = new Map<string, Map<string, Omit<ApplyLevelAdviceDto['items'][number], 'productId'>>>();
      // Aynı satır iki kez gelirse son değer geçerlidir.
      for (const { productId, ...l } of dto.items) byProduct.set(productId, (byProduct.get(productId) ?? new Map()).set(l.branchId, l));
      const cards = new Map((await tx.stockProduct.findMany({ where: { id: { in: [...byProduct.keys()] } }, select: { id: true, name: true, businessId: true, criticalLevel: true, maxLevel: true, archivedAt: true } })).map((p) => [p.id, p]));
      const businessIds = [...new Set([...cards.values()].map((p) => p.businessId))];
      const sizes = new Map((await tx.branch.groupBy({ by: ['businessId'], where: { businessId: { in: businessIds }, archivedAt: null }, _count: true })).map((g) => [g.businessId, g._count]));
      const own = await loadBranchLevels(tx, { productIds: [...cards.keys()] });
      let changed = 0;
      for (const [productId, lines] of byProduct) {
        const p = cards.get(productId);
        // Pencere açıkken başkasının yazdığı seviye sessizce ezilmez.
        for (const l of p ? lines.values() : []) {
          if (l.seenCritical !== undefined && num(effectiveLevels(p!, own.get(levelKey(l.branchId, productId))).critical) !== l.seenCritical) throw new ConflictException(tmsg('{ad}: kritik seviye siz bakarken değişti. Liste yenilendi, yeniden bakın.', { ad: p!.name }));
        }
        const [only] = lines.values();
        const toCard = !!p && !p.archivedAt && lines.size === 1 && sizes.get(p.businessId) === 1 && access.coversBusiness('STOCK_MANAGE', p.businessId) && !own.has(levelKey(only.branchId, productId));
        if (!toCard) {
          changed += await this.writeLevels(tx, access, productId, [...lines.values()], true);
          continue;
        }
        const b = await coveredBranch(tx, access, only.branchId, ['STOCK_MANAGE'], { active: true });
        if (b.businessId !== p.businessId) throw new BadRequestException(tmsg('{ad} şubesi bu ürünün işletmesine ait değil.', { ad: b.name }));
        const critical = dec(only.criticalLevel!);
        const max = only.maxLevel ? dec(only.maxLevel) : p.maxLevel;
        if (max?.gt(0) && max.lt(critical)) throw new BadRequestException(tmsg('{ad}: azami seviye kritik seviyeden küçük olamaz.', { ad: p.name }));
        const change = {
          ...(num(p.criticalLevel) === Number(critical) ? {} : { criticalLevel: [num(p.criticalLevel), Number(critical)] }),
          ...(num(p.maxLevel) === num(max) ? {} : { maxLevel: [num(p.maxLevel), num(max)] }),
        };
        if (!Object.keys(change).length) continue;
        await tx.stockProduct.update({ where: { id: productId }, data: { criticalLevel: critical, maxLevel: max } });
        await audit(tx, access, { action: 'stock.product_updated', entityType: 'STOCK_PRODUCT', entityId: productId, meta: { name: p.name, changed: change } });
        changed += 1;
      }
      return { changed };
    }, { timeoutMs: 30_000 });
  }

  // --- Şube × ürün matrisi ---

  private async loadMatrix(tx: Tx, access: Access, q: MatrixQueryDto) {
    const { businessId, businesses, branches: scoped } = await this.scope(tx, access, q.businessId);
    const branches = scoped.filter((b) => !b.archived);
    if (!businessId) return { businessId, businesses, branches, rows: [], coverage: levelCoverage([]), truncated: false, units: await unitMap(tx) };
    const branchIds = branches.map((b) => b.id);
    const [units, products] = await Promise.all([unitMap(tx), this.products(tx, businessId, q, { mode: q.archived, branchIds })]);
    const list = products.slice(0, PRODUCT_LIMIT);
    const [totals, overrides] = await Promise.all([this.branchTotals(tx, branchIds, list.map((p) => p.id)), loadBranchLevels(tx, { businessIds: [businessId], branchIds })]);
    let rows = list.map((p) => {
      const per = totals.get(p.id) ?? new Map<string, Dec>();
      const cells = branches.map((b) => {
        const { eff, quantity, status } = this.cell(p, b.id, per, overrides);
        return { branchId: b.id, quantity: Number(quantity), criticalLevel: num(eff.critical), maxLevel: num(eff.max), overridden: eff.criticalSource === 'BRANCH' || eff.maxSource === 'BRANCH', status: p.archivedAt && status === 'CRITICAL' ? ('OK' as const) : status };
      });
      const unit = units.get(p.unitId)!;
      const display = p.displayUnitId ? units.get(p.displayUnitId) : undefined;
      const total = [...per.values()].reduce((s, v) => s.add(v), ZERO);
      return {
        productId: p.id,
        name: p.name,
        code: p.code,
        archived: !!p.archivedAt,
        category: { id: p.category.id, name: p.category.name },
        unit: unitView(unit),
        displayUnit: display ? unitView(display) : null,
        cells,
        total: Number(total),
        criticalCount: cells.filter((c) => c.status === 'CRITICAL').length,
      };
    });
    // Arşivli ürün sipariş edilmez: kritik uyarısı vermez.
    if (q.critical) rows = rows.filter((r) => r.criticalCount > 0);
    return { businessId, businesses, branches, rows, coverage: this.coverage(list.filter((p) => !p.archivedAt), branchIds, totals, overrides), truncated: products.length > PRODUCT_LIMIT, units };
  }

  // --- Kritik hücreden şubeler arası sevk talebi ---

  /**
   * Kritik hücre için sevk seçenekleri: talep eden şubenin depoları, önerilen
   * miktar (azami seviyeye, yoksa kritik seviyenin iki katına tamamlayan) ve
   * fazlası olan şubelerin depoları. Bir şubenin verebileceği: deposundaki
   * miktar, şube toplamının kendi kritik seviyesini aşan kısmıyla sınırlı.
   */
  private async transferOptions(tx: Tx, access: Access, q: CriticalTransferQueryDto) {
    const target = await coveredBranch(tx, access, q.branchId, ['STOCK_REQUEST', 'STOCK_TRANSFER'], { active: true });
    const p = await tx.stockProduct.findUnique({ where: { id: q.productId }, select: { ...PRODUCT_SELECT, archivedAt: true, requestable: true } });
    if (!p || p.businessId !== target.businessId) throw new NotFoundException('Ürün bulunamadı.');
    if (p.archivedAt) throw new BadRequestException(tmsg('{ad} arşivde.', { ad: p.name }));
    const branches = await tx.branch.findMany({ where: { businessId: p.businessId, archivedAt: null }, select: { id: true, name: true } });
    const overrides = await loadBranchLevels(tx, { productIds: [p.id], branchIds: branches.map((b) => b.id) });
    const totals = (await this.branchTotals(tx, branches.map((b) => b.id), [p.id])).get(p.id) ?? new Map<string, Dec>();
    const here = this.cell(p, target.id, totals, overrides);
    const warehouses = await tx.stockWarehouse.findMany({ where: { branchId: { in: branches.map((b) => b.id) }, archivedAt: null }, select: { id: true, name: true, branchId: true, isSales: true, sortOrder: true }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] });
    const levels = await tx.stockLevel.findMany({ where: { productId: p.id, warehouseId: { in: warehouses.map((w) => w.id) } }, select: { warehouseId: true, quantity: true } });
    const qtyOf = new Map(levels.map((l) => [l.warehouseId, l.quantity]));
    const nameOf = new Map(branches.map((b) => [b.id, b.name]));
    const sources = warehouses
      .filter((w) => w.branchId !== target.id)
      .map((w) => {
        const c = this.cell(p, w.branchId, totals, overrides);
        const surplus = c.eff.critical ? c.quantity.sub(c.eff.critical) : c.quantity;
        const inWh = qtyOf.get(w.id) ?? ZERO;
        const available = Prisma.Decimal.max(ZERO, Prisma.Decimal.min(inWh, surplus));
        return { warehouseId: w.id, warehouseName: w.name, branchId: w.branchId, branchName: nameOf.get(w.branchId) ?? '', quantity: Number(inWh), branchQuantity: Number(c.quantity), branchCritical: num(c.eff.critical), available: Number(available) };
      })
      .filter((x) => x.available > 0)
      .sort((a, b) => b.available - a.available || a.branchName.localeCompare(b.branchName, 'tr'));
    const goal = here.eff.max ?? (here.eff.critical ? here.eff.critical.mul(2) : null);
    const suggested = goal ? Prisma.Decimal.max(ZERO, goal.sub(here.quantity)) : ZERO;
    const units = await unitMap(tx);
    return {
      product: { id: p.id, name: p.name, code: p.code, requestable: p.requestable, unit: unitView(units.get(p.unitId)!) },
      branch: { id: target.id, name: target.name },
      quantity: Number(here.quantity),
      criticalLevel: num(here.eff.critical),
      maxLevel: num(here.eff.max),
      critical: here.status === 'CRITICAL',
      suggested: Number(suggested.toDecimalPlaces(4)),
      warehouses: warehouses.filter((w) => w.branchId === target.id).map((w) => ({ id: w.id, name: w.name, isSales: w.isSales })),
      sources,
    };
  }

  criticalTransferOptions(access: Access, q: CriticalTransferQueryDto) {
    requireAny(access, ['STOCK_REQUEST', 'STOCK_TRANSFER']);
    return this.db.run(access, (tx) => this.transferOptions(tx, access, q));
  }

  /**
   * Kritik hücreden sevk talebi açar. Sunucu kuralları: hücre gerçekten kritik,
   * tedarik deposu aynı işletmenin başka şubesinde ve miktar o deponun
   * verebileceğini (kendi kritik seviyesinin üstündeki fazlası) aşmıyor.
   * Talep olağan ürün talebi akışına düşer (onay, sevk, bildirim).
   */
  async criticalTransfer(access: Access, dto: CriticalTransferDto) {
    requireAny(access, ['STOCK_REQUEST', 'STOCK_TRANSFER']);
    const opts = await this.db.run(access, (tx) => this.transferOptions(tx, access, dto));
    if (!opts.critical) throw new BadRequestException(t(await requestLanguage(), '{ad} {ad2} şubesinde kritik seviyede değil.', { ad: opts.product.name, ad2: opts.branch.name }));
    if (!opts.warehouses.some((w) => w.id === dto.warehouseId)) throw new BadRequestException('Talep eden depo bu şubede bulunamadı.');
    const src = opts.sources.find((s) => s.warehouseId === dto.supplyWarehouseId);
    if (!src) throw new BadRequestException('Seçilen depoda verilebilecek fazla yok.');
    if (dto.quantity > src.available + 1e-9) {
      throw new BadRequestException(t(await requestLanguage(), '{branchName} / {warehouseName} en çok {miktar} {abbreviation} verebilir (kendi kritik seviyesinin üstündeki fazla).', { branchName: src.branchName, warehouseName: src.warehouseName, miktar: src.available.toLocaleString('tr-TR', { maximumFractionDigits: 4 }), abbreviation: opts.product.unit.abbreviation }));
    }
    const note = [`Şube stok matrisinden kritik seviye talebi (${opts.branch.name}: ${opts.quantity.toLocaleString('tr-TR', { maximumFractionDigits: 4 })} ${opts.product.unit.abbreviation}, kritik ${opts.criticalLevel ?? '—'})`, dto.note?.trim()].filter(Boolean).join(' · ').slice(0, 500);
    return this.requests.create(access, { warehouseId: dto.warehouseId, supplyWarehouseId: dto.supplyWarehouseId, note, lines: [{ productId: opts.product.id, quantity: dto.quantity, unitId: opts.product.unit.id }] });
  }

  /** Satır ürün, sütun şube (şubenin bütün depolarının toplamı); hücrede etkin kritik/azami ve durum. */
  matrix(access: Access, q: MatrixQueryDto) {
    requireAny(access, ['STOCK_VIEW']);
    return this.db.run(access, async (tx) => {
      const m = await this.loadMatrix(tx, access, q);
      const categories = m.businessId
        ? await tx.stockCategory.findMany({ where: { businessId: m.businessId, archivedAt: null }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }], select: { id: true, name: true, parentId: true } })
        : [];
      return {
        businessId: m.businessId,
        businesses: m.businesses,
        branches: m.branches.map((b) => ({ id: b.id, name: b.name })),
        categories,
        items: m.rows,
        truncated: m.truncated,
        total: { count: m.rows.length, criticalCells: m.rows.reduce((s, r) => s + r.criticalCount, 0), criticalProducts: m.rows.filter((r) => r.criticalCount > 0).length, ...m.coverage },
      };
    });
  }

  async matrixExport(access: Access, q: MatrixQueryDto, lang: Lang = 'tr'): Promise<ExportFile> {
    requireAny(access, ['STOCK_VIEW']);
    const m = await this.db.run(access, (tx) => this.loadMatrix(tx, access, q));
    type Row = (typeof m.rows)[number];
    const columns: CsvColumn<Row>[] = [
      { header: t(lang, 'Stok kodu'), value: (r) => r.code },
      { header: t(lang, 'Ürün adı'), value: (r) => r.name },
      { header: t(lang, 'Kategori'), value: (r) => r.category.name },
      { header: t(lang, 'Birim'), value: (r) => r.unit.abbreviation },
      ...m.branches.map((b, i): CsvColumn<Row> => ({ header: b.name, value: (r) => r.cells[i].quantity })),
      { header: t(lang, 'Toplam'), value: (r) => r.total },
      ...(q.archived ? [{ header: t(lang, 'Durum'), value: (r: Row) => (r.archived ? t(lang, 'Arşivde') : '') }] : []),
      {
        header: t(lang, 'Kritik şubeler'),
        value: (r) =>
          r.cells
            .map((c, i) => (c.status === 'CRITICAL' ? m.branches[i].name : null))
            .filter(Boolean)
            .join(', '),
      },
    ];
    return exportFile(`sube-stok-matrisi-${iso(new Date())}`, 'Şube matrisi', q.format, columns, m.rows, { businessId: m.businessId }, lang);
  }

  // --- Şubeler geneli kritik liste ---

  private async loadCritical(tx: Tx, access: Access, q: CriticalQueryDto) {
    const { businessId, businesses, branches: scoped } = await this.scope(tx, access, q.businessId, q.branchId);
    const branches = scoped.filter((b) => !b.archived);
    if (!businessId) return { businessId, businesses, branches, rows: [], coverage: levelCoverage([]) };
    const [units, products] = await Promise.all([unitMap(tx), this.products(tx, businessId, q)]);
    const list = products.slice(0, PRODUCT_LIMIT);
    const branchIds = branches.map((b) => b.id);
    const [totals, overrides] = await Promise.all([this.branchTotals(tx, branchIds, list.map((p) => p.id)), loadBranchLevels(tx, { businessIds: [businessId], branchIds })]);
    const rows = [];
    for (const p of list) {
      const per = totals.get(p.id);
      if (!per) continue;
      const unit = units.get(p.unitId)!;
      const display = p.displayUnitId ? units.get(p.displayUnitId) : undefined;
      for (const b of branches) {
        const { eff, quantity, status } = this.cell(p, b.id, per, overrides);
        if (status !== 'CRITICAL' || !eff.critical) continue;
        const target = eff.max ?? eff.critical;
        const suggestion = target.sub(quantity);
        rows.push({
          productId: p.id,
          name: p.name,
          code: p.code,
          category: { id: p.category.id, name: p.category.name },
          unit: unitView(unit),
          displayUnit: display ? unitView(display) : null,
          branchId: b.id,
          branchName: b.name,
          quantity: Number(quantity),
          criticalLevel: Number(eff.critical),
          maxLevel: num(eff.max),
          criticalSource: eff.criticalSource,
          /** Kritik seviyeye göre eksik (miktar kritik seviyedeyse 0). */
          shortage: Number(eff.critical.sub(quantity)),
          /** Azamiye (azami yoksa kritik seviyeye) tamamlamak için önerilen miktar. */
          suggestion: Number(suggestion.gt(0) ? suggestion : ZERO),
          suggestionBasis: eff.max ? ('MAX' as const) : ('CRITICAL' as const),
          lastCost: num(p.lastCost),
          suggestionValue: valueOf(suggestion.gt(0) ? suggestion : ZERO, p.lastCost),
          ratio: eff.critical.isZero() ? 0 : Number(quantity.div(eff.critical)),
        });
      }
    }
    // En çok açığı olan üstte: kalan / kritik oranı küçük olan.
    rows.sort((a, b) => a.ratio - b.ratio || a.name.localeCompare(b.name, 'tr') || a.branchName.localeCompare(b.branchName, 'tr'));
    const depots = await this.warehousesOf(tx, rows);
    return {
      businessId, businesses, branches,
      rows: rows.map((r) => ({ ...r, warehouses: depots.get(levelKey(r.branchId, r.productId)) ?? [] })),
      coverage: this.coverage(list, branchIds, totals, overrides),
    };
  }

  /** Her şubede etkin kritik seviyenin altındaki ürünler; eksik ve azamiye tamamlama önerisi. */
  critical(access: Access, q: CriticalQueryDto) {
    requireAny(access, ['STOCK_VIEW']);
    return this.db.run(access, async (tx) => {
      const c = await this.loadCritical(tx, access, q);
      const categories = c.businessId
        ? await tx.stockCategory.findMany({ where: { businessId: c.businessId, archivedAt: null }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }], select: { id: true, name: true, parentId: true } })
        : [];
      return {
        businessId: c.businessId,
        businesses: c.businesses,
        branches: c.branches.map((b) => ({ id: b.id, name: b.name })),
        categories,
        items: c.rows.map(({ ratio: _ratio, ...r }) => r),
        total: {
          count: c.rows.length,
          productCount: new Set(c.rows.map((r) => r.productId)).size,
          branchCount: new Set(c.rows.map((r) => r.branchId)).size,
          suggestionValue: c.rows.reduce((s, r) => s + (r.suggestionValue ?? 0), 0),
          unpricedCount: c.rows.filter((r) => r.lastCost === null).length,
          ...c.coverage,
        },
      };
    });
  }

  async criticalExport(access: Access, q: CriticalQueryDto, lang: Lang = 'tr'): Promise<ExportFile> {
    requireAny(access, ['STOCK_VIEW']);
    const c = await this.db.run(access, (tx) => this.loadCritical(tx, access, q));
    type Row = (typeof c.rows)[number];
    const columns: CsvColumn<Row>[] = [
      { header: t(lang, 'Şube'), value: (r) => r.branchName },
      { header: t(lang, 'Stok kodu'), value: (r) => r.code },
      { header: t(lang, 'Ürün adı'), value: (r) => r.name },
      { header: t(lang, 'Kategori'), value: (r) => r.category.name },
      { header: t(lang, 'Birim'), value: (r) => r.unit.abbreviation },
      { header: t(lang, 'Miktar'), value: (r) => r.quantity },
      { header: t(lang, 'Depolar'), value: (r) => r.warehouses.map((w) => `${w.name}: ${w.quantity.toLocaleString('tr-TR', { maximumFractionDigits: 4 })}`).join(' · ') },
      { header: t(lang, 'Kritik seviye'), value: (r) => r.criticalLevel },
      { header: t(lang, 'Seviye kaynağı'), value: (r) => (r.criticalSource === 'BRANCH' ? t(lang, 'Şubeye özel') : t(lang, 'Ürün kartı')) },
      { header: t(lang, 'Azami seviye'), value: (r) => r.maxLevel ?? '' },
      { header: t(lang, 'Eksik'), value: (r) => r.shortage },
      { header: t(lang, 'Önerilen miktar'), value: (r) => r.suggestion },
      { header: t(lang, 'Öneri ölçütü'), value: (r) => (r.suggestionBasis === 'MAX' ? t(lang, 'Azamiye tamamlama') : t(lang, 'Kritik seviyeye tamamlama')) },
      { header: t(lang, 'Son alış fiyatı (TL)'), value: (r) => tlCost(r.lastCost) },
      { header: t(lang, 'Tahmini tutar (TL)'), value: (r) => tl(r.suggestionValue) },
    ];
    return exportFile(`subeler-kritik-stok-${iso(new Date())}`, 'Kritik stok', q.format, columns, c.rows, { businessId: c.businessId, branchId: q.branchId ?? null }, lang);
  }

  // --- Toplu düzeltme ---

  /**
   * Stok durumu tablosundaki düzenleme modu: değişen satırların yeni sayılan
   * miktarları tek gerekçeyle, tek toplu düzeltme olarak (ortak kaynak
   * kimliğiyle tek defter çağrısında) yazılır.
   */
  bulkAdjust(access: Access, dto: BulkAdjustDto) {
    return this.db.run(
      access,
      async (tx) => {
        const { warehouse, branch } = await coveredWarehouse(tx, access, dto.warehouseId, ['STOCK_ADJUST'], { active: true });
        const request = requestKey(access, ['stock-bulk-adjust'], dto);
        const before = await adjustedBefore(tx, access, request);
        if (before) {
          const lines = dto.lines.flatMap((l) => before.filter((m) => m.productId === l.productId)).map((m) => ({ productId: m.productId, movementId: m.id, difference: Number(m.quantity), quantity: Number(m.balanceAfter) }));
          const total = Number(before.reduce((s, m) => s.add(m.quantity), ZERO));
          return { batchId: before.length ? request!.id : null, lineCount: dto.lines.length, changedCount: lines.length, totalDifference: total, lines, duplicate: true };
        }
        if (dto.reason === 'OTHER' && !dto.note?.trim()) throw new BadRequestException('"Diğer" nedeni için açıklama yazın.');
        const ids = dto.lines.map((l) => l.productId);
        if (new Set(ids).size !== ids.length) throw new BadRequestException('Aynı ürün birden çok satırda var.');
        const products = await tx.stockProduct.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, businessId: true, archivedAt: true, unitId: true } });
        const byId = new Map(products.map((p) => [p.id, p]));
        for (const id of ids) {
          const p = byId.get(id);
          if (!p || p.businessId !== warehouse.businessId) throw new NotFoundException('Ürün bulunamadı.');
          if (p.archivedAt) throw new BadRequestException(tmsg('{ad}: arşivlenmiş ürünün stoğu düzeltilemez.', { ad: p.name }));
        }
        // Alış (ya da başka) birimiyle girilen miktar stok birimine çevrilir.
        const units = dto.lines.some((l) => l.unitId) ? await unitMap(tx) : new Map<string, UnitRow>();
        const targets = dto.lines.map((l) => {
          const p = byId.get(l.productId)!;
          if (!l.unitId || l.unitId === p.unitId) return dec(l.quantity);
          const from = units.get(l.unitId);
          const to = units.get(p.unitId)!;
          if (!from || from.archivedAt) throw new BadRequestException(tmsg('{ad}: birim bulunamadı ya da arşivlenmiş.', { ad: p.name }));
          try {
            return convertQuantity(l.quantity, from, to);
          } catch (e) {
            if (e instanceof UnitMismatchError) throw new BadRequestException(tmsg('{ad}: {ad2} birimi stok birimine ({ad3}) çevrilemez.', { ad: p.name, ad2: from.name, ad3: to.name }));
            throw e;
          }
        });
        const batchId = request?.id ?? randomUUID();
        const today = dbDay(workDay(branch));
        const actor = { accountId: access.accountId, userId: access.userId, name: await actorName(tx, access) };
        const { movements } = await this.ledger.post(
          tx,
          actor,
          dto.lines.map((l, i) => ({
            warehouseId: warehouse.id,
            productId: l.productId,
            type: 'ADJUSTMENT' as const,
            setTo: targets[i],
            businessDate: today,
            sourceType: 'ADJUSTMENT',
            sourceId: batchId,
            reasonCode: dto.reason,
            note: dto.note,
          })),
        );
        const changed = movements.filter((m): m is NonNullable<typeof m> => !!m);
        const totalDifference = Number(changed.reduce((s, m) => s.add(m.quantity), ZERO));
        // Fark çıkmasa da istek hatırlanır: tekrar, araya giren satışı geri almasın.
        if (changed.length || request) {
          await audit(tx, access, {
            action: 'stock.bulk_adjusted',
            entityType: 'STOCK_WAREHOUSE',
            entityId: warehouse.id,
            meta: {
              warehouse: warehouse.name,
              branchId: branch.id,
              branch: branch.name,
              lineCount: changed.length,
              sentCount: dto.lines.length,
              otherUnitCount: dto.lines.filter((l) => l.unitId && l.unitId !== byId.get(l.productId)!.unitId).length,
              totalDifference,
              reason: ADJUST_REASONS[dto.reason],
              note: dto.note?.trim() || null,
              batchId,
            },
            request,
          });
        }
        return {
          batchId: changed.length ? batchId : null,
          lineCount: dto.lines.length,
          changedCount: changed.length,
          totalDifference,
          lines: changed.map((m) => ({ productId: m.productId, movementId: m.id, difference: Number(m.quantity), quantity: Number(m.balanceAfter) })),
        };
      },
      { timeoutMs: 120_000 },
    );
  }
}
