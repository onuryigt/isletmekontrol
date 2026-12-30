/**
 * POS-6: mutfak yönlendirmesi (saf). Adisyon kalemlerinden mutfak birimleri
 * üretir ve her birimi hedeflerine (istasyon ya da doğrudan yazıcı) dağıtır.
 *
 * Kurallar (docs/pos-6.md §1):
 *  - Ürünün kendi yönlendirmesi kategorininkinden önce gelir; kategori üst
 *    kategoriden kalıtır; hiçbiri yoksa varsayılan istasyon.
 *  - Ürün başına birden çok hedef olabilir (iki yazıcıya bağlı ürün iki fişe
 *    çıkar); aynı hedefe bir kez gider.
 *  - "Ürünün kendi yazıcısı" (`useOwnPrinters`): ürün → yazıcı yönlendirmesi
 *    doğrudan o yazıcıya basar; kapalıysa yazıcı yönlendirmesi yazıcının
 *    istasyonuna sayılır (istasyonsuz yazıcı yok sayılır).
 *  - Tek satır seçimi müşteri fişine aittir. Mutfakta bölme açıksa
 *    bileşenler her zaman kendi istasyonlarına gider.
 */
import { FEE_KIND } from '../delivery-fee';
import type { ReceiptDetail } from '../printing/print-types';

export interface RouteLine {
  id: string;
  parentLineId: string | null;
  kind: string;
  menuItemId: string | null;
  name: string;
  quantity: number;
  unitQuantity: number;
  groupName: string | null;
  note: string | null;
  course: number | null;
  sortOrder: number;
  /** Mutfak fişine yazılmaz, mutfak ekranında görünür. */
  noPrint?: boolean;
}

export interface RouteRule {
  menuItemId: string | null;
  menuCategoryId: string | null;
  stationId: string | null;
  printerId: string | null;
}

export interface RouteStation {
  id: string;
  isDefault: boolean;
}

export interface RoutePrinter {
  id: string;
  stationId: string | null;
  /** PRINTER ya da KDS (KDS'e iş basılmaz). */
  kind: string;
}

export interface RouteContext {
  /** Ürün → kategori ve menü tek satır bayrağı; fiş için tartılı mı ve diğer dillerdeki adları. */
  items: Map<string, { menuCategoryId: string | null; printAsSingleLine: boolean; weighed?: boolean; names?: Record<string, string> }>;
  /** Kategori → üst kategori. */
  categories: Map<string, string | null>;
  routes: RouteRule[];
  /** Etkin (arşivsiz, şubeye uyan) istasyonlar. */
  stations: RouteStation[];
  /** Şubenin etkin yazıcıları (PRINTER ve KDS). */
  printers: RoutePrinter[];
  settings: { useOwnPrinters: boolean; splitSetComponents: boolean; setMenuSingleLine: boolean };
  /** Satışın gelir merkezinde bir istasyonun yerine geçen istasyon; şubede olmayan karşılık yok sayılır. */
  stationSwaps?: Record<string, string>;
}

/** Bir mutfak hedefi: istasyon (yazıcılarıyla) ya da istasyonsuz doğrudan yazıcılar. */
export interface Destination {
  /** `station:<id>` ya da `none` (istasyonsuz). */
  key: string;
  stationId: string | null;
  /** Bu hedefin basılacak yazıcıları (yalnız PRINTER türü). */
  printerIds: string[];
}

/** Mutfağa giden birim: adisyon kalemi ya da (bölünmüş menüde) bileşeni. */
export interface KitchenUnit {
  lineId: string;
  /** Bileşende menünün üst satırı. */
  parentLineId: string | null;
  /** Üst (adisyondaki) kalem: marş, not ve adet buna bağlı. */
  topLineId: string;
  menuItemId: string | null;
  name: string;
  quantity: number;
  detail: ReceiptDetail[];
  note: string | null;
  course: number | null;
}

export interface RoutedUnit extends KitchenUnit {
  destinations: Destination[];
}

/** Aynı karttaki kalemler aynı yazıcılara basılır. Menü bileşeni kendi kartında kalır. */
export function orderGroupKey(
  item: Pick<KitchenUnit, 'lineId' | 'parentLineId'>,
  stationId: string | null,
  printerIds: string[],
  heldCourse: number | null,
) {
  return JSON.stringify([stationId, heldCourse, [...printerIds].sort(), item.parentLineId ? item.lineId : null]);
}

const children = (lines: RouteLine[], id: string) => lines.filter((l) => l.parentLineId === id).sort((a, b) => a.sortOrder - b.sortOrder);

/** Seçenek/porsiyon (ve bileşenlerin) ayrıntısı. */
function detailOf(lines: RouteLine[], id: string, withComponents: boolean): ReceiptDetail[] {
  const out: ReceiptDetail[] = [];
  for (const c of children(lines, id)) {
    if (c.kind === 'COMPONENT') {
      if (!withComponents) continue;
      out.push({ kind: 'COMPONENT', name: c.name, ...(c.unitQuantity !== 1 ? { quantity: c.unitQuantity } : {}) });
      for (const o of children(lines, c.id)) out.push({ kind: o.kind, name: o.name, group: o.groupName, ...(o.unitQuantity !== 1 ? { quantity: o.unitQuantity } : {}), ...(o.noPrint ? { noPrint: true } : {}) });
    } else {
      out.push({ kind: c.kind, name: c.name, group: c.groupName, ...(c.unitQuantity !== 1 ? { quantity: c.unitQuantity } : {}), ...(c.noPrint ? { noPrint: true } : {}) });
    }
  }
  return out;
}

/**
 * Üst kalemlerden mutfak birimleri. Bölünen menüde menü başlığı birim değildir;
 * her bileşen ayrı birimdir (menünün adı ayrıntıda).
 */
export function kitchenUnits(lines: RouteLine[], topIds: string[], ctx: Pick<RouteContext, 'items' | 'settings'>): KitchenUnit[] {
  const out: KitchenUnit[] = [];
  for (const id of topIds) {
    const top = lines.find((l) => l.id === id);
    if (!top || top.parentLineId || top.kind === FEE_KIND) continue;
    const comps = children(lines, top.id).filter((c) => c.kind === 'COMPONENT');
    if (top.kind === 'SET' && comps.length && ctx.settings.splitSetComponents) {
      for (const c of comps) {
        out.push({
          lineId: c.id,
          parentLineId: top.id,
          topLineId: top.id,
          menuItemId: c.menuItemId,
          name: c.name,
          quantity: c.quantity,
          detail: [{ kind: 'SET', name: top.name }, ...detailOf(lines, c.id, false)],
          note: top.note,
          course: c.course ?? top.course,
        });
      }
      continue;
    }
    out.push({ lineId: top.id, parentLineId: null, topLineId: top.id, menuItemId: top.menuItemId, name: top.name, quantity: top.quantity, detail: detailOf(lines, top.id, true), note: top.note, course: top.course });
  }
  return out;
}

/** Ürünün geçerli yönlendirme kuralları: ürününki, yoksa kategorininki (üst kategorilere çıkarak). */
export function rulesFor(menuItemId: string | null, ctx: Pick<RouteContext, 'items' | 'categories' | 'routes'>): RouteRule[] {
  if (!menuItemId) return [];
  const own = ctx.routes.filter((r) => r.menuItemId === menuItemId);
  if (own.length) return own;
  let cat = ctx.items.get(menuItemId)?.menuCategoryId ?? null;
  const seen = new Set<string>();
  while (cat && !seen.has(cat)) {
    seen.add(cat);
    const c = cat;
    const rules = ctx.routes.filter((r) => r.menuCategoryId === c);
    if (rules.length) return rules;
    cat = ctx.categories.get(c) ?? null;
  }
  return [];
}

/** Ürünün hedefleri (her hedef bir kez). Kuralı ya da varsayılan istasyonu yoksa istasyonsuz tek hedef. */
export function destinationsFor(menuItemId: string | null, ctx: RouteContext): Destination[] {
  const stationIds = new Set(ctx.stations.map((s) => s.id));
  const printers = new Map(ctx.printers.map((p) => [p.id, p]));
  const stationPrinters = (sid: string) => ctx.printers.filter((p) => p.stationId === sid && p.kind === 'PRINTER').map((p) => p.id);
  const out = new Map<string, Destination>();
  const addStation = (own: string) => {
    if (!stationIds.has(own)) return;
    const swap = ctx.stationSwaps?.[own];
    const sid = swap && stationIds.has(swap) ? swap : own;
    const key = `station:${sid}`;
    out.set(key, { key, stationId: sid, printerIds: stationPrinters(sid) });
  };
  // Bu şubede uygulanamayan bir ürün kuralı kategori kalıtımını kesmesin.
  const routes = ctx.routes.filter(r => {
    if (r.stationId) return stationIds.has(r.stationId);
    const printer = r.printerId && printers.get(r.printerId);
    if (!printer) return false;
    if (ctx.settings.useOwnPrinters && printer.kind === 'PRINTER') return true;
    return !!printer.stationId && stationIds.has(printer.stationId);
  });
  for (const r of rulesFor(menuItemId, { ...ctx, routes })) {
    if (r.stationId) addStation(r.stationId);
    else if (r.printerId) {
      const p = printers.get(r.printerId);
      if (!p) continue;
      if (!ctx.settings.useOwnPrinters || p.kind !== 'PRINTER') {
        // Yazıcının istasyonuna sayılır (KDS ekranı da istasyonuyla görünür).
        if (p.stationId) addStation(p.stationId);
        continue;
      }
      // Doğrudan yazıcı: yazıcının istasyonu varsa o istasyonun hedefine eklenir.
      const key = p.stationId && stationIds.has(p.stationId) ? `station:${p.stationId}` : 'none';
      const d = out.get(key) ?? { key, stationId: key === 'none' ? null : p.stationId, printerIds: [] as string[] };
      if (!d.printerIds.includes(p.id)) d.printerIds.push(p.id);
      out.set(key, d);
    }
  }
  if (!out.size) {
    const def = ctx.stations.find((s) => s.isDefault);
    if (def) addStation(def.id);
    else out.set('none', { key: 'none', stationId: null, printerIds: [] });
  }
  return [...out.values()];
}

/** Birimler ve hedefleri. */
export function routeUnits(lines: RouteLine[], topIds: string[], ctx: RouteContext): RoutedUnit[] {
  return kitchenUnits(lines, topIds, ctx).map((u) => ({ ...u, destinations: destinationsFor(u.menuItemId, ctx) }));
}

/** Hedef anahtarına göre birimler (her birim her hedefte bir kez). */
export function groupByDestination(units: RoutedUnit[]): { destination: Destination; units: KitchenUnit[] }[] {
  const groups = new Map<string, { destination: Destination; units: KitchenUnit[] }>();
  for (const u of units) {
    for (const d of u.destinations) {
      const g = groups.get(d.key) ?? { destination: { ...d, printerIds: [] }, units: [] };
      for (const p of d.printerIds) if (!g.destination.printerIds.includes(p)) g.destination.printerIds.push(p);
      if (!g.units.some((x) => x.lineId === u.lineId)) {
        const { destinations: _d, ...unit } = u;
        g.units.push(unit);
      }
      groups.set(d.key, g);
    }
  }
  return [...groups.values()];
}

/** İstasyon önerisi (kategori adından): "İçecek/Kahve/Bar" → Bar, "Tatlı" → Tatlı, "Salata/Meze" → Soğuk, diğerleri Sıcak. */
export function suggestStation(categoryName: string): 'Bar' | 'Tatlı' | 'Soğuk' | 'Sıcak' {
  const n = categoryName.toLocaleLowerCase('tr-TR');
  if (/(içecek|icecek|kahve|çay|bar|kokteyl|meşrubat|şarap|bira|soğuk içecek|sıcak içecek|smoothie|limonata)/.test(n)) return 'Bar';
  if (/(tatlı|tatli|pasta|dondurma|baklava|künefe)/.test(n)) return 'Tatlı';
  if (/(salata|meze|soğuk|kahvaltı|aperatif)/.test(n)) return 'Soğuk';
  return 'Sıcak';
}

export const STATION_PRESETS = {
  CAFE: [{ name: 'Bar', kind: 'BAR', isDefault: true }],
  RESTAURANT: [
    { name: 'Sıcak', kind: 'HOT', isDefault: true },
    { name: 'Soğuk', kind: 'COLD', isDefault: false },
    { name: 'Bar', kind: 'BAR', isDefault: false },
    { name: 'Tatlı', kind: 'DESSERT', isDefault: false },
  ],
  BAR: [
    { name: 'Bar', kind: 'BAR', isDefault: true },
    { name: 'Mutfak', kind: 'KITCHEN', isDefault: false },
  ],
} as const;
export type StationPreset = keyof typeof STATION_PRESETS;
