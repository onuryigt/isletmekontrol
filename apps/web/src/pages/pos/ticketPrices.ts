import type { SalePackage } from '../../lib/pos';
import type { FloorView } from '../../lib/posFloor';

export interface PriceCatalog { menu: SalePackage; areaId?: string }

export function tableArea(floor: FloorView | null | undefined, tableId: string | null) {
  return tableId ? floor?.areas.find(area => area.tables.some(table => table.id === tableId))?.id : undefined;
}

/** Yalnız yeni ürünlerin kataloğu. Adisyona eklenmiş satırlara ve ortak pakete yazılmaz. */
export function ticketPrices(pkg: SalePackage, areaId?: string, typeName?: string | null): SalePackage {
  const area = areaId ? pkg.areaPrices?.find(list => list.areaIds.includes(areaId)) : undefined;
  const type = typeName ? pkg.typePrices?.find(list => list.orderTypes.includes(typeName)) : undefined;
  if (!area && !type) return pkg;

  // Her hedef ayrı değerlendirilir. Türün listesinde olmayan üründe bölüm fiyatı kalır.
  const prices = new Map<string, number>();
  for (const list of [area, type]) {
    for (const { target, price } of list?.prices ?? []) prices.set(target, price);
  }
  return {
    ...pkg,
    items: pkg.items.map(item => {
      const price = prices.get('item:' + item.id);
      return price === undefined ? item : { ...item, price };
    }),
    optionGroups: pkg.optionGroups.map(group => ({
      ...group,
      options: group.options.map(option => {
        const priceDelta = prices.get('option:' + option.id);
        return priceDelta === undefined ? option : { ...option, priceDelta };
      }),
    })),
  };
}
