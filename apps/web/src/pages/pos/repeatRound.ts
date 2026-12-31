import type { SaleItem, SaleOptionGroup, TicketCommand, TicketLine } from '../../lib/pos';
import { closedItem } from './saleHours';
import { lineChoices } from './sentLineExtra';

export interface Round {
  commands: Extract<TicketCommand, { type: 'ADD_ITEM' }>[];
  /** Düğmede yazan özet: "2 Bira, 1 Kola". */
  text: string;
  /** Bu turda olup şimdi eklenemeyen ürünler. */
  skipped: string[];
}

/**
 * Mutfağa en son giden sipariş, aynı seçim ve notlarla yeniden eklenmek üzere. Fiyat bugünkü fiyattır; ikram ve indirim taşınmaz.
 * Gönderilmemiş ürün varken null döner: tur daha bitmemiştir ve ikinci dokunuş ürünleri katlardı.
 */
export function lastRound(lines: readonly (TicketLine & { pending?: boolean; incomplete?: boolean })[], items: ReadonlyMap<string, SaleItem>,
  catalog: ReadonlyMap<string, SaleOptionGroup>, zone: string | null | undefined, now = new Date(), hidden?: ReadonlySet<string>): Round | null {
  if (!lines.length || lines.some(l => !l.sentAt || l.sent === false || l.pending)) return null;
  const last = lines.reduce((at, l) => (l.sentAt! > at ? l.sentAt! : at), '');
  const round: Round = { commands: [], text: '', skipped: [] };
  const names: string[] = [];
  for (const line of lines) {
    if (line.sentAt !== last) continue;
    const item = line.menuItemId ? items.get(line.menuItemId) : undefined;
    const choices = item && lineChoices(line, item, catalog);
    if (!item || !choices || item.saleUnit === 'KG' || item.soldOut || item.centerClosed || item.isPackage || (item.categoryId && hidden?.has(item.categoryId))) {
      round.skipped.push(line.name);
      continue;
    }
    const cmd: Round['commands'][number] = { type: 'ADD_ITEM', menuItemId: item.id, quantity: line.quantity, ...choices,
      ...(line.note ? { note: line.note } : {}), ...(item.openPrice ? { unitPrice: line.unitPrice } : {}) };
    if (closedItem(cmd, items, catalog, undefined, zone ?? undefined, now)) round.skipped.push(line.name);
    else { round.commands.push(cmd); names.push(`${line.quantity} ${line.name}`); }
  }
  round.text = names.join(', ');
  return round.commands.length ? round : null;
}
