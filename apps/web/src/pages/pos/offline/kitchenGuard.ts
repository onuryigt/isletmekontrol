import type { TicketCommand } from '../../../lib/pos';
import type { HubTicket } from './hub/protocol';
import { tmpOwner } from './outbox';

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

/** Ana kasanın yayınında bütünüyle mutfağa gitmiş görünen eklemeler (`opId`). */
export function hubPrintedAdds(h: Pick<HubTicket, 'lines'> | undefined): Set<string> {
  const sent = new Set<string>();
  const waiting = new Set<string>();
  for (const l of h?.lines ?? []) {
    for (const op of [tmpOwner(l.id), ...(l.mergedAdds ?? []).map(a => a.opId)]) if (op) (l.sent ? sent : waiting).add(op);
  }
  for (const op of waiting) sent.delete(op);
  return sent;
}

/** Bu kasanın eski kopyasında gönderilmemiş, ana kasanın yayınında mutfağa gitmiş görünen kalemler yeniden basılmaz. */
export function sentAtHub<T extends { lines: { id: string; quantity: number; sent?: boolean }[] }>(view: T, h: Pick<HubTicket, 'lines'> | undefined): T {
  const sent = new Map((h?.lines ?? []).filter(l => l.sent).map(l => [l.id, l.quantity]));
  if (!view.lines.some(l => l.sent === false && !tmpOwner(l.id) && sent.get(l.id) === l.quantity)) return view;
  return { ...view, lines: view.lines.map(l => l.sent === false && !tmpOwner(l.id) && sent.get(l.id) === l.quantity ? { ...l, sent: true } : l) };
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
