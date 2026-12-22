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

/** Yeni adisyona yalnız taşınan kalemlerin basımını geçir. Aynı yazıcıya
 * ait ilk toplam doğrulanamıyorsa eksik veriden yeni bir işaret üretme. */
export function movedKitchenMarks(
  marks: string[],
  print: { lines: { id: string; quantity: number }[]; routes?: Record<string, string[]> } | undefined,
  carried: ReadonlySet<string>,
): string[] {
  if (!print?.lines.length) return marks;
  return marks.flatMap(mark => {
    const match = /^([^:]+):KITCHEN:(\d+)$/.exec(mark);
    if (!match) return [mark];
    const printer = match[1];
    const ids = print.routes && Object.hasOwn(print.routes, printer) ? new Set(print.routes[printer]) : null;
    // Önceki sürümde yönlendirme tutulmuyordu. Ancak tüm fiş aynı
    // yazıcıdan geçtiyse hangi ürünlerin basıldığı kesin olarak bilinir.
    const lines = ids ? print.lines.filter(line => ids.has(line.id)) : print.lines;
    const units = (rows: typeof lines) => Math.round(rows.reduce((sum, line) => sum + line.quantity, 0) * 1000);
    if (units(lines) !== Number(match[2])) return [mark];
    const moved = units(lines.filter(line => carried.has(line.id)));
    return moved > 0 ? [printer + ':KITCHEN:' + moved] : [];
  });
}
