import type { Tx } from '../../db/prisma.service';
import type { MenuDefs } from '../option-defs';
import { listPrices } from '../price-lists/price-lists';
import type { CatalogItem } from '../selection';

/** Hedef türleri ürün, seçenek ve menü bölümündeki bileşendir. Sıfır geçerli fiyattır. */
export function channelPrices(items: Iterable<CatalogItem>, prices: Map<string, number>) {
  const targets = new Map<string, { name: string; price: number }>();
  const get = (key: string, name: string, price: number) => {
    targets.set(key, { name, price });
    return prices.get(key) ?? price;
  };
  for (const item of items) {
    item.price = get('item:' + item.id, item.name, item.price);
    const groups = [...item.groups];
    for (const slot of item.slots) for (const c of slot.components) {
      c.priceDelta = get('slot:' + slot.id + ':' + c.menuItemId, slot.name + ' · ' + c.name, c.priceDelta);
      c.listPrice = prices.get('item:' + c.menuItemId) ?? c.listPrice;
      groups.push(...c.groups);
    }
    for (const g of groups) for (const o of g.options) o.priceDelta = get('option:' + o.id, g.name + ' · ' + o.name, o.priceDelta);
  }
  return [...targets].map(([target, v]) => ({ target, ...v }));
}

/**
 * Geçerli fiyat, özelden genele: masanın bölümüne bağlı liste, satış kanalının fiyatı, şubeye bağlı liste,
 * şube ve merkez fiyatı. `tableId` masadaki adisyonda verilir.
 */
export async function specialPrices(tx: Tx, branchId: string, channel: string, tableId?: string | null) {
  const [rows, lists] = await Promise.all([tx.posChannelPrice.findMany({ where: { branchId, channel } }), listPrices(tx, branchId, tableId)]);
  return new Map([...lists.branch, ...rows, ...lists.area].map(r => [r.target, r.price]));
}

export async function applyChannel(tx: Tx, branchId: string, channel: string, defs: MenuDefs, tableId?: string | null) {
  return channelPrices(defs.items.values(), await specialPrices(tx, branchId, channel, tableId));
}
