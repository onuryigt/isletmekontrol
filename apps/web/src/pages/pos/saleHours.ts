import type { SaleItem, TicketCommand, TicketLine } from '../../lib/pos';
import { componentPicks, defaultSetSelection, type GroupMap } from '../../lib/posOptions';
import { localClock } from '../../lib/posPricing/promotions';

type Clock = ReturnType<typeof localClock>;
export function branchClock(zone: string | undefined, at: Date): Clock | null {
  if (!zone) return null;
  try { return localClock(at, zone); } catch { return null; }
}

export function saleHoursSuffix(w: SaleItem['saleWindow']) {
  return w?.from && w.to && w.from !== w.to ? ' · ' + w.from + '–' + w.to : '';
}

const minute = (s: string) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3));

// Gece yarısını geçen satışın günü, aralığın başladığı gündür.
export function outsideHours(w: SaleItem['saleWindow'], clock: Clock | null) {
  if (!w) return false;
  if (!clock) return !!(w.from && w.to && w.from !== w.to) || !!w.days?.length;
  let day = clock.weekday;
  if (w.from && w.to && w.from !== w.to) {
    const start = minute(w.from), end = minute(w.to);
    if (start < end) {
      if (clock.minutes < start || clock.minutes >= end) return true;
    } else if (clock.minutes < end) day = day === 1 ? 7 : day - 1;
    else if (clock.minutes < start) return true;
  }
  return !!w.days?.length && !w.days.includes(day);
}

type Line = Pick<TicketLine, 'quantity' | 'menuItemId'> & {
  kind?: string;
  children: Pick<TicketLine['children'][number], 'menuItemId'>[];
};
export function closedItem(cmd: TicketCommand, items: ReadonlyMap<string, SaleItem>, groups: GroupMap,
  line: Line | undefined, zone: string | undefined, at: Date) {
  let clock: Clock | null | undefined;
  const blocked = (id?: string | null) => {
    const item = id ? items.get(id) : undefined;
    if (!item?.saleWindow) return;
    if (clock === undefined) clock = branchClock(zone, at);
    if (outsideHours(item.saleWindow, clock)) return item;
  };
  if (cmd.type === 'ADD_ITEM') {
    const parent = blocked(cmd.menuItemId);
    if (parent) return parent;
    const item = cmd.menuItemId ? items.get(cmd.menuItemId) : undefined;
    for (const unit of cmd.units?.length ? cmd.units : [cmd]) {
      const picks = unit.components ?? (item?.kind === 'SET'
        ? componentPicks(item, defaultSetSelection(item, groups), groups) : []);
      for (const pick of picks) {
        const child = blocked(pick.menuItemId);
        if (child) return child;
      }
    }
  }
  if (!line || (cmd.type !== 'UPDATE_LINE' && cmd.type !== 'SET_QUANTITY')) return;
  const increase = (cmd.quantity ?? line.quantity) > line.quantity;
  const previous = new Set(line.children.map(c => c.menuItemId));
  if (increase) {
    const parent = blocked(line.menuItemId);
    if (parent) return parent;
    // Ana kasa yayını menü bileşenlerinin kimliklerini taşımaz. Adlarından tahmin etme.
    // Olası içeriklerden biri kapalıysa kasiyer yeni satırda açık seçimleri belirleyebilir.
    const menu = line.menuItemId ? items.get(line.menuItemId) : undefined;
    if (menu?.kind === 'SET' && line.kind === 'ITEM' && !line.children.length &&
        !(cmd.type === 'UPDATE_LINE' && cmd.components?.length) &&
        menu.slots.some(slot => slot.components.some(part => blocked(part.menuItemId)))) {
      return 'UNKNOWN_COMPONENT' as const;
    }
  }
  // Önceden satılan bir ürünü azaltma veya notunu düzeltme engellenmez.
  const parts = cmd.type === 'UPDATE_LINE' && cmd.components ? cmd.components : line.children;
  for (const part of parts) {
    if (!increase && previous.has(part.menuItemId)) continue;
    const child = blocked(part.menuItemId);
    if (child) return child;
  }
}
