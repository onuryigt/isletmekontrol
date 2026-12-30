import { ApiError } from '../../api/client';
import type { SaleItem, SaleOptionGroup, TicketCommand, TicketLine } from '../../lib/pos';
import { componentPicks, itemGroups, optionPicks, optionSelectionFromChildren, setSelectionFromChildren } from '../../lib/posOptions';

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
  const unknownChoices = !row.children.length && (row.localTaxIncomplete || row.incomplete || item?.kind === 'SET');
  if (!item || unknownChoices || item.saleUnit === 'KG' || row.treat || row.discount || row.listUnitPrice != null ||
      (cmd.type === 'UPDATE_LINE' && cmd.note !== undefined && cmd.note !== row.note)) {
    throw new ApiError(409, 'Bu ürün mutfağa gönderildi. Ek miktarı yeni ürün olarak girin.', 'POS_KITCHEN_SENT');
  }
  const groups = itemGroups(item, catalog);
  const choices = item.kind === 'SET'
    ? { components: componentPicks(item, setSelectionFromChildren(item, row.children, catalog), catalog) }
    : row.children.length ? { options: optionPicks(groups, optionSelectionFromChildren(groups, row.children)) } : {};
  return { type: 'ADD_ITEM', menuItemId: item.id, quantity: (cmd.quantity ?? row.quantity) - row.quantity, ...choices,
    ...(row.note ? { note: row.note } : {}), ...(item.openPrice ? { unitPrice: row.unitPrice } : {}) };
}
