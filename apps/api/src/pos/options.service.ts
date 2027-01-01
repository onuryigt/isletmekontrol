/**
 * POS-2 yönetimi: seçim grupları (seçenek ve porsiyon), set menü slotları,
 * hazır notlar ve bunların ürünlere bağlanması.
 *
 * Hepsi işletmenin kataloğudur; işletmeyi kapsayan POS_MANAGE düzenler.
 * Seçenek, stok reçetesindeki bir opsiyona satış anahtarıyla bağlanır
 * (`stock_recipe_options.sale_key`): satışta stoktan o opsiyonun reçetesi
 * düşer, maliyeti grup listesinde görünür. Silme yoktur, arşivlenir:
 * geçmiş adisyonlar ve raporlar adları kaybetmez.
 */
import { randomUUID } from 'node:crypto';

import { BadRequestException, ForbiddenException, Injectable, NotFoundException, PayloadTooLargeException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { changed, changeRows, rowsOf, type ChangeRow } from '../audit/changes';
import { PrismaService, Tx } from '../db/prisma.service';
import { normKey } from '../sales/parse';
import { seesRecipeCost } from '../stock/cost-access';
import { actorName } from '../stock/stock-common';
import { copyImage, I18nError, i18nOf, imageKeyFor, imageUrlOf, lockedTexts, MAX_ITEM_IMAGE_BYTES, mergeI18n, removeImage, saveImage } from './catalog-extras';
import { recipeCost } from '../stock/stock-calc';
import { loadRecipeData, toShape } from '../stock/stock-recipe-data';
import {
  CopyNameDto,
  CreateNotePresetDto,
  CreateOptionGroupDto,
  CreateSlotDto,
  ItemOptionGroupsDto,
  ItemSetSlotsDto,
  OptionInputDto,
  ReorderDto,
  SlotItemInputDto,
  StockOptionToItemsDto,
  UpdateNotePresetDto,
  UpdateOptionGroupDto,
  UpdateSlotDto,
} from './pos.dto';
import { type BulkGroupsDto, GROUP_BULK_MAX } from './options-extra.dto';
import { assertGroupLimit, GROUP_SELECT_MAX, hasLimits, MULTIPLIER_MAX, rulesInItem } from './item-groups';
import { lockItems } from './price-writer';
import { applyStockOption } from './stock-option-items';
import { NOTE_DAYS, readNoteSuggestions } from './note-suggestions';
import { checkNoteScope, NOTE_TOP, NOTE_USAGE_DAYS, noteUsage } from './note-presets';
import { optionSaleKey, refreshSourceGroups, syncSourceGroup, type SyncResult } from './options-source';
import { tmsg } from '../i18n/msg';
import { detectImage } from '../workforce/task-photo-storage';
import type { ImageUpload } from './catalog-tools.service';
import { escapeLike } from '../db/tr-search';

export { optionSaleKey } from './options-source';

const PERM = 'POS_MANAGE';
const bad = (message: string, code = 'POS_OPTIONS_INVALID') => new BadRequestException({ statusCode: 400, code, message });


export interface GroupRules {
  kind: string;
  minSelect: number;
  maxSelect: number | null;
  allowRepeat: boolean;
}

/** Grup kuralları ve seçenekleri birbiriyle tutarlı mı. */
export function checkGroup(g: GroupRules, options: { name: string; priceDelta: number; isDefault: boolean; active: boolean; barcode?: string | null; taxRateBp?: number | null; multiplierMilli?: number | null }[]) {
  if (g.kind !== 'PORTION' && options.some((o) => o.barcode)) throw bad(tmsg('Barkod yalnız porsiyon (boy) seçeneklerine verilir.'));
  if (g.kind !== 'PORTION' && options.some((o) => o.multiplierMilli != null)) throw bad(tmsg('Çarpan yalnız boyda verilir; seçeneğe ek fiyat girin.'));
  if (g.kind === 'PORTION' && options.some((o) => o.taxRateBp != null)) throw bad(tmsg('Porsiyonun fiyatı ürünün fiyatına katılır; ayrı KDV yalnız seçenekte verilir.'));
  if (g.kind === 'PORTION') {
    if (g.minSelect !== 1 || g.maxSelect !== 1 || g.allowRepeat) throw bad(tmsg('Porsiyon grubunda tam bir seçim yapılır (en az 1, en çok 1, tekrar yok).'));
  } else if (options.some((o) => o.priceDelta < 0)) throw bad(tmsg('Seçeneğin ek fiyatı eksi olamaz (yalnız porsiyonda küçük boy için eksi fark girilebilir).'));
  if (g.maxSelect !== null && g.minSelect > g.maxSelect) throw bad(tmsg('En az seçim en çok seçimden büyük olamaz.'));
  const names = new Set<string>();
  for (const o of options) {
    const k = normKey(o.name);
    if (names.has(k)) throw bad(tmsg('"{name}" grupta iki kez var.', { name: o.name }));
    names.add(k);
  }
  const live = options.filter((o) => o.active);
  if (g.minSelect > 0 && (g.allowRepeat ? live.length === 0 : live.length < g.minSelect)) throw bad(tmsg('Bu grupta en az {minSelect} seçim zorunlu; o kadar açık seçenek ekleyin.', { minSelect: g.minSelect }));
  const defaults = live.filter((o) => o.isDefault).length;
  if (g.maxSelect !== null && defaults > g.maxSelect) throw bad(tmsg('Varsayılan seçenek sayısı en çok seçimi ({maxSelect}) aşıyor.', { maxSelect: g.maxSelect }));
}

/** POS-2b: çok dilli ad girdisi (düzenlemede kayıtlı adlarla birleşir; hatalı girdi 400). */
function names(v: unknown, max = 80, saved?: unknown) {
  try {
    return mergeI18n(saved, v, max);
  } catch (e) {
    if (e instanceof I18nError) throw bad(e.message);
    throw e;
  }
}
const json = (v: object | null) => (v === null ? Prisma.DbNull : (v as Prisma.InputJsonValue));

@Injectable()
export class PosOptionsService {
  constructor(private readonly db: PrismaService) {}

  private assertBusiness(access: Access, businessId: string) {
    if (!access.coversBusiness(PERM, businessId)) throw new ForbiddenException('Bu işletmenin satış kataloğunu düzenleme yetkiniz yok.');
  }

  private async business(tx: Tx, businessId: string) {
    const b = await tx.business.findUnique({ where: { id: businessId }, select: { id: true, archivedAt: true } });
    if (!b || b.archivedAt) throw new NotFoundException('İşletme bulunamadı.');
  }

  private async showCost(tx: Tx, access: Access, businessId: string) {
    return seesRecipeCost(access, await tx.branch.findMany({ where: { businessId, archivedAt: null }, select: { id: true, businessId: true } }));
  }

  // ---- Seçim grupları ----

  /** Gruplar, seçenekleri (stok bağı ve maliyetiyle) ve kullanan ürünler. */
  groups(access: Access, businessId: string) {
    this.assertBusiness(access, businessId);
    return this.db.run(access, async (tx) => {
      await this.business(tx, businessId);
      const readGroups = () => tx.posOptionGroup.findMany({ where: { businessId }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }], include: { options: { where: { archivedAt: null }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] } } });
      const [first, links, data, branchPrices] = await Promise.all([
        readGroups(),
        tx.posMenuItemOptionGroup.findMany({ where: { group: { businessId } }, include: { item: { select: { id: true, name: true, archivedAt: true } } }, orderBy: { sortOrder: 'asc' } }),
        loadRecipeData(tx, businessId),
        tx.posOptionPrice.findMany({ where: { option: { group: { businessId } }, branch: { archivedAt: null } }, select: { optionId: true, branchId: true, priceDelta: true } }),
      ]);
      let groups = first;
      // menu2: kategoriden doldurulan gruplar kategoriyle tutarlı okunur.
      if (await refreshSourceGroups(tx, businessId, groups.filter((g) => !g.archivedAt))) groups = await readGroups();
      const stock = stockOptionIndex(data);
      const showCost = await this.showCost(tx, access, businessId);
      const pricesOf = new Map<string, { branchId: string; priceDelta: number }[]>();
      for (const { optionId, ...p } of branchPrices) pricesOf.set(optionId, [...(pricesOf.get(optionId) ?? []), p]);
      return {
        /** Varsa toplu grup düzenleme ve stok seçeneğinde `removeItemIds` açıktır. */
        bulkMax: GROUP_BULK_MAX,
        /** Varsa ürün bağında en az / en çok seçim (`limits`) yazılabilir; en büyük değer budur. */
        itemLimitMax: GROUP_SELECT_MAX,
        /** Varsa seçeneğe şube fiyatı (`option-groups/:id/branches/:branchId/prices`) ve ayrı KDV (`taxRateBp`) yazılabilir. */
        optionBranchPrices: true,
        multiplierMax: MULTIPLIER_MAX,
        groups: groups.map((g) => ({
          id: g.id,
          name: g.name,
          prompt: g.prompt,
          kind: g.kind,
          minSelect: g.minSelect,
          maxSelect: g.maxSelect,
          allowRepeat: g.allowRepeat,
          sortOrder: g.sortOrder,
          archived: !!g.archivedAt,
          updatedByName: g.updatedByName,
          updatedAt: g.updatedAt,
          nameI18n: i18nOf(g.nameI18n),
          promptI18n: i18nOf(g.promptI18n),
          paused: !!g.pausedAt,
          pausedAt: g.pausedAt,
          sourceCategoryId: g.sourceCategoryId,
          options: g.options.map((o) => {
            const s = stock.get(o.saleKey) ?? null;
            return { id: o.id, name: o.name, nameI18n: i18nOf(o.nameI18n), priceDelta: o.priceDelta, isDefault: o.isDefault, active: o.active, saleKey: o.saleKey, barcode: o.barcode, sourceItemId: o.sourceItemId, taxRateBp: o.taxRateBp, printBill: o.printBill, printKitchen: o.printKitchen, imageUrl: imageUrlOf(o.imageKey), multiplier: o.multiplierMilli === null ? null : o.multiplierMilli / 1000, branchPrices: pricesOf.get(o.id) ?? [], stock: s ? { optionId: s.optionId, label: s.label, cost: showCost ? s.cost : null } : null };
          }),
          items: links.filter((l) => l.groupId === g.id && !l.item.archivedAt).map((l) => ({ id: l.item.id, name: l.item.name, ...(hasLimits(l) ? { minSelect: l.minSelect, maxSelect: l.maxSelect } : {}) })),
        })),
      };
    });
  }

  /** Bağlanabilecek stok reçetesi opsiyonları (menü reçetelerinin grupları). */
  stockOptions(access: Access, businessId: string) {
    this.assertBusiness(access, businessId);
    return this.db.run(access, async (tx) => {
      await this.business(tx, businessId);
      const data = await loadRecipeData(tx, businessId);
      const showCost = await this.showCost(tx, access, businessId);
      return { options: [...stockOptionList(data)].map((o) => (showCost ? o : { ...o, cost: null })) };
    });
  }

  private async syncOptions(tx: Tx, access: Access, groupId: string, groupName: string, input: OptionInputDto[]) {
    const existing = await tx.posOption.findMany({ where: { groupId, archivedAt: null } });
    await this.checkBarcodes(tx, groupId, input);
    const keep = new Set<string>();
    const rows: ChangeRow[] = [];
    const audited = (o: { name: string; priceDelta: number; active: boolean; taxRateBp: number | null; printBill: boolean; printKitchen: boolean }) => ({ name: o.name, priceDelta: o.priceDelta, taxRateBp: o.taxRateBp, active: o.active, printBill: o.printBill, printKitchen: o.printKitchen });
    for (const [i, o] of input.entries()) {
      let saleKey: string | undefined;
      if (o.stockOptionId) saleKey = await this.linkStock(tx, access, o.stockOptionId, optionSaleKey(groupName, o.name));
      const cur = o.id ? existing.find((x) => x.id === o.id) : undefined;
      // menu2: kategoriden gelen seçeneğin adı ürünü izler; fiyat, varsayılan ve durum değişir.
      const named = cur?.sourceItemId ? {} : { name: o.name, ...(o.nameI18n !== undefined ? { nameI18n: json(names(o.nameI18n, 80, cur?.nameI18n)) } : {}) };
      const data = { ...named, priceDelta: o.priceDelta ?? 0, isDefault: o.isDefault ?? false, active: o.active ?? true, sortOrder: i, ...(o.barcode !== undefined ? { barcode: o.barcode || null } : {}), ...(o.taxRateBp !== undefined ? { taxRateBp: o.taxRateBp } : {}), ...(o.multiplier !== undefined ? { multiplierMilli: milliOf(o.multiplier) } : {}), ...(o.printBill !== undefined ? { printBill: o.printBill } : {}), ...(o.printKitchen !== undefined ? { printKitchen: o.printKitchen } : {}) };
      if (o.id) {
        if (!cur) throw bad(tmsg('Seçenek bu gruba ait değil.'));
        keep.add(o.id);
        // Bağ kaldırılırsa seçenek kendi anahtarına döner.
        const nextKey = saleKey ?? (o.stockOptionId === null ? optionSaleKey(groupName, cur.name) : cur.saleKey);
        rows.push(...rowsOf({ item: cur.name }, audited(cur), audited(await tx.posOption.update({ where: { id: o.id }, data: { ...data, saleKey: nextKey } }))));
      } else {
        const made = await tx.posOption.create({ data: { accountId: access.accountId, groupId, saleKey: saleKey ?? optionSaleKey(groupName, o.name), name: o.name, ...data } });
        rows.push(...rowsOf({ item: made.name }, null, audited(made)));
      }
    }
    // Kategoriden gelen seçenek listeden çıkarılarak silinmez (kapatılır); kaynak eşitlemesi yönetir.
    const gone = existing.filter((x) => !keep.has(x.id) && !x.sourceItemId).map((x) => x.id);
    if (gone.length) await tx.posOption.updateMany({ where: { id: { in: gone } }, data: { archivedAt: new Date() } });
    for (const x of existing) if (gone.includes(x.id)) rows.push({ item: x.name, field: 'archived', before: false, after: true });
    return rows;
  }

  /** Porsiyon barkodu: grupta, katalogdaki ürünlerde ve başka porsiyonlarda tekil. */
  private async checkBarcodes(tx: Tx, groupId: string, input: OptionInputDto[]) {
    const codes = input.map((o) => o.barcode).filter((c): c is string => !!c);
    if (!codes.length) return;
    if (new Set(codes).size !== codes.length) throw bad(tmsg('Aynı barkod iki boyda kullanılmış.'));
    const g = await tx.posOptionGroup.findUnique({ where: { id: groupId }, select: { businessId: true } });
    const item = await tx.posMenuItem.findFirst({ where: { businessId: g!.businessId, archivedAt: null, barcode: { in: codes } }, select: { name: true, barcode: true } });
    if (item) throw bad(tmsg('{barcode} barkodu "{name}" ürününde kullanılıyor.', { barcode: item.barcode, name: item.name }));
    // POS-1b: ürünlerin ek barkodları da aynı ad alanında.
    const extra = await tx.posMenuItemBarcode.findFirst({ where: { businessId: g!.businessId, barcode: { in: codes }, item: { archivedAt: null } }, select: { barcode: true, item: { select: { name: true } } } });
    if (extra) throw bad(tmsg('{barcode} barkodu "{name}" ürününde (ek barkod) kullanılıyor.', { barcode: extra.barcode, name: extra.item.name }));
    const keep = input.map((o) => o.id).filter((x): x is string => !!x);
    const other = await tx.posOption.findFirst({ where: { archivedAt: null, barcode: { in: codes }, group: { businessId: g!.businessId }, ...(keep.length ? { id: { notIn: keep } } : {}) }, select: { name: true, barcode: true } });
    if (other) throw bad(tmsg('{barcode} barkodu "{name}" seçeneğinde kullanılıyor.', { barcode: other.barcode, name: other.name }));
  }

  /** Stok opsiyonunun satış anahtarı; yoksa seçeneğin anahtarı opsiyona yazılır. */
  private async linkStock(tx: Tx, access: Access, stockOptionId: string, fallbackKey: string): Promise<string> {
    const so = await tx.stockRecipeOption.findUnique({ where: { id: stockOptionId }, include: { recipe: { select: { businessId: true, name: true, kind: true, archivedAt: true } } } });
    if (!so || so.recipe.kind !== 'MENU' || so.recipe.archivedAt) throw bad(tmsg('Stok reçetesi opsiyonu bulunamadı.'));
    if (so.saleKey) return so.saleKey;
    await tx.stockRecipeOption.update({ where: { id: so.id }, data: { saleKey: fallbackKey } });
    await audit(tx, access, { action: 'pos.option_stock_linked', entityType: 'StockRecipeOption', entityId: so.id, meta: { recipe: so.recipe.name, option: so.name, saleKey: fallbackKey } });
    return fallbackKey;
  }

  createGroup(access: Access, dto: CreateOptionGroupDto) {
    this.assertBusiness(access, dto.businessId);
    return this.db.run(access, async (tx) => {
      await this.business(tx, dto.businessId);
      const rules = normalizeRules(dto.kind ?? 'OPTION', dto.minSelect, dto.maxSelect, dto.allowRepeat);
      const source = dto.sourceCategoryId ?? null;
      await this.checkSource(tx, dto.businessId, rules.kind, source);
      // Kaynaklı grupta kurallar eşitlemeden sonra (kategorinin ürünleriyle) denetlenir.
      if (!source) checkGroup(rules, dto.options.map(optionRule));
      const max = await tx.posOptionGroup.aggregate({ where: { businessId: dto.businessId }, _max: { sortOrder: true } });
      const name = await actorName(tx, access);
      const g = await tx.posOptionGroup.create({
        data: { accountId: access.accountId, businessId: dto.businessId, name: dto.name, prompt: dto.prompt || null, nameI18n: json(names(dto.nameI18n, 60)), promptI18n: json(names(dto.promptI18n, 120)), ...rules, sourceCategoryId: source, sortOrder: (max._max.sortOrder ?? -1) + 1, updatedByName: name },
      });
      await this.syncOptions(tx, access, g.id, g.name, dto.options);
      await audit(tx, access, { action: 'pos.option_group_created', entityType: 'PosOptionGroup', entityId: g.id, meta: { name: g.name, kind: g.kind, options: dto.options.length, ...(source ? { sourceCategoryId: source } : {}) } });
      const sync = source ? await this.finishSource(tx, access, g.id, rules) : null;
      return { id: g.id, ...(sync ? { sync } : {}) };
    });
  }

  updateGroup(access: Access, id: string, dto: UpdateOptionGroupDto) {
    return this.db.run(access, (tx) => this.updateGroupIn(tx, access, id, dto));
  }

  private async updateGroupIn(tx: Tx, access: Access, id: string, dto: UpdateOptionGroupDto) {
    // Ürünlerin grup sayısı aynı anda gelen başka bir bağlamayla sınırı aşmasın.
    if (dto.itemIds?.length) await lockItems(tx, access.accountId, [...new Set(dto.itemIds)]);
    // Grup okunmadan önce kilitlenir: aynı anda yazılan şube fiyatı ve ürün sınırı burada denetlenen kuralın dışında kalmaz.
    await tx.$executeRaw`SELECT id FROM pos_option_groups WHERE account_id = ${access.accountId}::uuid AND id = ${id}::uuid FOR NO KEY UPDATE`;
    const g = await tx.posOptionGroup.findUnique({ where: { id }, include: { options: { where: { archivedAt: null } } } });
    if (!g) throw new NotFoundException('Seçim grubu bulunamadı.');
    this.assertBusiness(access, g.businessId);
    const kind = dto.kind ?? g.kind;
    const rules = normalizeRules(kind, dto.minSelect ?? (dto.kind === 'PORTION' ? 1 : g.minSelect), dto.maxSelect !== undefined ? dto.maxSelect : dto.kind === 'PORTION' ? 1 : g.maxSelect, dto.allowRepeat ?? (dto.kind === 'PORTION' ? false : g.allowRepeat));
    const source = dto.sourceCategoryId !== undefined ? dto.sourceCategoryId : g.sourceCategoryId;
    if (dto.sourceCategoryId !== undefined || dto.kind) await this.checkSource(tx, g.businessId, rules.kind, source);
    if (!source) checkGroup(rules, dto.options ? dto.options.map(optionRule) : g.options.map((o) => ({ ...o, taxRateBp: null, multiplierMilli: null })));
    if (rules.kind !== 'PORTION' && g.kind === 'PORTION') {
      const minus = { option: { groupId: id }, priceDelta: { lt: 0 } };
      if (await tx.posOptionPrice.count({ where: { ...minus, option: { groupId: id, archivedAt: null }, branch: { archivedAt: null } } })) {
        throw bad(tmsg('Bir şubede eksi fark girilmiş; porsiyonu seçeneğe çevirmeden önce şube fiyatlarını kaldırın.'));
      }
      // Kapatılmış şubenin fiyatı ekranda görünmez ve kaldırılamaz; şube yeniden açılırsa merkez fiyatıyla başlar.
      await tx.posOptionPrice.deleteMany({ where: minus });
    }
    // Kaynak kaldırıldı: kategoriden gelen açık seçenekler elle seçeneğe döner (adı artık düzenlenir).
    if (g.sourceCategoryId && !source) await tx.posOption.updateMany({ where: { groupId: id, archivedAt: null, sourceItemId: { not: null } }, data: { sourceItemId: null } });
    const name = await actorName(tx, access);
    const texts = dto.nameI18n !== undefined || dto.promptI18n !== undefined ? await lockedTexts(tx, 'pos_option_groups', id) : undefined;
    await tx.posOptionGroup.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name } : {}),
        ...(dto.prompt !== undefined ? { prompt: dto.prompt || null } : {}),
        ...(dto.nameI18n !== undefined ? { nameI18n: json(names(dto.nameI18n, 60, texts?.name)) } : {}),
        ...(dto.promptI18n !== undefined ? { promptI18n: json(names(dto.promptI18n, 120, texts?.prompt)) } : {}),
        ...rules,
        ...(dto.archived !== undefined ? { archivedAt: dto.archived ? (g.archivedAt ?? new Date()) : null } : {}),
        ...(dto.sourceCategoryId !== undefined ? { sourceCategoryId: dto.sourceCategoryId } : {}),
        updatedByName: name,
      },
    });
    const optionRows = dto.options ? await this.syncOptions(tx, access, id, dto.name ?? g.name, dto.options) : [];
    const sync = source ? await this.finishSource(tx, access, id, rules) : null;
    if (dto.itemIds) {
      const items = await tx.posMenuItem.findMany({ where: { id: { in: dto.itemIds }, businessId: g.businessId }, select: { id: true, kind: true, name: true } });
      if (items.length !== new Set(dto.itemIds).size) throw bad(tmsg('Listede bu işletmeye ait olmayan ürün var.'));
      const set = items.find((i) => i.kind === 'SET');
      if (set) throw bad(tmsg('{name} menü ürünü: seçim grubu bileşenlerine bağlanır.', { name: set.name }));
      const current = await tx.posMenuItemOptionGroup.findMany({ where: { groupId: id }, select: { itemId: true } });
      const want = new Set(dto.itemIds);
      const drop = current.filter((c) => !want.has(c.itemId)).map((c) => c.itemId);
      if (drop.length) await tx.posMenuItemOptionGroup.deleteMany({ where: { groupId: id, itemId: { in: drop } } });
      const have = new Set(current.map((c) => c.itemId));
      const nameOf = new Map(items.map((i) => [i.id, i.name]));
      for (const itemId of new Set(dto.itemIds.filter((x) => !have.has(x)))) {
        const last = await tx.posMenuItemOptionGroup.aggregate({ where: { itemId }, _max: { sortOrder: true }, _count: true });
        assertGroupLimit(nameOf.get(itemId)!, last._count, last._count + 1);
        await tx.posMenuItemOptionGroup.create({ data: { accountId: access.accountId, itemId, groupId: id, sortOrder: (last._max.sortOrder ?? -1) + 1 } });
      }
    }
    // Porsiyonda ürüne özgü sınır olmaz (tek seçimdir).
    if (rules.kind === 'PORTION' && g.kind !== 'PORTION') await tx.posMenuItemOptionGroup.updateMany({ where: { groupId: id }, data: { minSelect: null, maxSelect: null } });
    if (rules.kind === 'PORTION') await tx.posOption.updateMany({ where: { groupId: id, taxRateBp: { not: null } }, data: { taxRateBp: null } });
    else if (g.kind === 'PORTION') await tx.posOption.updateMany({ where: { groupId: id, multiplierMilli: { not: null } }, data: { multiplierMilli: null } });
    // Düzenlenen grup, ürün başına gizleme ya da sınır yüzünden seçilemez hâle gelmemeli.
    if (dto.options || dto.minSelect !== undefined || dto.maxSelect !== undefined || dto.kind || dto.allowRepeat !== undefined || sync) {
      const links = await tx.posMenuItemOptionGroup.findMany({
        where: { accountId: access.accountId, groupId: id, OR: [{ hiddenOptionIds: { isEmpty: false } }, { minSelect: { not: null } }, { maxSelect: { not: null } }] },
        select: { itemId: true, hiddenOptionIds: true, minSelect: true, maxSelect: true, item: { select: { name: true } } },
      });
      if (links.length) {
        const options = await tx.posOption.findMany({ where: { accountId: access.accountId, groupId: id, archivedAt: null }, select: { id: true, active: true } });
        for (const link of links) {
          const hidden = link.hiddenOptionIds.filter((oid) => options.some((o) => o.id === oid));
          checkItemRules({ ...rules, name: dto.name ?? g.name, options }, { ...link, hiddenOptionIds: hidden }, link.item.name);
          if (hidden.length !== link.hiddenOptionIds.length) {
            await tx.posMenuItemOptionGroup.update({ where: { itemId_groupId: { itemId: link.itemId, groupId: id } }, data: { hiddenOptionIds: hidden } });
          }
        }
      }
    }
    await audit(tx, access, { action: dto.archived ? 'pos.option_group_archived' : 'pos.option_group_updated', entityType: 'PosOptionGroup', entityId: id, meta: { name: dto.name ?? g.name, ...(dto.sourceCategoryId !== undefined ? { sourceCategoryId: dto.sourceCategoryId } : {}), ...changed({ ...g, archived: !!g.archivedAt }, { name: dto.name, archived: dto.archived, kind: rules.kind, minSelect: rules.minSelect, maxSelect: rules.maxSelect }), ...changeRows(optionRows) } });
    return { id, ...(sync ? { sync } : {}) };
  }

  /** menu2: kaynak kategori bu işletmenin açık kategorisi mi; porsiyon grubu kategoriden doldurulmaz. */
  private async checkSource(tx: Tx, businessId: string, kind: string, categoryId: string | null) {
    if (!categoryId) return;
    if (kind === 'PORTION') throw bad(tmsg('Porsiyon (boy) grubu kategoriden doldurulmaz; seçenek grubu seçin.'));
    const c = await tx.posMenuCategory.findUnique({ where: { id: categoryId }, select: { businessId: true, archivedAt: true } });
    if (!c || c.businessId !== businessId || c.archivedAt) throw bad(tmsg('Kaynak kategori bulunamadı.'));
  }

  /** Kaynaklı grubu eşitler, sonra grup kurallarını kategorinin seçenekleriyle denetler. */
  private async finishSource(tx: Tx, access: Access, groupId: string, rules: GroupRules): Promise<SyncResult> {
    const sync = await syncSourceGroup(tx, groupId, access);
    const live = await tx.posOption.findMany({ where: { groupId, archivedAt: null }, select: { name: true, priceDelta: true, isDefault: true, active: true, barcode: true, taxRateBp: true, multiplierMilli: true } });
    checkGroup(rules, live);
    return sync;
  }

  /** menu2 "Şimdi eşitle": kaynak kategorideki değişiklikleri hemen seçeneklere yansıtır. */
  syncGroupSource(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const g = await tx.posOptionGroup.findUnique({ where: { id }, select: { businessId: true, sourceCategoryId: true, archivedAt: true } });
      if (!g) throw new NotFoundException('Seçim grubu bulunamadı.');
      this.assertBusiness(access, g.businessId);
      if (!g.sourceCategoryId) throw bad(tmsg('Bu grup kategoriden doldurulmuyor.'));
      if (g.archivedAt) throw bad(tmsg('Arşivli grup eşitlenmez; önce arşivden çıkarın.'));
      return syncSourceGroup(tx, id, access);
    });
  }

  /** Grubun kopyası (seçenekler ve stok bağlarıyla; ürün bağları kopyalanmaz). */
  copyGroup(access: Access, id: string, dto: CopyNameDto = {}) {
    return this.db.run(access, async (tx) => {
      const g = await tx.posOptionGroup.findUnique({ where: { id }, include: { options: { where: { archivedAt: null }, orderBy: { sortOrder: 'asc' }, include: { prices: { where: { branch: { archivedAt: null } } } } } } });
      if (!g) throw new NotFoundException('Seçim grubu bulunamadı.');
      this.assertBusiness(access, g.businessId);
      const max = await tx.posOptionGroup.aggregate({ where: { businessId: g.businessId }, _max: { sortOrder: true } });
      const copy = await tx.posOptionGroup.create({
        data: { accountId: access.accountId, businessId: g.businessId, name: dto.name?.trim() || `${g.name} (kopya)`.slice(0, 60), prompt: g.prompt, nameI18n: g.nameI18n ?? Prisma.DbNull, promptI18n: g.promptI18n ?? Prisma.DbNull, kind: g.kind, minSelect: g.minSelect, maxSelect: g.maxSelect, allowRepeat: g.allowRepeat, sourceCategoryId: g.sourceCategoryId, sortOrder: (max._max.sortOrder ?? -1) + 1, updatedByName: await actorName(tx, access) },
      });
      // Barkod kopyalanmaz (tekil olmalı). Kategoriden gelen seçenek kaynağıyla kopyalanır.
      const prices: Prisma.PosOptionPriceCreateManyInput[] = [];
      for (const o of g.options) {
        const made = await tx.posOption.create({ data: { accountId: access.accountId, groupId: copy.id, name: o.name, nameI18n: o.nameI18n ?? Prisma.DbNull, priceDelta: o.priceDelta, isDefault: o.isDefault, active: o.active, saleKey: o.saleKey, sortOrder: o.sortOrder, sourceItemId: o.sourceItemId, taxRateBp: o.taxRateBp, multiplierMilli: o.multiplierMilli, printBill: o.printBill, printKitchen: o.printKitchen, imageKey: await copyImage(access.accountId, o.imageKey) } });
        prices.push(...o.prices.map((p) => ({ accountId: access.accountId, optionId: made.id, branchId: p.branchId, priceDelta: p.priceDelta, updatedByName: p.updatedByName })));
      }
      if (prices.length) await tx.posOptionPrice.createMany({ data: prices });
      await audit(tx, access, { action: 'pos.option_group_copied', entityType: 'PosOptionGroup', entityId: copy.id, meta: { from: g.id, name: copy.name } });
      return { id: copy.id };
    });
  }

  /** Seçeneğin görseli: misafir menüsü ve kioskta adının yanında durur. */
  async setOptionImage(access: Access, id: string, file: ImageUpload | undefined) {
    if (!file?.buffer?.length) throw new BadRequestException('Görsel seçin.');
    if (file.buffer.length > MAX_ITEM_IMAGE_BYTES) throw new PayloadTooLargeException({ statusCode: 413, code: 'FILE_TOO_LARGE', message: 'Ürün görseli en fazla 2 MB olabilir.' });
    const image = detectImage(file.buffer);
    if (!image) throw bad(tmsg('Yalnızca JPEG, PNG ya da WebP görsel yüklenebilir.'), 'PHOTO_TYPE');
    // Önce yetki ve seçenek denetlenir, dosya sonra yazılır.
    await this.db.run(access, (tx) => this.liveOption(tx, access, id));
    const key = imageKeyFor(access.accountId, randomUUID(), image.ext);
    await saveImage(key, file.buffer);
    try {
      await removeImage(await this.db.run(access, (tx) => this.writeOptionImage(tx, access, id, key)));
    } catch (e) {
      await removeImage(key);
      throw e;
    }
    return { imageUrl: imageUrlOf(key) };
  }

  async removeOptionImage(access: Access, id: string) {
    await removeImage(await this.db.run(access, (tx) => this.writeOptionImage(tx, access, id, null)));
    return { imageUrl: null };
  }

  private async liveOption(tx: Tx, access: Access, id: string) {
    const o = await tx.posOption.findFirst({ where: { id, archivedAt: null }, select: { name: true, imageKey: true, group: { select: { id: true, name: true, businessId: true } } } });
    if (!o) throw new NotFoundException('Seçenek bulunamadı.');
    this.assertBusiness(access, o.group.businessId);
    return o;
  }

  /** Anahtarı değiştirir, eski dosyanın anahtarını döndürür. */
  private async writeOptionImage(tx: Tx, access: Access, id: string, key: string | null) {
    await tx.$executeRaw`SELECT id FROM pos_options WHERE account_id = ${access.accountId}::uuid AND id = ${id}::uuid FOR NO KEY UPDATE`;
    const o = await this.liveOption(tx, access, id);
    if (o.imageKey === key) return null;
    await tx.posOption.update({ where: { id }, data: { imageKey: key } });
    await audit(tx, access, { action: key ? 'pos.option_image_set' : 'pos.option_image_removed', entityType: 'PosOptionGroup', entityId: o.group.id, meta: { name: o.group.name, option: o.name } });
    return o.imageKey;
  }

  /**
   * Grubu geçici kapatır ya da yeniden satışa açar (arşivlemeden). Kapalı
   * isteğe bağlı grup satışta sorulmaz; zorunlu gruba bağlı ürün satılamaz.
   * Arşivli grup kapatılamaz; durum değişmiyorsa kayıt ve günlük yazılmaz.
   */
  setGroupPaused(access: Access, id: string, paused: boolean) {
    return this.db.run(access, (tx) => this.setGroupPausedIn(tx, access, id, paused));
  }

  private async setGroupPausedIn(tx: Tx, access: Access, id: string, paused: boolean) {
    const g = await tx.posOptionGroup.findUnique({ where: { id }, select: { id: true, name: true, businessId: true, archivedAt: true, pausedAt: true } });
    if (!g) throw new NotFoundException('Seçim grubu bulunamadı.');
    this.assertBusiness(access, g.businessId);
    if (paused && g.archivedAt) throw bad(tmsg('Arşivli grup geçici kapatılamaz; önce arşivden çıkarın.'));
    if (paused === !!g.pausedAt) return { id, paused, pausedAt: g.pausedAt };
    const row = await tx.posOptionGroup.update({ where: { id }, data: { pausedAt: paused ? new Date() : null, updatedByName: await actorName(tx, access) }, select: { pausedAt: true } });
    await audit(tx, access, { action: paused ? 'pos.option_group_paused' : 'pos.option_group_resumed', entityType: 'PosOptionGroup', entityId: id, meta: { name: g.name } });
    return { id, paused, pausedAt: row.pausedAt };
  }

  /**
   * Seçili grupların ortak alanlarını ve sırasını tek işlemde değiştirir; bir
   * grup kurala uymazsa hiçbiri değişmez, yanıt o grubu söyler. `reorder`:
   * seçilenler `ids` sırasıyla, listede şimdi durdukları yerlere dizilir;
   * seçilmeyenlerin yeri değişmez.
   */
  bulkGroups(access: Access, dto: BulkGroupsDto) {
    this.assertBusiness(access, dto.businessId);
    return this.db.run(access, async (tx) => {
      await this.business(tx, dto.businessId);
      const { paused, ...set } = dto.set ?? {};
      const fields = (Object.keys(set) as (keyof typeof set)[]).filter((f) => set[f] !== undefined);
      if (!fields.length && paused === undefined && !dto.reorder) throw bad(tmsg('Değiştirilecek alanı seçin.'), 'POS_BULK_EMPTY');
      await tx.$executeRaw`SELECT id FROM pos_option_groups WHERE account_id = ${access.accountId}::uuid AND business_id = ${dto.businessId}::uuid ORDER BY id FOR NO KEY UPDATE`;
      const all = await tx.posOptionGroup.findMany({ where: { businessId: dto.businessId }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }, { id: 'asc' }] });
      const byId = new Map(all.map((g) => [g.id, g]));
      if (dto.ids.some((id) => !byId.has(id))) throw new NotFoundException('Seçim grubu bulunamadı.');
      let changed = 0;
      for (const id of dto.ids) {
        const g = byId.get(id)!;
        const now = { minSelect: g.minSelect, maxSelect: g.maxSelect, allowRepeat: g.allowRepeat, prompt: g.prompt, archived: !!g.archivedAt };
        const diff = fields.filter((f) => now[f] !== (f === 'prompt' ? set.prompt || null : set[f]));
        const pause = paused !== undefined && paused !== !!g.pausedAt;
        if (!diff.length && !pause) continue;
        try {
          if (diff.length) await this.updateGroupIn(tx, access, id, Object.fromEntries(diff.map((f) => [f, set[f]])));
          if (pause) await this.setGroupPausedIn(tx, access, id, paused);
        } catch (e) {
          // Hangi grubun engellediği yanıtta görünür.
          if (e instanceof BadRequestException) throw new BadRequestException({ ...(e.getResponse() as object), groupId: id, groupName: g.name });
          throw e;
        }
        changed += 1;
      }
      let moved = 0;
      if (dto.reorder) {
        const picked = new Set(dto.ids);
        const queue = [...dto.ids];
        const order = all.map((g) => (picked.has(g.id) ? queue.shift()! : g.id));
        moved = order.filter((id, i) => id !== all[i].id).length;
        if (moved) {
          await tx.$executeRaw`
            UPDATE pos_option_groups g SET sort_order = v.at, updated_at = ${new Date()}::timestamp
            FROM jsonb_to_recordset(${JSON.stringify(order.map((id, at) => ({ id, at })))}::jsonb) AS v(id uuid, at int)
            WHERE g.id = v.id AND g.account_id = ${access.accountId}::uuid AND g.sort_order <> v.at`;
          await audit(tx, access, { action: 'pos.option_groups_reordered', entityType: 'Business', entityId: dto.businessId, meta: { moved, ids: dto.ids } });
        }
      }
      return { selected: dto.ids.length, changed, unchanged: dto.ids.length - changed, moved };
    }, { timeoutMs: 60_000 });
  }

  reorderGroups(access: Access, dto: ReorderDto) {
    this.assertBusiness(access, dto.businessId);
    return this.db.run(access, async (tx) => {
      await this.business(tx, dto.businessId);
      const rows = await tx.posOptionGroup.findMany({ where: { businessId: dto.businessId, id: { in: dto.ids } }, select: { id: true } });
      if (rows.length !== new Set(dto.ids).size) throw bad(tmsg('Sıralamada bu işletmeye ait olmayan grup var.'));
      for (const [i, id] of dto.ids.entries()) await tx.posOptionGroup.update({ where: { id }, data: { sortOrder: i } });
      return { ok: true };
    });
  }

  /** Ürünün seçim grupları (tam liste, sırasıyla). */
  setItemGroups(access: Access, itemId: string, dto: ItemOptionGroupsDto) {
    return this.db.run(access, async (tx) => {
      const item = await tx.posMenuItem.findUnique({ where: { id: itemId }, select: { id: true, businessId: true, kind: true, name: true } });
      if (!item) throw new NotFoundException('Ürün bulunamadı.');
      this.assertBusiness(access, item.businessId);
      if (item.kind === 'SET' && dto.groupIds.length) throw bad(tmsg('Menü ürününe seçim grubu bağlanmaz; grupları bileşen ürünlere bağlayın.'));
      await lockItems(tx, access.accountId, [itemId]);
      // Grubun türü ve sınırı, ürünün kendi sınırı denetlenirken değişmesin.
      if (dto.groupIds.length) await tx.$executeRaw`SELECT id FROM pos_option_groups WHERE account_id = ${access.accountId}::uuid AND id = ANY(${dto.groupIds}::uuid[]) ORDER BY id FOR SHARE`;
      const groups = await tx.posOptionGroup.findMany({ where: { id: { in: dto.groupIds }, businessId: item.businessId }, select: { id: true } });
      if (groups.length !== new Set(dto.groupIds).size) throw bad(tmsg('Listede bu işletmeye ait olmayan grup var.'));
      const ordered = [...new Set(dto.groupIds)];
      const conditions = await this.checkConditions(tx, ordered, dto.conditions ?? []);
      // Gizlenen seçenekler: verilmezse var olan bağlardaki gizlemeler korunur (eski istemci silmesin).
      const saved = await tx.posMenuItemOptionGroup.findMany({ where: { itemId, accountId: access.accountId }, select: { groupId: true, hiddenOptionIds: true, hiddenBranchIds: true, minSelect: true, maxSelect: true } });
      const kept = saved.filter((l) => ordered.includes(l.groupId));
      const limits = this.groupLimits(ordered, dto.limits ?? kept.filter(hasLimits));
      const hidden = await this.checkItemGroups(tx, ordered, item.name, dto.hidden ?? kept.filter((l) => l.hiddenOptionIds.length).map((l) => ({ groupId: l.groupId, optionIds: l.hiddenOptionIds })), limits);
      await tx.posMenuItemOptionGroup.deleteMany({ where: { itemId } });
      for (const [i, groupId] of ordered.entries()) await tx.posMenuItemOptionGroup.create({ data: { accountId: access.accountId, itemId, groupId, sortOrder: i, showWhenOptionIds: conditions.get(groupId) ?? [], hiddenOptionIds: hidden.get(groupId) ?? [], hiddenBranchIds: kept.find((l) => l.groupId === groupId)?.hiddenBranchIds ?? [], ...limits.get(groupId) } });
      await audit(tx, access, { action: 'pos.item_option_groups_set', entityType: 'PosMenuItem', entityId: itemId, meta: { name: item.name, groups: dto.groupIds.length, conditional: conditions.size, hidden: [...hidden.values()].reduce((a, v) => a + v.length, 0), ...(limits.size ? { limits: Object.fromEntries(limits) } : {}) } });
      return { itemId, groupIds: ordered, conditions: Object.fromEntries(conditions), hidden: Object.fromEntries(hidden), limits: Object.fromEntries(limits) };
    });
  }

  /** Ürüne özgü sınırlar: yalnız ürünün gruplarına, her gruba bir kez; iki alanı da boş olan yazılmaz. */
  private groupLimits(ordered: string[], input: { groupId: string; minSelect?: number | null; maxSelect?: number | null }[]) {
    const out = new Map<string, { minSelect: number | null; maxSelect: number | null }>();
    const seen = new Set<string>();
    for (const l of input) {
      if (!ordered.includes(l.groupId)) throw bad(tmsg('Sınır, ürüne bağlı olmayan bir grup için verilmiş.'));
      if (seen.has(l.groupId)) throw bad(tmsg('Bir grubun sınırı iki kez verilmiş.'));
      seen.add(l.groupId);
      if (hasLimits(l)) out.set(l.groupId, { minSelect: l.minSelect ?? null, maxSelect: l.maxSelect ?? null });
    }
    return out;
  }

  /**
   * Ürün bağında seçenek gizleme (Kardo `product_variants/override_activity`
   * karşılığı): gizlenen seçenek bu üründe sorulmaz, başka üründe görünür.
   * Bu üründe geçerli en az seçim kadar açık seçenek kalmalı.
   */
  private async checkItemGroups(tx: Tx, ordered: string[], itemName: string, input: { groupId: string; optionIds: string[] }[], limits: Map<string, { minSelect: number | null; maxSelect: number | null }>) {
    const out = new Map<string, string[]>();
    if (!input.length && !limits.size) return out;
    const groups = await tx.posOptionGroup.findMany({ where: { id: { in: ordered } }, include: { options: { where: { archivedAt: null }, select: { id: true, active: true } } } });
    const byId = new Map(groups.map((g) => [g.id, g]));
    const seen = new Set<string>();
    for (const h of input) {
      const g = byId.get(h.groupId);
      if (!g) throw bad(tmsg('Gizleme, ürüne bağlı olmayan bir grup için verilmiş.'));
      if (seen.has(h.groupId)) throw bad(tmsg('Bir grubun gizlemesi iki kez verilmiş.'));
      seen.add(h.groupId);
      const ids = [...new Set(h.optionIds)];
      if (ids.some((id) => !g.options.some((o) => o.id === id))) throw bad(tmsg('Gizlenen seçenek bu grupta yok.'));
      if (ids.length) out.set(h.groupId, ids);
    }
    for (const id of new Set([...out.keys(), ...limits.keys()])) {
      const g = byId.get(id)!;
      if (g.kind === 'PORTION' && limits.has(id)) throw bad(tmsg('{name} porsiyon (boy) grubu: ürün başına sınır verilmez, tek seçim yapılır.', { name: g.name }));
      checkItemRules(g, { hiddenOptionIds: out.get(id) ?? [], minSelect: null, maxSelect: null, ...limits.get(id) }, itemName);
    }
    return out;
  }

  /**
   * POS-2b koşullu seçim: grup, üründe kendisinden ÖNCE gelen bir grubun
   * seçeneklerinden biri seçilince sorulur ("Soslu seçilirse Sos grubu").
   * Döngü olmaz, satış ekranı grupları sırayla açar.
   */
  private async checkConditions(tx: Tx, ordered: string[], input: { groupId: string; showWhenOptionIds: string[] }[]) {
    const out = new Map<string, string[]>();
    if (!input.length) return out;
    const options = await tx.posOption.findMany({ where: { groupId: { in: ordered }, archivedAt: null }, select: { id: true, groupId: true } });
    const groupOf = new Map(options.map((o) => [o.id, o.groupId]));
    for (const c of input) {
      const at = ordered.indexOf(c.groupId);
      if (at < 0) throw bad(tmsg('Koşul, ürüne bağlı olmayan bir grup için verilmiş.'));
      if (out.has(c.groupId)) throw bad(tmsg('Bir grubun koşulu iki kez verilmiş.'));
      const ids = [...new Set(c.showWhenOptionIds)];
      for (const id of ids) {
        const g = groupOf.get(id);
        if (!g) throw bad(tmsg('Koşuldaki seçenek bu ürünün gruplarında yok.'));
        const gi = ordered.indexOf(g);
        if (gi >= at) throw bad(tmsg('Koşul yalnız üründe daha önce sorulan bir grubun seçeneğine bağlanır.'));
      }
      if (ids.length) out.set(c.groupId, ids);
    }
    return out;
  }

  /**
   * POS-2b: stok kartından "ürünlere seçenek olarak ekle" (Kardo'daki stoklu
   * ürün akışı). Seçilen ürünlere bir seçenek (ör. "Ekstra cheddar") eklenir:
   * grup yoksa açılır, ürünlere bağlanır; her ürünün menü reçetesine (yoksa
   * açılır) aynı satış anahtarlı bir reçete opsiyonu ve stok satırı yazılır.
   * Böylece seçim satılınca o ürünün reçetesindeki miktar stoktan düşer.
   */
  addStockOption(access: Access, dto: StockOptionToItemsDto) {
    this.assertBusiness(access, dto.businessId);
    return this.db.run(access, async (tx) => {
      await this.business(tx, dto.businessId);
      return applyStockOption(tx, access, dto);
    }, { timeoutMs: 60_000 });
  }

  // ---- Set menü slotları ----

  slots(access: Access, businessId: string) {
    this.assertBusiness(access, businessId);
    return this.db.run(access, async (tx) => {
      await this.business(tx, businessId);
      const [slots, links] = await Promise.all([
        tx.posSetMenuSlot.findMany({ where: { businessId }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }], include: { items: { orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }], include: { menuItem: { select: { name: true, price: true, archivedAt: true } } } } } }),
        tx.posSetMenuItemSlot.findMany({ where: { slot: { businessId } }, include: { setItem: { select: { id: true, name: true, archivedAt: true } } } }),
      ]);
      return {
        slots: slots.map((s) => ({
          id: s.id,
          name: s.name,
          prompt: s.prompt,
          minSelect: s.minSelect,
          maxSelect: s.maxSelect,
          allowRepeat: s.allowRepeat,
          sourceCategoryId: s.sourceCategoryId,
          nameI18n: i18nOf(s.nameI18n),
          promptI18n: i18nOf(s.promptI18n),
          sortOrder: s.sortOrder,
          archived: !!s.archivedAt,
          paused: !!s.pausedAt,
          pausedAt: s.pausedAt,
          updatedByName: s.updatedByName,
          items: s.items.map((i) => ({ menuItemId: i.menuItemId, name: i.menuItem.name, listPrice: i.menuItem.price, archived: !!i.menuItem.archivedAt, priceDelta: i.priceDelta, isDefault: i.isDefault, active: i.active })),
          usedBy: links.filter((l) => l.slotId === s.id && !l.setItem.archivedAt).map((l) => ({ id: l.setItem.id, name: l.setItem.name, alternativeGroup: l.alternativeGroup })),
        })),
      };
    });
  }

  private async checkSlot(tx: Tx, businessId: string, f: { minSelect: number; maxSelect: number; sourceCategoryId?: string | null; items?: SlotItemInputDto[] }) {
    if (f.minSelect > f.maxSelect) throw bad(tmsg('En az seçim en çok seçimden büyük olamaz.'));
    if (f.sourceCategoryId) {
      const c = await tx.posMenuCategory.findUnique({ where: { id: f.sourceCategoryId }, select: { businessId: true, archivedAt: true } });
      if (!c || c.businessId !== businessId || c.archivedAt) throw bad(tmsg('Kaynak kategori bulunamadı.'));
    }
    if (f.items?.length) {
      const ids = f.items.map((i) => i.menuItemId);
      if (new Set(ids).size !== ids.length) throw bad(tmsg('Aynı ürün bölümde iki kez var.'));
      const rows = await tx.posMenuItem.findMany({ where: { id: { in: ids }, businessId }, select: { id: true, kind: true, name: true } });
      if (rows.length !== ids.length) throw bad(tmsg('Bileşenlerde bu işletmeye ait olmayan ürün var.'));
      const set = rows.find((r) => r.kind === 'SET');
      if (set) throw bad(tmsg('{name} menü ürünü; menünün içine menü konamaz.', { name: set.name }));
      const defaults = f.items.filter((i) => i.isDefault && i.active !== false).length;
      if (defaults > f.maxSelect) throw bad(tmsg('Varsayılan bileşen sayısı en çok seçimi ({maxSelect}) aşıyor.', { maxSelect: f.maxSelect }));
    }
  }

  private async syncSlotItems(tx: Tx, access: Access, slotId: string, items: SlotItemInputDto[]) {
    await tx.posSetMenuSlotItem.deleteMany({ where: { slotId } });
    for (const [i, it] of items.entries()) {
      await tx.posSetMenuSlotItem.create({ data: { accountId: access.accountId, slotId, menuItemId: it.menuItemId, priceDelta: it.priceDelta ?? 0, isDefault: it.isDefault ?? false, active: it.active ?? true, sortOrder: i } });
    }
  }

  createSlot(access: Access, dto: CreateSlotDto) {
    this.assertBusiness(access, dto.businessId);
    return this.db.run(access, async (tx) => {
      await this.business(tx, dto.businessId);
      const f = { minSelect: dto.minSelect ?? 1, maxSelect: dto.maxSelect ?? Math.max(1, dto.minSelect ?? 1), sourceCategoryId: dto.sourceCategoryId ?? null, items: dto.items ?? [] };
      await this.checkSlot(tx, dto.businessId, f);
      const max = await tx.posSetMenuSlot.aggregate({ where: { businessId: dto.businessId }, _max: { sortOrder: true } });
      const s = await tx.posSetMenuSlot.create({
        data: { accountId: access.accountId, businessId: dto.businessId, name: dto.name, prompt: dto.prompt || null, nameI18n: json(names(dto.nameI18n, 60)), promptI18n: json(names(dto.promptI18n, 120)), minSelect: f.minSelect, maxSelect: f.maxSelect, allowRepeat: dto.allowRepeat ?? false, sourceCategoryId: f.sourceCategoryId, sortOrder: (max._max.sortOrder ?? -1) + 1, updatedByName: await actorName(tx, access) },
      });
      await this.syncSlotItems(tx, access, s.id, f.items);
      await audit(tx, access, { action: 'pos.set_slot_created', entityType: 'PosSetMenuSlot', entityId: s.id, meta: { name: s.name } });
      return { id: s.id };
    });
  }

  updateSlot(access: Access, id: string, dto: UpdateSlotDto) {
    return this.db.run(access, async (tx) => {
      const s = await tx.posSetMenuSlot.findUnique({ where: { id } });
      if (!s) throw new NotFoundException('Menü bölümü bulunamadı.');
      this.assertBusiness(access, s.businessId);
      const f = { minSelect: dto.minSelect ?? s.minSelect, maxSelect: dto.maxSelect ?? s.maxSelect, sourceCategoryId: dto.sourceCategoryId !== undefined ? dto.sourceCategoryId : s.sourceCategoryId, items: dto.items };
      await this.checkSlot(tx, s.businessId, f);
      const texts = dto.nameI18n !== undefined || dto.promptI18n !== undefined ? await lockedTexts(tx, 'pos_set_menu_slots', id) : undefined;
      await tx.posSetMenuSlot.update({
        where: { id },
        data: {
          ...(dto.name !== undefined ? { name: dto.name } : {}),
          ...(dto.prompt !== undefined ? { prompt: dto.prompt || null } : {}),
          ...(dto.nameI18n !== undefined ? { nameI18n: json(names(dto.nameI18n, 60, texts?.name)) } : {}),
          ...(dto.promptI18n !== undefined ? { promptI18n: json(names(dto.promptI18n, 120, texts?.prompt)) } : {}),
          minSelect: f.minSelect,
          maxSelect: f.maxSelect,
          ...(dto.allowRepeat !== undefined ? { allowRepeat: dto.allowRepeat } : {}),
          sourceCategoryId: f.sourceCategoryId,
          ...(dto.archived !== undefined ? { archivedAt: dto.archived ? (s.archivedAt ?? new Date()) : null } : {}),
          ...(dto.paused !== undefined ? { pausedAt: dto.paused ? (s.pausedAt ?? new Date()) : null } : {}),
          updatedByName: await actorName(tx, access),
        },
      });
      if (dto.items) await this.syncSlotItems(tx, access, id, dto.items);
      await audit(tx, access, { action: dto.archived ? 'pos.set_slot_archived' : dto.paused !== undefined && dto.paused !== !!s.pausedAt ? (dto.paused ? 'pos.set_slot_paused' : 'pos.set_slot_resumed') : 'pos.set_slot_updated', entityType: 'PosSetMenuSlot', entityId: id, meta: { name: dto.name ?? s.name } });
      return { id };
    });
  }

  copySlot(access: Access, id: string, dto: CopyNameDto = {}) {
    return this.db.run(access, async (tx) => {
      const s = await tx.posSetMenuSlot.findUnique({ where: { id }, include: { items: { orderBy: { sortOrder: 'asc' } } } });
      if (!s) throw new NotFoundException('Menü bölümü bulunamadı.');
      this.assertBusiness(access, s.businessId);
      const max = await tx.posSetMenuSlot.aggregate({ where: { businessId: s.businessId }, _max: { sortOrder: true } });
      const copy = await tx.posSetMenuSlot.create({
        data: { accountId: access.accountId, businessId: s.businessId, name: dto.name?.trim() || `${s.name} (kopya)`.slice(0, 60), prompt: s.prompt, nameI18n: s.nameI18n ?? Prisma.DbNull, promptI18n: s.promptI18n ?? Prisma.DbNull, minSelect: s.minSelect, maxSelect: s.maxSelect, allowRepeat: s.allowRepeat, sourceCategoryId: s.sourceCategoryId, sortOrder: (max._max.sortOrder ?? -1) + 1, updatedByName: await actorName(tx, access) },
      });
      await this.syncSlotItems(tx, access, copy.id, s.items);
      await audit(tx, access, { action: 'pos.set_slot_copied', entityType: 'PosSetMenuSlot', entityId: copy.id, meta: { from: s.id, name: copy.name } });
      return { id: copy.id };
    });
  }

  reorderSlots(access: Access, dto: ReorderDto) {
    this.assertBusiness(access, dto.businessId);
    return this.db.run(access, async (tx) => {
      await this.business(tx, dto.businessId);
      const rows = await tx.posSetMenuSlot.findMany({ where: { businessId: dto.businessId, id: { in: dto.ids } }, select: { id: true } });
      if (rows.length !== new Set(dto.ids).size) throw bad(tmsg('Sıralamada bu işletmeye ait olmayan bölüm var.'));
      for (const [i, id] of dto.ids.entries()) await tx.posSetMenuSlot.update({ where: { id }, data: { sortOrder: i } });
      return { ok: true };
    });
  }

  /** Menü ürününün bölümleri (tam liste, sırasıyla) ve alternatif grupları. */
  setItemSlots(access: Access, itemId: string, dto: ItemSetSlotsDto) {
    return this.db.run(access, async (tx) => {
      const item = await tx.posMenuItem.findUnique({ where: { id: itemId }, select: { id: true, businessId: true, kind: true, name: true } });
      if (!item) throw new NotFoundException('Ürün bulunamadı.');
      this.assertBusiness(access, item.businessId);
      if (item.kind !== 'SET') throw bad(tmsg('Önce ürünü menü ürünü yapın.'));
      const ids = dto.slots.map((s) => s.slotId);
      if (new Set(ids).size !== ids.length) throw bad(tmsg('Aynı bölüm iki kez eklenmiş.'));
      const slots = await tx.posSetMenuSlot.findMany({ where: { id: { in: ids }, businessId: item.businessId }, select: { id: true } });
      if (slots.length !== ids.length) throw bad(tmsg('Listede bu işletmeye ait olmayan bölüm var.'));
      const alt = new Map<string, number>();
      for (const s of dto.slots) if (s.alternativeGroup?.trim()) alt.set(s.alternativeGroup.trim(), (alt.get(s.alternativeGroup.trim()) ?? 0) + 1);
      const lonely = [...alt].find(([, n]) => n < 2);
      if (lonely) throw bad(tmsg('"{lonely}" alternatif grubunda tek bölüm var; alternatif için en az iki bölüm aynı adı taşımalı.', { lonely: lonely[0] }));
      await tx.posSetMenuItemSlot.deleteMany({ where: { setItemId: itemId } });
      for (const [i, s] of dto.slots.entries()) await tx.posSetMenuItemSlot.create({ data: { accountId: access.accountId, setItemId: itemId, slotId: s.slotId, alternativeGroup: s.alternativeGroup?.trim() || null, sortOrder: i } });
      await audit(tx, access, { action: 'pos.item_set_slots_set', entityType: 'PosMenuItem', entityId: itemId, meta: { name: item.name, slots: ids.length } });
      return { itemId, slots: dto.slots.map((s) => ({ slotId: s.slotId, alternativeGroup: s.alternativeGroup?.trim() || null })) };
    });
  }

  // ---- Hazır notlar ----

  notes(access: Access, businessId: string) {
    this.assertBusiness(access, businessId);
    return this.db.run(access, async (tx) => {
      await this.business(tx, businessId);
      const rows = await tx.posNotePreset.findMany({ where: { businessId }, orderBy: [{ sortOrder: 'asc' }, { text: 'asc' }] });
      // u-sadakat-qr 9: son 30 günde kaç satırda kullanıldı (satış ekranında öne çıkma bununla).
      const usage = await noteUsage(tx, access.accountId, businessId);
      return { usageDays: NOTE_USAGE_DAYS, top: NOTE_TOP, suggestions: true, notes: rows.map((n) => ({ ...noteView(n), uses: usage.get(n.id) ?? 0 })) };
    });
  }

  /** Kasada sık yazılan ama hazır notu olmayan notlar ve kullanılmayan hazır notlar. */
  noteSuggestions(access: Access, businessId: string) {
    this.assertBusiness(access, businessId);
    return this.db.run(access, async (tx) => {
      await this.business(tx, businessId);
      const { timezone } = await tx.business.findUniqueOrThrow({ where: { id: businessId }, select: { timezone: true } });
      return { days: NOTE_DAYS, ...await readNoteSuggestions(tx, { accountId: access.accountId, businessId, timezone }) };
    }, { timeoutMs: 20_000 });
  }

  createNote(access: Access, dto: CreateNotePresetDto) {
    this.assertBusiness(access, dto.businessId);
    return this.db.run(access, async (tx) => {
      await this.business(tx, dto.businessId);
      await this.uniqueNote(tx, dto.businessId, dto.text, null);
      const itemIds = dto.itemIds ?? [], categoryIds = dto.categoryIds ?? [];
      await checkNoteScope(tx, dto.businessId, itemIds, categoryIds);
      const max = await tx.posNotePreset.aggregate({ where: { businessId: dto.businessId }, _max: { sortOrder: true } });
      const n = await tx.posNotePreset.create({ data: { accountId: access.accountId, businessId: dto.businessId, text: dto.text, sortOrder: (max._max.sortOrder ?? -1) + 1, itemIds, categoryIds } });
      await audit(tx, access, { action: 'pos.note_preset_created', entityType: 'PosNotePreset', entityId: n.id, meta: { text: n.text, itemIds: itemIds.length, categoryIds: categoryIds.length } });
      return { ...noteView(n), uses: 0 };
    });
  }

  private async uniqueNote(tx: Tx, businessId: string, text: string, exceptId: string | null) {
    const hit = await tx.posNotePreset.findFirst({ where: { businessId, archivedAt: null, text: { equals: escapeLike(text), mode: 'insensitive' }, ...(exceptId ? { id: { not: exceptId } } : {}) }, select: { id: true } });
    if (hit) throw bad(tmsg('Bu not zaten listede.'));
  }

  updateNote(access: Access, id: string, dto: UpdateNotePresetDto) {
    return this.db.run(access, async (tx) => {
      const n = await tx.posNotePreset.findUnique({ where: { id } });
      if (!n) throw new NotFoundException('Not bulunamadı.');
      this.assertBusiness(access, n.businessId);
      const restoring = dto.archived === false && !!n.archivedAt;
      if (dto.text !== undefined || restoring) await this.uniqueNote(tx, n.businessId, dto.text ?? n.text, id);
      if (dto.itemIds !== undefined || dto.categoryIds !== undefined) await checkNoteScope(tx, n.businessId, dto.itemIds ?? [], dto.categoryIds ?? []);
      const row = await tx.posNotePreset.update({
        where: { id },
        data: {
          ...(dto.text !== undefined ? { text: dto.text } : {}), ...(dto.archived !== undefined ? { archivedAt: dto.archived ? (n.archivedAt ?? new Date()) : null } : {}),
          ...(dto.itemIds !== undefined ? { itemIds: dto.itemIds } : {}), ...(dto.categoryIds !== undefined ? { categoryIds: dto.categoryIds } : {}),
        },
      });
      await audit(tx, access, { action: dto.archived ? 'pos.note_preset_archived' : 'pos.note_preset_updated', entityType: 'PosNotePreset', entityId: id, meta: { text: row.text, itemIds: row.itemIds.length, categoryIds: row.categoryIds.length } });
      return noteView(row);
    });
  }

  reorderNotes(access: Access, dto: ReorderDto) {
    this.assertBusiness(access, dto.businessId);
    return this.db.run(access, async (tx) => {
      await this.business(tx, dto.businessId);
      const rows = await tx.posNotePreset.findMany({ where: { businessId: dto.businessId, id: { in: dto.ids } }, select: { id: true } });
      if (rows.length !== new Set(dto.ids).size) throw bad(tmsg('Sıralamada bu işletmeye ait olmayan not var.'));
      for (const [i, id] of dto.ids.entries()) await tx.posNotePreset.update({ where: { id }, data: { sortOrder: i } });
      return { ok: true };
    });
  }
}

/** Panel listesindeki hazır not. */
function noteView(n: { id: string; text: string; sortOrder: number; archivedAt: Date | null; itemIds: string[]; categoryIds: string[] }) {
  return { id: n.id, text: n.text, sortOrder: n.sortOrder, archived: !!n.archivedAt, itemIds: n.itemIds, categoryIds: n.categoryIds };
}

export function checkVisible(g: GroupRules & { name: string; options: { id: string; active: boolean }[] }, ids: string[]) {
  const live = g.options.filter((o) => o.active && !ids.includes(o.id)).length;
  const min = g.kind === 'PORTION' ? 1 : g.minSelect;
  if (min > 0 && (g.allowRepeat ? live === 0 : live < min)) throw bad(tmsg('{name} zorunlu; bu üründe en az {min} seçenek açık kalmalı.', { name: g.name, min }));
  if (ids.length >= g.options.length) throw bad(tmsg('{name}: bütün seçenekler gizlenemez; grubu üründen kaldırın.', { name: g.name }));
}

/** Grubun bu üründe (kendi sınırı ve gizlenenleriyle) seçilebilir kaldığını denetler. */
export function checkItemRules(group: GroupRules & { name: string; options: { id: string; active: boolean }[] }, link: { hiddenOptionIds: string[]; minSelect: number | null; maxSelect: number | null }, itemName: string) {
  const g = rulesInItem(group, link);
  if (g.maxSelect !== null && g.minSelect > g.maxSelect) throw bad(tmsg('{item}: {name} için en az seçim ({min}) en çok seçimden ({max}) büyük olamaz.', { item: itemName, name: g.name, min: g.minSelect, max: g.maxSelect }));
  if (link.hiddenOptionIds.length || (g.minSelect > 0 && g !== group)) checkVisible(g, link.hiddenOptionIds);
}

export function normalizeRules(kind: string, minSelect: number | undefined, maxSelect: number | null | undefined, allowRepeat: boolean | undefined): GroupRules {
  if (kind === 'PORTION') return { kind, minSelect: minSelect ?? 1, maxSelect: maxSelect === undefined ? 1 : maxSelect, allowRepeat: allowRepeat ?? false };
  return { kind: 'OPTION', minSelect: minSelect ?? 0, maxSelect: maxSelect === undefined ? 1 : maxSelect, allowRepeat: allowRepeat ?? false };
}

const optionRule = (o: OptionInputDto) => ({ name: o.name, priceDelta: o.priceDelta ?? 0, isDefault: o.isDefault ?? false, active: o.active ?? true, barcode: o.barcode ?? null, taxRateBp: o.taxRateBp ?? null, multiplierMilli: milliOf(o.multiplier) });

function milliOf(multiplier: number | null | undefined): number | null {
  return multiplier == null ? null : Math.round(multiplier * 1000);
}

type RecipeData = Awaited<ReturnType<typeof loadRecipeData>>;

/** Menü reçetelerinin opsiyonları: kimlik, okunur ad ("Latte › Süt › Yulaf"), satış anahtarı ve maliyet. */
function* stockOptionList(data: RecipeData) {
  for (const r of data.menuByKey.values()) {
    if (r.archivedAt || r.ignored) continue;
    const c = recipeCost(toShape(r), data.lookup);
    for (const g of r.groups) for (const o of g.options) yield { id: o.id, label: `${r.name} › ${g.name} › ${o.name}`, saleKey: o.saleKey, cost: c.optionCosts[o.id] ?? null };
  }
}

function stockOptionIndex(data: RecipeData) {
  const out = new Map<string, { optionId: string; label: string; cost: number | null }>();
  for (const o of stockOptionList(data)) if (o.saleKey && !out.has(o.saleKey)) out.set(o.saleKey, { optionId: o.id, label: o.label, cost: o.cost });
  return out;
}
