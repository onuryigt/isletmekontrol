import type { TicketCommand } from '../../../lib/pos';

export const KITCHEN_SENT_TEXT = 'Bu ürün mutfağa basıldı. İptali internet gelince yapılır.';

/** İşaretler yazıcıya aittir. Ödeme fişi veya çekmece tek başına mutfak kanıtı değildir. */
export function kitchenSend(cmd: TicketCommand | undefined) {
  return cmd?.type === 'SEND' || (cmd?.type === 'PAY' && !!cmd.localPrinted?.some(m => m.includes(':KITCHEN:')));
}

/** Gönderimden sonra eklenenleri etkilememek için yalnız o andaki satırlara uygulanır. */
export function markKitchenLines<T extends { id: string; sent?: boolean }>(lines: T[], cmd: TicketCommand): T[] {
  const only = cmd.type === 'SEND' && cmd.lineIds?.length ? new Set(cmd.lineIds) : null;
  return lines.map(l => !only || only.has(l.id) ? { ...l, sent: true } : l);
}

export function changesPrintedLine(cmd: TicketCommand, quantity: number) {
  if (cmd.type === 'REMOVE_LINE') return true;
  if (cmd.type === 'SET_QUANTITY') return cmd.quantity < quantity;
  if (cmd.type === 'UPDATE_LINE') {
    return !!(cmd.options || cmd.components) || (cmd.quantity !== undefined && cmd.quantity < quantity);
  }
  return false;
}
