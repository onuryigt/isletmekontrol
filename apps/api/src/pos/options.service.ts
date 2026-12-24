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
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { normKey } from '../sales/parse';
import { seesRecipeCost } from '../stock/cost-access';
import { actorName, unitMap, unitsFor } from '../stock/stock-common';
import { lockUnits } from '../stock/stock-unit-change';
import { convertQuantity, dec, UnitMismatchError } from '../stock/stock';
import { I18nError, i18nOf, lockedTexts, mergeI18n } from './catalog-extras';
import { grossQuantity, recipeCost } from '../stock/stock-calc';
import { lockRows } from '../stock/stock-locks';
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
import { checkNoteScope, NOTE_TOP, NOTE_USAGE_DAYS, noteUsage } from './note-presets';
import { optionSaleKey, refreshSourceGroups, syncSourceGroup, type SyncResult } from './options-source';
import { tmsg } from '../i18n/msg';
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
export function checkGroup(g: GroupRules, options: { name: string; priceDelta: number; isDefault: boolean; active: boolean; barcode?: string | null }[]) {
  if (g.kind !== 'PORTION' && options.some((o) => o.barcode)) throw bad(tmsg('Barkod yalnız porsiyon (boy) seçeneklerine verilir.'));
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
      const [first, links, data] = await Promise.all([
        readGroups(),
        tx.posMenuItemOptionGroup.findMany({ where: { group: { businessId } }, include: { item: { select: { id: true, name: true, archivedAt: true } } }, orderBy: { sortOrder: 'asc' } }),
        loadRecipeData(tx, businessId),
      ]);
      let groups = first;
      // menu2: kategoriden doldurulan gruplar kategoriyle tutarlı okunur.
      if (await refreshSourceGroups(tx, businessId, groups.filter((g) => !g.archivedAt))) groups = await readGroups();
      const stock = stockOptionIndex(data);
      const showCost = await this.showCost(tx, access, businessId);
      return {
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
            return { id: o.id, name: o.name, nameI18n: i18nOf(o.nameI18n), priceDelta: o.priceDelta, isDefault: o.isDefault, active: o.active, saleKey: o.saleKey, barcode: o.barcode, sourceItemId: o.sourceItemId, stock: s ? { optionId: s.optionId, label: s.label, cost: showCost ? s.cost : null } : null };
          }),
          items: links.filter((l) => l.groupId === g.id && !l.item.archivedAt).map((l) => ({ id: l.item.id, name: l.item.name })),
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
    for (const [i, o] of input.entries()) {
      let saleKey: string | undefined;
      if (o.stockOptionId) saleKey = await this.linkStock(tx, access, o.stockOptionId, optionSaleKey(groupName, o.name));
      const cur = o.id ? existing.find((x) => x.id === o.id) : undefined;
      // menu2: kategoriden gelen seçeneğin adı ürünü izler; fiyat, varsayılan ve durum değişir.
      const named = cur?.sourceItemId ? {} : { name: o.name, ...(o.nameI18n !== undefined ? { nameI18n: json(names(o.nameI18n, 80, cur?.nameI18n)) } : {}) };
      const data = { ...named, priceDelta: o.priceDelta ?? 0, isDefault: o.isDefault ?? false, active: o.active ?? true, sortOrder: i, ...(o.barcode !== undefined ? { barcode: o.barcode || null } : {}) };
      if (o.id) {
        if (!cur) throw bad(tmsg('Seçenek bu gruba ait değil.'));
        keep.add(o.id);
        // Bağ kaldırılırsa seçenek kendi anahtarına döner.
        const nextKey = saleKey ?? (o.stockOptionId === null ? optionSaleKey(groupName, cur.name) : cur.saleKey);
        await tx.posOption.update({ where: { id: o.id }, data: { ...data, saleKey: nextKey } });
      } else {
        await tx.posOption.create({ data: { accountId: access.accountId, groupId, saleKey: saleKey ?? optionSaleKey(groupName, o.name), name: o.name, ...data } });
      }
    }
    // Kategoriden gelen seçenek listeden çıkarılarak silinmez (kapatılır); kaynak eşitlemesi yönetir.
    const gone = existing.filter((x) => !keep.has(x.id) && !x.sourceItemId).map((x) => x.id);
    if (gone.length) await tx.posOption.updateMany({ where: { id: { in: gone } }, data: { archivedAt: new Date() } });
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
    return this.db.run(access, async (tx) => {
      const g = await tx.posOptionGroup.findUnique({ where: { id }, include: { options: { where: { archivedAt: null } } } });
      if (!g) throw new NotFoundException('Seçim grubu bulunamadı.');
      this.assertBusiness(access, g.businessId);
      const kind = dto.kind ?? g.kind;
      const rules = normalizeRules(kind, dto.minSelect ?? (dto.kind === 'PORTION' ? 1 : g.minSelect), dto.maxSelect !== undefined ? dto.maxSelect : dto.kind === 'PORTION' ? 1 : g.maxSelect, dto.allowRepeat ?? (dto.kind === 'PORTION' ? false : g.allowRepeat));
      const source = dto.sourceCategoryId !== undefined ? dto.sourceCategoryId : g.sourceCategoryId;
      if (dto.sourceCategoryId !== undefined || dto.kind) await this.checkSource(tx, g.businessId, rules.kind, source);
      if (!source) checkGroup(rules, dto.options ? dto.options.map(optionRule) : g.options);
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
      if (dto.options) await this.syncOptions(tx, access, id, dto.name ?? g.name, dto.options);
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
        for (const itemId of dto.itemIds.filter((x) => !have.has(x))) {
          const last = await tx.posMenuItemOptionGroup.aggregate({ where: { itemId }, _max: { sortOrder: true } });
          await tx.posMenuItemOptionGroup.create({ data: { accountId: access.accountId, itemId, groupId: id, sortOrder: (last._max.sortOrder ?? -1) + 1 } });
        }
      }
      // Düzenlenen grup, ürün başına gizleme yüzünden seçilemez hâle gelmemeli.
      if (dto.options || dto.minSelect !== undefined || dto.kind || dto.allowRepeat !== undefined || sync) {
        const links = await tx.posMenuItemOptionGroup.findMany({
          where: { accountId: access.accountId, groupId: id, hiddenOptionIds: { isEmpty: false } },
          select: { itemId: true, hiddenOptionIds: true },
        });
        if (links.length) {
          const options = await tx.posOption.findMany({ where: { accountId: access.accountId, groupId: id, archivedAt: null }, select: { id: true, active: true } });
          for (const link of links) {
            const hidden = link.hiddenOptionIds.filter((oid) => options.some((o) => o.id === oid));
            if (hidden.length) checkVisible({ ...rules, name: g.name, options }, hidden);
            if (hidden.length !== link.hiddenOptionIds.length) {
              await tx.posMenuItemOptionGroup.update({ where: { itemId_groupId: { itemId: link.itemId, groupId: id } }, data: { hiddenOptionIds: hidden } });
            }
          }
        }
      }
      await audit(tx, access, { action: dto.archived ? 'pos.option_group_archived' : 'pos.option_group_updated', entityType: 'PosOptionGroup', entityId: id, meta: { name: dto.name ?? g.name, ...(dto.sourceCategoryId !== undefined ? { sourceCategoryId: dto.sourceCategoryId } : {}) } });
      return { id, ...(sync ? { sync } : {}) };
    });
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
    const live = await tx.posOption.findMany({ where: { groupId, archivedAt: null }, select: { name: true, priceDelta: true, isDefault: true, active: true, barcode: true } });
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
      const g = await tx.posOptionGroup.findUnique({ where: { id }, include: { options: { where: { archivedAt: null }, orderBy: { sortOrder: 'asc' } } } });
      if (!g) throw new NotFoundException('Seçim grubu bulunamadı.');
      this.assertBusiness(access, g.businessId);
      const max = await tx.posOptionGroup.aggregate({ where: { businessId: g.businessId }, _max: { sortOrder: true } });
      const copy = await tx.posOptionGroup.create({
        data: { accountId: access.accountId, businessId: g.businessId, name: dto.name?.trim() || `${g.name} (kopya)`.slice(0, 60), prompt: g.prompt, nameI18n: g.nameI18n ?? Prisma.DbNull, promptI18n: g.promptI18n ?? Prisma.DbNull, kind: g.kind, minSelect: g.minSelect, maxSelect: g.maxSelect, allowRepeat: g.allowRepeat, sourceCategoryId: g.sourceCategoryId, sortOrder: (max._max.sortOrder ?? -1) + 1, updatedByName: await actorName(tx, access) },
      });
      // Barkod kopyalanmaz (tekil olmalı). Kategoriden gelen seçenek kaynağıyla kopyalanır.
      for (const o of g.options) await tx.posOption.create({ data: { accountId: access.accountId, groupId: copy.id, name: o.name, nameI18n: o.nameI18n ?? Prisma.DbNull, priceDelta: o.priceDelta, isDefault: o.isDefault, active: o.active, saleKey: o.saleKey, sortOrder: o.sortOrder, sourceItemId: o.sourceItemId } });
      await audit(tx, access, { action: 'pos.option_group_copied', entityType: 'PosOptionGroup', entityId: copy.id, meta: { from: g.id, name: copy.name } });
      return { id: copy.id };
    });
  }

  /**
   * Grubu geçici kapatır ya da yeniden satışa açar (arşivlemeden). Kapalı
   * isteğe bağlı grup satışta sorulmaz; zorunlu gruba bağlı ürün satılamaz.
   * Arşivli grup kapatılamaz; durum değişmiyorsa kayıt ve günlük yazılmaz.
   */
  setGroupPaused(access: Access, id: string, paused: boolean) {
    return this.db.run(access, async (tx) => {
      const g = await tx.posOptionGroup.findUnique({ where: { id }, select: { id: true, name: true, businessId: true, archivedAt: true, pausedAt: true } });
      if (!g) throw new NotFoundException('Seçim grubu bulunamadı.');
      this.assertBusiness(access, g.businessId);
      if (paused && g.archivedAt) throw bad(tmsg('Arşivli grup geçici kapatılamaz; önce arşivden çıkarın.'));
      if (paused === !!g.pausedAt) return { id, paused, pausedAt: g.pausedAt };
      const row = await tx.posOptionGroup.update({ where: { id }, data: { pausedAt: paused ? new Date() : null, updatedByName: await actorName(tx, access) }, select: { pausedAt: true } });
      await audit(tx, access, { action: paused ? 'pos.option_group_paused' : 'pos.option_group_resumed', entityType: 'PosOptionGroup', entityId: id, meta: { name: g.name } });
      return { id, paused, pausedAt: row.pausedAt };
    });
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
      const groups = await tx.posOptionGroup.findMany({ where: { id: { in: dto.groupIds }, businessId: item.businessId }, select: { id: true } });
      if (groups.length !== new Set(dto.groupIds).size) throw bad(tmsg('Listede bu işletmeye ait olmayan grup var.'));
      const ordered = [...new Set(dto.groupIds)];
      const conditions = await this.checkConditions(tx, ordered, dto.conditions ?? []);
      // Gizlenen seçenekler: verilmezse var olan bağlardaki gizlemeler korunur (eski istemci silmesin).
      const before = new Map((await tx.posMenuItemOptionGroup.findMany({ where: { itemId, accountId: access.accountId }, select: { groupId: true, hiddenOptionIds: true } })).map((l) => [l.groupId, l.hiddenOptionIds]));
      const hidden = await this.checkHidden(tx, ordered, dto.hidden ?? ordered.filter((g) => before.get(g)?.length).map((g) => ({ groupId: g, optionIds: before.get(g)! })));
      await tx.posMenuItemOptionGroup.deleteMany({ where: { itemId } });
      for (const [i, groupId] of ordered.entries()) await tx.posMenuItemOptionGroup.create({ data: { accountId: access.accountId, itemId, groupId, sortOrder: i, showWhenOptionIds: conditions.get(groupId) ?? [], hiddenOptionIds: hidden.get(groupId) ?? [] } });
      await audit(tx, access, { action: 'pos.item_option_groups_set', entityType: 'PosMenuItem', entityId: itemId, meta: { name: item.name, groups: dto.groupIds.length, conditional: conditions.size, hidden: [...hidden.values()].reduce((a, v) => a + v.length, 0) } });
      return { itemId, groupIds: ordered, conditions: Object.fromEntries(conditions), hidden: Object.fromEntries(hidden) };
    });
  }

  /**
   * Ürün bağında seçenek gizleme (Kardo `product_variants/override_activity`
   * karşılığı): gizlenen seçenek bu üründe sorulmaz, başka üründe görünür.
   * Zorunlu grupta en az seçim kadar açık seçenek kalmalı.
   */
  private async checkHidden(tx: Tx, ordered: string[], input: { groupId: string; optionIds: string[] }[]) {
    const out = new Map<string, string[]>();
    if (!input.length) return out;
    const groups = await tx.posOptionGroup.findMany({ where: { id: { in: ordered } }, include: { options: { where: { archivedAt: null }, select: { id: true, active: true } } } });
    for (const h of input) {
      if (!ordered.includes(h.groupId)) throw bad(tmsg('Gizleme, ürüne bağlı olmayan bir grup için verilmiş.'));
      if (out.has(h.groupId)) throw bad(tmsg('Bir grubun gizlemesi iki kez verilmiş.'));
      const g = groups.find((x) => x.id === h.groupId)!;
      const ids = [...new Set(h.optionIds)];
      if (ids.some((id) => !g.options.some((o) => o.id === id))) throw bad(tmsg('Gizlenen seçenek bu grupta yok.'));
      if (!ids.length) continue;
      checkVisible(g, ids);
      out.set(h.groupId, ids);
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
      await lockUnits(tx, [dto.stockProductId]);
      const product = await tx.stockProduct.findUnique({ where: { id: dto.stockProductId }, select: { id: true, name: true, businessId: true, unitId: true, archivedAt: true } });
      if (!product || product.businessId !== dto.businessId || product.archivedAt) throw bad(tmsg('Stok kartı bulunamadı.'));
      const units = await unitMap(tx);
      let baseQuantity;
      try {
        const { from, to } = unitsFor(units, dto.unitId, product.unitId, product.name);
        baseQuantity = convertQuantity(dto.quantity, from, to);
      } catch (e) {
        if (e instanceof UnitMismatchError || e instanceof BadRequestException) throw bad(tmsg('{name}: birim çevrilemedi.', { name: product.name }));
        throw e;
      }
      if (baseQuantity.isZero()) throw bad(tmsg('{name}: miktar stok birimine çevrilince 0 kalıyor.', { name: product.name }));
      const optionName = (dto.optionName?.trim() || product.name).slice(0, 80);
      const items = await tx.posMenuItem.findMany({ where: { id: { in: dto.itemIds }, businessId: dto.businessId, archivedAt: null }, select: { id: true, name: true, kind: true, productKey: true } });
      if (items.length !== new Set(dto.itemIds).size) throw bad(tmsg('Listede bu işletmeye ait olmayan ürün var.'));
      const set = items.find((i) => i.kind === 'SET');
      if (set) throw bad(tmsg('{name} menü ürünü: seçenekler bileşen ürünlere eklenir.', { name: set.name }));
      const actor = await actorName(tx, access);

      // 1. Grup.
      let group;
      if (dto.groupId) {
        group = await tx.posOptionGroup.findUnique({ where: { id: dto.groupId } });
        if (!group || group.businessId !== dto.businessId || group.archivedAt) throw bad(tmsg('Seçim grubu bulunamadı.'));
        if (group.kind === 'PORTION') throw bad(tmsg('Porsiyon grubuna stok seçeneği eklenmez; bir seçenek grubu seçin.'));
      } else {
        const gname = (dto.groupName?.trim() || 'Ekstralar').slice(0, 60);
        group = await tx.posOptionGroup.findFirst({ where: { businessId: dto.businessId, archivedAt: null, kind: 'OPTION', name: { equals: escapeLike(gname), mode: 'insensitive' } } });
        if (!group) {
          const max = await tx.posOptionGroup.aggregate({ where: { businessId: dto.businessId }, _max: { sortOrder: true } });
          group = await tx.posOptionGroup.create({ data: { accountId: access.accountId, businessId: dto.businessId, name: gname, kind: 'OPTION', minSelect: 0, maxSelect: null, allowRepeat: false, sortOrder: (max._max.sortOrder ?? -1) + 1, updatedByName: actor } });
        }
      }
      // 2. Seçenek (aynı adla varsa güncellenir).
      const existing = await tx.posOption.findFirst({ where: { groupId: group.id, archivedAt: null, name: { equals: escapeLike(optionName), mode: 'insensitive' } } });
      const saleKey = existing?.saleKey ?? optionSaleKey(group.name, optionName);
      const option = existing
        ? await tx.posOption.update({ where: { id: existing.id }, data: { priceDelta: dto.priceDelta } })
        : await tx.posOption.create({
            data: { accountId: access.accountId, groupId: group.id, name: optionName, priceDelta: dto.priceDelta, saleKey, sortOrder: ((await tx.posOption.aggregate({ where: { groupId: group.id }, _max: { sortOrder: true } }))._max.sortOrder ?? -1) + 1 },
          });
      // 3. Ürünlere bağ ve reçete opsiyonu.
      let linked = 0;
      let recipesCreated = 0;
      await lockRows(tx, 'stock_recipes', (await tx.stockRecipe.findMany({ where: { businessId: dto.businessId, productKey: { in: items.map((i) => i.productKey) } }, select: { id: true } })).map((r) => r.id));
      for (const it of items) {
        const has = await tx.posMenuItemOptionGroup.findUnique({ where: { itemId_groupId: { itemId: it.id, groupId: group.id } }, select: { id: true } });
        if (!has) {
          const last = await tx.posMenuItemOptionGroup.aggregate({ where: { itemId: it.id }, _max: { sortOrder: true } });
          await tx.posMenuItemOptionGroup.create({ data: { accountId: access.accountId, itemId: it.id, groupId: group.id, sortOrder: (last._max.sortOrder ?? -1) + 1 } });
          linked += 1;
        }
        let recipe = await tx.stockRecipe.findUnique({ where: { businessId_productKey: { businessId: dto.businessId, productKey: it.productKey } }, select: { id: true, archivedAt: true, kind: true } });
        if (recipe && (recipe.archivedAt || recipe.kind !== 'MENU')) throw bad(tmsg('{name}: ürünün reçetesi arşivde; önce reçeteyi geri alın.', { name: it.name }));
        if (!recipe) {
          recipe = await tx.stockRecipe.create({ data: { accountId: access.accountId, businessId: dto.businessId, kind: 'MENU', productKey: it.productKey, name: it.name, createdById: access.membershipId, createdByName: actor }, select: { id: true, archivedAt: true, kind: true } });
          recipesCreated += 1;
        }
        let rg = await tx.stockRecipeGroup.findFirst({ where: { recipeId: recipe.id, name: group.name } });
        if (!rg) {
          const gmax = await tx.stockRecipeGroup.aggregate({ where: { recipeId: recipe.id }, _max: { sortOrder: true } });
          rg = await tx.stockRecipeGroup.create({ data: { accountId: access.accountId, recipeId: recipe.id, name: group.name, required: false, sortOrder: (gmax._max.sortOrder ?? -1) + 1 } });
        }
        let ro = await tx.stockRecipeOption.findFirst({ where: { recipeId: recipe.id, saleKey } });
        if (!ro) ro = await tx.stockRecipeOption.create({ data: { accountId: access.accountId, recipeId: recipe.id, groupId: rg.id, name: optionName, saleKey, extraPrice: dto.priceDelta } });
        else await tx.stockRecipeOption.update({ where: { id: ro.id }, data: { extraPrice: dto.priceDelta } });
        // Opsiyonun bu stok kartı satırı yeniden yazılır (aynı kartın eski miktarı kalmaz).
        // Satırın firesi korunur; bu ekran fireyi değiştirmez.
        const old = await tx.stockRecipeLine.findFirst({ where: { optionId: ro.id, productId: product.id }, select: { wastePercent: true } });
        await tx.stockRecipeLine.deleteMany({ where: { optionId: ro.id, productId: product.id } });
        await tx.stockRecipeLine.create({ data: { accountId: access.accountId, recipeId: recipe.id, optionId: ro.id, productId: product.id, quantity: dec(dto.quantity), unitId: dto.unitId, ...(old ? { wastePercent: old.wastePercent } : {}), baseQuantity: grossQuantity(baseQuantity, old?.wastePercent ?? 0) } });
        await tx.stockRecipe.update({ where: { id: recipe.id }, data: { updatedByName: actor } });
      }
      await audit(tx, access, { action: 'pos.stock_option_added', entityType: 'PosOptionGroup', entityId: group.id, meta: { product: product.name, option: optionName, items: items.length, linked, recipesCreated } });
      return { groupId: group.id, optionId: option.id, saleKey, items: items.length, linked, recipesCreated };
    });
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
      return { usageDays: NOTE_USAGE_DAYS, top: NOTE_TOP, notes: rows.map((n) => ({ ...noteView(n), uses: usage.get(n.id) ?? 0 })) };
    });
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

export function normalizeRules(kind: string, minSelect: number | undefined, maxSelect: number | null | undefined, allowRepeat: boolean | undefined): GroupRules {
  if (kind === 'PORTION') return { kind, minSelect: minSelect ?? 1, maxSelect: maxSelect === undefined ? 1 : maxSelect, allowRepeat: allowRepeat ?? false };
  return { kind: 'OPTION', minSelect: minSelect ?? 0, maxSelect: maxSelect === undefined ? 1 : maxSelect, allowRepeat: allowRepeat ?? false };
}

const optionRule = (o: OptionInputDto) => ({ name: o.name, priceDelta: o.priceDelta ?? 0, isDefault: o.isDefault ?? false, active: o.active ?? true, barcode: o.barcode ?? null });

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
