import type { SalePackage } from '../../lib/pos';
import type { FloorView } from '../../lib/posFloor';

// Çarpan en çok üç ondalık. Yarım kuruşu yukarı yuvarlarken kayan nokta hatası olmasın.
function portionDelta(price: number, multiplier: number) {
  const milli = Math.round(multiplier * 1000);
  return Math.floor((price * milli + 500) / 1000) - price;
}

export type LocateTable = (id: string) => { areaId: string; areaName: string; tableName: string } | null;
export interface PriceCatalog {
  menu: SalePackage;
  areaId?: string;
  locate?: LocateTable;
  byChannel?: (table: boolean) => SalePackage | undefined;
}

export function locateTable(floor: FloorView | null | undefined, id: string) {
  for (const area of floor?.areas ?? []) {
    const table = area.tables.find(t => t.id === id);
    if (table) return { areaId: area.id, areaName: area.name, tableName: table.name };
  }
  return null;
}

export function tableArea(floor: FloorView | null | undefined, tableId: string | null) {
  return tableId ? floor?.areas.find(area => area.tables.some(table => table.id === tableId))?.id : undefined;
}

// Bölümün boş listesi de geçerlidir. Masa konumu bilinmiyorsa bölüm kuralları
// netleşene kadar döviz gösterme. Yerel para ve geçmiş ödemeler etkilenmez.
export function ticketRates(menu: SalePackage | null | undefined, table: boolean, areaId?: string) {
  const rules = menu?.centerCurrencies;
  const rates = menu?.currencyRates;
  if (!rules || !rates?.length) return rates;
  if (table && !areaId && rules.areas.length) return [];
  const closed = (table && areaId ? rules.areas.find(area => area.areaId === areaId)?.codes : undefined) ?? rules.terminal;
  return closed.length ? rates.filter(rate => !closed.includes(rate.code)) : rates;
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
  const portions = new Map(pkg.optionGroups.filter(g => g.kind === 'PORTION').map(g => [g.id, g]));
  return {
    ...pkg,
    items: pkg.items.map(item => {
      const price = prices.get('item:' + item.id) ?? item.price;
      // Aynı grubu paylaşan iki ürünün bölüm fiyatı farklı olabilir.
      // Paketin hazır farkından yalnız sabit eki ayır, çarpanı yeni fiyata uygula.
      let portionDeltas: Record<string, number> | undefined;
      for (const id of item.groupIds ?? []) {
        for (const option of portions.get(id)?.options ?? []) {
          if (!option.multiplier) continue;
          const extra = prices.get('option:' + option.id)
            ?? option.priceDelta - portionDelta(item.price, option.multiplier);
          portionDeltas ??= {};
          portionDeltas[option.id] = portionDelta(price, option.multiplier) + extra;
        }
      }
      if (portionDeltas) return { ...item, price, portionDeltas };
      return price === item.price ? item : { ...item, price };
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
