/**
 * Adisyonun iyimser görünümü: sunucu yanıtı gelene kadar bekleyen komutlar
 * ekranda uygulanmış gösterilir. Sunucu yanıtı her zaman esastır; bu yalnızca
 * görüntüdür. Para kuralları sunucudaki pos/money.ts ile aynıdır.
 */
import { lineTotal, type SaleItem, type Ticket, type TicketCommand, type TicketLine } from '../../lib/pos';

export interface PendingOp {
  opId: string;
  cmd: TicketCommand;
}

export type ViewLine = TicketLine & { pending?: boolean };
export type TicketView = Omit<Ticket, 'lines'> & { lines: ViewLine[] };

/** KDV dahil tutarın içindeki KDV (oran on binde). */
export function vatOf(gross: number, rateBp: number): number {
  if (rateBp <= 0 || gross === 0) return 0;
  const g = Math.abs(gross);
  const net = Math.floor((g * 10_000 * 2 + (10_000 + rateBp)) / ((10_000 + rateBp) * 2));
  return Math.sign(gross) * (g - net);
}

function retotal(lines: ViewLine[]): { total: number; taxTotal: number; itemCount: number } {
  let total = 0;
  let taxTotal = 0;
  let itemCount = 0;
  for (const l of lines) {
    total += l.total;
    taxTotal += vatOf(l.total, l.taxRateBp);
    itemCount += l.quantity;
  }
  return { total, taxTotal, itemCount };
}

const EMPTY: TicketView = {
  id: '',
  number: 0,
  status: 'OPEN',
  version: 0,
  orderType: 'TAKEAWAY',
  openedAt: '',
  openedByName: '',
  closedAt: null,
  closedByName: null,
  terminalName: null,
  businessDate: null,
  total: 0,
  taxTotal: 0,
  paidTotal: 0,
  changeGiven: 0,
  itemCount: 0,
  customerLabel: null,
  hasSale: false,
  lines: [],
  payments: [],
};

/** Sunucu adisyonu + bekleyen komutlar → ekranda gösterilecek adisyon. */
export function applyOptimistic(ticket: Ticket | null, pending: PendingOp[], items: ReadonlyMap<string, SaleItem>): TicketView | null {
  if (!ticket && !pending.some((p) => p.cmd.type === 'ADD_ITEM' && p.cmd.menuItemId)) return ticket;
  let lines: ViewLine[] = [...(ticket?.lines ?? [])];
  let touched = false;
  for (const { opId, cmd } of pending) {
    if (cmd.type === 'ADD_ITEM' && cmd.menuItemId) {
      const item = items.get(cmd.menuItemId);
      if (!item) continue;
      const qty = cmd.quantity ?? 1;
      const same = lines.findIndex((l) => l.menuItemId === item.id && l.unitPrice === item.price);
      if (same >= 0) {
        const l = lines[same];
        const quantity = l.quantity + qty;
        lines[same] = { ...l, quantity, total: lineTotal(l.unitPrice, quantity) };
      } else {
        lines.push({
          id: `tmp-${opId}`,
          menuItemId: item.id,
          name: item.name,
          code: item.code,
          categoryName: null,
          unitPrice: item.price,
          quantity: qty,
          total: lineTotal(item.price, qty),
          taxRateBp: item.taxRateBp,
          addedByName: '',
          pending: true,
        });
      }
      touched = true;
    } else if (cmd.type === 'SET_QUANTITY') {
      lines =
        cmd.quantity <= 0
          ? lines.filter((l) => l.id !== cmd.lineId)
          : lines.map((l) => (l.id === cmd.lineId ? { ...l, quantity: cmd.quantity, total: lineTotal(l.unitPrice, cmd.quantity) } : l));
      touched = true;
    } else if (cmd.type === 'REMOVE_LINE') {
      lines = lines.filter((l) => l.id !== cmd.lineId);
      touched = true;
    }
  }
  const base = ticket ?? EMPTY;
  if (!touched) return base;
  return { ...base, lines, ...retotal(lines) };
}

/** Adet metni: "2", "0,5". */
export const qtyText = (q: number) => q.toLocaleString('tr-TR', { maximumFractionDigits: 3 });

/** "₺12,50" → 1250 kuruş; "12", "12.5", "12,50" kabul edilir. Geçersizse null. */
export function parseMoneyInput(text: string): number | null {
  const t = text.replace(/[₺\s]/g, '');
  if (!t) return null;
  // "1.250,50" (binlik nokta + ondalık virgül) ya da "1250.5".
  const normalized = t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t;
  if (!/^\d+(\.\d{0,2})?$/.test(normalized)) return null;
  return Math.round(Number(normalized) * 100);
}
