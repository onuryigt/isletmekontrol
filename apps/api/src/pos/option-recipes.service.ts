/**
 * POS-2 geriye dönük (Kardo çizelgesi B·P67): seçim grubu detayında seçenek
 * başına malzeme (satır içi reçete) ve "Tüm seçeneklere uygula".
 *
 * Seçeneğin stok düşümü, ürünün menü reçetesindeki aynı satış anahtarlı
 * opsiyondan gelir (`stock_recipe_options.sale_key`; bkz. options.service
 * `addStockOption`). Bir seçim grubu birçok ürüne bağlı olduğundan malzeme,
 * grubu kullanan her ürünün reçetesine (yoksa açılır) aynı biçimde yazılır. Okurken reçeteler arasında fark
 * varsa "ürünlere göre farklı" denir.
 */
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { actorName, unitMap, unitsFor } from '../stock/stock-common';
import { lockUnits } from '../stock/stock-unit-change';
import { convertQuantity, dec, UnitMismatchError } from '../stock/stock';
import { dryRun } from '../stock/dry-run';
import { lockRows } from '../stock/stock-locks';
import { grossBase, type RecipeLineState, recipeLineOf, sameLines, wasteKeeper } from '../stock/stock-recipe-data';
import { OptionRecipeLineDto, OptionRecipeDto } from './options-extra.dto';
import { tmsg } from '../i18n/msg';

const PERM = 'POS_MANAGE';
const bad = (message: string) => new BadRequestException({ statusCode: 400, code: 'POS_OPTIONS_INVALID', message });

type LineIn = { productId: string; quantity: number; unitId: string; wastePercent?: number; wasteQuantity?: number };

export type OptionRecipeState = { productKey: string; name: string; lines: RecipeLineState[] }[];
export const sameOptionState = (a: OptionRecipeState, b: OptionRecipeState) => a.length === b.length && a.every((x, i) => x.productKey === b[i].productKey && sameLines(x.lines, b[i].lines));

@Injectable()
export class PosOptionRecipesService {
  constructor(private readonly db: PrismaService) {}

  private async group(tx: Tx, access: Access, id: string) {
    const g = await tx.posOptionGroup.findUnique({ where: { id, accountId: access.accountId }, include: { options: { where: { archivedAt: null }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] } } });
    if (!g) throw new NotFoundException('Seçim grubu bulunamadı.');
    if (!access.coversBusiness(PERM, g.businessId)) throw new ForbiddenException('Bu işletmenin satış kataloğunu düzenleme yetkiniz yok.');
    return g;
  }

  /** Grubu kullanan (arşivde olmayan, menü olmayan) ürünler. */
  private async items(tx: Tx, group: { id: string; businessId: string }) {
    const links = await tx.posMenuItemOptionGroup.findMany({ where: { groupId: group.id, item: { businessId: group.businessId, archivedAt: null, kind: 'ITEM' } }, include: { item: { select: { id: true, name: true, productKey: true } } }, orderBy: { createdAt: 'asc' } });
    return links.map((l) => l.item);
  }

  /** Detay sayfasının adresinden (yalnız kimlik) grubun ya da bölümün işletmesi. */
  owner(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const g = await tx.posOptionGroup.findUnique({ where: { id, accountId: access.accountId }, select: { businessId: true } });
      const s = g ? null : await tx.posSetMenuSlot.findUnique({ where: { id, accountId: access.accountId }, select: { businessId: true } });
      const businessId = g?.businessId ?? s?.businessId;
      if (!businessId || !access.coversBusiness(PERM, businessId)) throw new NotFoundException('Seçim grubu ya da menü bölümü bulunamadı.');
      return { kind: g ? 'group' : 'slot', businessId };
    });
  }

  /** Seçeneklerin malzemeleri (reçetelerdeki aynı anahtarlı opsiyonlardan). */
  recipes(access: Access, groupId: string) {
    return this.db.run(access, async (tx) => {
      const g = await this.group(tx, access, groupId);
      const items = await this.items(tx, g);
      const keys = g.options.map((o) => o.saleKey);
      const rows = keys.length
        ? await tx.stockRecipeOption.findMany({
            orderBy: { recipeId: 'asc' },
            where: { accountId: access.accountId, saleKey: { in: keys }, recipe: { businessId: g.businessId, kind: 'MENU', archivedAt: null } },
            include: { recipe: { select: { productKey: true, name: true } }, lines: { orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }], include: { product: { select: { name: true } }, unit: { select: { abbreviation: true } } } } },
          })
        : [];
      const itemKeys = new Set(items.map((i) => i.productKey));
      return {
        group: { id: g.id, name: g.name, kind: g.kind },
        items: items.map((i) => ({ id: i.id, name: i.name })),
        options: g.options.map((o) => {
          const matches = rows.filter((r) => r.saleKey === o.saleKey);
          const mine = matches.filter((r) => r.recipe.productKey && itemKeys.has(r.recipe.productKey));
          const sig = (r: (typeof mine)[number]) => JSON.stringify(r.lines.map((l) => [l.productId, l.quantity.toString(), l.unitId, l.wastePercent.toString(), l.wasteQuantity.toString()]));
          const first = mine.find((r) => r.lines.length) ?? mine[0];
          return {
            optionId: o.id,
            name: o.name,
            priceDelta: o.priceDelta,
            lines: (first?.lines ?? []).map((l) => ({ productId: l.productId, productName: l.product.name, quantity: Number(l.quantity), wastePercent: Number(l.wastePercent), wasteQuantity: Number(l.wasteQuantity), unitId: l.unitId, unit: l.unit.abbreviation })),
            /** Malzemesi yazılı ürün reçetesi sayısı / grubu kullanan ürün sayısı. */
            covered: items.filter((i) => mine.some((r) => r.recipe.productKey === i.productKey && r.lines.length)).length,
            /** Reçeteler arasında malzeme farkı var. */
            varies: new Set(mine.map(sig)).size > 1,
            /** Grubu kullanmayan bir ürünün reçetesinde de bu seçenek var. */
            elsewhere: matches.filter((r) => r.recipe.productKey && !itemKeys.has(r.recipe.productKey)).map((r) => r.recipe.name),
          };
        }),
      };
    });
  }

  /** Bir seçeneğin malzemelerini grubu kullanan bütün ürün reçetelerine yazar (tam liste). */
  setOptionRecipe(access: Access, groupId: string, optionId: string, dto: OptionRecipeDto) {
    return this.db.run(access, async (tx) => {
      const g = await this.group(tx, access, groupId);
      const option = g.options.find((o) => o.id === optionId);
      if (!option) throw new NotFoundException('Seçenek bu grupta yok.');
      const lines = await this.prepare(tx, g.businessId, dto.lines);
      const ids = new Set(lines.map((l) => l.productId));
      if (ids.size !== lines.length) throw bad(tmsg('Aynı stok kartı iki kez yazılmış; miktarı tek satırda toplayın.'));
      const res = await this.write(tx, access, g, [option], lines, 'replace');
      await audit(tx, access, { action: 'pos.option_recipe_set', entityType: 'PosOption', entityId: option.id, meta: { group: g.name, option: option.name, lines: lines.length, recipes: res.recipes, ...(lines.some((l) => l.wastePercent !== undefined || l.wasteQuantity !== undefined) ? { waste: lines.map((l) => ({ product: l.name, percent: l.wastePercent ?? null, ...(l.wasteQuantity ? { quantity: l.wasteQuantity } : {}) })) } : {}) } });
      return res;
    });
  }

  /** Seçeneğin, grubu kullanan her üründeki malzemeleri. Ürünler satış anahtarıyla sıralıdır. */
  private async stateOf(tx: Tx, g: { id: string; businessId: string }, option: { saleKey: string }): Promise<OptionRecipeState> {
    const items = await this.items(tx, g);
    const rows = await tx.stockRecipeOption.findMany({
      where: { saleKey: option.saleKey, recipe: { businessId: g.businessId, productKey: { in: items.map((i) => i.productKey) } } },
      select: { recipe: { select: { productKey: true } }, lines: { orderBy: { sortOrder: 'asc' } } },
    });
    return items
      .map((i) => ({ productKey: i.productKey, name: i.name, lines: rows.filter((r) => r.recipe.productKey === i.productKey).flatMap((r) => r.lines.map(recipeLineOf)) }))
      .sort((a, b) => (a.productKey < b.productKey ? -1 : 1));
  }
  /** Seçeneğin grubunu bulur ve kilitler: araya giren kayıt önce biter. */
  private async lockOption(tx: Tx, access: Access, optionId: string) {
    const row = await tx.posOption.findFirst({ where: { id: optionId, accountId: access.accountId, archivedAt: null }, select: { groupId: true } });
    if (!row) throw new NotFoundException('Seçenek bulunamadı.');
    const g = await this.group(tx, access, row.groupId);
    const recipes = await tx.stockRecipe.findMany({ where: { businessId: g.businessId, productKey: { in: (await this.items(tx, g)).map((i) => i.productKey) } }, select: { id: true } });
    await lockRows(tx, 'stock_recipes', recipes.map((r) => r.id));
    return { g, option: g.options.find((o) => o.id === optionId)! };
  }
  private async setIn(tx: Tx, access: Access, optionId: string, input: LineIn[], guard?: (now: OptionRecipeState) => void) {
    const { g, option } = await this.lockOption(tx, access, optionId);
    const before = await this.stateOf(tx, g, option);
    guard?.(before);
    const lines = await this.prepare(tx, g.businessId, input);
    if (new Set(lines.map((l) => l.productId)).size !== lines.length) throw bad(tmsg('Aynı stok kartı iki kez yazılmış; miktarı tek satırda toplayın.'));
    const res = await this.write(tx, access, g, [option], lines, 'replace');
    await audit(tx, access, { action: 'pos.option_recipe_set', entityType: 'PosOption', entityId: option.id, meta: { group: g.name, option: option.name, lines: lines.length, recipes: res.recipes } });
    return { businessId: g.businessId, option: `${g.name} / ${option.name}`, before, after: await this.stateOf(tx, g, option) };
  }
  /** `setOptionRecipe` ile aynı yazma; `guard` reçeteler kilitliyken bugünkü hâli görür. */
  set(access: Access, optionId: string, lines: LineIn[], guard?: (now: OptionRecipeState) => void) {
    return this.db.run(access, (tx) => this.setIn(tx, access, optionId, lines, guard));
  }
  /** Yazmadan sınar. */
  check(access: Access, optionId: string, lines: LineIn[]) {
    return dryRun(this.db, access, (tx) => this.setIn(tx, access, optionId, lines));
  }
  /** Her ürünün malzemesini verilen hâline döndürür. */
  restore(access: Access, optionId: string, state: OptionRecipeState, guard: (now: OptionRecipeState) => void) {
    return this.db.run(access, async (tx) => {
      const { g, option } = await this.lockOption(tx, access, optionId);
      guard(await this.stateOf(tx, g, option));
      for (const s of state) await this.write(tx, access, g, [option], await this.prepare(tx, g.businessId, s.lines), 'replace', s.productKey);
      await audit(tx, access, { action: 'pos.option_recipe_set', entityType: 'PosOption', entityId: option.id, meta: { group: g.name, option: option.name, recipes: state.length } });
    });
  }

  /** Bir malzemeyi grubun bütün seçeneklerine yazar (aynı stok kartı varsa miktarı değişir). */
  applyToAll(access: Access, groupId: string, dto: OptionRecipeLineDto) {
    return this.db.run(access, async (tx) => {
      const g = await this.group(tx, access, groupId);
      if (!g.options.length) throw bad(tmsg('Grupta seçenek yok.'));
      const [line] = await this.prepare(tx, g.businessId, [dto]);
      const res = await this.write(tx, access, g, g.options, [line], 'merge');
      await audit(tx, access, { action: 'pos.option_recipe_applied_all', entityType: 'PosOptionGroup', entityId: g.id, meta: { group: g.name, options: g.options.length, recipes: res.recipes } });
      return res;
    });
  }

  /** Girdiyi doğrular, stok birimine çevirir. */
  private async prepare(tx: Tx, businessId: string, input: LineIn[]) {
    const units = await unitMap(tx);
    await lockUnits(tx, input.map((l) => l.productId));
    const products = await tx.stockProduct.findMany({ where: { businessId, id: { in: input.map((l) => l.productId) } }, select: { id: true, name: true, businessId: true, unitId: true, archivedAt: true } });
    return input.map((l) => {
      const p = products.find((x) => x.id === l.productId);
      if (!p || p.businessId !== businessId || p.archivedAt) throw new NotFoundException('Stok kartı bulunamadı.');
      let pair;
      let base;
      try {
        pair = unitsFor(units, l.unitId, p.unitId, p.name);
        base = convertQuantity(l.quantity, pair.from, pair.to);
      } catch (e) {
        if (e instanceof UnitMismatchError || e instanceof BadRequestException) throw bad(tmsg('{name}: birim çevrilemedi.', { name: p.name }));
        throw e;
      }
      if (base.isZero()) throw bad(tmsg('{name}: miktar stok birimine çevrilince 0 kalıyor.', { name: p.name }));
      return { productId: p.id, name: p.name, quantity: l.quantity, unitId: l.unitId, wastePercent: l.wastePercent, wasteQuantity: l.wasteQuantity, ...pair };
    });
  }

  /**
   * Seçeneklerin reçete opsiyonlarını yazar: grubu kullanan her ürünün menü
   * reçetesinde (yoksa açılır). Kopya grubun satış anahtarı aynı olabilir.
   * `replace`: opsiyonun bütün satırları verilenlerle değişir; `merge`:
   * yalnız verilen stok kartlarının satırı değişir, diğerleri kalır.
   */
  private async write(tx: Tx, access: Access, g: { id: string; name: string; businessId: string }, options: { id: string; name: string; saleKey: string; priceDelta: number }[], lines: Awaited<ReturnType<PosOptionRecipesService['prepare']>>, mode: 'replace' | 'merge', only?: string) {
    const items = (await this.items(tx, g)).filter((i) => !only || i.productKey === only);
    const actor = await actorName(tx, access);
    const units = await unitMap(tx);
    const touched = new Set<string>();
    let recipesCreated = 0;
    // Grubu kullanan ürünlerin reçeteleri (yoksa açılır).
    const recipes = new Map<string, { id: string }>();
    for (const it of items) {
      let recipe = await tx.stockRecipe.findUnique({ where: { businessId_productKey: { businessId: g.businessId, productKey: it.productKey } }, select: { id: true, archivedAt: true, kind: true } });
      if (recipe && (recipe.archivedAt || recipe.kind !== 'MENU')) throw bad(tmsg('{name}: ürünün reçetesi arşivde; önce reçeteyi geri alın.', { name: it.name }));
      if (!recipe) {
        recipe = await tx.stockRecipe.create({ data: { accountId: access.accountId, businessId: g.businessId, kind: 'MENU', productKey: it.productKey, name: it.name, createdById: access.membershipId, createdByName: actor }, select: { id: true, archivedAt: true, kind: true } });
        recipesCreated += 1;
      }
      recipes.set(recipe.id, { id: recipe.id });
    }
    if (!recipes.size) throw bad(tmsg('Grup hiçbir ürüne bağlı değil; malzeme ürünün reçetesine yazılır. Önce grubu bir ürüne bağlayın.'));

    // Aynı reçeteye aynı anda gelen kayıtlar sıraya girer: satır iki kez yazılmaz.
    await lockRows(tx, 'stock_recipes', recipes.keys());
    const existing = await tx.stockRecipeOption.findMany({
      where: { accountId: access.accountId, recipeId: { in: [...recipes.keys()] }, saleKey: { in: options.map((o) => o.saleKey) } },
      select: { id: true, recipeId: true, saleKey: true },
    });
    for (const recipe of recipes.values()) {
      for (const o of options) {
        let ro = existing.find((e) => e.recipeId === recipe.id && e.saleKey === o.saleKey);
        if (!ro) {
          let rg = await tx.stockRecipeGroup.findFirst({ where: { recipeId: recipe.id, name: g.name } });
          if (!rg) {
            const gmax = await tx.stockRecipeGroup.aggregate({ where: { recipeId: recipe.id }, _max: { sortOrder: true } });
            rg = await tx.stockRecipeGroup.create({ data: { accountId: access.accountId, recipeId: recipe.id, name: g.name, required: false, sortOrder: (gmax._max.sortOrder ?? -1) + 1 } });
          }
          const omax = await tx.stockRecipeOption.aggregate({ where: { groupId: rg.id }, _max: { sortOrder: true } });
          ro = await tx.stockRecipeOption.create({ data: { accountId: access.accountId, recipeId: recipe.id, groupId: rg.id, name: o.name, saleKey: o.saleKey, extraPrice: o.priceDelta, sortOrder: (omax._max.sortOrder ?? -1) + 1 }, select: { id: true, recipeId: true, saleKey: true } });
          existing.push(ro);
        }
        const keep = wasteKeeper((await tx.stockRecipeLine.findMany({ where: { optionId: ro.id }, select: { productId: true, unitId: true, wastePercent: true, wasteQuantity: true } })).map((l) => ({ ...l, key: l.productId })), units);
        if (mode === 'replace') await tx.stockRecipeLine.deleteMany({ where: { optionId: ro.id } });
        else await tx.stockRecipeLine.deleteMany({ where: { optionId: ro.id, productId: { in: lines.map((l) => l.productId) } } });
        const max = mode === 'merge' ? ((await tx.stockRecipeLine.aggregate({ where: { optionId: ro.id }, _max: { sortOrder: true } }))._max.sortOrder ?? -1) + 1 : 0;
        for (const [i, l] of lines.entries()) {
          const w = keep(l.productId, l);
          await tx.stockRecipeLine.create({ data: { accountId: access.accountId, recipeId: recipe.id, optionId: ro.id, productId: l.productId, quantity: dec(l.quantity), unitId: l.unitId, ...w, baseQuantity: grossBase({ quantity: l.quantity, ...w }, l.from, l.to), sortOrder: max + i } });
        }
      }
      await tx.stockRecipe.update({ where: { id: recipe.id }, data: { updatedByName: actor } });
      touched.add(recipe.id);
    }
    return { recipes: touched.size, recipesCreated, options: options.length };
  }
}
