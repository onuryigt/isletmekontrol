import type { Ticket, TicketLine } from '../../../lib/pos';
import { amountsOf, lineSelectionAmount, lineUnpaid, type Selection, selectionTotal } from './paymentModel';

/** Kesintide kişilerin ödediği ürünler: adet ve tutar. Ödeme kuyruğa yalnız tutarla girer. */
export type Taken = ReadonlyMap<string, { quantity: number; amount: number }>;

/**
 * Seçim listesine verilecek satırlar. Her satır, adisyon indirimi ve servis
 * dahil toplamdan kendi payını taşır; ödenen adet düşülür, bedava satır çıkar.
 */
export function payableLines(ticket: Ticket, taken: Taken): TicketLine[] {
  const gross = (l: TicketLine) => l.treat ? 0 : Math.max(0, l.netTotal ?? l.displayTotal ?? l.total);
  const all = ticket.lines.reduce((sum, l) => sum + gross(l), 0);
  return ticket.lines.filter(l => gross(l) > 0).map(l => {
    const own = taken.get(l.id);
    const share = Math.round(ticket.total * (gross(l) / all));
    return { ...l, paidQuantity: (l.paidQuantity ?? 0) + (own?.quantity ?? 0),
      unpaidNet: Math.max(0, share - (l.paidAmount ?? 0) - (own?.amount ?? 0)) };
  });
}

/** Seçilenin tutarı. Ödenmemiş bütün ürünler seçiliyse kalanın tamamıdır: kuruş açıkta kalmaz. */
export function selectedDue(lines: readonly TicketLine[], sel: Selection, left: number): number {
  const all = lines.every(l => {
    const open = lineUnpaid(l).quantity;
    return open <= 0 || (sel.get(l.id) ?? 0) >= open;
  });
  return all && sel.size ? left : Math.min(left, selectionTotal(lines, sel));
}

export function take(taken: Taken, lines: readonly TicketLine[], sel: Selection): Taken {
  const next = new Map(taken);
  for (const l of lines) {
    const quantity = sel.get(l.id);
    if (!quantity) continue;
    const old = next.get(l.id);
    next.set(l.id, { quantity: (old?.quantity ?? 0) + quantity,
      amount: (old?.amount ?? 0) + lineSelectionAmount(lineUnpaid(l), quantity) });
  }
  return next;
}

// Pencere iki kişi arasında kapatılabilir. Yalnız bu kasada, sayfa açıkken hatırlanır.
const memory = new Map<string, { paid: number; taken: Taken }>();
const paidOf = (t: Ticket) => t.total - amountsOf(t).remaining;

export function remember(ticket: Ticket, taken: Taken) {
  memory.delete(ticket.id);
  memory.set(ticket.id, { paid: paidOf(ticket), taken });
  if (memory.size > 50) memory.delete(memory.keys().next().value!);
}

type Resolve = (lineId: string) => string;

/** Araya başka ödeme girdiyse ya da ödenen ürün adisyonda yoksa boş döner. Eşitlenen satırın yeni kimliğini `resolve` verir. */
export function recall(ticket: Ticket | null, resolve: Resolve = id => id): Taken {
  const kept = ticket && memory.get(ticket.id);
  if (!kept || kept.paid !== paidOf(ticket)) return new Map();
  const taken = new Map<string, { quantity: number; amount: number }>();
  for (const [old, x] of kept.taken) {
    const id = ticket.lines.some(l => l.id === old) ? old : resolve(old), same = taken.get(id);
    taken.set(id, { quantity: (same?.quantity ?? 0) + x.quantity, amount: (same?.amount ?? 0) + x.amount });
  }
  const fits = [...taken].every(([id, x]) => {
    const line = ticket.lines.find(l => l.id === id);
    return line && !line.treat && line.quantity - (line.paidQuantity ?? 0) >= x.quantity;
  });
  return fits ? taken : new Map();
}

/** Ödenen ürünler hatırlanıyordu ama adisyona artık uymuyor. */
export const forgotten = (ticket: Ticket | null, resolve?: Resolve) => !!ticket && !!memory.get(ticket.id)?.taken.size && !recall(ticket, resolve).size;
