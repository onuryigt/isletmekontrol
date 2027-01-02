/**
 * Satış kataloğu (POS-1): satış ekranı kategorileri, ürünler, şubeye göre
 * fiyat ve satış durumu.
 *
 * Katalog işletmeye aittir; işletmeyi kapsayan POS_MANAGE düzenler. Şube
 * fiyatını ve "bu şubede satışa kapalı" durumunu şubeyi kapsayan POS_MANAGE
 * değiştirir. Her fiyat değişikliği 38. aşamanın fiyat değişikliği kaydına
 * (eski/yeni, kim, neden) kendiliğinden yazılır. Ürün reçeteye ürün
 * anahtarıyla bağlıdır: maliyet ve kâr marjı ürün kartında görünür.
 *
 * Terminal için `terminalPackage`: şubede satıştaki ürünler, geçerli
 * fiyatlarıyla, ödeme yöntemleriyle birlikte tek pakette (ETag'li).
 */
import { BadRequestException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { CARD_TERMINAL, type CardTerminal } from './card-terminal';
import { FEE_KIND } from './delivery-fee';
import { centerCurrencies, centerMenus } from './revenue-centers/center-menu';
import { centerRules } from './revenue-centers/center-rules';
import { centerTaxes } from './revenue-centers/center-taxes';
import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { changeRows, fieldChanges, rowsOf } from '../audit/changes';
import { audit, AuditEntry, auditMany } from '../audit/audit';
import { BARCODE_ORDER, barcodeRows } from '../db/barcodes';
import { PrismaService, Tx } from '../db/prisma.service';
import { productKeyOf } from '../sales/normalized';
import { seesRecipeCost } from '../stock/cost-access';
import { actorName } from '../stock/stock-common';
import { saleProducts } from '../stock/stock-recipe-data';
import { byItem } from './catalog-rows';
import { catalogSettings, checkTaxGroup, savePrinters } from './catalog-settings';
import { expireStockOuts } from './stock-out-reopen';
import { PosEventsService } from './events.service';
import { vatOf } from './money';
import { BranchPriceDto, CreateCategoryDto, CreateItemDto, ImportItemsDto, ReorderDto, type SaleWindowDto, UpdateCategoryDto, UpdateItemDto } from './pos.dto';
import { hasWindow, type TimeWindow, windowText } from './qr/menu-rules';
import type { TerminalCtx } from './pos-auth.service';
import { limitsOf } from './item-groups';
import { type PackageGroup, packageGroups } from './package-groups';
import { activePaymentMethods, methodFlags } from './payment-methods.service';
import { assertBarcodesFree, cleanBarcodes, I18N_LANGS, I18nError, i18nOf, imageUrlOf, lockedTexts, mergeI18n } from './catalog-extras';
import { loadSuggestions, SUGGESTION_LIMIT, writeSuggestions } from './qr/suggestions';
import { loadItemFields, writeItemFields } from './item-fields';
import { loadItemTags, writeItemTags } from './qr/item-tags';
import { AllergenError, normalizeAllergens } from './allergens';
import { categoryPath, depthOf, moveError } from './menu-tree';
import { currencyCode } from '../sales/currency';
import { applyDuePrices } from './price-schedule';
import { type CatalogActor, draftChannelPrice, draftPrice, draftPrices, lockDrafting, priceVersioningOn } from './price-versions.service';
import { lockItems, PricedItem, saveBranchPrices, saveBranchTaxes } from './price-writer';
import { businessCountry } from '../businesses/countries';
import { knownTaxRate } from './custom-item';
import { editor, MenuChanges, noteNewItems, trackChannel, trackMenu } from './menu-changes';
import { applyChannel } from './delivery/channels';
import { areaPrices, branchForeign, typePrices, type PriceScope } from './price-lists/price-lists';
import { dailyLimits } from './daily-limits.service';
import { noteUsage, packageNote, rankNotes } from './note-presets';
import { branchFavorites, inBranchOrder } from './branch-order/branch-order';
import { loadMenuDefs } from './option-defs';
import { priceChangeId } from './price-change-id';
import { recordPriceChanges } from './sales-bridge';
import { type CatalogGroup, type CatalogItem, pausedGroupBlocker, setSellable, visibleSlots } from './selection';
import { BULK_MAX } from './catalog-bulk.dto';
import { sellableTop, topSellers } from './top-sellers';
import { frequentChoices } from './frequent-choices';
import { frequentPrices } from './frequent-prices';
import { tmsg } from '../i18n/msg';
import { escapeLike } from '../db/tr-search';

const PERM = 'POS_MANAGE';

/** Ürünün bir şubedeki geçerli fiyatı ve satış durumu. */
export function effectivePrice(item: { price: number; active: boolean; archivedAt: Date | null }, override: { price: number | null; available: boolean } | undefined) {
  return { price: override?.price ?? item.price, available: item.active && !item.archivedAt && (override?.available ?? true), overridden: override?.price !== null && override?.price !== undefined };
}

/** Ürünün bir şubedeki geçerli KDV oranı. */
export const branchTaxRate = (item: { taxRateBp: number }, override: { taxRateBp?: number | null } | undefined) => override?.taxRateBp ?? item.taxRateBp;

/** Net fiyat üzerinden kâr marjı (on binde). Maliyet ya da fiyat yoksa null. */
export function marginBp(price: number, taxRateBp: number, cost: number | null): number | null {
  if (cost === null) return null;
  const net = price - vatOf(price, taxRateBp);
  if (net <= 0) return null;
  return Math.round(((net - cost) / net) * 10_000);
}


const badCategory = (message: string) => new BadRequestException({ statusCode: 400, code: 'POS_CATEGORY_INVALID', message });

/** POS-1b: çok dilli ad girdisi (düzenlemede kayıtlı adlarla birleşir); hatalı girdi 400. */
function i18nInput(v: unknown, saved?: unknown) {
  try {
    return mergeI18n(saved, v);
  } catch (e) {
    if (e instanceof I18nError) throw new BadRequestException(e.message);
    throw e;
  }
}
const jsonOrNull = (v: object | null) => (v === null ? Prisma.DbNull : (v as Prisma.InputJsonValue));

/** menu2: çok dilli açıklama (en çok 1000 karakter); hatalı girdi 400. */
function descriptionI18nInput(v: unknown, saved?: unknown) {
  try {
    return mergeI18n(saved, v, 1000);
  } catch (e) {
    if (e instanceof I18nError) throw new BadRequestException(e.message.replace(/^Ad /, 'Açıklama '));
    throw e;
  }
}

/** menu2 (M31): alerjen kodları; bilinmeyen kod 400. */
function allergensInput(v: unknown) {
  try {
    return normalizeAllergens(v);
  } catch (e) {
    if (e instanceof AllergenError) throw new BadRequestException({ statusCode: 400, code: 'POS_ALLERGEN_UNKNOWN', message: e.message });
    throw e;
  }
}

const CATEGORY_AUDIT_KEYS = ['showOnQr', 'showOnKiosk', 'showOnApp', 'courseNo', 'parentId', 'visibleFrom', 'visibleTo'];

/** M10: saat aralığı iki ucuyla birlikte verilir ve iki uç aynı olamaz. */
function categoryWindowInput(from: string | null | undefined, to: string | null | undefined, current?: { visibleFrom: string | null; visibleTo: string | null }) {
  if (from === undefined && to === undefined) return {};
  const f = from === undefined ? (current?.visibleFrom ?? null) : from;
  const t = to === undefined ? (current?.visibleTo ?? null) : to;
  if (!f !== !t) throw badCategory(tmsg('Görünme saatinin başlangıcını ve bitişini birlikte girin.'));
  if (f && f === t) throw badCategory(tmsg('Görünme saatinin başlangıcı ve bitişi aynı olamaz.'));
  return { visibleFrom: f, visibleTo: t };
}
const ITEM_AUDIT_KEYS = ['courseNo', 'favorite', 'description', 'descriptionI18n', 'allergens', 'calories', 'prepMinutes', 'saleUnit', 'suggestedItemIds', 'tags', 'fields', 'name', 'taxRateBp', 'code', 'barcode', 'active', 'openPrice', 'saleWindow', 'kind', 'category'];
const windowTextOf = (w: unknown) => (w ? windowText(w as TimeWindow) : null);
/** Kısıt getirmeyen aralık (günsüz ve başı sonu aynı) boş yazılır. */
const saleWindowInput = (w: SaleWindowDto | null | undefined) => (hasWindow(w) ? { from: w.from ?? null, to: w.to ?? null, days: [...(w.days ?? [])].sort() } : null);
/** Şubelerin paket fiyatı; `null`: paket fiyatı yok, salon fiyatı geçer. */
const deliveryPricesOf = async (tx: Tx, itemId: string, branchIds: string[]) =>
  new Map((await tx.posChannelPrice.findMany({ where: { channel: 'DELIVERY', target: `item:${itemId}`, branchId: { in: branchIds } }, select: { branchId: true, price: true } })).map((p) => [p.branchId, p.price]));

@Injectable()
export class PosCatalogService {
  constructor(private readonly db: PrismaService, private readonly events: PosEventsService, @Inject(CARD_TERMINAL) private readonly cardTerminal: CardTerminal) {}

  async publish(access: Access, businessId: string) {
    this.assertBusiness(access, businessId);
    const ids = await this.db.run(access, async tx => {
      await this.ensureBusiness(tx, businessId);
      const branches = await tx.branch.findMany({ where: { accountId: access.accountId, businessId, archivedAt: null }, select: { id: true } });
      await audit(tx, access, { action: 'pos.menu_published', entityType: 'Business', entityId: businessId, meta: { branches: branches.length } });
      return branches.map(b => b.id);
    });
    this.events.publish(ids, { type: 'menu' });
    return { branches: ids.length };
  }

  private assertBusiness(access: Access, businessId: string) {
    if (!access.coversBusiness(PERM, businessId)) throw new ForbiddenException('Bu işletmenin satış kataloğunu düzenleme yetkiniz yok.');
  }

  /** İşletme bu hesapta ve açık mı (başka hesabınki RLS yüzünden görünmez: 404). */
  private async ensureBusiness(tx: Tx, businessId: string) {
    const b = await tx.business.findUnique({ where: { id: businessId }, select: { archivedAt: true } });
    if (!b || b.archivedAt) throw new NotFoundException('İşletme bulunamadı.');
  }

  private async business(tx: Tx, access: Access, businessId: string) {
    const b = await tx.business.findUnique({ where: { id: businessId }, select: { id: true, name: true, archivedAt: true, currency: true } });
    if (!b || b.archivedAt) throw new NotFoundException('İşletme bulunamadı.');
    const branches = await tx.branch.findMany({ where: { businessId, archivedAt: null }, select: { id: true, name: true, businessId: true }, orderBy: { name: 'asc' } });
    const editable = branches.filter((br) => access.coversBranch(PERM, br));
    if (!access.coversBusiness(PERM, businessId) && !editable.length) throw new ForbiddenException('Bu işletmenin satış kataloğunu görme yetkiniz yok.');
    return { business: b, branches, editable };
  }

  /** Panel: işletmenin bütün kataloğu, şube fiyatları ve maliyetle. */
  menu(access: Access, businessId: string, tagId?: string) {
    return this.db.run(access, async (tx) => {
      const { business, branches, editable } = await this.business(tx, access, businessId);
      await applyDuePrices(tx, access.accountId, businessId);
      const [categories, rows, branchPrices, extraBarcodes, schedules, productCategories] = await Promise.all([
        tx.posMenuCategory.findMany({ where: { businessId }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] }),
        tx.posMenuItem.findMany({ where: { businessId }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] }),
        tx.posMenuItemPrice.findMany({ where: { branchId: { in: branches.map((b) => b.id) } }, select: { itemId: true, branchId: true, price: true, available: true, taxRateBp: true } }),
        tx.posMenuItemBarcode.findMany({ where: { businessId }, orderBy: BARCODE_ORDER, select: { itemId: true, barcode: true } }),
        tx.posMenuPriceSchedule.findMany({ where: { businessId, appliedAt: null, cancelledAt: null, channel: null }, orderBy: [{ effectiveFrom: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }] }),
        tx.productCategory.findMany({ where: { businessId, archivedAt: null }, select: { id: true, name: true }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] }),
      ]);
      const [groupLinks, slotLinks] = await Promise.all([
        tx.posMenuItemOptionGroup.findMany({ where: { itemId: { in: rows.map((i) => i.id) } }, orderBy: { sortOrder: 'asc' }, select: { itemId: true, groupId: true, showWhenOptionIds: true, hiddenOptionIds: true, hiddenBranchIds: true, minSelect: true, maxSelect: true } }),
        tx.posSetMenuItemSlot.findMany({ where: { setItemId: { in: rows.filter((i) => i.kind === 'SET').map((i) => i.id) } }, orderBy: { sortOrder: 'asc' }, select: { setItemId: true, slotId: true, alternativeGroup: true } }),
      ]);
      const suggestions = await loadSuggestions(tx, businessId);
      const { tags, links: tagsOf } = await loadItemTags(tx, businessId);
      const extra = await loadItemFields(tx, businessId);
      const [pricesOf, groupsOf, slotsOf, barcodesOf, schedulesOf] = [byItem(branchPrices), byItem(groupLinks), byItem(slotLinks.map((s) => ({ ...s, itemId: s.setItemId }))), byItem(extraBarcodes), byItem(schedules)];
      const items = rows.map((i) => ({ ...i, prices: pricesOf(i.id), optionGroups: groupsOf(i.id), setSlots: slotsOf(i.id), barcodes: barcodesOf(i.id), priceSchedules: schedulesOf(i.id) }));
      const delivery = new Map<string, { branchId: string; price: number }[]>();
      const prices = await tx.posChannelPrice.findMany({
        where: { channel: 'DELIVERY', branchId: { in: editable.map((b) => b.id) }, target: { startsWith: 'item:' } },
        select: { target: true, branchId: true, price: true },
      });
      for (const { target, branchId, price } of prices) {
        const id = target.slice('item:'.length);
        const rows = delivery.get(id) ?? [];
        rows.push({ branchId, price });
        delivery.set(id, rows);
      }
      const costs = await this.recipeCosts(tx, businessId, items.map((i) => i.productKey), seesRecipeCost(access, branches));
      const visible = new Set(branches.map((b) => b.id));
      const { taxRates, defaultTaxBp, printers, taxGroups, bySource, portions, stations } = await catalogSettings(tx, { accountId: access.accountId, businessId }, access.coversBusiness(PERM, businessId), editable.map((b) => b.id));
      const setCost = seesRecipeCost(access, branches) ? await this.setCosts(tx, businessId, items, costs) : new Map<string, { min: number; max: number; incomplete: boolean }>();
      return {
        business: { id: business.id, name: business.name, currency: business.currency },
        canEditCatalog: access.coversBusiness(PERM, businessId),
        /** Varsa `suggestedItemIds` yazılabilir; ürün başına en çok bu kadar. */
        suggestionLimit: SUGGESTION_LIMIT,
        /** Varsa `tagIds` yazılabilir ve `?tagId=` süzer (docs/sozlesme/urun-etiketleri.md). */
        tags: tags.map((t) => ({ id: t.id, name: t.name, group: t.groupName, quick: t.quick })),
        /** Varsa ürüne `fields` yazılabilir (docs/sozlesme/urun-ek-alanlari.md). */
        itemFields: extra.fields,
        /** Varsa toplu düzenleme, merkeze döndürme, zam ön izlemesi ve terazi dosyası uçları açıktır; tek istekte en çok bu kadar ürün. */
        bulkMax: BULK_MAX,
        customSales: true,
        /** Varsa hep aynı fiyattan satılan açık fiyatlı ürünlerin önerisi vardır (docs/sozlesme/sabit-fiyat-onerisi.md). */
        steadyPrices: true,
        /** Varsa bulunamayan barkodların listesi vardır (docs/sozlesme/bulunamayan-barkod.md). */
        unknownBarcodes: true,
        /** Şubeye özel KDV oranı yazılabilir. */
        branchTax: true,
        /** Yazıcı ve sorulan seçim grupları tek şubede topluca değişir (`branchPrinterIds`, `hideGroupIds`, `showGroupIds`). */
        branchRouting: true,
        branchTaxReset: true,
        /** Varsa şubenin kendi ürün sırası uçları açıktır (docs/sozlesme/sube-urun-sirasi.md). */
        branchItemOrder: true,
        /** Varsa şubenin kendi favorileri uçları açıktır (aynı sözleşme). */
        branchFavorites: true,
        /** Varsa şubenin ürün önerisi uçları açıktır (docs/sozlesme/merkez-degisiklik-bildirimi.md). */
        itemProposals: {
          canPropose: editable.length > 0, canDecide: access.coversBusiness(PERM, businessId),
          pending: await tx.posItemProposal.count({ where: { businessId, status: 'PENDING', ...(access.coversBusiness(PERM, businessId) ? {} : { branchId: { in: editable.map((b) => b.id) } }) } }),
        },
        /** Ad, açıklama ve soru metninin yazılabildiği diller (Türkçe asıl metindir). */
        contentLanguages: I18N_LANGS,
        branches: branches.map((b) => ({ id: b.id, name: b.name, editable: editable.some((e) => e.id === b.id) })),
        productCategories, printers, taxGroups, taxRates, defaultTaxBp, portions,
        categories: categories.map((c) => ({
          id: c.id,
          name: c.name,
          color: c.color,
          sortOrder: c.sortOrder,
          printLabel: c.printLabel,
          stationNames: stations.get('category:' + c.id) ?? [],
          printerIds: bySource.get('category:' + c.id) ?? [],
          productCategoryId: c.productCategoryId,
          parentId: c.parentId,
          showOnPos: c.showOnPos,
          nameI18n: i18nOf(c.nameI18n),
          // menu2: derin ağaç (yol, seviye), QR/kiosk görünürlüğü, servis sırası.
          path: categoryPath(categories, c.id),
          depth: depthOf(categories, c.id),
          showOnQr: c.showOnQr,
          showOnKiosk: c.showOnKiosk,
          showOnApp: c.showOnApp,
          courseNo: c.courseNo,
          visibleFrom: c.visibleFrom,
          visibleTo: c.visibleTo,
          // D1b
          kind: c.kind,
          imageUrl: imageUrlOf(c.imageKey),
          archived: !!c.archivedAt,
          itemCount: items.filter((i) => i.menuCategoryId === c.id && !i.archivedAt).length,
        })),
        items: items.filter((i) => !tagId || tagsOf.get(i.id)?.includes(tagId)).map((i) => {
          const recipe = costs.get(i.productKey) ?? null;
          return {
            id: i.id,
            name: i.name,
            code: i.code,
            barcode: i.barcode,
            stationNames: stations.get('item:' + i.id) ?? [],
            printerIds: bySource.get('item:' + i.id) ?? [],
            printLabel: i.printLabel,
            fiscalTaxGroupId: i.fiscalTaxGroupId,
            grossProfit: recipe?.cost != null && !recipe.incomplete ? i.price - vatOf(i.price, i.taxRateBp) - recipe.cost : null,
            productKey: i.productKey,
            menuCategoryId: i.menuCategoryId,
            productCategoryId: i.productCategoryId,
            price: i.price,
            taxRateBp: i.taxRateBp,
            color: i.color,
            sortOrder: i.sortOrder,
            active: i.active,
            archived: !!i.archivedAt,
            updatedByName: i.updatedByName,
            updatedAt: i.updatedAt,
            kind: i.kind,
            optionGroupIds: i.optionGroups.map((g) => g.groupId),
            // POS-2b
            optionGroupConditions: Object.fromEntries(i.optionGroups.filter((g) => g.showWhenOptionIds.length).map((g) => [g.groupId, g.showWhenOptionIds])),
            splitOptionsPerUnit: i.splitOptionsPerUnit,
            printAsSingleLine: i.printAsSingleLine,
            // Ürün bağında gizlenen seçenekler (d1c).
            optionGroupHiddenBranches: Object.fromEntries(i.optionGroups.filter((g) => g.hiddenBranchIds.length).map((g) => [g.groupId, g.hiddenBranchIds])),
            optionGroupHidden: Object.fromEntries(i.optionGroups.filter((g) => g.hiddenOptionIds.length).map((g) => [g.groupId, g.hiddenOptionIds])),
            // Ürüne özgü en az / en çok seçim (yalnız değiştirilen gruplar; null alan grubun sınırıdır).
            optionGroupLimits: limitsOf(i.optionGroups),
            openPrice: i.openPrice,
            setSlots: i.setSlots.map((x) => ({ slotId: x.slotId, alternativeGroup: x.alternativeGroup })),
            recipe: recipe ? { id: recipe.id, name: recipe.name, cost: recipe.cost, incomplete: recipe.incomplete } : null,
            marginBp: marginBp(i.price, i.taxRateBp, recipe?.cost ?? null),
            setCost: setCost.get(i.id) ?? null,
            saleUnit: i.saleUnit,
            imageUrl: imageUrlOf(i.imageKey),
            barcodes: i.barcodes.map((b) => b.barcode),
            nameI18n: i18nOf(i.nameI18n),
            // menu2
            courseNo: i.courseNo,
            favorite: i.favorite,
            description: i.description,
            descriptionI18n: i18nOf(i.descriptionI18n),
            allergens: i.allergens,
            calories: i.calories,
            prepMinutes: i.prepMinutes,
            saleWindow: i.saleWindow,
            kioskImageUrl: imageUrlOf(i.kioskImageKey),
            suggestedItemIds: suggestions.get(i.id) ?? [],
            tagIds: tagsOf.get(i.id) ?? [],
            fields: extra.values.get(i.id) ?? {},
            scheduledPrices: i.priceSchedules
              .filter((p) => p.branchId === null || visible.has(p.branchId))
              .map((p) => ({ id: p.id, branchId: p.branchId, price: p.price, effectiveFrom: p.effectiveFrom, reason: p.reason, createdByName: p.createdByName })),
            deliveryPrices: delivery.get(i.id) ?? [],
            branchPrices: i.prices.filter((p) => visible.has(p.branchId)).map((p) => ({ branchId: p.branchId, price: p.price, available: p.available, taxRateBp: p.taxRateBp, marginBp: p.price !== null || p.taxRateBp !== null ? marginBp(p.price ?? i.price, branchTaxRate(i, p), recipe?.cost ?? null) : null })),
          };
        }),
      };
    }, { timeoutMs: 30_000 });
  }

  /** Ürün anahtarına bağlı menü reçeteleri ve son maliyetleri (`show` kapalıysa maliyet boş). */
  async deliveryCost(tx: Tx, businessId: string, ticketId: string) {
    const lines = await tx.posTicketLine.findMany({ where: { ticketId, removedAt: null, kind: { notIn: ['SET', FEE_KIND] }, asSaleLine: true } });
    const costs = await this.recipeCosts(tx, businessId, lines.map(l => l.productKey));
    let total = 0;
    for (const line of lines) {
      const recipe = costs.get(line.productKey);
      if (!recipe || recipe.incomplete || recipe.cost === null) return null;
      total += Math.round(recipe.cost * Number(line.quantity));
    }
    return lines.length ? total : null;
  }

  private async recipeCosts(tx: Tx, businessId: string, keys: string[], show = true) {
    const out = new Map<string, { id: string; name: string; cost: number | null; incomplete: boolean }>();
    if (!keys.length) return out;
    const recipes = await tx.stockRecipe.findMany({ where: { businessId, kind: 'MENU', archivedAt: null, ignored: false, productKey: { in: keys } }, select: { id: true, name: true, productKey: true } });
    if (!recipes.length) return out;
    const costs = await tx.stockRecipeCost.findMany({ where: { recipeId: { in: recipes.map((r) => r.id) } }, orderBy: { createdAt: 'desc' }, distinct: ['recipeId'], select: { recipeId: true, cost: true, incomplete: true } });
    const costOf = new Map(costs.map((c) => [c.recipeId, c]));
    for (const r of recipes) out.set(r.productKey!, { id: r.id, name: r.name, cost: show ? (costOf.get(r.id)?.cost ?? null) : null, incomplete: costOf.get(r.id)?.incomplete ?? false });
    return out;
  }

  /**
   * Menü ürününün maliyet aralığı (POS-2): her bölümde en ucuz / en pahalı
   * bileşenin reçete maliyeti × en az / en çok seçim; alternatif bölümlerden
   * en ucuzu ve en pahalısı. Reçetesi olmayan bileşen varsa `incomplete`.
   */
  private async setCosts(tx: Tx, businessId: string, items: { id: string; kind: string; productKey: string; menuCategoryId: string | null; archivedAt: Date | null }[], costs: Map<string, { cost: number | null; incomplete: boolean }>) {
    const out = new Map<string, { min: number; max: number; incomplete: boolean }>();
    const sets = items.filter((i) => i.kind === 'SET');
    if (!sets.length) return out;
    const links = await tx.posSetMenuItemSlot.findMany({ where: { setItemId: { in: sets.map((s) => s.id) }, slot: { archivedAt: null } }, include: { slot: { include: { items: { where: { active: true } } } } } });
    const keyOf = new Map(items.map((i) => [i.id, i.productKey]));
    const extra = links.flatMap((l) => l.slot.items.map((x) => x.menuItemId)).filter((id) => !keyOf.has(id));
    if (extra.length) for (const r of await tx.posMenuItem.findMany({ where: { id: { in: extra } }, select: { id: true, productKey: true } })) keyOf.set(r.id, r.productKey);
    const missingKeys = [...new Set([...keyOf.values()])].filter((k) => !costs.has(k));
    const more = missingKeys.length ? await this.recipeCosts(tx, businessId, missingKeys) : new Map();
    const costOf = (id: string) => {
      const c = costs.get(keyOf.get(id) ?? '') ?? more.get(keyOf.get(id) ?? '');
      return c && c.cost !== null ? { cost: c.cost, incomplete: c.incomplete } : null;
    };
    for (const set of sets) {
      const mine = links.filter((l) => l.setItemId === set.id);
      if (!mine.length) continue;
      let incomplete = false;
      const range = (l: (typeof mine)[number]) => {
        const ids = l.slot.sourceCategoryId ? items.filter((i) => i.menuCategoryId === l.slot.sourceCategoryId && i.kind === 'ITEM' && !i.archivedAt).map((i) => i.id) : l.slot.items.map((x) => x.menuItemId);
        const cs = ids.map(costOf);
        if (!ids.length || cs.some((c) => !c || c.incomplete)) incomplete = true;
        const known = cs.filter((c): c is { cost: number; incomplete: boolean } => !!c).map((c) => c.cost);
        if (!known.length) return { min: 0, max: 0 };
        return { min: Math.min(...known) * l.slot.minSelect, max: Math.max(...known) * l.slot.maxSelect };
      };
      let min = 0;
      let max = 0;
      const alts = new Map<string, { min: number; max: number }[]>();
      for (const l of mine) {
        const r = range(l);
        if (l.alternativeGroup) alts.set(l.alternativeGroup, [...(alts.get(l.alternativeGroup) ?? []), r]);
        else {
          min += r.min;
          max += r.max;
        }
      }
      for (const rs of alts.values()) {
        min += Math.min(...rs.map((r) => r.min));
        max += Math.max(...rs.map((r) => r.max));
      }
      out.set(set.id, { min, max, incomplete });
    }
    return out;
  }

  /** Bağlanabilecek reçeteler ve kasadan gelmiş ürünler (katalogda olmayanlar). */
  linkOptions(access: Access, businessId: string) {
    return this.db.run(access, async (tx) => {
      this.assertBusiness(access, businessId);
      await this.ensureBusiness(tx, businessId);
      const used = new Set((await tx.posMenuItem.findMany({ where: { businessId }, select: { productKey: true } })).map((i) => i.productKey));
      const recipes = await tx.stockRecipe.findMany({ where: { businessId, kind: 'MENU', archivedAt: null, ignored: false, productKey: { not: null } }, select: { id: true, name: true, productKey: true, salePrice: true, category: true }, orderBy: { name: 'asc' } });
      const sold = await saleProducts(tx, businessId, 180);
      return {
        recipes: recipes.filter((r) => !used.has(r.productKey!)).map((r) => ({ id: r.id, name: r.name, productKey: r.productKey!, salePrice: r.salePrice, category: r.category })),
        soldProducts: sold.filter((s) => !used.has(s.key)).slice(0, 500).map((s) => ({ productKey: s.key, name: s.name, category: s.category, lastPrice: s.price, quantity: s.quantity, lastSoldAt: s.lastSoldAt })),
      };
    });
  }

  private async checkRefs(tx: Tx, businessId: string, refs: { menuCategoryId?: string | null; productCategoryId?: string | null }) {
    if (refs.menuCategoryId) {
      const c = await tx.posMenuCategory.findUnique({ where: { id: refs.menuCategoryId }, select: { businessId: true, archivedAt: true } });
      if (!c || c.businessId !== businessId || c.archivedAt) throw new BadRequestException('Kategori bulunamadı.');
    }
    if (refs.productCategoryId) {
      const c = await tx.productCategory.findUnique({ where: { id: refs.productCategoryId }, select: { businessId: true, archivedAt: true } });
      if (!c || c.businessId !== businessId || c.archivedAt) throw new BadRequestException('Rapor kategorisi bulunamadı.');
    }
  }

  private async checkUnique(tx: Tx, businessId: string, exceptId: string | null, f: { code?: string | null; barcode?: string | null; barcodes?: string[] }) {
    const not = exceptId ? { id: { not: exceptId } } : {};
    if (f.code) {
      const hit = await tx.posMenuItem.findFirst({ where: { businessId, archivedAt: null, code: { equals: escapeLike(f.code), mode: 'insensitive' }, ...not }, select: { name: true } });
      if (hit) throw new BadRequestException(tmsg('Bu kod katalogda başka bir üründe kullanılıyor. ({name})', { name: hit.name }));
    }
    // POS-1b: asıl ve ek barkodlar, porsiyon barkodlarıyla birlikte işletmede tekil (409 BARCODE_TAKEN).
    const codes = [...(f.barcode ? [f.barcode] : []), ...(f.barcodes ?? [])];
    if (codes.length) await assertBarcodesFree(tx, businessId, exceptId, codes);
  }

  /**
   * menu2 (M11): kategori ağacı en çok 5 seviye (kök = 1). Üst kategori açık
   * olmalı; kategori kendi alt ağacına taşınamaz; taşınan alt ağacın en alt
   * seviyesi de sınırı aşamaz (arşivdeki alt kategoriler de sayılır, geri
   * alındıklarında sınır bozulmasın diye).
   */
  private async checkParent(tx: Tx, businessId: string, selfId: string | null, parentId: string | null | undefined) {
    if (!parentId) return;
    if (parentId === selfId) throw badCategory(tmsg('Kategori kendisinin alt kategorisi olamaz.'));
    const p = await tx.posMenuCategory.findUnique({ where: { id: parentId }, select: { businessId: true, archivedAt: true } });
    if (!p || p.businessId !== businessId || p.archivedAt) throw badCategory(tmsg('Üst kategori bulunamadı.'));
    const all = await tx.posMenuCategory.findMany({ where: { businessId }, select: { id: true, parentId: true, name: true } });
    const err = moveError(all, selfId, parentId);
    if (err) throw badCategory(err);
  }

  /** POS-1b: ek barkodları tam liste olarak yazar. */
  private async writeBarcodes(tx: Tx, accountId: string, businessId: string, itemId: string, codes: string[]) {
    await tx.posMenuItemBarcode.deleteMany({ where: { itemId } });
    // Arşivdeki bir ürünün ek barkodu yeni ürüne geçer (arşivdeki ürün geri alınırsa o barkodsuz döner).
    if (codes.length) await tx.posMenuItemBarcode.deleteMany({ where: { businessId, barcode: { in: codes }, item: { archivedAt: { not: null } } } });
    if (codes.length) await tx.posMenuItemBarcode.createMany({ data: barcodeRows({ accountId, businessId, itemId }, codes) });
  }

  // ---- Kategoriler ----

  createCategory(access: Access, dto: CreateCategoryDto) {
    this.assertBusiness(access, dto.businessId);
    return this.db.run(access, async (tx) => {
      await this.business(tx, access, dto.businessId);
      await this.checkRefs(tx, dto.businessId, { productCategoryId: dto.productCategoryId });
      await this.checkParent(tx, dto.businessId, null, dto.parentId);
      const names = i18nInput(dto.nameI18n);
      const max = await tx.posMenuCategory.aggregate({ where: { businessId: dto.businessId }, _max: { sortOrder: true } });
      const c = await tx.posMenuCategory.create({
        data: {
          accountId: access.accountId,
          businessId: dto.businessId,
          name: dto.name,
          color: dto.color ?? null,
          productCategoryId: dto.productCategoryId ?? null,
          printLabel: dto.printLabel,
          parentId: dto.parentId ?? null,
          showOnPos: dto.showOnPos ?? true,
          nameI18n: jsonOrNull(names),
          sortOrder: (max._max.sortOrder ?? -1) + 1,
          ...(dto.kind ? { kind: dto.kind } : {}),
          showOnQr: dto.showOnQr ?? true,
          showOnKiosk: dto.showOnKiosk ?? true,
          showOnApp: dto.showOnApp ?? null,
          courseNo: dto.courseNo ?? null,
          ...categoryWindowInput(dto.visibleFrom, dto.visibleTo),
        },
      });
      await savePrinters(tx, { accountId: access.accountId, businessId: c.businessId }, { menuCategoryId: c.id }, dto.printerIds);
      await audit(tx, access, { action: 'pos.menu_category_created', entityType: 'PosMenuCategory', entityId: c.id, meta: { name: c.name, ...(c.parentId ? { parentId: c.parentId } : {}), ...(!c.showOnQr ? { showOnQr: false } : {}), ...(!c.showOnKiosk ? { showOnKiosk: false } : {}), ...(c.showOnApp !== null ? { showOnApp: c.showOnApp } : {}), ...(c.courseNo ? { courseNo: c.courseNo } : {}) } });
      return c;
    });
  }

  updateCategory(access: Access, id: string, dto: UpdateCategoryDto) {
    return this.db.run(access, async (tx) => {
      const c = await tx.posMenuCategory.findUnique({ where: { id } });
      if (!c) throw new NotFoundException('Kategori bulunamadı.');
      this.assertBusiness(access, c.businessId);
      await this.checkRefs(tx, c.businessId, { productCategoryId: dto.productCategoryId });
      if (dto.parentId !== undefined) await this.checkParent(tx, c.businessId, id, dto.parentId);
      if (dto.archived === true && !c.archivedAt) {
        const kids = await tx.posMenuCategory.count({ where: { parentId: id, archivedAt: null } });
        if (kids) throw badCategory(tmsg('Bu kategorinin açık alt kategorileri var; önce onları taşıyın ya da arşivleyin.'));
      }
      if (dto.archived === false && c.archivedAt && c.parentId) {
        const p = await tx.posMenuCategory.findUnique({ where: { id: c.parentId }, select: { archivedAt: true } });
        if (p?.archivedAt) throw badCategory(tmsg('Üst kategorisi arşivde; önce üst kategoriyi geri alın.'));
      }
      const texts = dto.nameI18n !== undefined ? await lockedTexts(tx, 'pos_menu_categories', id) : undefined;
      const row = await tx.posMenuCategory.update({
        where: { id },
        data: {
          printLabel: dto.printLabel,
          ...(dto.parentId !== undefined ? { parentId: dto.parentId } : {}),
          ...(dto.showOnPos !== undefined ? { showOnPos: dto.showOnPos } : {}),
          ...(dto.nameI18n !== undefined ? { nameI18n: jsonOrNull(i18nInput(dto.nameI18n, texts?.name)) } : {}),
          ...(dto.kind !== undefined ? { kind: dto.kind } : {}),
          ...(dto.name !== undefined ? { name: dto.name } : {}),
          ...(dto.color !== undefined ? { color: dto.color } : {}),
          ...(dto.productCategoryId !== undefined ? { productCategoryId: dto.productCategoryId } : {}),
          ...(dto.archived !== undefined ? { archivedAt: dto.archived ? (c.archivedAt ?? new Date()) : null } : {}),
          ...(dto.showOnQr !== undefined ? { showOnQr: dto.showOnQr } : {}),
          ...(dto.showOnKiosk !== undefined ? { showOnKiosk: dto.showOnKiosk } : {}),
          ...(dto.showOnApp !== undefined ? { showOnApp: dto.showOnApp } : {}),
          ...(dto.courseNo !== undefined ? { courseNo: dto.courseNo } : {}),
          ...categoryWindowInput(dto.visibleFrom, dto.visibleTo, c),
        },
      });
      await savePrinters(tx, { accountId: access.accountId, businessId: c.businessId }, { menuCategoryId: id }, dto.printerIds);
      const changes = fieldChanges(c, dto as Record<string, unknown>, CATEGORY_AUDIT_KEYS);
      await audit(tx, access, { action: dto.archived ? 'pos.menu_category_archived' : 'pos.menu_category_updated', entityType: 'PosMenuCategory', entityId: id, meta: { name: row.name, ...(Object.keys(changes).length ? { changes } : {}) } });
      return row;
    });
  }

  reorderCategories(access: Access, dto: ReorderDto) {
    this.assertBusiness(access, dto.businessId);
    return this.db.run(access, async (tx) => {
      await this.ensureBusiness(tx, dto.businessId);
      // Kilit sırası kimliğe göredir: iki sıralama ya da kurulumun geri alınması birbirini kilitlemesin.
      // NO KEY: ürün ekleyen yükleme kategorisini anahtarıyla kilitler, sıralama onu bekletmez. Beklerken silinen kategori sayılmaz.
      const rows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM pos_menu_categories WHERE business_id = ${dto.businessId}::uuid AND id = ANY(${dto.ids}::uuid[]) ORDER BY id FOR NO KEY UPDATE`;
      if (rows.length !== new Set(dto.ids).size) throw new BadRequestException('Sıralamada bu işletmeye ait olmayan kategori var.');
      for (const [i, id] of dto.ids.entries()) await tx.posMenuCategory.update({ where: { id }, data: { sortOrder: i } });
      return { ok: true };
    });
  }

  // ---- Ürünler ----

  /**
   * Ürünle aynı işlemde yalnız değiştirilen şubelerin POS-7 paket fiyatlarını yaz.
   * `versioned`: mevcut üründe fiyat versiyonu açıksa paket fiyatı taslağa yazılır (kaldırma hemen geçer).
   */
  private async setDeliveryPrices(tx: Tx, access: Access, item: { id: string; businessId: string }, rows: CreateItemDto['deliveryPrices'], name: string | null, versioned = false) {
    if (!rows?.length) return;
    const toDraft = versioned && await priceVersioningOn(tx, item.businessId);
    const branches = await tx.branch.findMany({
      where: { id: { in: rows.map((r) => r.branchId) }, businessId: item.businessId, archivedAt: null },
      select: { id: true, businessId: true },
    });
    if (branches.length !== rows.length || !branches.every((b) => access.coversBranch(PERM, b))) {
      throw new NotFoundException('Paket fiyatları için her şube bu işletmeye ait olmalı ve bir kez seçilmeli.');
    }
    // Yeni ürünün paket fiyatı ayrı değişiklik değildir; ürünün kendisi bildirilir.
    const write = async () => {
      for (const { branchId, price } of rows) {
        const key = { branchId, channel: 'DELIVERY', target: `item:${item.id}` };
        if (price === null) await tx.posChannelPrice.deleteMany({ where: key });
        else if (toDraft) await draftChannelPrice(tx, access, { businessId: item.businessId, branchId, channel: 'DELIVERY', itemId: item.id, price });
        else await tx.posChannelPrice.upsert({
          where: { branchId_channel_target: key }, create: { ...key, accountId: access.accountId, price }, update: { price },
        });
      }
    };
    if (versioned) await trackChannel(tx, { accountId: access.accountId, businessId: item.businessId }, editor(access, name), item.id, rows.map((r) => r.branchId), 'DELIVERY', write);
    else await write();
  }

  createItem(access: Access, dto: CreateItemDto) {
    this.assertBusiness(access, dto.businessId);
    return this.db.run(access, (tx) => this.createItemIn(tx, access, dto));
  }

  /** `proposal`: öneren şube sonucu ayrıca öğrenir; `onlyProposer` ise ürün öteki şubelerde kapalı açılır. */
  async createItemIn(tx: Tx, access: Access, dto: CreateItemDto, proposal?: { branchId: string; onlyProposer: boolean }) {
    this.assertBusiness(access, dto.businessId);
    await this.business(tx, access, dto.businessId);
    await this.checkRefs(tx, dto.businessId, dto);
    await checkTaxGroup(tx, { accountId: access.accountId, businessId: dto.businessId }, dto.fiscalTaxGroupId);
    if (dto.menuCategoryId === null) throw badCategory(tmsg('Ürün kategorisini seçin.'));
    const extraCodes = cleanBarcodes(dto.barcodes);
    await this.checkUnique(tx, dto.businessId, null, { ...dto, barcodes: extraCodes });
    if (dto.kind === 'SET' && dto.saleUnit === 'LODGING') throw new BadRequestException('Menü ürünü konaklama olamaz.');
    if ((dto.kind ?? 'ITEM') === 'SET' && dto.saleUnit === 'KG') throw new BadRequestException('Menü ürünü kilogramla satılamaz.');
    const names = i18nInput(dto.nameI18n);
    const descriptions = descriptionI18nInput(dto.descriptionI18n);
    const allergens = allergensInput(dto.allergens);
    const productKey = dto.productKey?.trim() || productKeyOf(dto.name, dto.code ?? null);
    await this.assertFreeKey(tx, dto.businessId, productKey);
    let productCategoryId = dto.productCategoryId ?? null;
    if (dto.productCategoryId === undefined && dto.menuCategoryId) {
      productCategoryId = (await tx.posMenuCategory.findUnique({ where: { id: dto.menuCategoryId }, select: { productCategoryId: true } }))?.productCategoryId ?? null;
    }
    const max = await tx.posMenuItem.aggregate({ where: { businessId: dto.businessId, menuCategoryId: dto.menuCategoryId ?? null }, _max: { sortOrder: true } });
    const name = await actorName(tx, access);
    const item = await tx.posMenuItem.create({
      data: {
        accountId: access.accountId,
        businessId: dto.businessId,
        menuCategoryId: dto.menuCategoryId ?? null,
        productCategoryId,
        name: dto.name,
        code: dto.code || null,
        barcode: dto.barcode || null,
        productKey,
        price: dto.price,
        taxRateBp: dto.taxRateBp ?? (await businessCountry(tx, dto.businessId)).defaultRate,
        fiscalTaxGroupId: dto.fiscalTaxGroupId,
        printLabel: dto.printLabel,
        color: dto.color ?? null,
        active: dto.active ?? true,
        kind: dto.kind ?? 'ITEM',
        saleUnit: dto.saleUnit ?? 'PIECE',
        nameI18n: jsonOrNull(names),
        splitOptionsPerUnit: dto.splitOptionsPerUnit ?? false,
        printAsSingleLine: dto.printAsSingleLine ?? false,
        openPrice: dto.openPrice ?? false,
        sortOrder: (max._max.sortOrder ?? -1) + 1,
        updatedByName: name,
        courseNo: dto.courseNo ?? null,
        favorite: dto.favorite ?? false,
        description: dto.description || null,
        descriptionI18n: jsonOrNull(descriptions),
        allergens,
        calories: dto.calories ?? null,
        prepMinutes: dto.prepMinutes ?? null,
        saleWindow: jsonOrNull(saleWindowInput(dto.saleWindow)),
      },
    });
    await savePrinters(tx, { accountId: access.accountId, businessId: item.businessId }, { menuItemId: item.id }, dto.printerIds);
    await this.setDeliveryPrices(tx, access, item, dto.deliveryPrices, name);
    if (extraCodes.length) await this.writeBarcodes(tx, access.accountId, dto.businessId, item.id, extraCodes);
    if (dto.suggestedItemIds) await writeSuggestions(tx, item, dto.suggestedItemIds);
    if (dto.tagIds) await writeItemTags(tx, item, dto.tagIds);
    if (dto.fields) await writeItemFields(tx, item, dto.fields);
    if (proposal?.onlyProposer) {
      // Kapalı şube de sayılır: geri açılınca ürün orada satışa çıkmasın.
      const others = await tx.branch.findMany({ where: { businessId: dto.businessId, id: { not: proposal.branchId } }, select: { id: true } });
      await tx.posMenuItemPrice.createMany({ data: others.map((b) => ({ accountId: access.accountId, itemId: item.id, branchId: b.id, available: false, updatedByName: name })) });
    }
    await noteNewItems(tx, { accountId: access.accountId, businessId: dto.businessId }, editor(access, name), [item.id], proposal?.branchId);
    await audit(tx, access, { action: 'pos.item_created', entityType: 'PosMenuItem', entityId: item.id, meta: { name: item.name, price: item.price, ...(item.favorite ? { favorite: true } : {}), ...(item.courseNo ? { courseNo: item.courseNo } : {}), ...(allergens.length ? { allergens } : {}), ...(dto.deliveryPrices?.length ? { deliveryPrices: dto.deliveryPrices } : {}) } });
    return item;
  }

  /** Önerilen ürün katalogda yoksa ve başvuruları geçerliyse döner; ürün açarken de aynı denetim yeniden yapılır. */
  async assertNewItem(tx: Tx, businessId: string, dto: Pick<CreateItemDto, 'name' | 'code' | 'barcode' | 'menuCategoryId'>) {
    await this.checkRefs(tx, businessId, dto);
    await this.assertFreeKey(tx, businessId, productKeyOf(dto.name, dto.code ?? null));
    await this.checkUnique(tx, businessId, null, dto);
  }

  private async assertFreeKey(tx: Tx, businessId: string, productKey: string) {
    const clash = await tx.posMenuItem.findUnique({ where: { businessId_productKey: { businessId, productKey } }, select: { id: true, name: true, archivedAt: true } });
    if (clash) {
      throw new BadRequestException({
        statusCode: 400,
        code: clash.archivedAt ? 'POS_ITEM_ARCHIVED_EXISTS' : 'POS_ITEM_EXISTS',
        itemId: clash.id,
        message: clash.archivedAt ? tmsg('"{name}" arşivde duruyor. Yeni ürün açmak yerine arşivden geri alın (satış geçmişi korunur).', { name: clash.name }) : tmsg('"{name}" zaten katalogda. Ad ya da kodu değiştirin.', { name: clash.name }),
      });
    }
  }

  updateItem(access: Access, id: string, dto: UpdateItemDto) {
    return this.db.run(access, async (tx) => {
      const item = await tx.posMenuItem.findUnique({ where: { id }, include: { prices: true } });
      if (!item) throw new NotFoundException('Ürün bulunamadı.');
      this.assertBusiness(access, item.businessId);
      await this.checkRefs(tx, item.businessId, dto);
      await checkTaxGroup(tx, { accountId: access.accountId, businessId: item.businessId }, dto.fiscalTaxGroupId);
      if (item.fiscalTaxGroupId && dto.fiscalTaxGroupId === undefined && dto.taxRateBp !== undefined && dto.taxRateBp !== item.taxRateBp) {
        throw new BadRequestException('Önce KDV grubu bağlantısını kaldırın.');
      }
      if (dto.menuCategoryId === null && item.menuCategoryId) throw badCategory(tmsg('Ürün kategorisini seçin.'));
      const restoring = dto.archived === false && !!item.archivedAt;
      const extraCodes = dto.barcodes !== undefined ? cleanBarcodes(dto.barcodes) : restoring || dto.barcode !== undefined ? (await tx.posMenuItemBarcode.findMany({ where: { itemId: id }, orderBy: BARCODE_ORDER, select: { barcode: true } })).map((b) => b.barcode) : undefined;
      await this.checkUnique(tx, item.businessId, id, {
        code: dto.code !== undefined ? dto.code : restoring ? item.code : undefined,
        barcode: dto.barcode !== undefined ? dto.barcode : restoring || dto.barcodes !== undefined ? item.barcode : undefined,
        barcodes: extraCodes,
      });
      if ((dto.kind ?? item.kind) === 'SET' && (dto.saleUnit ?? item.saleUnit) === 'LODGING') throw new BadRequestException('Menü ürünü konaklama olamaz.');
      if ((dto.kind ?? item.kind) === 'SET' && (dto.saleUnit ?? item.saleUnit) === 'KG') throw new BadRequestException('Menü ürünü kilogramla satılamaz.');
      const allergens = dto.allergens !== undefined ? allergensInput(dto.allergens) : undefined;
      if (dto.productKey && dto.productKey !== item.productKey) {
        const clash = await tx.posMenuItem.findUnique({ where: { businessId_productKey: { businessId: item.businessId, productKey: dto.productKey } }, select: { id: true, name: true } });
        if (clash) throw new BadRequestException(tmsg('Bu ürün anahtarı "{name}" ürününde kullanılıyor.', { name: clash.name }));
      }
      if (dto.kind && dto.kind !== item.kind) await this.changeKind(tx, item.id, dto.kind);
      const name = await actorName(tx, access);
      // Fiyat versiyonu açıksa yeni fiyat hemen geçmez, açık taslağa yazılır.
      const priceDraft = dto.price !== undefined && dto.price !== item.price && (await priceVersioningOn(tx, item.businessId));
      if (priceDraft) {
        await draftPrice(tx, access, { businessId: item.businessId, itemId: id, branchId: null, price: dto.price!, current: item.price });
        dto = { ...dto, price: undefined };
      }
      const texts = dto.nameI18n !== undefined || dto.descriptionI18n !== undefined ? await lockedTexts(tx, 'pos_menu_items', id) : undefined;
      const descriptions = dto.descriptionI18n !== undefined ? descriptionI18nInput(dto.descriptionI18n, texts?.description) : undefined;
      await lockItems(tx, access.accountId, [id]);
      // Liste baştan yazılır: kilitten önce yazılsaydı aynı anda gelen iki kayıttan biri reddedilirdi.
      if (dto.barcodes !== undefined) await this.writeBarcodes(tx, access.accountId, item.businessId, id, extraCodes!);
      const row = await trackMenu(tx, { accountId: access.accountId, businessId: item.businessId }, editor(access, name, dto.priceReason), [id], () => tx.posMenuItem.update({
        where: { id },
        data: {
          ...(dto.name !== undefined ? { name: dto.name } : {}),
          ...(dto.menuCategoryId !== undefined ? { menuCategoryId: dto.menuCategoryId } : {}),
          ...(dto.productCategoryId !== undefined ? { productCategoryId: dto.productCategoryId } : {}),
          ...(dto.code !== undefined ? { code: dto.code || null } : {}),
          ...(dto.barcode !== undefined ? { barcode: dto.barcode || null } : {}),
          ...(dto.price !== undefined ? { price: dto.price } : {}),
          ...(dto.taxRateBp !== undefined ? { taxRateBp: dto.taxRateBp } : {}),
          fiscalTaxGroupId: dto.fiscalTaxGroupId,
          printLabel: dto.printLabel,
          ...(dto.color !== undefined ? { color: dto.color } : {}),
          ...(dto.active !== undefined ? { active: dto.active } : {}),
          ...(dto.productKey !== undefined ? { productKey: dto.productKey } : {}),
          ...(dto.kind !== undefined ? { kind: dto.kind } : {}),
          ...(dto.saleUnit !== undefined ? { saleUnit: dto.saleUnit } : {}),
          ...(dto.splitOptionsPerUnit !== undefined ? { splitOptionsPerUnit: dto.splitOptionsPerUnit } : {}),
          ...(dto.printAsSingleLine !== undefined ? { printAsSingleLine: dto.printAsSingleLine } : {}),
          ...(dto.openPrice !== undefined ? { openPrice: dto.openPrice } : {}),
          ...(dto.nameI18n !== undefined ? { nameI18n: jsonOrNull(i18nInput(dto.nameI18n, texts?.name)) } : {}),
          ...(dto.archived !== undefined ? { archivedAt: dto.archived ? (item.archivedAt ?? new Date()) : null } : {}),
          ...(dto.courseNo !== undefined ? { courseNo: dto.courseNo } : {}),
          ...(dto.favorite !== undefined ? { favorite: dto.favorite } : {}),
          ...(dto.description !== undefined ? { description: dto.description || null } : {}),
          ...(descriptions !== undefined ? { descriptionI18n: jsonOrNull(descriptions) } : {}),
          ...(allergens !== undefined ? { allergens } : {}),
          ...(dto.calories !== undefined ? { calories: dto.calories } : {}),
          ...(dto.prepMinutes !== undefined ? { prepMinutes: dto.prepMinutes } : {}),
          ...(dto.saleWindow !== undefined ? { saleWindow: jsonOrNull(saleWindowInput(dto.saleWindow)) } : {}),
          updatedByName: name,
        },
      }));
      await savePrinters(tx, { accountId: access.accountId, businessId: item.businessId }, { menuItemId: item.id }, dto.printerIds);
      const deliveryIds = dto.deliveryPrices?.map((p) => p.branchId) ?? [];
      const oldDelivery = deliveryIds.length ? await deliveryPricesOf(tx, id, deliveryIds) : null;
      await this.setDeliveryPrices(tx, access, item, dto.deliveryPrices, name, true);
      const newDelivery = deliveryIds.length ? await deliveryPricesOf(tx, id, deliveryIds) : null;
      // Yukarıdaki güncelleme ürün satırını kilitledi; eşzamanlı iki kayıt sırayla yazar.
      const suggested = dto.suggestedItemIds ? await writeSuggestions(tx, item, dto.suggestedItemIds) : null;
      const tagged = dto.tagIds ? await writeItemTags(tx, item, dto.tagIds) : null;
      const filled = dto.fields ? await writeItemFields(tx, item, dto.fields) : null;
      if (dto.price !== undefined && dto.price !== item.price) {
        // Varsayılan fiyat değişti: kendi fiyatı olmayan şubelerde geçerli fiyat değişir.
        const branches = await tx.branch.findMany({ where: { businessId: item.businessId, archivedAt: null }, select: { id: true } });
        const own = new Set(item.prices.filter((p) => p.price !== null).map((p) => p.branchId));
        const now = new Date();
        await recordPriceChanges(
          tx,
          { accountId: access.accountId, businessId: item.businessId },
          branches
            .filter((b) => !own.has(b.id))
            .map((b) => ({
              branchId: b.id,
              externalId: priceChangeId(item.id, b.id, now.getTime()),
              productName: row.name,
              productCode: row.code,
              category: null,
              oldPrice: item.price,
              newPrice: dto.price!,
              reason: dto.priceReason ?? null,
              changedById: access.membershipId,
              changedByName: name,
              changedAt: now,
            })),
        );
      }
      if (dto.productKey && dto.productKey !== item.productKey) {
        await audit(tx, access, { action: 'pos.item_relinked', entityType: 'PosMenuItem', entityId: id, meta: { before: item.productKey, after: dto.productKey } });
      }
      const moved = row.menuCategoryId !== item.menuCategoryId;
      const categoryName = async (cid: string | null) => (moved && cid ? (await tx.posMenuCategory.findUnique({ where: { id: cid }, select: { name: true } }))?.name ?? null : null);
      const changes = fieldChanges(
        { ...item, saleWindow: windowTextOf(item.saleWindow), descriptionI18n: i18nOf(texts?.description), suggestedItemIds: suggested?.before, tags: tagged?.before, fields: filled?.before, category: await categoryName(item.menuCategoryId) },
        { ...dto, ...(dto.saleWindow !== undefined ? { saleWindow: windowTextOf(row.saleWindow) } : {}), taxRateBp: row.taxRateBp, code: row.code, barcode: row.barcode, category: await categoryName(row.menuCategoryId), suggestedItemIds: suggested?.after, tags: tagged?.after, fields: filled?.after, ...(descriptions !== undefined ? { descriptionI18n: descriptions ?? {} } : {}), ...(allergens !== undefined ? { allergens } : {}), ...(dto.description !== undefined ? { description: dto.description || null } : {}) } as Record<string, unknown>,
        ITEM_AUDIT_KEYS,
      );
      await audit(tx, access, {
        action: dto.archived ? 'pos.item_archived' : restoring ? 'pos.item_restored' : 'pos.item_updated',
        entityType: 'PosMenuItem',
        entityId: id,
        meta: { name: row.name, ...(Object.keys(changes).length ? { changes } : {}), ...(dto.deliveryPrices?.length ? { deliveryPrices: dto.deliveryPrices } : {}), ...(dto.price !== undefined && dto.price !== item.price ? { oldPrice: item.price, newPrice: dto.price } : {}), ...changeRows(deliveryIds.flatMap((branchId) => rowsOf({ branchId, channel: 'DELIVERY' }, { price: oldDelivery!.get(branchId) ?? null }, { price: newDelivery!.get(branchId) ?? null }))) },
      });
      return priceDraft ? { ...row, priceDraft: true } : row;
    });
  }

  /** Ürün ↔ menü ürünü: seçim grupları yalnız ürünlerde, bölümler yalnız menü ürünlerinde (POS-2). */
  private async changeKind(tx: Tx, itemId: string, kind: 'ITEM' | 'SET') {
    if (kind === 'SET') {
      const used = await tx.posSetMenuSlotItem.findFirst({ where: { menuItemId: itemId }, select: { slot: { select: { name: true } } } });
      if (used) throw new BadRequestException(tmsg('Bu ürün "{name}" menü bölümünde bileşen; menünün içine menü konamaz. Önce bölümden çıkarın.', { name: used.slot.name }));
      await tx.posMenuItemOptionGroup.deleteMany({ where: { itemId } });
    } else {
      await tx.posSetMenuItemSlot.deleteMany({ where: { setItemId: itemId } });
    }
  }

  reorderItems(access: Access, dto: ReorderDto) {
    this.assertBusiness(access, dto.businessId);
    return this.db.run(access, async (tx) => {
      await this.ensureBusiness(tx, dto.businessId);
      const rows = await tx.posMenuItem.findMany({ where: { businessId: dto.businessId, id: { in: dto.ids } }, select: { id: true } });
      if (rows.length !== new Set(dto.ids).size) throw new BadRequestException('Sıralamada bu işletmeye ait olmayan ürün var.');
      for (const [i, id] of dto.ids.entries()) await tx.posMenuItem.update({ where: { id }, data: { sortOrder: i } });
      return { ok: true };
    });
  }

  /** Şube fiyatı ve satış durumu. */
  setBranchPrice(access: Access, itemId: string, branchId: string, dto: BranchPriceDto) {
    return this.db.run(access, async (tx) => {
      const branch = await tx.branch.findUnique({ where: { id: branchId }, select: { id: true, businessId: true, archivedAt: true } });
      if (branch && typeof dto.price === 'number') await lockDrafting(tx, branch.businessId);
      await lockItems(tx, access.accountId, [itemId]);
      const item = await tx.posMenuItem.findUnique({ where: { id: itemId }, include: { prices: { where: { branchId } } } });
      if (!item) throw new NotFoundException('Ürün bulunamadı.');
      if (!branch || branch.businessId !== item.businessId || branch.archivedAt) throw new NotFoundException('Şube bulunamadı.');
      if (!access.coversBranch(PERM, branch)) throw new ForbiddenException('Bu şubenin fiyatlarını değiştirme yetkiniz yok.');
      if (dto.taxRateBp != null) await assertBranchTax(tx, item.businessId, dto.taxRateBp, item.kind);
      return (await applyBranchPrices(tx, access, item.businessId, [{ item, branchId, dto }], await actorName(tx, access), true))[0];
    });
  }

  /** Kasadan gelmiş ürünleri kataloğa toplu ekler (eski kasadan geçiş). */
  importItems(access: Access, dto: ImportItemsDto) {
    this.assertBusiness(access, dto.businessId);
    return this.db.run(access, async (tx) => {
      await this.business(tx, access, dto.businessId);
      const existing = new Set((await tx.posMenuItem.findMany({ where: { businessId: dto.businessId }, select: { productKey: true } })).map((i) => i.productKey));
      const name = await actorName(tx, access);
      let created = 0;
      let skipped = 0;
      const max = await tx.posMenuItem.aggregate({ where: { businessId: dto.businessId }, _max: { sortOrder: true } });
      let order = (max._max.sortOrder ?? -1) + 1;
      const added: string[] = [];
      const { defaultRate } = await businessCountry(tx, dto.businessId);
      for (const it of dto.items) {
        if (existing.has(it.productKey)) {
          skipped += 1;
          continue;
        }
        await this.checkRefs(tx, dto.businessId, { menuCategoryId: it.menuCategoryId });
        const productCategoryId = it.menuCategoryId ? ((await tx.posMenuCategory.findUnique({ where: { id: it.menuCategoryId }, select: { productCategoryId: true } }))?.productCategoryId ?? null) : null;
        const { id } = await tx.posMenuItem.create({
          data: { accountId: access.accountId, businessId: dto.businessId, menuCategoryId: it.menuCategoryId ?? null, productCategoryId, name: it.name, productKey: it.productKey, price: it.price, taxRateBp: it.taxRateBp ?? defaultRate, sortOrder: order++, updatedByName: name },
        });
        added.push(id);
        existing.add(it.productKey);
        created += 1;
      }
      await noteNewItems(tx, { accountId: access.accountId, businessId: dto.businessId }, { id: access.membershipId, name }, added);
      await audit(tx, access, { action: 'pos.items_imported', entityType: 'Business', entityId: dto.businessId, meta: { created, skipped } });
      return { created, skipped };
    });
  }

  // ---- Terminal ----

  /** Terminalin satış paketi: kategoriler, şubede satıştaki ürünler (geçerli fiyatla) ve ödeme yöntemleri. */
  terminalPackage(ctx: TerminalCtx, channel = 'TAKEAWAY', opts: { preview?: boolean; /** Ekranın gösterebildiği ayrı fiyatlar. */ priceScopes?: PriceScope[] } = {}) {
    return this.db.run({ accountId: ctx.accountId }, async (tx) => {
      const pricedAt = new Date().toISOString();
      // POS-1b: zamanı gelen ileri tarihli fiyat pakete girmeden uygulanır.
      await applyDuePrices(tx, ctx.accountId, ctx.businessId);
      // M20: açılma zamanı gelen tükendi işareti pakete girmeden kalkar (zamanlayıcı kapalı olsa da).
      if ((await expireStockOuts(tx, ctx.accountId, { branchId: ctx.branchId })).length) this.events.publish(ctx.branchId, { type: 'menu' });
      const [categories, centralItems, barcodes, methods, notes, defs, limits, drafts, packages] = await Promise.all([
        tx.posMenuCategory.findMany({ where: { businessId: ctx.businessId, archivedAt: null }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] }),
        tx.posMenuItem.findMany({
          where: { businessId: ctx.businessId, archivedAt: null, active: true },
          orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
          select: { id: true, menuCategoryId: true, name: true, nameI18n: true, code: true, barcode: true, price: true, taxRateBp: true, color: true, sortOrder: true, active: true, archivedAt: true, saleUnit: true, favorite: true, courseNo: true, imageKey: true, splitOptionsPerUnit: true, printAsSingleLine: true, openPrice: true, productKey: true, saleWindow: true, allergens: true, calories: true },
        }),
        tx.posMenuItemBarcode.findMany({ where: { businessId: ctx.businessId }, orderBy: BARCODE_ORDER, select: { itemId: true, barcode: true } }),
        activePaymentMethods(tx, ctx.accountId, ctx.businessId),
        tx.posNotePreset.findMany({ where: { businessId: ctx.businessId, archivedAt: null }, orderBy: [{ sortOrder: 'asc' }, { text: 'asc' }], select: { id: true, text: true, sortOrder: true, itemIds: true, categoryIds: true } }),
        loadMenuDefs(tx, ctx.businessId, ctx.branchId, null),
        dailyLimits(tx, ctx),
        tx.posMenuItem.groupBy({ by: ['menuCategoryId'], where: { businessId: ctx.businessId, archivedAt: null, active: false } }),
        tx.posItemPackage.findMany({ where: { businessId: ctx.businessId, archivedAt: null }, select: { menuItemId: true } }),
      ]);
      const packageItems = new Set(packages.map((p) => p.menuItemId));
      const items = await inBranchOrder(tx, ctx.branchId, centralItems);
      const ownFavorites = new Map((await branchFavorites(tx, ctx.branchId)).map((f) => [f.itemId, f.favorite]));
      const draftOnly = draftCategories(categories, items, drafts);
      await applyChannel(tx, ctx.branchId, channel, defs);
      // POS-2: seçim grupları bir kez, ürünler kimlikleriyle anar.
      const optionGroups = new Map<string, unknown>();
      const groupIds = (groups: PackageGroup[]) =>
        groups.map((g) => {
          optionGroups.set(g.id, { id: g.id, ...(g.baseGroupId ? { baseGroupId: g.baseGroupId } : {}), name: g.name, prompt: g.prompt ?? null, ...(g.nameI18n ? { nameI18n: g.nameI18n } : {}), ...(g.promptI18n ? { promptI18n: g.promptI18n } : {}), kind: g.kind, minSelect: g.minSelect, maxSelect: g.maxSelect, allowRepeat: g.allowRepeat, options: g.options.filter((o) => o.active || defs.soldOutOptions.has(o.id)).map((o) => ({ id: o.id, name: o.name, priceDelta: o.priceDelta, isDefault: o.isDefault, ...(o.taxRateBp !== undefined ? { taxRateBp: o.taxRateBp } : {}), ...(o.multiplierMilli ? { multiplier: o.multiplierMilli / 1000 } : {}), ...(o.imageUrl ? { imageUrl: o.imageUrl } : {}), ...(defs.soldOutOptions.has(o.id) ? { soldOut: true } : {}) })) });
          // Koşul ürünün bağına özgüdür: grup tanımı ortak, koşul ürünün `conditions` alanında.
          return g.id;
        });
      const live = new Set(categories.map((c) => c.id));
      const barcodesOf = byItem(barcodes);
      const foreignOf = await branchForeign(tx, ctx.branchId);
      const written = (id: string, price: number) => { const foreign = foreignOf(id, price); return foreign ? { foreign } : {}; };
      // Seçenekli üründe satışın birim fiyatı seçenek farkını da taşır; düğme olmaz.
      const typed = await frequentPrices(tx, ctx, items.filter((i) => i.openPrice && !defs.items.get(i.id)?.groups.length).map((i) => i.productKey));
      const chosen = await frequentChoices(tx, ctx, items.filter((i) => defs.items.get(i.id)?.kind !== 'SET' && i.saleUnit !== 'KG' && defs.items.get(i.id)?.groups.length).map((i) => i.id));
      const sellable = items
        .map((i) => ({ i, e: effectivePrice(i, defs.rows.get(i.id)?.prices[0]) }))
        .filter(({ e }) => e.available)
        .map(({ i, e }) => ({
          id: i.id,
          categoryId: i.menuCategoryId && live.has(i.menuCategoryId) ? i.menuCategoryId : null,
          name: i.name,
          nameI18n: i18nOf(i.nameI18n),
          code: i.code,
          barcode: i.barcode,
          price: defs.items.get(i.id)?.price ?? e.price,
          taxRateBp: defs.rows.get(i.id)?.taxRateBp ?? i.taxRateBp,
          color: i.color,
          sortOrder: i.sortOrder,
          // POS-3: şubede tükendi (ekranda pasif, eklenemez).
          soldOut: defs.soldOutItems.has(i.id) || limits.get(i.id)?.remaining === 0,
          ...(limits.has(i.id) ? { dailyLimits: limits.get(i.id)!.limits, dailyRemaining: limits.get(i.id)!.remaining, manualSoldOut: defs.soldOutItems.has(i.id) } : {}),
          ...(defs.remaining.has(i.id) ? { remaining: defs.remaining.get(i.id) } : {}),
          ...written(i.id, defs.items.get(i.id)?.price ?? e.price),
          saleUnit: i.saleUnit,
          // menu2: favori (satış ekranı sekmesi) ve servis sırası.
          ...((ownFavorites.get(i.id) ?? i.favorite) ? { favorite: true } : {}),
          courseNo: i.courseNo ?? null,
          imageUrl: imageUrlOf(i.imageKey),
          // Girilmemiş bilgi "yok" demek değildir: boş liste ve null, ekranda "girilmemiş" yazılır.
          allergens: i.allergens,
          calories: i.calories,
          barcodes: barcodesOf(i.id).map((b) => b.barcode),
          splitOptionsPerUnit: i.splitOptionsPerUnit,
          printAsSingleLine: i.printAsSingleLine,
          // POS-4: açık fiyatlı ürün (satışta fiyat sorulur).
          ...(i.openPrice ? { openPrice: true, ...(typed.get(i.productKey) ? { frequentPrices: typed.get(i.productKey) } : {}) } : {}),
          ...(chosen.has(i.id) ? { frequentChoices: chosen.get(i.id) } : {}),
          // Önceden ödenen paket: yalnız tam adetle ve üyeye satılır.
          ...(packageItems.has(i.id) ? { isPackage: true } : {}),
          // Satış saati: kasa bu saatlerin dışında ürünü kapalı gösterir.
          ...(i.saleWindow ? { saleWindow: i.saleWindow } : {}),
          ...selectionOf(defs.items.get(i.id), groupIds),
        }))
        // Bölümü boş kalan (bileşeni şubede satılmayan ya da tükenen), zorunlu bölümü geçici kapalı ya da
        // alternatif grubunun bütün dalları boşalan set menü satılamaz.
        .filter((i) => i.kind !== 'SET' || setSellable(defs.items.get(i.id)?.slots ?? []))
        // Koşulsuz zorunlu seçim grubu geçici kapalı ürün satılamaz.
        .filter((i) => i.kind === 'SET' || !pausedGroupBlocker(defs.items.get(i.id)?.groups ?? []));
      // Kasada da "yanında" gösterilir; şubede satılmayan öneri yazılmaz.
      const links = await loadSuggestions(tx, ctx.businessId);
      const onSale = new Set(sellable.map((i) => i.id));
      const suggested = (id: string) => (links.get(id) ?? []).filter((x) => onSale.has(x));
      const [byArea, byType] = await Promise.all([areaPrices(tx, ctx.branchId), typePrices(tx, ctx.businessId)]);
      const rates = await tx.posCurrencyRate.findMany({ where: { businessId: ctx.businessId, active: true }, orderBy: { code: 'asc' } });
      const byCenter = await centerMenus(tx, ctx, categories);
      const taxesByCenter = await centerTaxes(tx, ctx, categories);
      const rulesByCenter = await centerRules(tx, ctx);
      const country = await businessCountry(tx, ctx.businessId);
      const currenciesByCenter = rates.length ? await centerCurrencies(tx, ctx) : undefined;
      const body = {
        terminal: { id: ctx.terminalId, name: ctx.terminalName, branchName: ctx.branchName, businessName: ctx.businessName, timezone: ctx.timezone, currency: ctx.currency, acceptsExpectedCurrency: true },
        categories: categories.map((c) => ({ id: c.id, name: c.name, nameI18n: i18nOf(c.nameI18n), color: c.color, sortOrder: c.sortOrder, parentId: c.parentId && live.has(c.parentId) ? c.parentId : null, showOnPos: c.showOnPos && !draftOnly.has(c.id), kind: c.kind, imageUrl: imageUrlOf(c.imageKey), courseNo: c.courseNo ?? null })),
        items: links.size ? sellable.map((i) => { const ids = suggested(i.id); return ids.length ? { ...i, suggestedItemIds: ids } : i; }) : sellable,
        topSellingItemIds: sellableTop(await topSellers(tx, ctx), sellable),
        paymentMethods: methods.map((m) => ({ id: m.id, kind: m.kind, name: m.name, ...methodFlags(m), ...(!this.cardTerminal.available ? { terminalAvailable: false } : {}) })),
        currencyRates: rates.filter((r) => r.code !== currencyCode(ctx.currency)).map((r) => ({ code: r.code, rate: Number(r.rate) })),
        optionGroups: [...optionGroups.values()],
        /** Türkiye dışında ülkenin KDV oranları: menü dışı ürün kesintide de bu oranlarla yazılır. */
        ...(country.code !== 'TR' ? { taxRates: country.rates } : {}),
        /** Bölüme bağlı fiyat listeleri; o bölümün masasında `items` ve seçenek fiyatının yerine geçer. */
        ...(byArea.length ? { areaPrices: byArea } : {}),
        /** Kendi sipariş türüne bağlı listeler; o türdeki adisyonda bölüm fiyatının da önündedir. */
        ...(byType.length ? { typePrices: byType } : {}),
        /** Gelir merkezinde satılmayan kategoriler; adisyonun bölümüne göre. */
        ...(byCenter ? { centerMenus: byCenter } : {}),
        /** Gelir merkezinin kendi KDV oranları; adisyonun bölümüne göre. */
        ...(taxesByCenter ? { centerTaxes: taxesByCenter } : {}),
        /** Gelir merkezinin kendi adisyon kuralları; adisyonun bölümüne göre kasa ayarının yerine geçer. */
        ...(rulesByCenter ? { centerRules: rulesByCenter } : {}),
        /** Gelir merkezinde alınmayan dövizler; adisyonun bölümüne göre. */
        ...(currenciesByCenter ? { centerCurrencies: currenciesByCenter } : {}),
        // u-sadakat-qr 9: en çok kullanılanlar önde, kapsam ürün/kategori kimlikleriyle.
        notePresets: rankNotes(notes, await noteUsage(tx, ctx.accountId, ctx.businessId)).map(packageNote),
      };
      const etag = `"${createHash('sha256').update(JSON.stringify(body)).digest('base64url').slice(0, 22)}"`;
      const version = etag.replace(/"/g, '');
      // M15: kasanın elindeki paket (fiyat versiyonu "ulaştı" durumu). Aynı sürüm dakikada bir kez yazılır.
      if (!opts.preview) {
        const now = new Date();
        await tx.posTerminal.updateMany({
          where: { id: ctx.terminalId, OR: [{ catalogVersion: null }, { catalogVersion: { not: version } }, { catalogFetchedAt: null }, { catalogFetchedAt: { lt: new Date(now.getTime() - 60_000) } }] },
          data: { catalogVersion: version, catalogFetchedAt: now },
        });
        const priceScopes = opts.priceScopes ?? [];
        await tx.posTerminal.updateMany({ where: { id: ctx.terminalId, NOT: { priceScopes: { equals: priceScopes } } }, data: { priceScopes } });
      }
      // Okunduğu an etikete girmez: içerik aynıysa paket yeniden indirilmez, eldeki an da geçerli kalır.
      return { etag, body: { ...body, version, pricedAt } };
    }, { timeoutMs: 15_000 });
  }
}

/** Şubenin oranı işletmede bilinen bir oran olmalı; menü ürününün oranı bileşenlerinden gelir. */
export async function assertBranchTax(tx: Tx, businessId: string, rateBp: number, kind = 'ITEM') {
  if (kind === 'SET') throw new BadRequestException({ statusCode: 400, code: 'POS_SET_TAX', message: tmsg('Menü ürününün KDV oranı bileşenlerinden gelir; oranı bileşenlerde değiştirin.') });
  if (!(await knownTaxRate(tx, businessId, rateBp))) throw new BadRequestException({ statusCode: 400, code: 'POS_TAX_RATE_INVALID', message: tmsg('Bu KDV oranı işletmede tanımlı değil.') });
}

/**
 * Şube fiyatı ve satış durumu, ürün kartındaki kurallarla. Fiyat versiyonu
 * açıksa fiyat taslağa yazılır; satış durumu ve şube fiyatının kaldırılması
 * (merkez fiyatına dönüş) hemen geçer. Değişiklikler sırayla hesaplanır, toplu
 * yazılır; `item.prices` en az o şubenin kaydını taşır. `single`: ürün kartından
 * tek kayıt; bildirimi kişinin art arda kayıtlarıyla birleşir.
 */
export async function applyBranchPrices(tx: Tx, access: CatalogActor, businessId: string, list: { item: PricedItem; branchId: string; dto: BranchPriceDto }[], name: string, single = false) {
  const scope = { accountId: access.accountId, businessId };
  const versioning = list.some((c) => typeof c.dto.price === 'number') && (await priceVersioningOn(tx, businessId));
  const rows = new Map<string, { item: string; branch: string; price: number | null; available: boolean; name: string }>();
  const drafts: Parameters<typeof draftPrices>[3] = [];
  const changes: Parameters<typeof recordPriceChanges>[2] = [];
  const now = Date.now();
  const times = new Map<string, number>();
  const audits: AuditEntry[] = [];
  const taxes = new Map<string, { item: string; branch: string; rate: number | null }>();
  const menu = new MenuChanges();
  const results = list.map(({ item, branchId, dto }) => {
    const itemId = item.id;
    const key = `${itemId}:${branchId}`;
    // Aynı şube bir istekte yeniden gelirse önceki değişikliğin üstüne yazılır.
    const last = rows.get(key);
    const prev = last ?? item.prices.find((p) => p.branchId === branchId);
    const before = effectivePrice(item, prev);
    const priceDraft = versioning && typeof dto.price === 'number' && dto.price !== before.price;
    if (priceDraft) drafts.push({ itemId, branchId, price: dto.price!, current: before.price });
    const price = dto.price !== undefined && !priceDraft ? dto.price : (prev?.price ?? null);
    const available = dto.available !== undefined ? dto.available : (prev?.available ?? true);
    rows.set(key, { item: itemId, branch: branchId, price, available, name });
    const after = effectivePrice(item, { price, available });
    menu.add({ id: access.membershipId, name, reason: dto.priceReason, single: single || 'keyPrefix' in access }, [branchId], itemId, before.available ? before.price : null, after.available ? after.price : null);
    if (after.price !== before.price) {
      // Kayıt kimliği anla tekildir.
      const at = times.has(key) ? times.get(key)! + 1 : now;
      times.set(key, at);
      changes.push({
        branchId,
        externalId: priceChangeId(itemId, branchId, at, true),
        productName: item.name,
        productCode: item.code,
        category: null,
        oldPrice: before.price,
        newPrice: after.price,
        reason: dto.priceReason ?? null,
        changedById: access.membershipId,
        changedByName: name,
        changedAt: new Date(at),
      });
    }
    const oldTax = (taxes.has(key) ? taxes.get(key)!.rate : item.prices.find((p) => p.branchId === branchId)?.taxRateBp) ?? null;
    const tax = dto.taxRateBp !== undefined && dto.taxRateBp !== oldTax ? { before: oldTax, after: dto.taxRateBp } : null;
    if (dto.taxRateBp !== undefined) taxes.set(key, { item: itemId, branch: branchId, rate: dto.taxRateBp });
    audits.push({ action: 'pos.branch_price_set', entityType: 'PosMenuItem', entityId: itemId, meta: { branchId, before, after: { price: after.price, available: after.available }, ...(tax ? { taxRateBp: tax } : {}), ...('keyPrefix' in access ? { via: 'API', keyPrefix: access.keyPrefix } : {}) } });
    return { branchId, price, available, effectivePrice: after.price, ...(dto.taxRateBp !== undefined ? { taxRateBp: dto.taxRateBp } : {}), ...(priceDraft ? { priceDraft: true } : {}) };
  });
  if (drafts.length) await draftPrices(tx, access, businessId, drafts);
  await saveBranchTaxes(tx, access.accountId, [...taxes.values()], name);
  // Fiyatı da satış durumu da varsayılana dönen kayıt silinir; şubenin personel puanı ve KDV oranı aynı satırda durduğundan onları taşıyan kayıt kalır.
  const plain = [...rows.values()].filter((r) => r.price === null && r.available);
  if (plain.length) {
    // `CASE`: istatistiği henüz güncellenmemiş tabloda düz `staff_points IS NULL` tek satır sayılır ve liste her satır için baştan taranır (50.000 kayıtta dakikalar).
    await tx.$executeRaw`
      DELETE FROM pos_menu_item_prices p USING jsonb_to_recordset(${JSON.stringify(plain)}::jsonb) AS v(item uuid, branch uuid)
      WHERE p.item_id = v.item AND p.branch_id = v.branch AND p.account_id = ${access.accountId}::uuid AND CASE WHEN p.staff_points IS NULL AND p.tax_rate_bp IS NULL THEN true ELSE false END`;
    await tx.$executeRaw`
      UPDATE pos_menu_item_prices p SET price = NULL, available = true, updated_by_name = ${name}, updated_at = ${new Date()}::timestamp
      FROM jsonb_to_recordset(${JSON.stringify(plain)}::jsonb) AS v(item uuid, branch uuid)
      WHERE p.item_id = v.item AND p.branch_id = v.branch AND p.account_id = ${access.accountId}::uuid`;
  }
  await saveBranchPrices(tx, access.accountId, [...rows.values()].filter((r) => r.price !== null || !r.available), false);
  await recordPriceChanges(tx, scope, changes);
  await menu.save(tx, scope);
  await auditMany(tx, access, audits);
  return results;
}

/** Satış paketinde ürünün seçim tanımı (POS-2). */
function selectionOf(def: CatalogItem | undefined, groupIds: (groups: PackageGroup[]) => string[]) {
  if (!def) return { kind: 'ITEM' as const, groupIds: [] as string[], conditions: {} as Record<string, string[]>, slots: [] as ReturnType<typeof slotView>[] };
  const groups = packageGroups(def.groups, def.price);
  const hidden = hiddenOf(groups);
  return { kind: def.kind, groupIds: groupIds(groups), conditions: conditionsOf(groups), slots: visibleSlots(def.slots).map((s) => slotView(s, groupIds)), ...(Object.keys(hidden).length ? { hiddenOptions: hidden } : {}) };
}

/** Ürün bağında gizlenen seçenekler { grup: [seçenekler] } (yalnız gizlisi olan grup yazılır). */
function hiddenOf(groups: CatalogGroup[]): Record<string, string[]> {
  return Object.fromEntries(groups.filter((g) => g.hidden?.length).map((g) => [g.id, g.hidden!]));
}

/** POS-2b: koşullu gruplar { grup: [seçenekler] } (koşulsuz grup yazılmaz). */
function conditionsOf(groups: CatalogGroup[]): Record<string, string[]> {
  return Object.fromEntries(groups.filter((g) => g.showWhen?.length).map((g) => [g.id, g.showWhen!]));
}

function slotView(s: CatalogItem['slots'][number], groupIds: (groups: PackageGroup[]) => string[]) {
  return {
    id: s.id,
    name: s.name,
    prompt: s.prompt ?? null,
    ...(s.nameI18n ? { nameI18n: s.nameI18n } : {}),
    ...(s.promptI18n ? { promptI18n: s.promptI18n } : {}),
    minSelect: s.minSelect,
    maxSelect: s.maxSelect,
    allowRepeat: s.allowRepeat,
    alternativeGroup: s.alternativeGroup,
    components: s.components.map((c) => {
      const groups = packageGroups(c.groups, c.listPrice);
      const hidden = hiddenOf(groups);
      return { menuItemId: c.menuItemId, name: c.name, listPrice: c.listPrice, priceDelta: c.priceDelta, isDefault: c.isDefault, taxRateBp: c.taxRateBp, groupIds: groupIds(groups), conditions: conditionsOf(groups), ...(Object.keys(hidden).length ? { hiddenOptions: hidden } : {}) };
    }),
  };
}

/** Yalnız satışa kapalı (taslak) ürünü olan kategoriler: kasada boş sekme olarak durmasın. Hiç ürünü olmayan kategori eskisi gibi görünür. */
export function draftCategories(categories: { id: string; parentId: string | null }[], active: { menuCategoryId: string | null }[], drafts: { menuCategoryId: string | null }[]): Set<string> {
  const parent = new Map(categories.map((c) => [c.id, c.parentId]));
  const chains = (rows: { menuCategoryId: string | null }[]) => {
    const out = new Set<string>();
    for (const r of rows) for (let id = r.menuCategoryId; id && !out.has(id); id = parent.get(id) ?? null) out.add(id);
    return out;
  };
  const selling = chains(active);
  return new Set([...chains(drafts)].filter((id) => !selling.has(id)));
}
