/**
 * Stok 2 (50. aşama): reçeteler.
 *
 * Menü ürünü kasadaki ürün anahtarıdır (satış verisinden bulunur): reçetesi
 * hammadde ya da yarı mamul satırlarından, isteğe bağlı opsiyon
 * gruplarından oluşur. Opsiyonun kendi satırları vardır; kasada ayrı satır
 * olarak satılan opsiyon, satış anahtarıyla eşlenir. Zorunlu grupta kasadan
 * seçim gelmezse varsayılan seçenek düşülür.
 *
 * Yarı mamul reçetesi bir stok kartına (tür: yarı mamul) yazılır; verim
 * (bir seferde çıkan miktar) ile maliyeti hesaplanır. Satışta hammaddelere
 * açılır ya da kartın kendi stoğundan düşülür.
 */
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { CsvColumn } from '../reports/csv';
import { productKeyOf } from '../sales/normalized';
import { dryRun } from './dry-run';
import { convertQuantity, Dec, dec, UnitMismatchError } from './stock';
import { MAX_RECIPE_LINES, profitOf, recipeCost, type RecipeShape, suggestPrice, unitCostOf } from './stock-calc';
import { actorName, assertSeesBusiness, coveredBusiness, requireAny, unitMap, type UnitRow, unitsFor } from './stock-common';
import { COST_READERS, StockCostsService } from './stock-costs.service';
import { lockRows } from './stock-locks';
import { recipeNutrition } from './stock-nutrition';
import { lockUnits } from './stock-unit-change';
import { ExportFile, exportFile } from './stock-products.service';
import { createsCycle, extraCostOf, type ExtraCosts, extraCostsOf, grossBase, recipeSalePrices, type LineWaste, saleTaxRates, loadRecipeData, menuProducts, mergeExtraCosts, RECIPE_INCLUDE, lineChanges, recipeLineOf, type RecipeLineState, saleProducts, wasteKeeper } from './stock-recipe-data';
import { CreateRecipeDto, IgnoreProductDto, PreviewRecipeDto, RecipeLineDto, RecipeQueryDto, SaleProductQueryDto, UpdateRecipeDto } from './stock2.dto';
import { requestLanguage } from '../i18n/language';
import { tmsg } from '../i18n/msg';
import { t, type Lang } from '../i18n/dictionary';
import { foldTr } from '../db/tr-search';

const READERS = [...COST_READERS] as const;
const clean = (v: string | null | undefined) => (v ? v.trim().replace(/\s+/g, ' ') : '') || null;
const tl = (kurus: number | null) => (kurus === null ? '' : kurus / 100);
const NO_EXTRAS: ExtraCosts = { laborCost: 0, packagingCost: 0, otherCost: 0, transferCost: 0 };
const EXTRA_LABEL = { laborCost: 'İşçilik', packagingCost: 'Paketleme', otherCost: 'Diğer', transferCost: 'Transfer' } as const;

type WasteLine = LineWaste & { key: string; name: string; unitId: string; unit: string };

/** Satırın reçetedeki yeri: seçeneğin adı (ana malzemede boş) ve malzeme. */
const lineKey = (option: string, productId: string) => `${option}|${productId}`;

/** Kayıttan önceki satırların fireleri; istekte fire verilmeyen satır ve geçmiş metni bununla bulunur. */
async function storedWaste(tx: Tx, recipeId: string): Promise<WasteLine[]> {
  const lines = await tx.stockRecipeLine.findMany({ where: { recipeId }, orderBy: { sortOrder: 'asc' }, select: { productId: true, wastePercent: true, wasteQuantity: true, unitId: true, unit: { select: { abbreviation: true } }, product: { select: { name: true } }, option: { select: { name: true } } } });
  return lines.map((l) => ({ key: lineKey(l.option?.name ?? '', l.productId), name: l.option ? `${l.product.name} (${l.option.name})` : l.product.name, wastePercent: l.wastePercent, wasteQuantity: l.wasteQuantity, unitId: l.unitId, unit: l.unit.abbreviation }));
}

/** Geçmişe yazılan fark: fire ("Kıyma firesi %0 → %20") ve ek kalemler ("İşçilik 0,00 → 2,50 TL"). Fark yoksa boş. */
function costInputChanges(before: { waste: WasteLine[]; extras: ExtraCosts }, after: { waste: WasteLine[]; extras: ExtraCosts }): { waste: string[]; extras: string[] } {
  const text = (l: WasteLine) => (l.wasteQuantity.gt(0) ? [`${Number(l.wasteQuantity).toLocaleString('tr-TR', { maximumFractionDigits: 4 })} ${l.unit}`] : l.wastePercent.isZero() ? [] : [`%${Number(l.wastePercent).toLocaleString('tr-TR')}`]);
  const wasteOf = (lines: WasteLine[]) => {
    const out = new Map<string, { name: string; values: string[] }>();
    for (const l of lines) out.set(l.key, { name: l.name, values: [...(out.get(l.key)?.values ?? []), ...text(l)] });
    return out;
  };
  const old = wasteOf(before.waste);
  const waste: string[] = [];
  for (const [key, now] of wasteOf(after.waste)) {
    const was = old.get(key)?.values.join(' + ') || '%0';
    const is = now.values.join(' + ') || '%0';
    if (was !== is) waste.push(`${now.name} firesi ${was} → ${is}`);
  }
  const money = (kurus: number) => (kurus / 100).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const extras = (Object.keys(EXTRA_LABEL) as (keyof ExtraCosts)[]).filter((k) => before.extras[k] !== after.extras[k]).map((k) => `${EXTRA_LABEL[k]} ${money(before.extras[k])} → ${money(after.extras[k])} TL`);
  return { waste, extras };
}

export type RecipeMainPatch = Pick<UpdateRecipeDto, 'lines' | 'yieldQuantity' | 'note'>;
export interface RecipeMain { businessId: string; name: string; yieldQuantity: number; note: string | null; lines: RecipeLineState[] }

@Injectable()
export class StockRecipesService {
  constructor(
    private readonly db: PrismaService,
    private readonly costs: StockCostsService,
  ) {}

  private async manage(tx: Tx, access: Access, businessId: string) {
    if (!access.coversBusiness('STOCK_MANAGE', businessId)) {
      requireAny(access, ['STOCK_MANAGE']);
      await coveredBusiness(tx, access, businessId, 'STOCK_MANAGE');
      throw new ForbiddenException('Bu işlem işletmenin tamamını kapsayan yetki ister.');
    }
  }

  // -------------------------------------------------------------------------
  // Liste
  // -------------------------------------------------------------------------

  private async listRows(tx: Tx, access: Access, q: RecipeQueryDto) {
    await assertSeesBusiness(tx, access, q.businessId, READERS);
    const kind = q.kind ?? 'MENU';
    const data = await loadRecipeData(tx, q.businessId);
    const recipes = await tx.stockRecipe.findMany({ where: { businessId: q.businessId, kind, archivedAt: q.archived ? { not: null } : null }, include: RECIPE_INCLUDE });
    const units = await unitMap(tx);
    type Row = {
      key: string;
      recipeId: string | null;
      kind: 'MENU' | 'SEMI';
      name: string;
      category: string | null;
      productKey: string | null;
      stockProductId: string | null;
      status: 'RECIPE' | 'MISSING' | 'IGNORED' | 'OPTION';
      lineCount: number;
      groupCount: number;
      cost: number | null;
      costMin: number | null;
      costMax: number | null;
      incomplete: boolean;
      salePrice: number | null;
      margin: number | null;
      soldQuantity: number;
      lastSoldAt: Date | null;
      unit: string | null;
      yieldQuantity: number | null;
      updatedAt: Date | null;
      archived: boolean;
      /** Kasa menüsünde etkin ürün. */
      onMenu: boolean;
    };
    const rows: Row[] = [];
    const recipeView = (r: (typeof recipes)[number]): Row => {
      const c = r.lines.length ? this.costs.costOf(r, data) : null;
      const sp = r.stockProductId ? data.products.get(r.stockProductId) : undefined;
      return {
        key: r.productKey ?? r.stockProductId ?? r.id,
        recipeId: r.id,
        kind: r.kind,
        name: r.name,
        category: r.category,
        productKey: r.productKey,
        stockProductId: r.stockProductId,
        status: r.ignored ? 'IGNORED' : r.lines.length ? 'RECIPE' : 'MISSING',
        lineCount: r.lines.filter((l) => !l.optionId).length,
        groupCount: r.groups.length,
        cost: c?.cost ?? null,
        costMin: c?.min ?? null,
        costMax: c?.max ?? null,
        incomplete: c?.incomplete ?? false,
        salePrice: r.salePrice,
        margin: null,
        soldQuantity: 0,
        lastSoldAt: null,
        unit: sp ? (units.get(sp.unitId)?.abbreviation ?? null) : null,
        yieldQuantity: r.kind === 'SEMI' ? Number(r.yieldQuantity) : null,
        updatedAt: r.updatedAt,
        archived: !!r.archivedAt,
        onMenu: false,
      };
    };
    if (kind === 'MENU') {
      const menu = q.archived ? [] : await menuProducts(tx, q.businessId);
      const menuKeys = new Set(menu.map((m) => m.key));
      const sales = q.archived ? [] : await saleProducts(tx, q.businessId);
      const soldKeys = new Set(sales.map((s) => s.key));
      const sold = [...sales, ...menu.filter((m) => !soldKeys.has(m.key)).map((m) => ({ ...m, quantity: 0, lastSoldAt: null }))];
      const byKey = new Map(recipes.map((r) => [r.productKey!, r]));
      const optionKeys = new Set(data.optionsByKey.keys());
      const seen = new Set<string>();
      for (const s of sold) {
        seen.add(s.key);
        const r = byKey.get(s.key);
        const base: Row = r
          ? recipeView(r)
          : {
              key: s.key,
              recipeId: null,
              kind: 'MENU',
              name: s.name,
              category: s.category,
              productKey: s.key,
              stockProductId: null,
              status: optionKeys.has(s.key) ? 'OPTION' : 'MISSING',
              lineCount: 0,
              groupCount: 0,
              cost: null,
              costMin: null,
              costMax: null,
              incomplete: false,
              salePrice: null,
              margin: null,
              soldQuantity: 0,
              lastSoldAt: null,
              unit: null,
              yieldQuantity: null,
              updatedAt: null,
              archived: false,
              onMenu: false,
            };
        if (r && !r.lines.length && !r.ignored && optionKeys.has(s.key)) base.status = 'OPTION';
        base.onMenu = menuKeys.has(s.key);
        base.soldQuantity = s.quantity;
        base.lastSoldAt = s.lastSoldAt;
        if (base.salePrice === null) base.salePrice = s.price;
        rows.push(base);
      }
      const rest = recipes.filter((r) => !seen.has(r.productKey!));
      const prices = await recipeSalePrices(tx, q.businessId, rest.filter((r) => r.salePrice === null).map((r) => r.productKey!));
      for (const r of rest) {
        const v = recipeView(r);
        if (v.salePrice === null) v.salePrice = prices.get(r.productKey!) ?? null;
        rows.push(v);
      }
    } else {
      const semiProducts = [...data.products.values()].filter((p) => p.type === 'SEMI' && !p.archivedAt);
      const byProduct = new Map(recipes.map((r) => [r.stockProductId!, r]));
      for (const p of semiProducts) {
        const r = byProduct.get(p.id);
        if (r) {
          rows.push(recipeView(r));
          continue;
        }
        if (q.archived) continue;
        rows.push({
          key: p.id,
          recipeId: null,
          kind: 'SEMI',
          name: p.name,
          category: null,
          productKey: null,
          stockProductId: p.id,
          status: 'MISSING',
          lineCount: 0,
          groupCount: 0,
          cost: null,
          costMin: null,
          costMax: null,
          incomplete: false,
          salePrice: null,
          margin: null,
          soldQuantity: 0,
          lastSoldAt: null,
          unit: units.get(p.unitId)?.abbreviation ?? null,
          yieldQuantity: null,
          updatedAt: null,
          archived: false,
          onMenu: false,
        });
      }
      for (const r of recipes) if (!semiProducts.some((p) => p.id === r.stockProductId)) rows.push(recipeView(r));
    }
    const rates = await saleTaxRates(tx, q.businessId, rows.filter((r) => r.productKey && r.cost !== null && r.salePrice !== null).map((r) => r.productKey!));
    for (const r of rows) r.margin = r.cost !== null ? profitOf(r.salePrice, r.cost, rates.get(r.productKey ?? '') ?? null).margin : null;
    const text = foldTr(q.q ?? '');
    const status = q.status ?? 'all';
    // 49–50: "Reçeteyi düzelt" — yalnız bu malzemeyi kullanan reçeteler.
    const using = q.ingredientId ? new Set(recipes.filter((r) => r.lines.some((l) => l.productId === q.ingredientId)).map((r) => r.id)) : null;
    return rows
      .filter((r) => !using || (r.recipeId !== null && using.has(r.recipeId)))
      .filter((r) => !text || foldTr(r.name).includes(text) || foldTr(r.category ?? '').includes(text))
      .filter((r) => status === 'all' || (status === 'recipe' && r.status === 'RECIPE') || (status === 'missing' && r.status === 'MISSING') || (status === 'ignored' && r.status === 'IGNORED'));
  }

  list(access: Access, q: RecipeQueryDto) {
    requireAny(access, READERS);
    return this.db.run(access, async (tx) => {
      const items = await this.listRows(tx, access, q);
      return {
        items,
        total: {
          count: items.length,
          withRecipe: items.filter((i) => i.status === 'RECIPE').length,
          missing: items.filter((i) => i.status === 'MISSING').length,
          ignored: items.filter((i) => i.status === 'IGNORED').length,
        },
        canManage: access.coversBusiness('STOCK_MANAGE', q.businessId),
      };
    });
  }

  async export(access: Access, q: RecipeQueryDto, lang: Lang = 'tr'): Promise<ExportFile> {
    requireAny(access, READERS);
    const rows = await this.db.run(access, (tx) => this.listRows(tx, access, q));
    type Row = (typeof rows)[number];
    const label = { RECIPE: t(lang, 'Reçeteli'), MISSING: t(lang, 'Reçetesiz'), IGNORED: t(lang, 'Yok sayılıyor'), OPTION: t(lang, 'Opsiyon olarak eşli') };
    const columns: CsvColumn<Row>[] = [
      { header: t(lang, 'Ürün'), value: (r) => r.name },
      { header: t(lang, 'Kategori'), value: (r) => r.category ?? '' },
      { header: t(lang, 'Durum'), value: (r) => label[r.status] },
      { header: t(lang, 'Malzeme sayısı'), value: (r) => r.lineCount },
      { header: t(lang, 'Opsiyon grubu'), value: (r) => r.groupCount },
      { header: t(lang, 'Maliyet (TL)'), value: (r) => tl(r.cost) },
      { header: t(lang, 'Satış fiyatı (TL)'), value: (r) => tl(r.salePrice) },
      { header: t(lang, 'Kâr marjı (%)'), value: (r) => r.margin ?? '' },
      { header: t(lang, 'Son 90 gün satış adedi'), value: (r) => r.soldQuantity },
    ];
    return exportFile(q.kind === 'SEMI' ? 'yari-mamul-receteleri' : 'receteler', 'Reçeteler', q.format, columns, rows, { businessId: q.businessId }, lang);
  }

  /** Ürün seçicisi: önce menüdekiler (satılanlar, satılmamışlar), sonra yalnız geçmiş satışta kalanlar. */
  saleProductList(access: Access, q: SaleProductQueryDto) {
    requireAny(access, READERS);
    return this.db.run(access, async (tx) => {
      await assertSeesBusiness(tx, access, q.businessId, READERS);
      const rows = await saleProducts(tx, q.businessId, 90, q.q);
      const menu = await menuProducts(tx, q.businessId);
      const menuKeys = new Set(menu.map((m) => m.key));
      const text = foldTr(q.q?.trim() ?? '');
      const soldKeys = new Set(rows.map((r) => r.key));
      const unsold = menu.filter((m) => !soldKeys.has(m.key) && foldTr(m.name).includes(text)).map((m) => ({ ...m, quantity: 0 }));
      // Menüdekiler önde: eski satışlar 200 sınırını doldurup satıştaki ürünü listeden düşürmesin.
      const all = [...rows.filter((r) => menuKeys.has(r.key)), ...unsold, ...rows.filter((r) => !menuKeys.has(r.key))];
      return { more: all.length > 200, items: all.slice(0, 200).map((r) => ({ key: r.key, name: r.name, category: r.category, price: r.price, quantity: r.quantity, onMenu: menuKeys.has(r.key) })) };
    });
  }

  // -------------------------------------------------------------------------
  // Ayrıntı
  // -------------------------------------------------------------------------

  private async detailIn(tx: Tx, access: Access, id: string) {
    const r = await tx.stockRecipe.findUnique({
      where: { id },
      include: {
        groups: { orderBy: { sortOrder: 'asc' }, include: { options: { orderBy: { sortOrder: 'asc' } } } },
        lines: { orderBy: { sortOrder: 'asc' }, include: { product: { select: { name: true, code: true, type: true, unitId: true, archivedAt: true } }, unit: { select: { abbreviation: true } } } },
      },
    });
    if (!r) throw new NotFoundException('Reçete bulunamadı.');
    await assertSeesBusiness(tx, access, r.businessId, READERS);
    const data = await loadRecipeData(tx, r.businessId);
    const c = r.lines.length ? this.costs.costOf(r, data) : null;
    const units = await unitMap(tx);
    const sp = r.stockProductId ? data.products.get(r.stockProductId) : undefined;
    const prices = r.productKey && r.salePrice === null ? await recipeSalePrices(tx, r.businessId, [r.productKey]) : new Map<string, number>();
    const salePrice = r.salePrice ?? (r.productKey ? (prices.get(r.productKey) ?? null) : null);
    const taxRateBp = r.productKey ? ((await saleTaxRates(tx, r.businessId, [r.productKey])).get(r.productKey) ?? null) : null;
    const lineView = (l: (typeof r.lines)[number]) => ({
      productId: l.productId,
      productName: l.product.name,
      productCode: l.product.code,
      productType: l.product.type,
      archived: !!l.product.archivedAt,
      quantity: Number(l.quantity),
      unitId: l.unitId,
      unit: l.unit.abbreviation,
      wastePercent: Number(l.wastePercent),
      wasteQuantity: Number(l.wasteQuantity),
      /** Fire dahil, stok birimiyle. */
      baseQuantity: Number(l.baseQuantity),
      baseUnit: units.get(l.product.unitId)?.abbreviation ?? '',
    });
    const names = r.groups.flatMap((g) => g.options.map((o) => o.saleKey)).filter((k): k is string => !!k);
    const keyNames = names.length
      ? await tx.$queryRaw<{ key: string; name: string }[]>(Prisma.sql`
          SELECT DISTINCT ON (si."product_key") si."product_key" AS key, si."name" AS name FROM "sale_items" si JOIN "sales" s ON s."id" = si."sale_id"
          WHERE s."business_id" = ${r.businessId}::uuid AND si."product_key" IN (${Prisma.join(names)}) ORDER BY si."product_key", s."sold_at" DESC`)
      : [];
    const keyName = new Map(keyNames.map((k) => [k.key, k.name]));
    return {
      id: r.id,
      businessId: r.businessId,
      kind: r.kind,
      productKey: r.productKey,
      stockProductId: r.stockProductId,
      stockProductUnit: sp ? (units.get(sp.unitId)?.abbreviation ?? '') : null,
      name: r.name,
      category: r.category,
      yieldQuantity: Number(r.yieldQuantity),
      explodeOnSale: r.explodeOnSale,
      salePrice: r.salePrice,
      effectiveSalePrice: salePrice,
      taxRateBp,
      ...extraCostsOf(r),
      ignored: r.ignored,
      note: r.note,
      archived: !!r.archivedAt,
      createdByName: r.createdByName,
      updatedByName: r.updatedByName,
      updatedAt: r.updatedAt,
      cost: c ? { cost: c.cost, min: c.min, max: c.max, extraCost: c.extraCost, unitCost: c.perUnit, incomplete: c.incomplete, missing: c.missing, ...profitOf(salePrice, c.cost, taxRateBp) } : null,
      nutrition: r.lines.length ? await recipeNutrition(tx, r, data, units) : null,
      lines: r.lines.filter((l) => !l.optionId).map(lineView),
      groups: r.groups.map((g) => ({
        id: g.id,
        name: g.name,
        required: g.required,
        options: g.options.map((o) => ({
          id: o.id,
          name: o.name,
          saleKey: o.saleKey,
          saleName: o.saleKey ? (keyName.get(o.saleKey) ?? null) : null,
          isDefault: o.isDefault,
          extraPrice: o.extraPrice,
          cost: c?.optionCosts[o.id] ?? null,
          lines: r.lines.filter((l) => l.optionId === o.id).map(lineView),
        })),
      })),
      canManage: access.coversBusiness('STOCK_MANAGE', r.businessId),
    };
  }

  detail(access: Access, id: string) {
    requireAny(access, READERS);
    return this.db.run(access, (tx) => this.detailIn(tx, access, id));
  }

  // -------------------------------------------------------------------------
  // Yazma
  // -------------------------------------------------------------------------

  private async prepareLines(tx: Tx, businessId: string, lines: RecipeLineDto[], label: string, units: Map<string, UnitRow>, waste: (line: RecipeLineDto) => LineWaste) {
    const ids = [...new Set(lines.map((l) => l.productId))];
    const cards = ids.length ? await tx.stockProduct.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, businessId: true, unitId: true, archivedAt: true } }) : [];
    const cardOf = new Map(cards.map((c) => [c.id, c]));
    const prepared = [];
    for (const [i, l] of lines.entries()) {
      const p = cardOf.get(l.productId);
      if (!p || p.businessId !== businessId) throw new BadRequestException(label === 'Reçete' ? tmsg('Reçete {sira}. satır: ürün bulunamadı.', { sira: i + 1 }) : t(await requestLanguage(), '{label} {sira}. satır: ürün bulunamadı.', { label, sira: i + 1 }));
      if (p.archivedAt) throw new BadRequestException(tmsg('{ad} arşivde; reçeteye eklenemez.', { ad: p.name }));
      const { from, to } = unitsFor(units, l.unitId, p.unitId, p.name);
      let base;
      try {
        base = convertQuantity(l.quantity, from, to);
      } catch (e) {
        if (e instanceof UnitMismatchError) throw new BadRequestException(tmsg('{ad}: birim çevrilemedi.', { ad: p.name }));
        throw e;
      }
      if (base.isZero()) throw new BadRequestException(tmsg('{ad}: miktar stok birimine çevrilince 0 kalıyor.', { ad: p.name }));
      const w = waste(l);
      prepared.push({ productId: p.id, quantity: dec(l.quantity), unitId: l.unitId, ...w, baseQuantity: grossBase({ quantity: l.quantity, ...w }, from, to) });
    }
    return { lines: prepared, names: new Map(cards.map((c) => [c.id, c.name])) };
  }

  /** İçeriği doğrular ve stok birimine çevirir; hiçbir şey yazmaz. */
  private async prepareContent(tx: Tx, recipe: { businessId: string; kind: string; productKey: string | null; stockProductId: string | null }, dto: UpdateRecipeDto, stored: WasteLine[]) {
    if (!dto.lines.length && !(dto.groups ?? []).some((g) => g.options.some((o) => o.lines.length))) throw new BadRequestException('Reçeteye en az bir malzeme ekleyin.');
    const units = await unitMap(tx);
    const keep = wasteKeeper(stored, units);
    const waste: WasteLine[] = [];
    const prepare = async (lines: RecipeLineDto[], label: string, option: string) => {
      const r = await this.prepareLines(tx, recipe.businessId, lines, label, units, (l) => keep(lineKey(option, l.productId), l));
      for (const l of r.lines) waste.push({ key: lineKey(option, l.productId), name: option ? `${r.names.get(l.productId)} (${option})` : r.names.get(l.productId)!, wastePercent: l.wastePercent, wasteQuantity: l.wasteQuantity, unitId: l.unitId, unit: units.get(l.unitId)?.abbreviation ?? '' });
      return r.lines;
    };
    const groups = dto.groups ?? [];
    if (recipe.kind === 'SEMI' && groups.length) throw new BadRequestException('Yarı mamul reçetesinde opsiyon grubu olmaz.');
    const total = dto.lines.length + groups.reduce((s, g) => s + g.options.reduce((a, o) => a + o.lines.length, 0), 0);
    if (total > MAX_RECIPE_LINES * 3) throw new BadRequestException('Reçetede çok fazla satır var.');
    const main = await prepare(dto.lines, 'Reçete', '');
    const seenKeys = new Set<string>();
    const preparedGroups = [];
    for (const g of groups) {
      if (g.options.filter((o) => o.isDefault).length > 1) throw new BadRequestException(tmsg('{ad}: tek bir varsayılan seçenek olabilir.', { ad: g.name }));
      const options = [];
      for (const o of g.options) {
        const saleKey = o.saleKey?.trim() || null;
        if (saleKey) {
          if (saleKey === recipe.productKey) throw new BadRequestException(tmsg('{ad}: opsiyon, ürünün kendisiyle eşlenemez.', { ad: o.name }));
          if (seenKeys.has(saleKey)) throw new BadRequestException(tmsg('{ad}: aynı kasa ürünü iki opsiyona eşlenemez.', { ad: o.name }));
          seenKeys.add(saleKey);
        }
        options.push({ o, saleKey, lines: await prepare(o.lines, `${g.name} / ${o.name}`, o.name.trim()) });
      }
      preparedGroups.push({ g, options });
    }
    if (recipe.kind === 'SEMI' && recipe.stockProductId) {
      const data = await loadRecipeData(tx, recipe.businessId);
      data.semiByProduct.delete(recipe.stockProductId);
      if (createsCycle(recipe.stockProductId, main.map((l) => l.productId), data.semiByProduct)) throw new BadRequestException('Yarı mamul kendi reçetesine (doğrudan ya da başka bir yarı mamul üzerinden) giremez.');
    }
    return { main, groups: preparedGroups, waste };
  }

  /** Reçetenin içeriğini (satırlar, gruplar, opsiyonlar) baştan yazar. */
  private async writeContent(tx: Tx, accountId: string, recipe: { id: string }, { main, groups: preparedGroups }: Awaited<ReturnType<StockRecipesService['prepareContent']>>) {
    await tx.stockRecipeLine.deleteMany({ where: { recipeId: recipe.id } });
    await tx.stockRecipeOption.deleteMany({ where: { recipeId: recipe.id } });
    await tx.stockRecipeGroup.deleteMany({ where: { recipeId: recipe.id } });
    await tx.stockRecipeLine.createMany({ data: main.map((l, i) => ({ accountId, recipeId: recipe.id, ...l, sortOrder: i })) });
    for (const [gi, pg] of preparedGroups.entries()) {
      const group = await tx.stockRecipeGroup.create({ data: { accountId, recipeId: recipe.id, name: pg.g.name.trim(), required: !!pg.g.required, sortOrder: gi } });
      for (const [oi, po] of pg.options.entries()) {
        const option = await tx.stockRecipeOption.create({
          data: { accountId, recipeId: recipe.id, groupId: group.id, name: po.o.name.trim(), saleKey: po.saleKey, isDefault: !!po.o.isDefault, extraPrice: po.o.extraPrice ?? 0, sortOrder: oi },
        });
        if (po.lines.length) await tx.stockRecipeLine.createMany({ data: po.lines.map((l, i) => ({ accountId, recipeId: recipe.id, optionId: option.id, ...l, sortOrder: i })) });
      }
    }
    return { lineCount: main.length, groupCount: preparedGroups.length };
  }

  create(access: Access, dto: CreateRecipeDto) {
    return this.db.run(access, (tx) => this.createIn(tx, access, dto));
  }

  /** Yazmadan sınar: bu reçete bugün kurulabilir mi (öneri olarak bekletilmeden önce). */
  checkCreate(access: Access, dto: CreateRecipeDto) {
    return dryRun(this.db, access, (tx) => this.createIn(tx, access, dto));
  }

  private async createIn(tx: Tx, access: Access, dto: CreateRecipeDto) {
    await this.manage(tx, access, dto.businessId);
    const name = await actorName(tx, access);
    let productKey: string | null = null;
    let stockProductId: string | null = null;
    let recipeName = clean(dto.name);
    if (dto.kind === 'MENU') {
      if (!recipeName && !dto.productKey) throw new BadRequestException('Ürün adını yazın.');
      productKey = dto.productKey?.trim() || productKeyOf(recipeName!, dto.productCode ?? null);
      if (!recipeName) {
        const known = (await saleProducts(tx, dto.businessId, 3650)).find((s) => s.key === productKey);
        recipeName = known?.name ?? (await menuProducts(tx, dto.businessId)).find((m) => m.key === productKey)?.name ?? null;
      }
      if (!recipeName) throw new BadRequestException('Ürün adını yazın.');
    } else {
      if (!dto.stockProductId) throw new BadRequestException('Reçetesi yazılacak yarı mamul kartını seçin.');
      const p = await tx.stockProduct.findUnique({ where: { id: dto.stockProductId }, select: { id: true, name: true, businessId: true, type: true } });
      if (!p || p.businessId !== dto.businessId) throw new BadRequestException('Yarı mamul kartı bulunamadı.');
      if (p.type !== 'SEMI') throw new BadRequestException(tmsg('{ad} yarı mamul türünde değil; önce kartın türünü değiştirin.', { ad: p.name }));
      stockProductId = p.id;
      recipeName = recipeName ?? p.name;
    }
    const existing = await tx.stockRecipe.findFirst({ where: dto.kind === 'MENU' ? { businessId: dto.businessId, productKey } : { stockProductId }, select: { id: true, archivedAt: true, ignored: true, lines: { select: { id: true }, take: 1 } } });
    if (existing && (existing.archivedAt || existing.lines.length)) {
      throw new ConflictException(existing.archivedAt ? 'Bu ürünün arşivde bir reçetesi var; arşivden geri alın.' : 'Bu ürünün reçetesi zaten var.');
    }
    const recipe = existing
      ? await tx.stockRecipe.update({ where: { id: existing.id }, data: { name: recipeName!, ignored: false, updatedByName: name } })
      : await tx.stockRecipe.create({
          data: { accountId: access.accountId, businessId: dto.businessId, kind: dto.kind, productKey, stockProductId, name: recipeName!, createdById: access.userId, createdByName: name },
        });
    return this.save(tx, access, recipe.id, dto, name, true);
  }

  update(access: Access, id: string, dto: UpdateRecipeDto) {
    return this.db.run(access, async (tx) => {
      await this.editable(tx, access, id);
      return this.save(tx, access, id, dto, await actorName(tx, access), false);
    });
  }

  /** Reçeteyi kilitler; kişi onu doğrudan değiştirebiliyor mu. */
  private async editable(tx: Tx, access: Access, id: string) {
    // Aynı anda gelen iki kayıt sıraya girer; yoksa ikisinin satırları da kalır ve stok iki kat düşer.
    await lockRows(tx, 'stock_recipes', [id]);
    const r = await tx.stockRecipe.findUnique({ where: { id }, select: { businessId: true, archivedAt: true } });
    if (!r) throw new NotFoundException('Reçete bulunamadı.');
    await this.manage(tx, access, r.businessId);
    if (r.archivedAt) throw new BadRequestException('Arşivdeki reçete değiştirilemez; önce geri alın.');
    // Üretim (ikinci tur): sürümle yönetilen reçete yalnız onaylı sürümle değişir (dört göz).
    if (await tx.stockRecipeVersion.count({ where: { recipeId: id } })) {
      throw new ConflictException({ statusCode: 409, code: 'RECIPE_VERSIONED', message: 'Bu reçete sürümle yönetiliyor; değişikliği Üretim ekranından sürüm önerisi olarak gönderin.' });
    }
  }

  /** Seçenekler dışındaki içerik; öneriyle karşılaştırmak ve geri dönmek için. */
  private async mainOf(tx: Tx, id: string): Promise<RecipeMain> {
    const r = await tx.stockRecipe.findUniqueOrThrow({ where: { id }, include: { lines: { where: { optionId: null }, orderBy: { sortOrder: 'asc' } } } });
    return { businessId: r.businessId, name: r.name, yieldQuantity: Number(r.yieldQuantity), note: r.note, lines: r.lines.map(recipeLineOf) };
  }
  private async updateMainIn(tx: Tx, access: Access, id: string, dto: RecipeMainPatch, guard?: (now: RecipeMain) => void) {
    await this.editable(tx, access, id);
    const before = await this.mainOf(tx, id);
    guard?.(before);
    // Seçenekler aynen geri yazılır.
    const groups = await tx.stockRecipeGroup.findMany({ where: { recipeId: id }, orderBy: { sortOrder: 'asc' }, include: { options: { orderBy: { sortOrder: 'asc' }, include: { lines: { orderBy: { sortOrder: 'asc' } } } } } });
    const kept = groups.map((g) => ({ name: g.name, required: g.required, options: g.options.map((o) => ({ name: o.name, saleKey: o.saleKey, isDefault: o.isDefault, extraPrice: o.extraPrice, lines: o.lines.map(recipeLineOf) })) }));
    await this.save(tx, access, id, { ...dto, groups: kept }, await actorName(tx, access), false);
    return { before, after: await this.mainOf(tx, id) };
  }
  /** Yalnız ana malzemeler, verim ve not; seçenekler, fiyat ve ek maliyetler kalır. `guard` satır kilidi altında bugünkü hâli görür. */
  updateMain(access: Access, id: string, dto: RecipeMainPatch, guard?: (now: RecipeMain) => void) {
    return this.db.run(access, (tx) => this.updateMainIn(tx, access, id, dto, guard));
  }
  /** Yazmadan sınar: önceki ve sonraki hâl. */
  checkMain(access: Access, id: string, dto: RecipeMainPatch) {
    return dryRun(this.db, access, (tx) => this.updateMainIn(tx, access, id, dto));
  }

  private async save(tx: Tx, access: Access, id: string, dto: UpdateRecipeDto, actor: string, created: boolean) {
    const r = await tx.stockRecipe.findUniqueOrThrow({ where: { id } });
    await lockUnits(tx, [...dto.lines, ...(dto.groups ?? []).flatMap((g) => g.options.flatMap((o) => o.lines))].map((l) => l.productId));
    const stored = await storedWaste(tx, id);
    const prepared = await this.prepareContent(tx, r, dto, stored);
    const extras = mergeExtraCosts(dto, r);
    const diff = created ? { waste: [], extras: [] } : costInputChanges({ waste: stored, extras: extraCostsOf(r) }, { waste: prepared.waste, extras });
    const changes = [...diff.waste, ...diff.extras].join('; ');
    const linesBefore = created ? [] : (await this.mainOf(tx, id)).lines;
    const content = await this.writeContent(tx, access.accountId, r, prepared);
    await tx.stockRecipe.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: clean(dto.name) ?? r.name } : {}),
        ...(dto.category !== undefined ? { category: clean(dto.category) } : {}),
        ...(dto.yieldQuantity !== undefined && r.kind === 'SEMI' ? { yieldQuantity: dto.yieldQuantity } : {}),
        ...(dto.explodeOnSale !== undefined && r.kind === 'SEMI' ? { explodeOnSale: dto.explodeOnSale } : {}),
        ...(dto.salePrice !== undefined && r.kind === 'MENU' ? { salePrice: dto.salePrice } : {}),
        ...(dto.note !== undefined ? { note: clean(dto.note) } : {}),
        ...extras,
        ignored: false,
        updatedByName: actor,
      },
    });
    const data = await loadRecipeData(tx, r.businessId);
    const units = await unitMap(tx);
    const lines = created ? [] : lineChanges(linesBefore, (await this.mainOf(tx, id)).lines, (p) => data.products.get(p)?.name ?? 'Malzeme', (u) => units.get(u)?.abbreviation ?? '');
    const text = [...lines, changes].filter(Boolean).join('; ');
    // Fiyatı bilinmeyen malzemede maliyet değişmese de fire ve kalem değişimi geçmişte görünür.
    await this.costs.snapshot(tx, access.accountId, data, created ? 'Reçete oluşturuldu' : `Reçete değiştirildi${text ? `: ${text}` : ''}`.slice(0, 300), { recipeIds: [id], force: !!changes });
    // Bu yarı mamulü kullanan menü reçetelerinin maliyeti de değişmiş olabilir.
    if (r.kind === 'SEMI' && r.stockProductId) await this.costs.snapshot(tx, access.accountId, data, `${r.name} reçetesi değişti`, { touching: new Set([r.stockProductId]) });
    await audit(tx, access, { action: 'stock.recipe_saved', entityType: 'STOCK_RECIPE', entityId: id, meta: { name: r.name, kind: r.kind, created, ...content, ...(diff.waste.length ? { wasteChanges: diff.waste.join('; ').slice(0, 1000) } : {}), ...(diff.extras.length ? { extraCostChanges: diff.extras.join('; ') } : {}) } });
    return this.detailIn(tx, access, id);
  }

  /** Kaydetmeden deneme: verilen içeriğin maliyeti ve kârı. Hiçbir kayıt oluşmaz. */
  preview(access: Access, dto: PreviewRecipeDto) {
    requireAny(access, READERS);
    return this.db.run(access, async (tx) => {
      await assertSeesBusiness(tx, access, dto.businessId, READERS);
      const stored = dto.recipeId ? await tx.stockRecipe.findUnique({ where: { id: dto.recipeId } }) : null;
      if (dto.recipeId && stored?.businessId !== dto.businessId) throw new NotFoundException('Reçete bulunamadı.');
      const recipe = { businessId: dto.businessId, kind: stored?.kind ?? dto.kind, productKey: stored?.productKey ?? dto.productKey?.trim() ?? null, stockProductId: stored?.stockProductId ?? dto.stockProductId ?? null };
      const content = await this.prepareContent(tx, recipe, dto, stored ? await storedWaste(tx, stored.id) : []);
      const data = await loadRecipeData(tx, dto.businessId);
      const shape: RecipeShape = {
        id: 'preview',
        yieldQuantity: recipe.kind === 'SEMI' ? dec(dto.yieldQuantity ?? stored?.yieldQuantity ?? 1) : dec(1),
        explodeOnSale: true,
        extraCost: extraCostOf(mergeExtraCosts(dto, stored ?? NO_EXTRAS)),
        lines: [...content.main.map((l) => ({ ...l, optionId: null })), ...content.groups.flatMap((g, gi) => g.options.flatMap((o, oi) => o.lines.map((l) => ({ ...l, optionId: `${gi}-${oi}` }))))],
        groups: content.groups.map(({ g, options }, gi) => ({ id: String(gi), name: g.name, required: !!g.required, options: options.map(({ o, saleKey }, oi) => ({ id: `${gi}-${oi}`, name: o.name, isDefault: !!o.isDefault, saleKey })) })),
      };
      const c = recipeCost(shape, data.lookup);
      const given = dto.salePrice === undefined ? (stored?.salePrice ?? null) : dto.salePrice;
      const salePrice = recipe.kind !== 'MENU' ? null : (given ?? (recipe.productKey ? ((await recipeSalePrices(tx, dto.businessId, [recipe.productKey])).get(recipe.productKey) ?? null) : null));
      const taxRateBp = recipe.productKey ? ((await saleTaxRates(tx, dto.businessId, [recipe.productKey])).get(recipe.productKey) ?? null) : null;
      const units = await unitMap(tx);
      const perUnit = recipe.kind === 'SEMI' ? unitCostOf(shape.id, (id) => (id === shape.id ? { name: '', unitCost: null, recipe: shape } : data.lookup(id))) : null;
      return {
        cost: c.cost,
        min: c.min,
        max: c.max,
        extraCost: c.extraCost,
        /** Yarı mamulün bir stok biriminin maliyeti. */
        unitCost: perUnit ? Math.round(Number(perUnit)) : null,
        incomplete: c.incomplete,
        missing: c.missing,
        salePrice,
        taxRateBp,
        ...profitOf(salePrice, c.cost, taxRateBp),
        /** Hedef marj verildiyse KDV dahil önerilen fiyat. */
        ...(dto.targetMargin !== undefined && recipe.kind === 'MENU' ? suggestPrice(c, taxRateBp, dto.targetMargin, dto.roundTo) : {}),
        /** Ana malzemeler, gönderilen sırayla. */
        lines: content.main.map((l, i) => ({ productId: l.productId, grossQuantity: Number(l.baseQuantity), unit: units.get(data.products.get(l.productId)?.unitId ?? '')?.abbreviation ?? '', cost: c.lineCosts[i] })),
      };
    });
  }

  setArchived(access: Access, id: string, archived: boolean) {
    return this.db.run(access, async (tx) => {
      const r = await tx.stockRecipe.findUnique({ where: { id }, select: { businessId: true, name: true, archivedAt: true } });
      if (!r) throw new NotFoundException('Reçete bulunamadı.');
      await this.manage(tx, access, r.businessId);
      if (!!r.archivedAt === archived) return this.detailIn(tx, access, id);
      await tx.stockRecipe.update({ where: { id }, data: { archivedAt: archived ? new Date() : null } });
      await audit(tx, access, { action: 'stock.recipe_archived', entityType: 'STOCK_RECIPE', entityId: id, meta: { name: r.name, archived } });
      return this.detailIn(tx, access, id);
    });
  }

  /**
   * Reçetesiz satış ürününü yok say (ör. stok tutulmayan hizmet, şişe su
   * zaten stok kartıyla takip edilmiyorsa). Yok sayılan ürün satıştan
   * düşümde "yok sayıldı" olarak geçer, reçetesiz uyarısı çıkmaz.
   */
  ignore(access: Access, dto: IgnoreProductDto) {
    return this.db.run(access, async (tx) => {
      await this.manage(tx, access, dto.businessId);
      const name = await actorName(tx, access);
      const existing = await tx.stockRecipe.findFirst({ where: { businessId: dto.businessId, productKey: dto.productKey }, select: { id: true, lines: { select: { id: true }, take: 1 } } });
      if (existing?.lines.length && dto.ignored) throw new ConflictException('Bu ürünün reçetesi var; yok saymak yerine reçeteyi arşivleyin.');
      if (existing) {
        if (!existing.lines.length && !dto.ignored) await tx.stockRecipe.delete({ where: { id: existing.id } });
        else await tx.stockRecipe.update({ where: { id: existing.id }, data: { ignored: dto.ignored, updatedByName: name } });
      } else if (dto.ignored) {
        await tx.stockRecipe.create({ data: { accountId: access.accountId, businessId: dto.businessId, kind: 'MENU', productKey: dto.productKey, name: dto.name.trim(), ignored: true, createdById: access.userId, createdByName: name } });
      }
      await audit(tx, access, { action: 'stock.recipe_ignored', entityType: 'BUSINESS', entityId: dto.businessId, meta: { productKey: dto.productKey, name: dto.name, ignored: dto.ignored } });
      return { ignored: dto.ignored };
    });
  }
}
