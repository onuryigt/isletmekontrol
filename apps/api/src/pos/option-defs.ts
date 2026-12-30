/**
 * POS-2: katalog tanımının seçim doğrulayıcıya (`selection.ts`) verilecek
 * biçimde okunması. Satış paketi (bütün ürünler) ve adisyon komutu (tek
 * ürün) aynı yükleyiciyi kullanır; fiyatlar şubede geçerli fiyattır,
 * şubede satışa kapalı bileşen menüde seçilemez.
 */
import type { Prisma } from '@prisma/client';

import type { Tx } from '../db/prisma.service';
import { counterState } from './stock-counter';
import { branchTaxRate, effectivePrice } from './catalog.service';
import { byItem } from './catalog-rows';
import { i18nOf, imageUrlOf } from './catalog-extras';
import { hasLimits, rulesInItem } from './item-groups';
import { refreshSourceGroups } from './options-source';
import { type CatalogComponent, type CatalogGroup, type CatalogItem, type CatalogSlot, groupMin, pausedGroupBlocker } from './selection';

type ItemRow = {
  id: string;
  name: string;
  code: string | null;
  productKey: string;
  price: number;
  taxRateBp: number;
  active: boolean;
  archivedAt: Date | null;
  kind: string;
  saleUnit: string;
  menuCategoryId: string | null;
  menuCategory: { name: string } | null;
  prices: { price: number | null; available: boolean; taxRateBp: number | null }[];
};

const ITEM_SELECT = {
  id: true,
  name: true,
  code: true,
  productKey: true,
  price: true,
  taxRateBp: true,
  active: true,
  archivedAt: true,
  kind: true,
  saleUnit: true,
  menuCategoryId: true,
  menuCategory: { select: { name: true } },
} as const;

export interface MenuDefs {
  /** Kök ürünlerin tanımı (seçim grubu ya da slotu olmayan ürün de buradadır). */
  items: Map<string, CatalogItem>;
  /** Ürün satırı (ad, kod, anahtar, kategori). */
  rows: Map<string, ItemRow>;
  /** POS-3: şubede "tükendi" işaretli ürünler ve seçenekler. */
  soldOutItems: Set<string>;
  soldOutOptions: Set<string>;
  remaining: Map<string, number>;
}

/** POS-3: şubenin tükendi işaretleri. */
export async function loadStockOuts(tx: Tx, branchId: string) {
  const rows = (await tx.posStockOut.findMany({
    where: { branchId }, select: { menuItemId: true, optionId: true, remaining: true, remainingMilli: true },
  })).map(r => ({ menuItemId: r.menuItemId, optionId: r.optionId, ...counterState(r) }));
  // Sayaçlı ürün sayaç 0'a inince tükendi sayılır.
  const out = rows.filter((r) => r.soldOut);
  return {
    items: new Set(out.map((r) => r.menuItemId).filter((x): x is string => !!x)),
    options: new Set(out.map((r) => r.optionId).filter((x): x is string => !!x)),
    /** Ürün → kalan adet (yalnız sayaçlı ve sıfırdan büyük). */
    remaining: new Map(rows.filter((r) => r.menuItemId && r.remaining !== null && r.remaining > 0).map((r) => [r.menuItemId!, r.remaining!])),
  };
}

/** Stok reçetesindeki bir opsiyona bağlı satış anahtarları. */
export async function linkedSaleKeys(tx: Tx, businessId: string, keys: string[]): Promise<Set<string>> {
  if (!keys.length) return new Set();
  const rows = await tx.stockRecipeOption.findMany({
    where: { saleKey: { in: [...new Set(keys)] }, recipe: { businessId, archivedAt: null, kind: 'MENU' } },
    select: { saleKey: true },
  });
  return new Set(rows.map((r) => r.saleKey!));
}

/**
 * Ürün tanımları. `rootIds` verilirse yalnız o ürünler (ve set menü
 * bileşenleri) okunur; verilmezse işletmenin satıştaki bütün ürünleri.
 */
export async function loadMenuDefs(tx: Tx, businessId: string, branchId: string, rootIds: string[] | null, { returned = false } = {}): Promise<MenuDefs> {
  // İade edilen ürün satıldıktan sonra tükenmiş olabilir: tükendi işaretine bakılmaz.
  const out = returned ? { items: new Set<string>(), options: new Set<string>(), remaining: new Map<string, number>() } : await loadStockOuts(tx, branchId);
  const readItems = async (args: Pick<Prisma.PosMenuItemFindManyArgs, 'where' | 'orderBy'>): Promise<ItemRow[]> => {
    const items = await tx.posMenuItem.findMany({ ...args, select: ITEM_SELECT });
    if (!items.length) return [];
    const prices = await tx.posMenuItemPrice.findMany({ where: { branchId, ...(rootIds ? { itemId: { in: items.map((i) => i.id) } } : {}) }, select: { itemId: true, price: true, available: true, taxRateBp: true } });
    const pricesOf = byItem(prices);
    // KDV de fiyat gibi şubede geçerli olandır; bileşen ve seçenekler bunu devralır.
    return items.map((i) => { const own = pricesOf(i.id); return { ...i, taxRateBp: branchTaxRate(i, own[0]), prices: own }; });
  };
  const roots = await readItems({ where: { businessId, ...(rootIds ? { id: { in: rootIds } } : { archivedAt: null, active: true }) } });
  const rows = new Map<string, ItemRow>(roots.map((r) => [r.id, r]));
  const setIds = roots.filter((r) => r.kind === 'SET').map((r) => r.id);

  // Set menü slotları ve bileşenleri.
  const links = setIds.length
    ? await tx.posSetMenuItemSlot.findMany({
        where: { setItemId: { in: setIds }, slot: { archivedAt: null } },
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
        include: { slot: { include: { items: { where: { active: true }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] } } } },
      })
    : [];
  const sourceCats = [...new Set(links.map((l) => l.slot.sourceCategoryId).filter((x): x is string => !!x))];
  const catItems = sourceCats.length
    ? await readItems({ where: { businessId, menuCategoryId: { in: sourceCats }, kind: 'ITEM', archivedAt: null, active: true }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] })
    : [];
  for (const r of catItems) rows.set(r.id, r);
  const compIds = [...new Set(links.flatMap((l) => l.slot.items.map((i) => i.menuItemId)))].filter((id) => !rows.has(id));
  if (compIds.length) {
    const comps = await readItems({ where: { id: { in: compIds } } });
    for (const r of comps) rows.set(r.id, r);
  }

  // Seçim grupları (kökler ve bileşenler için).
  // Aynı grup binlerce ürüne bağlı olabilir: grup ve seçenekleri bağ başına değil bir kez okunur.
  const readLinks = async () => {
    const own = await tx.posMenuItemOptionGroup.findMany({ where: { itemId: { in: [...rows.keys()] }, NOT: { hiddenBranchIds: { has: branchId } } }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }], select: { itemId: true, groupId: true, showWhenOptionIds: true, hiddenOptionIds: true, minSelect: true, maxSelect: true } });
    const groups = own.length
      ? await tx.posOptionGroup.findMany({
          where: { id: { in: [...new Set(own.map((l) => l.groupId))] }, archivedAt: null },
          include: { options: { where: { archivedAt: null }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] } },
        })
      : [];
    const groupOf = new Map(groups.map((g) => [g.id, g]));
    return { groups, groupLinks: own.flatMap((l) => (groupOf.has(l.groupId) ? [{ ...l, group: groupOf.get(l.groupId)! }] : [])) };
  };
  let { groups, groupLinks } = await readLinks();
  // menu2: kategoriden doldurulan grup, kategorinin şu anki ürünleriyle satılır (fark yoksa tek sorgu).
  if (await refreshSourceGroups(tx, businessId, groups)) ({ groups, groupLinks } = await readLinks());
  // Şubenin kendi seçenek fiyatı merkez fiyatının yerine geçer (kanal fiyatı sonra uygulanır).
  const optionIds = groups.flatMap((g) => g.options.map((o) => o.id));
  const branchDelta = new Map(optionIds.length ? (await tx.posOptionPrice.findMany({ where: { branchId, ...(rootIds ? { optionId: { in: optionIds } } : {}) }, select: { optionId: true, priceDelta: true } })).map((p) => [p.optionId, p.priceDelta]) : []);
  const linked = await linkedSaleKeys(tx, businessId, groups.flatMap((g) => g.options.map((o) => o.saleKey)));
  // Kategoriden gelen seçenek kendi görseli yoksa ürünününkini gösterir (yalnız menü listelenirken; satış komutunda gerekmez).
  const sourceIds = rootIds ? [] : groups.flatMap((g) => g.options.flatMap((o) => (o.sourceItemId && !o.imageKey ? [o.sourceItemId] : [])));
  const sourceImage = new Map(sourceIds.length ? (await tx.posMenuItem.findMany({ where: { id: { in: [...new Set(sourceIds)] }, imageKey: { not: null } }, select: { id: true, imageKey: true } })).map((i) => [i.id, i.imageKey]) : []);
  const imageOf = (o: { imageKey: string | null; sourceItemId: string | null }) => o.imageKey ?? (o.sourceItemId ? (sourceImage.get(o.sourceItemId) ?? null) : null);
  const groupsOf = new Map<string, CatalogGroup[]>();
  for (const l of groupLinks) {
    // Ürüne özgü sınır varsa grubun sınırının yerine geçer.
    const g = rulesInItem(l.group, l);
    // Geçici kapalı grup: isteğe bağlıysa hiç sorulmaz; zorunluysa seçeneksiz
    // (seçilemez) kalır ve ürünü satıştan düşürür (`pausedGroupBlocker`).
    const paused = !!g.pausedAt;
    if (paused && groupMin({ kind: g.kind === 'PORTION' ? 'PORTION' : 'OPTION', minSelect: g.minSelect }) === 0) continue;
    const list = groupsOf.get(l.itemId) ?? [];
    list.push({
      id: g.id,
      name: g.name,
      prompt: g.prompt,
      ...langs(g.nameI18n, g.promptI18n),
      kind: g.kind === 'PORTION' ? 'PORTION' : 'OPTION',
      minSelect: g.minSelect,
      maxSelect: g.maxSelect,
      allowRepeat: g.allowRepeat,
      // Tükendi seçenek seçilemez (seçim doğrulayıcı kapalı seçenek gibi reddeder).
      options: g.options.map((o) => ({ id: o.id, name: o.name, priceDelta: branchDelta.get(o.id) ?? o.priceDelta, isDefault: o.isDefault, active: !paused && o.active && !out.options.has(o.id), saleKey: o.saleKey, linked: linked.has(o.saleKey), ...(o.taxRateBp !== null && g.kind !== 'PORTION' ? { taxRateBp: o.taxRateBp } : {}), ...(imageOf(o) ? { imageUrl: imageUrlOf(imageOf(o))! } : {}), ...(o.multiplierMilli !== null && g.kind === 'PORTION' ? { multiplierMilli: o.multiplierMilli } : {}) })),
      ...(g !== l.group && hasLimits(l) ? { ownLimits: true } : {}),
      ...(paused ? { paused: true } : {}),
      // POS-2b: koşullu grup (bu ürüne bağlanışına özgü).
      ...(l.showWhenOptionIds.length ? { showWhen: l.showWhenOptionIds } : {}),
      // Ürün bağında gizlenen seçenekler (bu üründe sorulmaz).
      ...(l.hiddenOptionIds?.length ? { hidden: l.hiddenOptionIds } : {}),
    });
    groupsOf.set(l.itemId, list);
  }

  const live = (r: ItemRow) => effectivePrice(r, r.prices[0]);
  const component = (r: ItemRow, priceDelta: number, isDefault: boolean): CatalogComponent | null => {
    const e = live(r);
    // Zorunlu grubu geçici kapalı bileşen de seçilemez.
    if (!e.available || r.kind === 'SET' || out.items.has(r.id) || pausedGroupBlocker(groupsOf.get(r.id) ?? [])) return null;
    return { menuItemId: r.id, name: r.name, code: r.code, productKey: r.productKey, categoryName: r.menuCategory?.name ?? null, taxRateBp: r.taxRateBp, listPrice: e.price, priceDelta, isDefault, groups: groupsOf.get(r.id) ?? [] };
  };
  const slotsOf = new Map<string, CatalogSlot[]>();
  for (const l of links) {
    const s = l.slot;
    // Geçici kapalı bölümün bileşeni yoktur (seçilemez); zorunluysa menü satılamaz.
    const components = s.pausedAt ? [] : (
      s.sourceCategoryId ? catItems.filter((c) => c.menuCategoryId === s.sourceCategoryId).map((c) => component(c, 0, false)) : s.items.map((i) => (rows.has(i.menuItemId) ? component(rows.get(i.menuItemId)!, i.priceDelta, i.isDefault) : null))
    ).filter((c): c is CatalogComponent => !!c);
    const list = slotsOf.get(l.setItemId) ?? [];
    list.push({ id: s.id, name: s.name, prompt: s.prompt, ...langs(s.nameI18n, s.promptI18n), minSelect: s.minSelect, maxSelect: s.maxSelect, allowRepeat: s.allowRepeat, alternativeGroup: l.alternativeGroup?.trim() || null, components, ...(s.pausedAt ? { paused: true } : {}) });
    slotsOf.set(l.setItemId, list);
  }

  const items = new Map<string, CatalogItem>();
  for (const r of roots) {
    const e = live(r);
    items.set(r.id, { id: r.id, name: r.name, kind: r.kind === 'SET' ? 'SET' : 'ITEM', price: e.price, taxRateBp: r.taxRateBp, groups: r.kind === 'SET' ? [] : (groupsOf.get(r.id) ?? []), slots: slotsOf.get(r.id) ?? [] });
  }
  return { items, rows, soldOutItems: out.items, soldOutOptions: out.options, remaining: out.remaining };
}

/** Satış tanımına diğer dillerdeki ad ve soru metni (yalnız doluysa). */
function langs(name: unknown, prompt: unknown): { nameI18n?: Record<string, string>; promptI18n?: Record<string, string> } {
  const n = i18nOf(name);
  const p = i18nOf(prompt);
  return { ...(Object.keys(n).length ? { nameI18n: n } : {}), ...(Object.keys(p).length ? { promptI18n: p } : {}) };
}
