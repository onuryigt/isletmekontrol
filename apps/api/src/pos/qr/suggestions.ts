/** QR menü ve kioskta "yanında ister misiniz" önerileri: bağ kaydı ve satışa açık olanların süzülmesi. */
import { BadRequestException } from '@nestjs/common';
import type { Tx } from '../../db/prisma.service';
import { effectivePrice } from '../catalog.service';
import type { CartLineDto, MenuDto, QrItemDto } from '../delivery/delivery.dto';
import { loadMenuDefs, type MenuDefs } from '../option-defs';
import { pausedGroupBlocker, setSellable } from '../selection';
import { categoryParents, hasWindow, viewAllows, windowOpen, windowText, type MenuView } from './menu-rules';
import { categoryClosedText, hiddenByCategory, hiddenCategoryIds, itemHidden, loadVisibilityCategories, type MenuChannel } from './visibility';

export const SUGGESTION_LIMIT = 5;

/** Ürünün öneri listesini tam liste olarak yazar. Ürün satırı çağıranın işleminde kilitli olmalı. */
export async function writeSuggestions(tx: Tx, item: { id: string; accountId: string; businessId: string }, raw: string[]) {
  const ids = [...new Set(raw.map((id) => id.toLowerCase()))];
  const before = (await tx.posItemSuggestion.findMany({ where: { itemId: item.id }, orderBy: { sortOrder: 'asc' }, select: { suggestedItemId: true } })).map((r) => r.suggestedItemId);
  const rows = ids.length ? await tx.posMenuItem.findMany({ where: { accountId: item.accountId, businessId: item.businessId, id: { in: ids } }, select: { id: true, archivedAt: true } }) : [];
  // Arşive giden öneri listede kalabilir (gösterilmez); yeni eklenen ürün arşivde olamaz.
  if (rows.length !== ids.length || ids.includes(item.id) || rows.some((r) => r.archivedAt && !before.includes(r.id))) {
    throw new BadRequestException({ statusCode: 400, code: 'POS_SUGGESTION_INVALID', message: 'Önerilecek ürünleri bu işletmenin satıştaki ürünlerinden seçin; ürün kendisine önerilemez.' });
  }
  if (JSON.stringify(before) === JSON.stringify(ids)) return { before, after: ids };
  await tx.posItemSuggestion.deleteMany({ where: { itemId: item.id } });
  if (ids.length) {
    await tx.posItemSuggestion.createMany({ data: ids.map((suggestedItemId, sortOrder) => ({ accountId: item.accountId, businessId: item.businessId, itemId: item.id, suggestedItemId, sortOrder })) });
  }
  return { before, after: ids };
}

/** Ürün → önerilen ürünler (sırayla). */
export async function loadSuggestions(tx: Tx, businessId: string, itemIds?: string[]) {
  const out = new Map<string, string[]>();
  const rows = await tx.posItemSuggestion.findMany({ where: { businessId, ...(itemIds ? { itemId: { in: itemIds } } : {}) }, orderBy: [{ itemId: 'asc' }, { sortOrder: 'asc' }], select: { itemId: true, suggestedItemId: true } });
  for (const r of rows) out.set(r.itemId, [...(out.get(r.itemId) ?? []), r.suggestedItemId]);
  return out;
}

type StateInput = {
  row: { id: string; menuCategoryId: string | null; price: number; active: boolean; archivedAt: Date | null };
  defs: MenuDefs;
  meta: QrItemDto | undefined;
  channel: MenuChannel;
  place: { hidden: boolean; closed: string | null };
  view: MenuView | null;
  parents: Map<string, string | null>;
  now: Date;
  timezone: string;
};
/** Misafir menüsünde ürünün durumu: null ise listelenmez; `availableAt` doluysa şu an sipariş edilemez. */
export function guestItemState({ row, defs, meta, channel, place, view, parents, now, timezone }: StateInput): { availableAt?: string } | null {
  const def = defs.items.get(row.id);
  if (!def || itemHidden(meta, channel) || place.hidden || !effectivePrice(row, defs.rows.get(row.id)?.prices[0]).available) return null;
  if (!viewAllows(view, row, parents)) return null;
  if (def.kind === 'SET' ? !setSellable(def.slots) : pausedGroupBlocker(def.groups)) return null;
  // M10: ürünün ya da kategorisinin saat aralığı dışındaysa "şu saatlerde" diye listelenir, sipariş edilemez.
  const availableAt = hasWindow(meta) && !windowOpen(meta, now, timezone) ? windowText(meta) : place.closed;
  return availableAt ? { availableAt } : {};
}

/** Sepetteki ürünler (menü bileşenleri dahil). */
const inCart = (lines: CartLineDto[]) => new Set(lines.flatMap((l) => [l.menuItemId, ...(l.components ?? []).map((c) => c.menuItemId)]));

/**
 * Sepetin tamamı için öneri: önce her ürünün ilk önerisi, eşitlikte son eklenen
 * ürünün önerisi. Sepetteki, tükenen, gizli ve şu an satılmayan ürün çıkmaz.
 */
export async function cartSuggestions(tx: Tx, ctx: { accountId: string; businessId: string; branchId: string; timezone: string }, qr: MenuDto, channel: MenuChannel, view: MenuView | null, lines: CartLineDto[]) {
  const links = await loadSuggestions(tx, ctx.businessId, [...new Set(lines.map((l) => l.menuItemId))]);
  if (!links.size) return [];
  const cart = inCart(lines);
  const ranked = [...new Set([...lines].reverse().map((l) => l.menuItemId))]
    .flatMap((id, line) => (links.get(id) ?? []).map((suggested, rank) => ({ suggested, rank, line })))
    .sort((a, b) => a.rank - b.rank || a.line - b.line);
  const ids = [...new Set(ranked.map((r) => r.suggested))].filter((id) => !cart.has(id));
  if (!ids.length) return [];
  const rows = await tx.posMenuItem.findMany({ where: { accountId: ctx.accountId, businessId: ctx.businessId, id: { in: ids }, active: true, archivedAt: null, openPrice: false }, select: { id: true, menuCategoryId: true, price: true, active: true, archivedAt: true } });
  const [defs, cats] = [await loadMenuDefs(tx, ctx.businessId, ctx.branchId, ids), await loadVisibilityCategories(tx, ctx.businessId)];
  const parents = view ? await categoryParents(tx, ctx.businessId) : new Map<string, string | null>();
  const hidden = hiddenCategoryIds(cats, channel), now = new Date();
  const open = new Set(rows.filter((row) => {
    const state = guestItemState({
      row, defs, channel, view, parents, now, timezone: ctx.timezone, meta: qr.products.find((p) => p.itemId === row.id),
      place: { hidden: hiddenByCategory(hidden, row.menuCategoryId), closed: categoryClosedText(cats, row.menuCategoryId, now, ctx.timezone) },
    });
    return state && !state.availableAt && !defs.soldOutItems.has(row.id);
  }).map((r) => r.id));
  return ids.filter((id) => open.has(id)).slice(0, SUGGESTION_LIMIT);
}
