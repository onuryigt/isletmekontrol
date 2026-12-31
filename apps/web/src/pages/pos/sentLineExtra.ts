import { ApiError } from '../../api/client';
import type { SaleItem, SaleOptionGroup, TicketCommand, TicketLine } from '../../lib/pos';
import { componentPicks, itemGroups, optionPicks, optionSelectionFromChildren, setSelectionFromChildren } from '../../lib/posOptions';

/** Kalemin seçimi, ekleme komutundaki biçimiyle; bilinmiyorsa null (ana kasanın yayını yalnız adını taşır). */
export function lineChoices(row: TicketLine & { incomplete?: boolean }, item: SaleItem, catalog: ReadonlyMap<string, SaleOptionGroup>) {
  if (!row.children.length && (row.localTaxIncomplete || row.incomplete || item.kind === 'SET')) return null;
  const groups = itemGroups(item, catalog);
  return item.kind === 'SET'
    ? { components: componentPicks(item, setSelectionFromChildren(item, row.children, catalog), catalog) }
    : row.children.length ? { options: optionPicks(groups, optionSelectionFromChildren(groups, row.children)) } : {};
}

/**
 * Mutfağa gitmiş satırda "+": basılan adet değişmez, fark aynı seçimle yeni ürün olarak eklenir.
 * Seçimi bilinmeyen satır (ana kasanın yayını yalnız adını taşır) sade ürün eklemesin diye reddedilir.
 */
export function sentLineExtra(
  row: TicketLine & { incomplete?: boolean },
  cmd: Extract<TicketCommand, { type: 'SET_QUANTITY' | 'UPDATE_LINE' }>,
  items: ReadonlyMap<string, SaleItem>,
  catalog: ReadonlyMap<string, SaleOptionGroup>,
): TicketCommand {
  const item = row.menuItemId ? items.get(row.menuItemId) : undefined;
  const choices = item && lineChoices(row, item, catalog);
  if (!item || !choices || item.saleUnit === 'KG' || row.treat || row.discount || row.listUnitPrice != null ||
      (cmd.type === 'UPDATE_LINE' && cmd.note !== undefined && cmd.note !== row.note)) {
    throw new ApiError(409, 'Bu ürün mutfağa gönderildi. Ek miktarı yeni ürün olarak girin.', 'POS_KITCHEN_SENT');
  }
  return { type: 'ADD_ITEM', menuItemId: item.id, quantity: (cmd.quantity ?? row.quantity) - row.quantity, ...choices,
    ...(row.note ? { note: row.note } : {}), ...(item.openPrice ? { unitPrice: row.unitPrice } : {}) };
}
