/**
 * POS-2b: stok kartını seçili ürünlere seçenek olarak ekler, aynı istekte
 * başka ürünlerden kaldırır.
 *
 * Ekleme: grup ve seçenek yoksa açılır, ürünlere bağlanır; her ürünün menü
 * reçetesine (yoksa açılır) aynı satış anahtarlı opsiyon ve stok satırı
 * yazılır. Seçenek üründe gizliyse yeniden görünür.
 * Kaldırma: seçenek o üründe gizlenir (grupta başka görünür seçenek kalmıyorsa
 * grup üründen çıkar) ve bu stok kartının satırı ürünün reçetesinden silinir.
 * Seçenek başka ürünlerde ve geçmiş adisyonlarda aynen kalır.
 */
import { BadRequestException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';

import type { Access } from '../access/access';
import { audit } from '../audit/audit';
import type { Tx } from '../db/prisma.service';
import { escapeLike } from '../db/tr-search';
import { tmsg } from '../i18n/msg';
import { convertQuantity, dec, UnitMismatchError } from '../stock/stock';
import { actorName, unitMap, unitsFor, type UnitRow } from '../stock/stock-common';
import { lockRows } from '../stock/stock-locks';
import { grossBase, wasteKeeper } from '../stock/stock-recipe-data';
import { lockUnits } from '../stock/stock-unit-change';
import { byItem } from './catalog-rows';
import { assertGroupLimit, rulesInItem } from './item-groups';
import { checkVisible } from './options.service';
import { optionSaleKey } from './options-source';
import type { StockOptionToItemsDto } from './pos.dto';
import { lockItems } from './price-writer';

const bad = (message: string, code = 'POS_OPTIONS_INVALID') => new BadRequestException({ statusCode: 400, code, message });
type Item = { id: string; name: string; productKey: string };
type Option = { id: string; saleKey: string; priceDelta: number };
type Link = { itemId: string; groupId: string; sortOrder: number; showWhenOptionIds: string[]; hiddenOptionIds: string[]; minSelect: number | null; maxSelect: number | null };
type LinksOf = (itemId: string) => Link[];

export async function applyStockOption(tx: Tx, access: Access, dto: StockOptionToItemsDto) {
  const { accountId } = access;
  const { businessId } = dto;
  await lockUnits(tx, [dto.stockProductId]);
  const product = await tx.stockProduct.findUnique({ where: { id: dto.stockProductId }, select: { id: true, name: true, businessId: true, unitId: true, archivedAt: true } });
  if (!product || product.businessId !== businessId || product.archivedAt) throw bad(tmsg('Stok kartı bulunamadı.'));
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
  const addIds = [...new Set(dto.itemIds)];
  const removeIds = [...new Set(dto.removeItemIds ?? [])];
  const adding = new Set(addIds);
  if (removeIds.some((id) => adding.has(id))) throw bad(tmsg('Aynı ürün hem eklenecekler hem kaldırılacaklar listesinde.'));
  const items = await tx.posMenuItem.findMany({ where: { id: { in: [...addIds, ...removeIds] }, businessId, archivedAt: null }, select: { id: true, name: true, kind: true, productKey: true } });
  if (items.length !== addIds.length + removeIds.length) throw bad(tmsg('Listede bu işletmeye ait olmayan ürün var.'));
  const set = items.find((i) => i.kind === 'SET');
  if (set) throw bad(tmsg('{name} menü ürünü: seçenekler bileşen ürünlere eklenir.', { name: set.name }));
  await lockItems(tx, accountId, items.map((i) => i.id));
  const actor = await actorName(tx, access);
  const add = items.filter((i) => adding.has(i.id));
  const remove = items.filter((i) => !adding.has(i.id));
  // Yalnız kaldırma isteği grup ya da seçenek açmaz, seçeneğin fiyatını da değiştirmez.
  const creates = add.length > 0 || !remove.length;

  // 1. Grup.
  const gname = (dto.groupName?.trim() || 'Ekstralar').slice(0, 60);
  let group = dto.groupId
    ? await tx.posOptionGroup.findUnique({ where: { id: dto.groupId } })
    : await tx.posOptionGroup.findFirst({ where: { businessId, archivedAt: null, kind: 'OPTION', name: { equals: escapeLike(gname), mode: 'insensitive' } } });
  if (dto.groupId && (!group || group.businessId !== businessId || group.archivedAt)) throw bad(tmsg('Seçim grubu bulunamadı.'));
  if (group?.kind === 'PORTION') throw bad(tmsg('Porsiyon grubuna stok seçeneği eklenmez; bir seçenek grubu seçin.'));
  if (!group && creates) {
    const max = await tx.posOptionGroup.aggregate({ where: { businessId }, _max: { sortOrder: true } });
    group = await tx.posOptionGroup.create({ data: { accountId, businessId, name: gname, kind: 'OPTION', minSelect: 0, maxSelect: null, allowRepeat: false, sortOrder: (max._max.sortOrder ?? -1) + 1, updatedByName: actor } });
  }
  // 2. Seçenek (aynı adla varsa güncellenir).
  let option: Option | null = group ? await tx.posOption.findFirst({ where: { groupId: group.id, archivedAt: null, name: { equals: escapeLike(optionName), mode: 'insensitive' } }, select: { id: true, saleKey: true, priceDelta: true } }) : null;
  if (group && creates) {
    if (option) {
      if (dto.priceDelta !== undefined) option = await tx.posOption.update({ where: { id: option.id }, data: { priceDelta: dto.priceDelta }, select: { id: true, saleKey: true, priceDelta: true } });
    }
    else {
      const last = await tx.posOption.aggregate({ where: { groupId: group.id }, _max: { sortOrder: true } });
      option = await tx.posOption.create({ data: { accountId, groupId: group.id, name: optionName, priceDelta: dto.priceDelta ?? 0, saleKey: optionSaleKey(group.name, optionName), sortOrder: (last._max.sortOrder ?? -1) + 1 }, select: { id: true, saleKey: true, priceDelta: true } });
    }
  }
  if (!group || !option) return { groupId: group?.id ?? null, optionId: null, saleKey: null, items: 0, linked: 0, recipesCreated: 0, added: 0, removed: 0 };

  // 3. Ürün bağları ve reçete opsiyonları.
  await lockRows(tx, 'stock_recipes', (await tx.stockRecipe.findMany({ where: { businessId, productKey: { in: items.map((i) => i.productKey) } }, select: { id: true } })).map((r) => r.id));
  const linksOf: LinksOf = byItem(await tx.posMenuItemOptionGroup.findMany({ where: { itemId: { in: items.map((i) => i.id) } }, orderBy: { sortOrder: 'asc' }, select: { itemId: true, groupId: true, sortOrder: true, showWhenOptionIds: true, hiddenOptionIds: true, minSelect: true, maxSelect: true } }));
  const removed = remove.length ? await removeFrom(tx, access, { businessId, productId: product.id, group, option, items: remove, linksOf, actor }) : 0;
  const done = add.length ? await addTo(tx, access, { dto, product, group, option, optionName, items: add, linksOf, actor, units }) : { linked: 0, recipesCreated: 0, added: 0 };
  await audit(tx, access, { action: 'pos.stock_option_added', entityType: 'PosOptionGroup', entityId: group.id, meta: { product: product.name, option: optionName, items: add.length, ...done, removed } });
  return { groupId: group.id, optionId: option.id, saleKey: option.saleKey, items: add.length, ...done, removed };
}

async function addTo(
  tx: Tx,
  { accountId, membershipId }: Access,
  v: { dto: StockOptionToItemsDto; product: { id: string; unitId: string }; group: { id: string; name: string }; option: Option; optionName: string; items: Item[]; linksOf: LinksOf; actor: string; units: Map<string, UnitRow> },
) {
  const { dto, group, option, items, linksOf, actor } = v;
  const fresh = new Set<string>();
  const missing = items.filter((i) => !linksOf(i.id).some((l) => l.groupId === group.id));
  if (missing.length) {
    for (const i of missing) assertGroupLimit(i.name, linksOf(i.id).length, linksOf(i.id).length + 1);
    await tx.posMenuItemOptionGroup.createMany({ data: missing.map((i) => ({ accountId, itemId: i.id, groupId: group.id, sortOrder: Math.max(-1, ...linksOf(i.id).map((l) => l.sortOrder)) + 1 })) });
    for (const i of missing) fresh.add(i.id);
  }
  // Üründe gizlenmiş seçenek yeniden görünür.
  const hidden = items.filter((i) => linksOf(i.id).some((l) => l.groupId === group.id && l.hiddenOptionIds.includes(option.id)));
  if (hidden.length) {
    await tx.$executeRaw`UPDATE pos_menu_item_option_groups SET hidden_option_ids = array_remove(hidden_option_ids, ${option.id}::uuid) WHERE account_id = ${accountId}::uuid AND group_id = ${group.id}::uuid AND ${option.id}::uuid = ANY(hidden_option_ids)
      AND item_id IN (SELECT x::uuid FROM jsonb_array_elements_text(${JSON.stringify(hidden.map((i) => i.id))}::jsonb) x)`;
    for (const i of hidden) fresh.add(i.id);
  }

  const known = await tx.stockRecipe.findMany({ where: { businessId: dto.businessId, productKey: { in: items.map((i) => i.productKey) } }, select: { id: true, productKey: true, archivedAt: true, kind: true } });
  const recipeOf = new Map(known.map((r) => [r.productKey!, r.id]));
  const byKey = new Map(items.map((i) => [i.productKey, i]));
  const closed = known.find((r) => r.archivedAt || r.kind !== 'MENU');
  if (closed) throw bad(tmsg('{name}: ürünün reçetesi arşivde; önce reçeteyi geri alın.', { name: byKey.get(closed.productKey!)!.name }));
  const opened = items.filter((i) => !recipeOf.has(i.productKey)).map((i) => ({ id: randomUUID() as string, accountId, businessId: dto.businessId, kind: 'MENU' as const, productKey: i.productKey, name: i.name, createdById: membershipId, createdByName: actor }));
  if (opened.length) await tx.stockRecipe.createMany({ data: opened });
  for (const r of opened) recipeOf.set(r.productKey, r.id);
  const recipeIds = [...recipeOf.values()];

  const groups = new Map<string, { id: string; name: string; sortOrder: number }[]>();
  for (const g of await tx.stockRecipeGroup.findMany({ where: { recipeId: { in: recipeIds } }, orderBy: { sortOrder: 'asc' }, select: { id: true, recipeId: true, name: true, sortOrder: true } })) groups.set(g.recipeId, [...(groups.get(g.recipeId) ?? []), g]);
  const newGroups: { id: string; accountId: string; recipeId: string; name: string; required: boolean; sortOrder: number }[] = [];
  const groupOf = new Map<string, string>();
  for (const recipeId of recipeIds) {
    const own = groups.get(recipeId) ?? [];
    const hit = own.find((g) => g.name === group.name);
    if (!hit) newGroups.push({ id: randomUUID(), accountId, recipeId, name: group.name, required: false, sortOrder: Math.max(-1, ...own.map((g) => g.sortOrder)) + 1 });
    groupOf.set(recipeId, hit?.id ?? newGroups[newGroups.length - 1].id);
  }
  if (newGroups.length) await tx.stockRecipeGroup.createMany({ data: newGroups });

  const optionOf = new Map<string, string>();
  for (const o of await tx.stockRecipeOption.findMany({ where: { recipeId: { in: recipeIds }, saleKey: option.saleKey }, orderBy: { createdAt: 'asc' }, select: { id: true, recipeId: true } })) if (!optionOf.has(o.recipeId)) optionOf.set(o.recipeId, o.id);
  // Fiyat gönderilmediyse var olan reçetelerin ek fiyatına dokunulmaz.
  if (optionOf.size && dto.priceDelta !== undefined) await tx.stockRecipeOption.updateMany({ where: { id: { in: [...optionOf.values()] } }, data: { extraPrice: option.priceDelta } });
  const newOptions = recipeIds.filter((r) => !optionOf.has(r)).map((recipeId) => ({ id: randomUUID() as string, accountId, recipeId, groupId: groupOf.get(recipeId)!, name: v.optionName, saleKey: option.saleKey, extraPrice: option.priceDelta }));
  if (newOptions.length) await tx.stockRecipeOption.createMany({ data: newOptions });
  for (const o of newOptions) optionOf.set(o.recipeId, o.id);

  // Opsiyonun bu stok kartı satırı yeniden yazılır (aynı kartın eski miktarı kalmaz).
  // Satırın firesi korunur; bu ekran fireyi değiştirmez.
  const optionIds = [...optionOf.values()];
  const old = await tx.stockRecipeLine.findMany({ where: { optionId: { in: optionIds }, productId: v.product.id }, select: { optionId: true, unitId: true, wastePercent: true, wasteQuantity: true } });
  const keep = wasteKeeper(old.map((l) => ({ ...l, key: l.optionId! })), v.units);
  const had = new Set(old.map((l) => l.optionId!));
  await tx.stockRecipeLine.deleteMany({ where: { optionId: { in: optionIds }, productId: v.product.id } });
  await tx.stockRecipeLine.createMany({
    data: [...optionOf].map(([recipeId, optionId]) => {
      const waste = keep(optionId, { unitId: dto.unitId });
      return { accountId, recipeId, optionId, productId: v.product.id, quantity: dec(dto.quantity), unitId: dto.unitId, ...waste, baseQuantity: grossBase({ quantity: dto.quantity, ...waste }, v.units.get(dto.unitId)!, v.units.get(v.product.unitId)!) };
    }),
  });
  for (const i of items) if (!had.has(optionOf.get(recipeOf.get(i.productKey)!)!)) fresh.add(i.id);
  await tx.stockRecipe.updateMany({ where: { id: { in: recipeIds } }, data: { updatedByName: actor } });
  return { linked: missing.length, recipesCreated: opened.length, added: fresh.size };
}

/** Seçeneği ürünlerden kaldırır; bir şeyi değişen ürün sayısı döner. */
async function removeFrom(
  tx: Tx,
  { accountId }: Access,
  v: { businessId: string; productId: string; group: { id: string; name: string; kind: string; minSelect: number; maxSelect: number | null; allowRepeat: boolean }; option: Option; items: Item[]; linksOf: LinksOf; actor: string },
): Promise<number> {
  const { group, option } = v;
  const touched = new Set<string>();
  const options = await tx.posOption.findMany({ where: { groupId: group.id, archivedAt: null }, select: { id: true, active: true } });
  const hide: string[] = [];
  const drop: string[] = [];
  for (const i of v.items) {
    const links = v.linksOf(i.id);
    const link = links.find((l) => l.groupId === group.id);
    if (!link || link.hiddenOptionIds.includes(option.id)) continue;
    const hidden = [...link.hiddenOptionIds, option.id];
    const last = options.every((o) => hidden.includes(o.id));
    // Başka bir grup bu seçeneğe (ya da çıkacak gruba) bağlıysa hiç sorulmaz hâle gelirdi.
    const gone = last ? options.map((o) => o.id) : [option.id];
    if (links.some((l) => l.showWhenOptionIds.some((o) => gone.includes(o)))) throw bad(tmsg('{name}: başka bir grubun koşulu bu gruba bağlı; önce ürünün koşulunu kaldırın.', { name: i.name }), 'POS_GROUP_CONDITION');
    if (last) drop.push(i.id);
    else {
      checkVisible(rulesInItem({ ...group, options }, link), hidden);
      hide.push(i.id);
    }
    touched.add(i.id);
  }
  if (hide.length) {
    await tx.$executeRaw`UPDATE pos_menu_item_option_groups SET hidden_option_ids = array_append(hidden_option_ids, ${option.id}::uuid) WHERE account_id = ${accountId}::uuid AND group_id = ${group.id}::uuid
      AND item_id IN (SELECT x::uuid FROM jsonb_array_elements_text(${JSON.stringify(hide)}::jsonb) x)`;
  }
  if (drop.length) await tx.posMenuItemOptionGroup.deleteMany({ where: { groupId: group.id, itemId: { in: drop } } });

  const recipes = await tx.stockRecipe.findMany({ where: { businessId: v.businessId, kind: 'MENU', productKey: { in: v.items.map((i) => i.productKey) } }, select: { id: true, productKey: true } });
  const owners = await tx.stockRecipeOption.findMany({ where: { recipeId: { in: recipes.map((r) => r.id) }, saleKey: option.saleKey }, select: { id: true, recipeId: true, groupId: true, lines: { select: { productId: true } } } });
  const own = owners.filter((o) => o.lines.some((l) => l.productId === v.productId));
  if (own.length) {
    await tx.stockRecipeLine.deleteMany({ where: { optionId: { in: own.map((o) => o.id) }, productId: v.productId } });
    // Başka malzemesi kalmayan opsiyon ve boş kalan reçete grubu da gider.
    const empty = own.filter((o) => o.lines.every((l) => l.productId === v.productId));
    if (empty.length) {
      await tx.stockRecipeOption.deleteMany({ where: { id: { in: empty.map((o) => o.id) } } });
      await tx.stockRecipeGroup.deleteMany({ where: { id: { in: empty.map((o) => o.groupId) }, options: { none: {} } } });
    }
    const keyOf = new Map(recipes.map((r) => [r.id, r.productKey]));
    const idOf = new Map(v.items.map((i) => [i.productKey, i.id]));
    for (const o of own) touched.add(idOf.get(keyOf.get(o.recipeId)!)!);
    await tx.stockRecipe.updateMany({ where: { id: { in: [...new Set(own.map((o) => o.recipeId))] } }, data: { updatedByName: v.actor } });
  }
  return touched.size;
}
