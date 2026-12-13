/**
 * Adisyonun iyimser görünümü: sunucu yanıtı gelene kadar bekleyen komutlar
 * ekranda uygulanmış gösterilir. Sunucu yanıtı her zaman esastır; bu yalnızca
 * görüntüdür. Para kuralları sunucudaki pos/money.ts ile aynıdır.
 */
import { lineTotal, type SaleItem, type SaleOptionGroup, type Ticket, type TicketCommand, type TicketLine } from '../../lib/pos';
import {
  defaultOptionSelection,
  defaultSetSelection,
  itemDisplayName,
  itemUnitPrice,
  needsDialog,
  optionSelectionFromPicks,
  resolveGroups,
  setSelectionFromPicks,
  setUnitPrice,
} from '../../lib/posOptions';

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
    const t = shownTotal(l);
    total += t;
    taxTotal += vatOf(t, l.taxRateBp);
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

/** Kalemin ekranda gösterilen toplamı (seçimlerle); eski yanıtta yoksa üst satırın toplamı. */
export const shownTotal = (l: Pick<TicketLine, 'total' | 'displayTotal'>) => l.displayTotal ?? l.total;
export const shownUnitPrice = (l: Pick<TicketLine, 'unitPrice' | 'displayUnitPrice'>) => l.displayUnitPrice ?? l.unitPrice;

const NO_GROUPS: ReadonlyMap<string, SaleOptionGroup> = new Map();

/** Seçimli eklemenin iyimser adı ve bir adet fiyatı (yalnız görüntü; doğrusu sunucu yanıtında). */
function configuredPrice(item: SaleItem, cmd: Extract<TicketCommand, { type: 'ADD_ITEM' }>, groups: ReadonlyMap<string, SaleOptionGroup>) {
  if (item.kind === 'SET') {
    const sel = cmd.components ? setSelectionFromPicks(item, cmd.components, groups) : defaultSetSelection(item, groups);
    return { name: item.name, unitPrice: 0, unit: setUnitPrice(item, sel, groups) };
  }
  const gs = resolveGroups(item.groupIds, groups);
  const sel = cmd.options ? optionSelectionFromPicks(gs, cmd.options) : defaultOptionSelection(gs);
  const unit = itemUnitPrice(item, gs, sel);
  const portion = gs.filter((g) => g.kind === 'PORTION');
  return { name: itemDisplayName(item.name, gs, sel), unitPrice: itemUnitPrice(item, portion, sel), unit };
}

/** Sunucu adisyonu + bekleyen komutlar → ekranda gösterilecek adisyon. */
export function applyOptimistic(
  ticket: Ticket | null,
  pending: PendingOp[],
  items: ReadonlyMap<string, SaleItem>,
  groups: ReadonlyMap<string, SaleOptionGroup> = NO_GROUPS,
): TicketView | null {
  if (!ticket && !pending.some((p) => p.cmd.type === 'ADD_ITEM' && p.cmd.menuItemId)) return ticket;
  let lines: ViewLine[] = [...(ticket?.lines ?? [])];
  let touched = false;
  for (const { opId, cmd } of pending) {
    if (cmd.type === 'ADD_ITEM' && cmd.menuItemId) {
      const item = items.get(cmd.menuItemId);
      if (!item) continue;
      const qty = cmd.quantity ?? 1;
      const configured = !!(cmd.options || cmd.components || cmd.note?.trim()) || needsDialog(item);
      // Seçimsiz ürün aynı seçimsiz kalemle birleşir; seçimli kalemin birleşmesine sunucu karar verir.
      // Kg kalemleri birleşmez: her tartım ayrı satır (POS-1b).
      const same = configured || item.saleUnit === 'KG' ? -1 : lines.findIndex((l) => l.menuItemId === item.id && l.unitPrice === item.price && !l.children?.length && !l.note);
      if (same >= 0) {
        const l = lines[same];
        const quantity = l.quantity + qty;
        lines[same] = { ...l, quantity, total: lineTotal(l.unitPrice, quantity), displayTotal: lineTotal(shownUnitPrice(l), quantity) };
      } else {
        const p = configured ? configuredPrice(item, cmd, groups) : { name: item.name, unitPrice: item.price, unit: item.price };
        lines.push({
          id: `tmp-${opId}`,
          menuItemId: item.id,
          kind: item.kind ?? 'ITEM',
          name: p.name,
          code: item.code,
          categoryName: null,
          unitPrice: p.unitPrice,
          quantity: qty,
          total: lineTotal(p.unitPrice, qty),
          taxRateBp: item.taxRateBp,
          addedByName: '',
          note: cmd.note?.trim() || null,
          configKey: null,
          children: [],
          displayUnitPrice: p.unit,
          displayTotal: lineTotal(p.unit, qty),
          pending: true,
        });
      }
      touched = true;
    } else if (cmd.type === 'UPDATE_LINE') {
      lines = lines.map((l) => (l.id === cmd.lineId ? { ...l, pending: true, ...(cmd.note !== undefined ? { note: cmd.note?.trim() || null } : {}) } : l));
      touched = true;
    } else if (cmd.type === 'SET_NOTE') {
      lines = lines.map((l) => (l.id === cmd.lineId ? { ...l, note: cmd.note?.trim() || null } : l));
      touched = true;
    } else if (cmd.type === 'SET_QUANTITY') {
      lines =
        cmd.quantity <= 0
          ? lines.filter((l) => l.id !== cmd.lineId)
          : lines.map((l) =>
              l.id === cmd.lineId ? { ...l, quantity: cmd.quantity, total: lineTotal(l.unitPrice, cmd.quantity), displayTotal: lineTotal(shownUnitPrice(l), cmd.quantity) } : l,
            );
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
