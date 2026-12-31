/**
 * Stok 2 (50. aşama): birim maliyet. Menü ürününün maliyeti reçetesinden
 * (ana reçete + zorunlu opsiyonların varsayılanı), yarı mamulün maliyeti
 * reçetesinden verimine bölünerek, hammaddenin maliyeti son alış
 * fiyatından gelir. Satış fiyatıyla brüt kâr ve marj hesaplanır.
 *
 * Maliyet geçmişi: reçete kaydedilince, yeniden hesaplanınca ya da bir
 * hammaddenin maliyeti değişince (giriş, onaylı fatura, transfer, elle
 * maliyet) reçetenin yeni maliyeti değiştiyse gerekçesiyle bir satır yazılır.
 */
import { randomUUID } from 'node:crypto';

import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, type StockCostRecord } from '@prisma/client';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { costJump } from '../finance/controls/controls';
import { controlsOf } from '../finance/controls/controls.service';
import { CsvColumn } from '../reports/csv';
import { COST_READERS, seesCost } from './cost-access';
import { branchLastPrices, costRules, movingAverage } from './daily-costs';
import { convertUnitPrice, Dec, num, ZERO } from './stock';
import { type CostLookup, profitOf, recipeCost, suggestPrice, unitCostOf } from './stock-calc';
import { actorName, assertSeesBusiness, coveredBusiness, dbDay, iso, requireAny, stockReportDay, unitMap, unitsFor, visibleBranches } from './stock-common';
import { ExportFile, exportFile } from './stock-products.service';
import { extraCostsOf, recipeSalePrices, loadRecipeData, RecipeData, recipeIngredients, RecipeRow, saleTaxRates, toShape } from './stock-recipe-data';
import { CostDetailQueryDto, CostQueryDto, CostRecordDto, PriceEffectDto, PriceRiseQueryDto, ReasonDto, RecalculateDto } from './stock2.dto';
import { priceEffect } from './stock-price-effect';
import { priceRises } from './stock-price-rises';
import { recipeCostWhy } from './recipe-cost-why';
import { lockProducts } from './stock-locks';
import { tmsg } from '../i18n/msg';
import { t, type Lang } from '../i18n/dictionary';
import { foldTr } from '../db/tr-search';
import { labelText } from '../i18n/label-text';

export { COST_READERS };

const tl = (kurus: number | null) => (kurus === null ? '' : kurus / 100);
const money = (kurus: number) => `${(kurus / 100).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} TL`;

export const COST_SOURCE_LABEL: Record<string, string> = {
  ENTRY: 'Stok girişi',
  INVOICE: 'Alış faturası',
  TRANSFER: 'Depo transferi',
  MANUAL: 'Elle maliyet',
};

export interface CostChange {
  productId: string;
  before: Dec | null;
  after: Dec | null;
}

export interface CostRecordInput {
  /** Verilmezse veritabanı üretir. */
  id?: string;
  businessId: string;
  productId: string;
  unitCost: Dec;
  previousCost: Dec | null;
  effectiveDate: Date;
  source: 'ENTRY' | 'INVOICE' | 'TRANSFER' | 'MANUAL';
  sourceId?: string | null;
  note?: string | null;
  /** `previousCost`un karttaki tarihi; elle girilen kaydın iptalinde kart ona döner. */
  previousCostAt?: Date | null;
}

/** Kartın maliyeti ve maliyet günü. */
export interface CardCost {
  lastCost: number | null;
  lastCostAt: string | null;
}
const cardCost = (p: { lastCost: Dec | null; lastCostAt: Date | null }): CardCost => ({ lastCost: num(p.lastCost), lastCostAt: p.lastCostAt?.toISOString() ?? null });

@Injectable()
export class StockCostsService {
  constructor(private readonly db: PrismaService) {}

  // -------------------------------------------------------------------------
  // İç yardımcılar (başka servisler de çağırır)
  // -------------------------------------------------------------------------

  async record(tx: Tx, actor: { accountId: string; userId?: string | null; name: string }, inputs: CostRecordInput[]) {
    if (!inputs.length) return;
    await tx.stockCostRecord.createMany({
      data: inputs.map((i) => ({
        ...(i.id ? { id: i.id } : {}),
        accountId: actor.accountId,
        businessId: i.businessId,
        productId: i.productId,
        unitCost: i.unitCost,
        previousCost: i.previousCost,
        previousCostAt: i.previousCostAt ?? null,
        effectiveDate: i.effectiveDate,
        source: i.source,
        sourceId: i.sourceId ?? null,
        note: i.note?.trim() || null,
        createdById: actor.userId ?? null,
        createdByName: actor.name,
      })),
    });
  }

  /** Kaynağı iptal edilen maliyet kayıtları. */
  private async cancelRecords(tx: Tx, source: string, sourceId: string) {
    await tx.stockCostRecord.updateMany({ where: { source, sourceId, status: 'ACTIVE' }, data: { status: 'CANCELLED' } });
  }

  /**
   * Belgenin iptali (stok girişi, fatura, transfer): maliyet kayıtları iptal
   * edilir. Kartın maliyeti bu belgeden geliyorsa kalan en yeni geçerli kayda,
   * hangi kaynaktan olursa olsun, döner; kayıt yoksa belgeden önceki maliyete.
   * Daha yeni bir maliyet varsa kart değişmez. Kartlar çağıranda kilitlidir.
   * `unrecorded`: maliyet geçmişinden (50. aşama) önce yazılmış belgenin satır
   * maliyetleri; belgenin kaydı yoksa onların yerine geçer.
   */
  async revertSource(tx: Tx, accountId: string, businessId: string, source: 'ENTRY' | 'INVOICE' | 'TRANSFER', sourceId: string, unrecorded: Pick<StockCostRecord, 'productId' | 'unitCost' | 'previousCost' | 'effectiveDate'>[] = []) {
    const saved = await tx.stockCostRecord.findMany({ where: { source, sourceId, status: 'ACTIVE' }, orderBy: { createdAt: 'asc' } });
    const own = saved.length ? saved : unrecorded;
    await this.cancelRecords(tx, source, sourceId);
    const products = await tx.stockProduct.findMany({ where: { id: { in: own.map((r) => r.productId) } }, select: { id: true, lastCost: true, lastCostAt: true } });
    const changes: CostChange[] = [];
    for (const p of products) {
      const mine = own.filter((r) => r.productId === p.id);
      // Üretim ve açılış maliyeti geçmişe yazılmaz; kart onlardan geldiyse gün ya da tutar bu belgeninkiyle tutmaz.
      if (!mine.some((r) => p.lastCost?.eq(r.unitCost) && p.lastCostAt?.getTime() === r.effectiveDate.getTime())) continue;
      const latest = await tx.stockCostRecord.findFirst({ where: { productId: p.id, status: 'ACTIVE' }, orderBy: [{ effectiveDate: 'desc' }, { createdAt: 'desc' }] });
      const before = latest ? null : await this.unrecordedBefore(tx, mine[0]);
      const after = latest ? latest.unitCost : (before?.cost ?? null);
      await tx.stockProduct.update({ where: { id: p.id }, data: { lastCost: after, lastCostAt: latest?.effectiveDate ?? before?.at ?? null } });
      changes.push({ productId: p.id, before: p.lastCost, after });
    }
    await this.afterCostChange(tx, accountId, businessId, changes);
  }

  /**
   * Hammadde maliyeti değişince etkilenen reçetelerin yeni maliyetini
   * geçmişe yazar (değiştiyse). Gerekçe: "Domates maliyeti 30,00 → 35,00 TL/kg".
   */
  async afterCostChange(tx: Tx, accountId: string, businessId: string, changes: CostChange[]) {
    const real = changes.filter((c) => !(c.before && c.after && c.before.eq(c.after)) && !(c.before === null && c.after === null));
    if (!real.length) return;
    const data = await loadRecipeData(tx, businessId);
    const units = await unitMap(tx);
    const parts = real.slice(0, 3).map((c) => {
      const p = data.products.get(c.productId);
      const u = p ? units.get(p.unitId)?.abbreviation : '';
      const f = (d: Dec | null) => (d ? (Number(d) / 100).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '?');
      return `${p?.name ?? 'Ürün'} maliyeti ${f(c.before)} → ${f(c.after)} TL/${u}`;
    });
    const reason = (parts.join('; ') + (real.length > 3 ? ` ve ${real.length - 3} ürün daha` : '')).slice(0, 300);
    await this.snapshot(tx, accountId, data, reason, { touching: new Set(real.map((c) => c.productId)) });
  }

  /**
   * Reçetelerin maliyetini hesaplar ve son kayıttan farklıysa geçmişe yazar.
   * `touching`: yalnızca bu kartları (doğrudan ya da yarı mamul üzerinden)
   * kullanan reçeteler. `force`: fark olmasa da yaz.
   */
  async snapshot(tx: Tx, accountId: string, data: RecipeData, reason: string, opts: { recipeIds?: string[]; touching?: Set<string>; force?: boolean } = {}): Promise<number> {
    const all = [...data.menuByKey.values(), ...data.semiByProduct.values()].filter((r) => !r.ignored && r.lines.length);
    const uses = (r: RecipeRow, depth = 0): boolean => {
      if (!opts.touching || depth > 5) return !opts.touching;
      return r.lines.some((l) => opts.touching!.has(l.productId) || (data.semiByProduct.get(l.productId) ? uses(data.semiByProduct.get(l.productId)!, depth + 1) : false));
    };
    const targets = all.filter((r) => (!opts.recipeIds || opts.recipeIds.includes(r.id)) && uses(r));
    if (!targets.length) return 0;
    const latest = await tx.stockRecipeCost.findMany({ where: { recipeId: { in: targets.map((r) => r.id) } }, orderBy: { createdAt: 'desc' }, distinct: ['recipeId'] });
    const latestOf = new Map(latest.map((l) => [l.recipeId, l]));
    const prices = await recipeSalePrices(tx, targets[0].businessId, targets.filter((r) => r.productKey && r.salePrice === null).map((r) => r.productKey!));
    const rows: Prisma.StockRecipeCostCreateManyInput[] = [];
    for (const r of targets) {
      const c = this.costOf(r, data);
      const salePrice = r.salePrice ?? (r.productKey ? (prices.get(r.productKey) ?? null) : null);
      const prev = latestOf.get(r.id);
      if (!opts.force && prev && prev.cost === c.cost && prev.costMin === c.min && prev.costMax === c.max && prev.salePrice === salePrice) continue;
      rows.push({ accountId, recipeId: r.id, cost: c.cost, costMin: c.min, costMax: c.max, salePrice, incomplete: c.incomplete, reason });
    }
    if (rows.length) await tx.stockRecipeCost.createMany({ data: rows });
    return rows.length;
  }

  /** Reçetenin maliyeti. Yarı mamulde bir verim biriminin maliyeti de döner. */
  costOf(r: RecipeRow, data: RecipeData) {
    const shape = toShape(r);
    const c = recipeCost(shape, data.lookup);
    const perUnit = r.kind === 'SEMI' && r.stockProductId ? unitCostOf(r.stockProductId, data.lookup) : null;
    return { ...c, perUnit: perUnit ? Math.round(Number(perUnit)) : null };
  }

  // -------------------------------------------------------------------------
  // Maliyet listesi
  // -------------------------------------------------------------------------

  private async rows(tx: Tx, access: Access, q: CostQueryDto) {
    await assertSeesBusiness(tx, access, q.businessId, COST_READERS);
    const data = await loadRecipeData(tx, q.businessId);
    const recipes = await tx.stockRecipe.findMany({
      where: { businessId: q.businessId, ignored: false, ...(q.kind ? { kind: q.kind } : {}), archivedAt: q.archived ? { not: null } : null },
      include: { groups: { orderBy: { sortOrder: 'asc' }, include: { options: { orderBy: { sortOrder: 'asc' } } } }, lines: { orderBy: { sortOrder: 'asc' } }, costs: { orderBy: { createdAt: 'desc' }, take: 2 } },
      orderBy: { name: 'asc' },
    });
    const text = foldTr(q.q ?? '');
    const filtered = text ? recipes.filter((r) => foldTr(r.name).includes(text) || foldTr(r.category ?? '').includes(text)) : recipes;
    const prices = await recipeSalePrices(tx, q.businessId, filtered.filter((r) => r.productKey && r.salePrice === null).map((r) => r.productKey!));
    const rates = await saleTaxRates(tx, q.businessId, filtered.filter((r) => r.productKey).map((r) => r.productKey!));
    const units = await unitMap(tx);
    const { costJumpPct } = await controlsOf(tx, q.businessId);
    const branch = q.branchId ? await this.branchPrices(tx, access, q.businessId, q.branchId) : null;
    const branchLookup = this.branchLookup(data, branch);
    const all = filtered.map((r) => {
      const c = this.costOf(r, data);
      const salePrice = r.kind === 'MENU' ? (r.salePrice ?? (r.productKey ? (prices.get(r.productKey) ?? null) : null)) : null;
      const taxRateBp = r.productKey ? (rates.get(r.productKey) ?? null) : null;
      const p = profitOf(salePrice, c.cost, taxRateBp);
      const suggestion = q.targetMargin !== undefined && r.kind === 'MENU' ? suggestPrice(c, taxRateBp, q.targetMargin, q.roundTo) : null;
      const prev = r.costs[1];
      const semiProduct = r.stockProductId ? data.products.get(r.stockProductId) : undefined;
      return {
        id: r.id,
        kind: r.kind,
        name: r.name,
        category: r.category,
        productKey: r.productKey,
        stockProductId: r.stockProductId,
        yieldQuantity: Number(r.yieldQuantity),
        yieldUnit: semiProduct ? (units.get(semiProduct.unitId)?.abbreviation ?? '') : null,
        lineCount: r.lines.filter((l) => !l.optionId).length,
        groupCount: r.groups.length,
        cost: c.cost,
        costMin: c.min,
        costMax: c.max,
        unitCost: c.perUnit,
        ...extraCostsOf(r),
        incomplete: c.incomplete,
        missing: c.missing,
        salePrice,
        salePriceSource: r.salePrice !== null ? 'RECIPE' : salePrice !== null ? 'POS' : null,
        taxRateBp,
        ...p,
        ...(suggestion ? { ...suggestion, suggestedDifference: suggestion.suggestedPrice === null || salePrice === null ? null : suggestion.suggestedPrice - salePrice } : {}),
        lastChangeAt: r.costs[0]?.createdAt ?? null,
        lastChangeReason: r.costs[0]?.reason ?? null,
        previousCost: prev?.cost ?? null,
        archived: !!r.archivedAt,
        ...(branch ? this.branchCost(r, data, branch, branchLookup, c.incomplete ? null : c.cost) : {}),
        ...costJump(c.cost, r.costs.map((x) => x.cost), costJumpPct),
      };
    });
    return q.jump ? all.filter((i) => i.costJump) : all;
  }

  /** Şubenin aldığı malzemede kendi fiyatı, almadığında işletmenin fiyatı. */
  private branchLookup(data: RecipeData, own: Map<string, Dec> | null): CostLookup {
    return (id) => {
      const info = data.lookup(id);
      const price = own?.get(id);
      return info && price ? { ...info, unitCost: price } : info;
    };
  }

  /** Şubenin kendi son alış fiyatları; kişi o şubenin maliyetini görebiliyorsa. */
  private async branchPrices(tx: Tx, access: Access, businessId: string, branchId: string) {
    const branch = await tx.branch.findFirst({ where: { id: branchId, businessId }, select: { id: true, businessId: true } });
    if (!branch) throw new NotFoundException('Şube bulunamadı.');
    if (!seesCost(access, [branch])) throw new ForbiddenException('Bu şubenin maliyetini göremezsiniz.');
    return branchLastPrices(tx, branchId);
  }

  private branchPriced(productId: string, data: RecipeData, own: Map<string, Dec>) {
    const semi = data.semiByProduct.get(productId);
    return semi?.lines.length ? [...recipeIngredients([semi], data.semiByProduct)].some((id) => own.has(id)) : own.has(productId);
  }

  /** Reçetenin şube fiyatlarıyla maliyeti; şubenin almadığı malzemede işletmenin fiyatı. */
  private branchCost(r: RecipeRow, data: RecipeData, own: Map<string, Dec>, lookup: CostLookup, cost: number | null) {
    const c = recipeCost(toShape(r), lookup);
    const ingredients = [...recipeIngredients([r], data.semiByProduct)].filter((id) => !data.semiByProduct.get(id)?.lines.length);
    const branchCost = c.incomplete ? null : c.cost;
    return {
      branchCost,
      branchDifference: branchCost === null || cost === null ? null : branchCost - cost,
      branchPricedIngredients: `${ingredients.filter((id) => own.has(id)).length}/${ingredients.length}`,
    };
  }

  list(access: Access, q: CostQueryDto) {
    requireAny(access, COST_READERS);
    return this.db.run(access, async (tx) => {
      const items = await this.rows(tx, access, q);
      const priced = items.filter((i) => i.margin !== null);
      return {
        items,
        total: {
          count: items.length,
          incomplete: items.filter((i) => i.incomplete).length,
          averageMargin: priced.length ? Math.round((priced.reduce((s, i) => s + i.margin!, 0) / priced.length) * 10) / 10 : null,
          lowMargin: priced.filter((i) => i.margin! < 60).length,
          costJump: items.filter((i) => i.costJump).length,
          costJumpPct: items[0]?.costJumpPct ?? (await controlsOf(tx, q.businessId)).costJumpPct,
        },
        canManage: access.coversBusiness('STOCK_MANAGE', q.businessId),
        /** Yetenek: `targetMargin` ile fiyat önerisi. Kâr KDV hariç fiyattandır. */
        priceSuggestion: true,
        profitBase: 'NET',
      };
    });
  }

  async export(access: Access, q: CostQueryDto, lang: Lang = 'tr'): Promise<ExportFile> {
    requireAny(access, COST_READERS);
    const rows = await this.db.run(access, (tx) => this.rows(tx, access, q));
    type Row = (typeof rows)[number];
    const columns: CsvColumn<Row>[] = [
      { header: t(lang, 'Tür'), value: (r) => (r.kind === 'MENU' ? t(lang, 'Menü ürünü') : t(lang, 'Yarı mamul')) },
      { header: t(lang, 'Ürün'), value: (r) => r.name },
      { header: t(lang, 'Kategori'), value: (r) => r.category ?? '' },
      { header: t(lang, 'Satış fiyatı (TL)'), value: (r) => tl(r.salePrice) },
      { header: t(lang, 'Maliyet (TL)'), value: (r) => tl(r.cost) },
      ...(q.branchId ? [
        { header: t(lang, 'Şube maliyeti (TL)'), value: (r: Row) => tl(r.branchCost ?? null) },
        { header: t(lang, 'Şube farkı (TL)'), value: (r: Row) => tl(r.branchDifference ?? null) },
        { header: t(lang, 'Şube fiyatı olan malzeme'), value: (r: Row) => r.branchPricedIngredients ?? '' },
      ] : []),
      ...(rows.some((r) => r.laborCost || r.packagingCost || r.otherCost || r.transferCost) ? [
        { header: t(lang, 'İşçilik (TL)'), value: (r: Row) => tl(r.laborCost) },
        { header: t(lang, 'Paketleme (TL)'), value: (r: Row) => tl(r.packagingCost) },
        { header: t(lang, 'Diğer (TL)'), value: (r: Row) => tl(r.otherCost) },
        { header: t(lang, 'Transfer (TL)'), value: (r: Row) => tl(r.transferCost) },
      ] : []),
      { header: t(lang, 'En düşük maliyet (TL)'), value: (r) => tl(r.costMin) },
      { header: t(lang, 'En yüksek maliyet (TL)'), value: (r) => tl(r.costMax) },
      { header: t(lang, 'KDV hariç satış fiyatı (TL)'), value: (r) => tl(r.netPrice) },
      { header: t(lang, 'Brüt kâr (TL)'), value: (r) => tl(r.grossProfit) },
      { header: t(lang, 'Kâr marjı (%)'), value: (r) => r.margin ?? '' },
      { header: t(lang, 'Maliyet üzerine kâr (%)'), value: (r) => r.markup ?? '' },
      ...(q.targetMargin !== undefined ? [
        { header: t(lang, 'Hedef marj (%)'), value: (r: Row) => (r.kind === 'MENU' ? q.targetMargin! : '') },
        { header: t(lang, 'Önerilen fiyat (KDV dahil, TL)'), value: (r: Row) => tl(r.suggestedPrice ?? null) },
      ] : []),
      { header: t(lang, 'Eksik maliyet'), value: (r) => (r.incomplete ? t(lang, 'Evet: {liste}', { liste: r.missing.join(', ') }) : t(lang, 'Hayır')) },
      { header: t(lang, 'Önceki hesaplanan maliyet (TL)'), value: (r) => tl(r.costBaseline) },
      { header: t(lang, 'Maliyet değişimi (%)'), value: (r) => r.costChangePct ?? '' },
      { header: t(lang, 'Eşiği aşan maliyet artışı'), value: (r) => (r.costJump ? t(lang, 'Evet') : '') },
    ];
    return exportFile(`birim-maliyetler`, 'Birim maliyetler', q.format, columns, rows, { businessId: q.businessId }, lang);
  }

  /** Alış fiyatı arttığı için kârı düşen menü ürünleri. */
  priceRises(access: Access, q: PriceRiseQueryDto) {
    requireAny(access, COST_READERS);
    return this.db.run(access, async (tx) => {
      await assertSeesBusiness(tx, access, q.businessId, COST_READERS);
      const today = stockReportDay(await visibleBranches(tx, access, COST_READERS, { businessId: q.businessId }));
      const canDraft = access.coversBusiness('POS_MANAGE', q.businessId);
      const r = await priceRises(tx, q.businessId, today, q.days ?? 30, q.roundTo);
      return {
        ...r,
        // Taslağı göremeyen, içindeki fiyatı da görmez.
        items: canDraft ? r.items : r.items.map((i) => ({ ...i, draftPrice: null })),
        /** Önerilen fiyatı fiyat versiyonu taslağına yazabilir mi. */
        canDraft,
      };
    });
  }

  /** Kaydedilmemiş alış fiyatlarının etkisi: hangi ürünün kârı ne kadar değişir. */
  priceEffect(access: Access, dto: PriceEffectDto) {
    requireAny(access, COST_READERS);
    return this.db.run(access, async (tx) => {
      await assertSeesBusiness(tx, access, dto.businessId, COST_READERS);
      const today = stockReportDay(await visibleBranches(tx, access, COST_READERS, { businessId: dto.businessId }));
      return priceEffect(tx, dto, today);
    });
  }

  /** Reçetenin maliyet dökümü: satır ve opsiyon maliyetleri, geçmiş. */
  detail(access: Access, recipeId: string, target: CostDetailQueryDto = {}) {
    requireAny(access, COST_READERS);
    return this.db.run(access, async (tx) => {
      const r = await tx.stockRecipe.findUnique({ where: { id: recipeId }, select: { businessId: true } });
      if (!r) throw new NotFoundException('Reçete bulunamadı.');
      const [item] = (await this.rows(tx, access, { ...target, businessId: r.businessId, archived: undefined })).filter((x) => x.id === recipeId);
      const archivedItem = item ?? (await this.rows(tx, access, { ...target, businessId: r.businessId, archived: true })).find((x) => x.id === recipeId);
      if (!archivedItem) throw new NotFoundException('Reçete bulunamadı.');
      const data = await loadRecipeData(tx, r.businessId);
      const full = await tx.stockRecipe.findUniqueOrThrow({
        where: { id: recipeId },
        include: { groups: { orderBy: { sortOrder: 'asc' }, include: { options: { orderBy: { sortOrder: 'asc' } } } }, lines: { orderBy: { sortOrder: 'asc' }, include: { unit: { select: { abbreviation: true } } } } },
      });
      const units = await unitMap(tx);
      const own = target.branchId ? await this.branchPrices(tx, access, r.businessId, target.branchId) : null;
      const branchLookup = this.branchLookup(data, own);
      const lineView = (l: (typeof full.lines)[number]) => {
        const p = data.products.get(l.productId);
        const unit = unitCostOf(l.productId, data.lookup);
        const branchUnit = own ? unitCostOf(l.productId, branchLookup) : null;
        return {
          productId: l.productId,
          productName: p?.name ?? '',
          quantity: Number(l.quantity),
          unit: l.unit.abbreviation,
          wastePercent: Number(l.wastePercent),
          wasteQuantity: Number(l.wasteQuantity),
          baseQuantity: Number(l.baseQuantity),
          baseUnit: p ? (units.get(p.unitId)?.abbreviation ?? '') : '',
          unitCost: unit ? Math.round(Number(unit) * 100) / 100 : null,
          cost: unit ? Math.round(Number(l.baseQuantity.mul(unit))) : null,
          semi: data.semiByProduct.has(l.productId),
          // Yarı mamulde kendi fiyatı, içindeki malzemelerden en az biri şubede alındıysa vardır.
          ...(own ? { branchUnitCost: branchUnit ? Math.round(Number(branchUnit) * 100) / 100 : null, branchCost: branchUnit ? Math.round(Number(l.baseQuantity.mul(branchUnit))) : null, branchPriced: this.branchPriced(l.productId, data, own) } : {}),
        };
      };
      const history = await tx.stockRecipeCost.findMany({ where: { recipeId }, orderBy: { createdAt: 'desc' }, take: 100 });
      const c = this.costOf(full as unknown as RecipeRow, data);
      return {
        ...archivedItem,
        lines: full.lines.filter((l) => !l.optionId).map(lineView),
        groups: full.groups.map((g) => ({
          id: g.id,
          name: g.name,
          required: g.required,
          options: g.options.map((o) => ({
            id: o.id,
            name: o.name,
            isDefault: o.isDefault,
            extraPrice: o.extraPrice,
            cost: c.optionCosts[o.id] ?? 0,
            lines: full.lines.filter((l) => l.optionId === o.id).map(lineView),
          })),
        })),
        history: history.map((h) => ({ id: h.id, createdAt: h.createdAt, cost: h.cost, costMin: h.costMin, costMax: h.costMax, salePrice: h.salePrice, incomplete: h.incomplete, reason: h.reason, ...profitOf(h.salePrice, h.cost, archivedItem.taxRateBp) })),
      };
    });
  }

  /** Menü ürününün maliyeti dönem başından bugüne neden değişti; malzeme ve reçete payı. */
  why(access: Access, recipeId: string, days: number) {
    requireAny(access, COST_READERS);
    return this.db.run(access, async (tx) => {
      const r = await tx.stockRecipe.findUnique({ where: { id: recipeId }, select: { businessId: true } });
      if (!r) throw new NotFoundException('Reçete bulunamadı.');
      await assertSeesBusiness(tx, access, r.businessId, COST_READERS);
      const data = await loadRecipeData(tx, r.businessId);
      const recipe = [...data.menuByKey.values()].find((x) => x.id === recipeId);
      if (!recipe) throw new NotFoundException('Reçete bulunamadı.');
      const branches = await visibleBranches(tx, access, COST_READERS, { businessId: r.businessId });
      return { recipeId, name: recipe.name, days, ...(await recipeCostWhy(tx, recipe, data, branches[0]?.tz ?? 'Europe/Istanbul', days)) };
    });
  }

  /** Bütün reçetelerin maliyetini yeniden hesaplar ve geçmişe yazar. */
  recalculate(access: Access, dto: RecalculateDto) {
    return this.db.run(access, async (tx) => {
      await coveredBusiness(tx, access, dto.businessId, 'STOCK_MANAGE');
      const data = await loadRecipeData(tx, dto.businessId);
      if (dto.recipeId && ![...data.menuByKey.values(), ...data.semiByProduct.values()].some((r) => r.id === dto.recipeId)) throw new NotFoundException('Reçete bulunamadı.');
      const written = await this.snapshot(tx, access.accountId, data, 'Maliyetler yeniden hesaplandı', { recipeIds: dto.recipeId ? [dto.recipeId] : undefined });
      await audit(tx, access, { action: 'stock.costs_recalculated', entityType: 'BUSINESS', entityId: dto.businessId, meta: { recipeId: dto.recipeId ?? null, changed: written } });
      return { changed: written };
    });
  }

  // -------------------------------------------------------------------------
  // Stok kartının maliyeti
  // -------------------------------------------------------------------------

  private async product(tx: Tx, access: Access, productId: string) {
    const p = await tx.stockProduct.findUnique({ where: { id: productId }, select: { id: true, name: true, businessId: true, unitId: true, lastCost: true, lastCostAt: true, type: true, archivedAt: true } });
    if (!p) throw new NotFoundException('Ürün bulunamadı.');
    await assertSeesBusiness(tx, access, p.businessId, COST_READERS);
    return p;
  }

  /** Kartın maliyet geçmişi (giriş, fatura, transfer, elle). */
  productCosts(access: Access, productId: string) {
    requireAny(access, COST_READERS);
    return this.db.run(access, async (tx) => {
      const p = await this.product(tx, access, productId);
      const rows = await tx.stockCostRecord.findMany({ where: { productId }, orderBy: [{ effectiveDate: 'desc' }, { createdAt: 'desc' }], take: 200 });
      const units = await unitMap(tx);
      const canManage = access.coversBusiness('STOCK_MANAGE', p.businessId);
      return {
        lastCost: num(p.lastCost),
        lastCostAt: p.lastCostAt ? iso(p.lastCostAt) : null,
        unit: units.get(p.unitId)?.abbreviation ?? '',
        canManage,
        /** Yetenek: elle girilen kaydın iptali. */
        manualCancel: true,
        items: rows.map((r) => ({
          id: r.id,
          effectiveDate: iso(r.effectiveDate),
          unitCost: Number(r.unitCost),
          previousCost: num(r.previousCost),
          source: r.source,
          sourceLabel: labelText(COST_SOURCE_LABEL[r.source]) ?? r.source,
          sourceId: r.sourceId,
          status: r.status,
          /** Elle girilmiş ve geçerli kayıt iptal edilebilir; belgeden gelen, belgesiyle iptal edilir. */
          cancellable: r.source === 'MANUAL' && r.status === 'ACTIVE' && canManage,
          cancelledAt: r.cancelledAt,
          cancelledByName: r.cancelledByName,
          cancelReason: r.cancelReason,
          note: r.note,
          createdByName: r.createdByName,
          createdAt: r.createdAt,
        })),
      };
    });
  }

  /**
   * Elle maliyet: kartın maliyetini girilen tarihten geçerli olmak üzere
   * değiştirir (daha yeni bir alış fiyatı varsa kartın maliyeti değişmez,
   * yalnızca geçmişe yazılır).
   */
  /** `guard`: kilit altında kartın şu anki maliyetini görür; hata verirse hiçbir şey yazılmaz. */
  addCost(access: Access, productId: string, dto: CostRecordDto, guard?: (now: CardCost) => void) {
    return this.db.run(access, async (tx) => {
      // İki maliyet aynı anda girilirse ikincisi birincinin sonucunu görür.
      await lockProducts(tx, [productId]);
      const { p, base, day, date, applies } = await this.costInput(tx, access, productId, dto);
      guard?.(cardCost(p));
      const name = await actorName(tx, access);
      const recordId = randomUUID();
      await this.record(tx, { accountId: access.accountId, userId: access.userId, name }, [
        { id: recordId, businessId: p.businessId, productId, unitCost: base, previousCost: p.lastCost, previousCostAt: p.lastCostAt, effectiveDate: date, source: 'MANUAL', note: dto.note },
      ]);
      if (applies) {
        await tx.stockProduct.update({ where: { id: productId }, data: { lastCost: base, lastCostAt: date } });
        await this.afterCostChange(tx, access.accountId, p.businessId, [{ productId, before: p.lastCost, after: base }]);
      }
      await audit(tx, access, { action: 'stock.cost_recorded', entityType: 'STOCK_PRODUCT', entityId: productId, meta: { name: p.name, unitCost: Number(base), previousCost: num(p.lastCost), effectiveDate: day, applied: applies } });
      return { applied: applies, lastCost: Number(applies ? base : p.lastCost ?? 0), recordId };
    });
  }

  /** Yazmadan sınar: bu maliyet bugün girilebilir mi (öneri olarak bekletilmeden önce). */
  checkCost(access: Access, productId: string, dto: CostRecordDto) {
    return this.db.run(access, async (tx) => {
      const { p, units, day, applies } = await this.costInput(tx, access, productId, dto);
      return { businessId: p.businessId, name: p.name, day, applies, ...cardCost(p), baseUnitId: p.unitId, unit: units.get(p.unitId)?.abbreviation ?? '' };
    });
  }

  private async costInput(tx: Tx, access: Access, productId: string, dto: CostRecordDto) {
    const p = await tx.stockProduct.findUnique({ where: { id: productId }, select: { id: true, name: true, businessId: true, unitId: true, lastCost: true, lastCostAt: true, archivedAt: true } });
    if (!p) throw new NotFoundException('Ürün bulunamadı.');
    if (!access.coversBusiness('STOCK_MANAGE', p.businessId)) {
      requireAny(access, ['STOCK_MANAGE']);
      throw new ForbiddenException('Bu işlem işletmenin tamamını kapsayan yetki ister.');
    }
    if (p.archivedAt) throw new BadRequestException(tmsg('{ad} arşivde.', { ad: p.name }));
    const units = await unitMap(tx);
    const { from, to } = unitsFor(units, dto.unitId, p.unitId, p.name);
    const base = convertUnitPrice(dto.unitCost, from, to);
    if (base.lte(ZERO)) throw new BadRequestException('Maliyet 0\'dan büyük olmalı.');
    // İşletmenin günü şubelerin yerel saatine göredir; UTC günü gece 00.00–03.00 arasında bir gün geridedir.
    const today = stockReportDay(await visibleBranches(tx, access, ['STOCK_MANAGE'], { businessId: p.businessId }));
    const day = dto.effectiveDate ?? today;
    if (day > today) throw new BadRequestException('Tarih gelecekte olamaz.');
    const date = dbDay(day);
    return { p, units, base, day, date, applies: !p.lastCostAt || p.lastCostAt.getTime() <= date.getTime() };
  }

  /**
   * Elle girilen maliyet kaydının iptali. Kayıt silinmez: kim, ne zaman, neden
   * iptal etti yazılır. Kartın maliyeti bu kayıttan geliyorsa önceki geçerli
   * maliyete döner; daha yeni bir maliyet varsa kart değişmez. Belgeden gelen
   * kayıt (giriş, fatura, transfer) belgesiyle iptal edilir. İptal edilmiş
   * kaydın yeniden iptali bir şey değiştirmez, aynı sonucu döner.
   */
  cancelCost(access: Access, recordId: string, dto: ReasonDto) {
    return this.db.run(access, async (tx) => {
      const found = await tx.stockCostRecord.findUnique({ where: { id: recordId }, select: { productId: true, businessId: true } });
      if (!found) throw new NotFoundException('Maliyet kaydı bulunamadı.');
      if (!access.coversBusiness('STOCK_MANAGE', found.businessId)) {
        requireAny(access, ['STOCK_MANAGE']);
        throw new ForbiddenException('Bu işlem işletmenin tamamını kapsayan yetki ister.');
      }
      const reason = dto.reason.trim();
      if (reason.length < 5) throw new BadRequestException('Gerekçe en az 5 karakter olmalı.');
      await lockProducts(tx, [found.productId]);
      const r = await tx.stockCostRecord.findUniqueOrThrow({ where: { id: recordId } });
      const p = await tx.stockProduct.findUniqueOrThrow({ where: { id: r.productId }, select: { id: true, name: true, lastCost: true, lastCostAt: true } });
      if (r.source !== 'MANUAL') throw new ConflictException({ statusCode: 409, code: 'COST_RECORD_FROM_DOCUMENT', message: 'Bu maliyet bir belgeden geliyor; belgeyi iptal edin.' });
      if (r.status !== 'ACTIVE') return { id: r.id, status: r.status, alreadyCancelled: true, reverted: false, lastCost: num(p.lastCost), lastCostAt: p.lastCostAt ? iso(p.lastCostAt) : null };
      const name = await actorName(tx, access);
      await tx.stockCostRecord.update({ where: { id: r.id }, data: { status: 'CANCELLED', cancelledAt: new Date(), cancelledById: access.userId, cancelledByName: name, cancelReason: reason } });
      let after: { cost: Dec | null; at: Date | null } = { cost: p.lastCost, at: p.lastCostAt };
      const reverted = !!p.lastCost?.eq(r.unitCost) && p.lastCostAt?.getTime() === r.effectiveDate.getTime();
      if (reverted) {
        after = await this.costBefore(tx, r);
        await tx.stockProduct.update({ where: { id: p.id }, data: { lastCost: after.cost, lastCostAt: after.at } });
        await this.afterCostChange(tx, access.accountId, r.businessId, [{ productId: p.id, before: p.lastCost, after: after.cost }]);
      }
      await audit(tx, access, { action: 'stock.cost_cancelled', entityType: 'STOCK_PRODUCT', entityId: p.id, meta: { name: p.name, recordId: r.id, unitCost: Number(r.unitCost), effectiveDate: iso(r.effectiveDate), reason, reverted, unitCostAfter: num(after.cost) } });
      return { id: r.id, status: 'CANCELLED', alreadyCancelled: false, reverted, lastCost: num(after.cost), lastCostAt: after.at ? iso(after.at) : null };
    });
  }

  /** İptal edilen elle girişten önce geçerli olan maliyet: kalan en yeni geçerli kayıt ya da kayıtsız (açılış, üretim) maliyet. */
  private async costBefore(tx: Tx, r: StockCostRecord): Promise<{ cost: Dec | null; at: Date | null }> {
    const latest = await tx.stockCostRecord.findFirst({ where: { productId: r.productId, status: 'ACTIVE' }, orderBy: [{ effectiveDate: 'desc' }, { createdAt: 'desc' }] });
    const before = latest && latest.createdAt > r.createdAt ? null : await this.unrecordedBefore(tx, r);
    if (before) return { cost: before.cost, at: before.at ?? latest?.effectiveDate ?? null };
    return { cost: latest?.unitCost ?? null, at: latest?.effectiveDate ?? null };
  }

  /**
   * Üretim ve açılış maliyeti geçmişe yazılmaz, yalnız sonraki kaydın önceki
   * maliyetinde kalır. İptal edilmiş kayıtlar atlanarak geriye gidilir; önceki
   * maliyet geçerli bir kayıttan geliyorsa ya da hiç yoksa null.
   */
  private async unrecordedBefore(tx: Tx, r: Pick<StockCostRecord, 'productId' | 'previousCost'> & Partial<StockCostRecord>): Promise<{ cost: Dec; at: Date | null } | null> {
    const older = await tx.stockCostRecord.findMany({ where: { productId: r.productId, ...(r.id ? { id: { not: r.id }, createdAt: { lte: r.createdAt } } : {}) }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] });
    let cost = r.previousCost;
    let at = r.previousCostAt ?? null;
    for (const o of older) {
      if (!cost || !o.unitCost.eq(cost) || (at && o.effectiveDate.getTime() !== at.getTime())) continue;
      if (o.status === 'ACTIVE') return null;
      cost = o.previousCost;
      at = o.previousCostAt;
    }
    return cost && { cost, at };
  }

  /**
   * Kartın 50. aşama özeti: hangi reçetelerde kullanıldığı (satış payıyla),
   * son 90 günün ortalama alış maliyeti ve kartın reçete maliyeti.
   */
  insights(access: Access, productId: string) {
    requireAny(access, COST_READERS);
    return this.db.run(access, async (tx) => {
      const p = await this.product(tx, access, productId);
      const data = await loadRecipeData(tx, p.businessId);
      const units = await unitMap(tx);
      const lines = await tx.stockRecipeLine.findMany({
        where: { productId, recipe: { archivedAt: null } },
        include: { recipe: { select: { id: true, name: true, kind: true, productKey: true } }, option: { select: { name: true, group: { select: { name: true } } } }, unit: { select: { abbreviation: true } } },
      });
      const keys = [...new Set(lines.map((l) => l.recipe.productKey).filter((k): k is string => !!k))];
      const since = new Date(Date.now() - 90 * 86_400_000);
      const sold = keys.length
        ? await tx.$queryRaw<{ key: string; qty: Prisma.Decimal; portions: Prisma.Decimal }[]>(Prisma.sql`
            SELECT si."product_key" AS key, SUM(si."quantity") AS qty, SUM(si."quantity" * COALESCE(si."portion_milli", 1000) / 1000) AS portions FROM "sale_items" si JOIN "sales" s ON s."id" = si."sale_id"
            WHERE s."business_id" = ${p.businessId}::uuid AND s."sold_at" >= ${since} AND s."status" = 'COMPLETED' AND s."type" = 'SALE'
              AND si."product_key" IN (${Prisma.join(keys)})
            GROUP BY si."product_key"`)
        : [];
      const soldOf = new Map(sold.map((s) => [s.key, { quantity: Number(s.qty), portions: Number(s.portions) }]));
      const usage = lines.map((l) => {
        const { quantity, portions } = (l.recipe.productKey ? soldOf.get(l.recipe.productKey) : undefined) ?? { quantity: 0, portions: 0 };
        return {
          recipeId: l.recipe.id,
          recipeName: l.recipe.name,
          kind: l.recipe.kind,
          option: l.option ? `${l.option.group.name}: ${l.option.name}` : null,
          quantity: Number(l.quantity),
          unit: l.unit.abbreviation,
          baseQuantity: Number(l.baseQuantity),
          soldQuantity: quantity,
          consumed: Math.round(Number(l.baseQuantity) * portions * 10_000) / 10_000,
        };
      });
      const totalConsumed = usage.reduce((s, u) => s + u.consumed, 0);
      // Fiyatıyla geri alınan alış (iptal, onay kaldırma, geri çevrilen mal) düşülür; yoksa her onay turu miktarı şişirir.
      const purchases = await tx.stockMovement.findMany({ where: { productId, OR: [{ type: 'PURCHASE', costGiven: true }, { type: 'PURCHASE', costGiven: null }, { type: 'PURCHASE_REVERSAL', costGiven: true }], businessDate: { gte: since }, unitCost: { not: null } }, select: { quantity: true, unitCost: true } });
      let qty = ZERO;
      let value = ZERO;
      for (const m of purchases) {
        qty = qty.add(m.quantity);
        value = value.add(m.quantity.mul(m.unitCost!));
      }
      const average = await movingAverage(tx, p.businessId, productId);
      const rule = (await costRules(tx, [p.businessId])).get(p.businessId)!;
      const recipe = data.semiByProduct.get(productId);
      const unitCost = unitCostOf(productId, data.lookup);
      return {
        unit: units.get(p.unitId)?.abbreviation ?? '',
        lastCost: num(p.lastCost),
        lastCostAt: p.lastCostAt ? iso(p.lastCostAt) : null,
        averageCost90: qty.gt(0) ? Math.round(Number(value.div(qty)) * 100) / 100 : null,
        purchaseQuantity90: Math.max(0, Number(qty)),
        movingAverageCost: average === null ? null : Math.round(average * 100) / 100,
        costMethod: rule.method,
        recipeCost: recipe ? (unitCost ? Math.round(Number(unitCost) * 100) / 100 : null) : null,
        semiRecipeId: recipe?.id ?? null,
        usedIn: usage.map((u) => ({ ...u, share: totalConsumed > 0 ? Math.round((u.consumed / totalConsumed) * 1000) / 10 : null })),
      };
    });
  }
}

export { money };
