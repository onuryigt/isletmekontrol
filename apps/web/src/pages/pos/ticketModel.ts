import { hasTimedPromotions, promotionClock, promotionTime, type PriceRules } from './automaticPricing';
/**
 * Adisyonun iyimser görünümü: sunucu yanıtı gelene kadar bekleyen komutlar
 * ekranda uygulanmış gösterilir. Sunucu yanıtı her zaman esastır; bu yalnızca
 * görüntüdür. Para kuralları sunucudaki pos/money.ts ile aynıdır.
 */
import { type ComponentPick, lineTotal, type OptionPick, type SaleItem, type SaleOptionGroup, type Ticket, type TicketChildLine, type TicketCommand, type TicketLine } from '../../lib/pos';
import {
  activeGroupIds,
  componentGroupsOf,
  defaultOptionSelection,
  defaultSetSelection,
  itemDisplayName,
  itemGroups,
  itemUnitPrice,
  mergeUnits,
  needsDialog,
  type OptionSelection,
  optionSelectionFromPicks,
  setSelectionFromPicks,
  setUnitPrice,
} from '../../lib/posOptions';

import { kitchenSend, markKitchenLines } from './offline/kitchenGuard';
import { changesPrice, reprice } from './ticketPricing';
export { vatOf } from '../../lib/posPricing/money';

export interface PendingOp {
  createdAt?: string;
  offline?: boolean;
  opId: string;
  cmd: TicketCommand;
  /** POS-10a: kalıcı kuyrukta bekliyor (gönderilmiyor; kalem düzenlenebilir, "Kuyrukta" rozeti). */
  queued?: boolean;
  /** POS-10b: kalıcı kuyruktan (gönderiliyor olsa da): kuyruktaki ödeme yanıt gelene kadar görünümde kalır. */
  outbox?: boolean;
  /** POS-10b: bu ödeme adisyonu cihazda kapatır (kalan sıfırlandı ve otomatik kapanış açık). */
  closes?: boolean;
}

/**
 * `pending`: sunucuya gidiyor (düğmeler kısa süre kapalı). `queued`: POS-10a
 * kalıcı kuyrukta bekliyor (bağlantı yok ya da sırada): kalem düzenlenebilir,
 * "Kuyrukta" rozetiyle görünür.
 */
export type ViewLine = TicketLine & { pending?: boolean; queued?: true; localAdd?: true; mergedAdds?: { opId: string; quantity: number }[] };
/** POS-10a: çevrimdışı açılan adisyonun geçici numarası (`number` 0). */
export type TicketView = Omit<Ticket, 'lines'> & { lines: ViewLine[]; tempNumber?: number; localOnly?: true };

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

/**
 * Adet yerelde (kuyrukta / gönderilirken) değişince sunucunun net tutarı da ölçeklenir; yoksa eski
 * net brütten farklı kalır ve ekranda indirim varmış gibi üstü çizili tutar görünür.
 */
const scaledNet = (l: Pick<TicketLine, 'netTotal' | 'quantity'>, quantity: number) =>
  l.netTotal == null ? l.netTotal : l.quantity > 0 ? Math.round((l.netTotal * quantity) / l.quantity) : undefined;
export const shownUnitPrice = (l: Pick<TicketLine, 'unitPrice' | 'displayUnitPrice'>) => l.displayUnitPrice ?? l.unitPrice;

// Tartılı yalın üründe displayUnitPrice, yuvarlanmış satır toplamından türetilebilir.
export const pricingUnit = (l: TicketLine) => l.children?.length || l.kind === 'SET' ? shownUnitPrice(l) : l.unitPrice;

const NO_GROUPS: ReadonlyMap<string, SaleOptionGroup> = new Map();

let tmpSeq = 0;

/** Seçimin iyimser alt satırları (bir adet için; adet `qty` ile çarpılır). Sunucunun alt satırlarıyla aynı biçim. */
function optionChildren(gs: readonly SaleOptionGroup[], sel: OptionSelection, qty: number): TicketChildLine[] {
  const out: TicketChildLine[] = [];
  const active = activeGroupIds(gs, sel);
  for (const g of gs) {
    if (!active.has(g.id)) continue;
    for (const o of g.options) {
      const uq = sel[g.id]?.[o.id] ?? 0;
      if (uq <= 0) continue;
      const portion = g.kind === 'PORTION';
      const unitPrice = portion ? 0 : o.priceDelta;
      out.push({
        id: `tmp-c${++tmpSeq}`,
        kind: portion ? 'PORTION' : 'OPTION',
        name: o.name,
        groupName: g.name,
        slotName: null,
        optionId: o.id,
        menuItemId: null,
        unitPrice,
        priceDelta: o.priceDelta,
        quantity: uq * qty,
        unitQuantity: uq,
        total: unitPrice * uq * qty,
        children: [],
      });
    }
  }
  return out;
}

/** Seçimli eklemenin iyimser adı, bir adet fiyatı ve alt satırları (yalnız görüntü; doğrusu sunucu yanıtında). */
function configuredLine(item: SaleItem, picks: { options?: OptionPick[]; components?: ComponentPick[] }, groups: ReadonlyMap<string, SaleOptionGroup>, qty: number) {
  if (item.kind === 'SET') {
    const sel = picks.components ? setSelectionFromPicks(item, picks.components, groups) : defaultSetSelection(item, groups);
    const children: TicketChildLine[] = [];
    for (const s of item.slots) {
      if (s.alternativeGroup && sel.alt[s.alternativeGroup] !== s.id) continue;
      for (const c of sel.slots[s.id] ?? []) {
        const comp = s.components.find((x) => x.menuItemId === c.menuItemId);
        if (!comp) continue;
        const gs = componentGroupsOf(comp, groups);
        const portions = gs.filter((g) => g.kind === 'PORTION').flatMap((g) => g.options.filter((o) => (c.options[g.id]?.[o.id] ?? 0) > 0).map((o) => o.name));
        // Tekrar seçilen bileşen her adet için ayrı alt satırdır (sunucu gibi).
        for (let i = 0; i < c.quantity; i++)
          children.push({
            id: `tmp-c${++tmpSeq}`,
            kind: 'COMPONENT',
            name: portions.length ? `${comp.name} (${portions.join(', ')})` : comp.name,
            groupName: null,
            slotName: s.name,
            optionId: null,
            menuItemId: comp.menuItemId,
            unitPrice: 0,
            priceDelta: comp.priceDelta,
            quantity: qty,
            unitQuantity: 1,
            total: 0,
            children: optionChildren(gs, c.options, qty),
          });
      }
    }
    return { name: item.name, unitPrice: 0, unit: setUnitPrice(item, sel, groups), children };
  }
  const gs = itemGroups(item, groups);
  const sel = picks.options ? optionSelectionFromPicks(gs, picks.options) : defaultOptionSelection(gs);
  const unit = itemUnitPrice(item, gs, sel);
  const portion = gs.filter((g) => g.kind === 'PORTION');
  return { name: itemDisplayName(item.name, gs, sel), unitPrice: itemUnitPrice(item, portion, sel), unit, children: optionChildren(gs, sel, qty) };
}

// Açık fiyat seçimin tamamını kapsar. Seçim adları mutfak için korunur.
function pricedSelection(item: SaleItem, picks: { options?: OptionPick[]; components?: ComponentPick[] },
  groups: ReadonlyMap<string, SaleOptionGroup>, qty: number, price?: number) {
  const line = configuredLine(item, picks, groups, qty);
  if (price === undefined || !item.openPrice) return line;
  const included = (child: TicketChildLine): TicketChildLine => ({
    ...child, unitPrice: 0, total: 0, children: child.children.map(included),
  });
  return { ...line, unit: price, unitPrice: price, children: line.children.map(included) };
}

/** Alt satırların adedi üst satırın adediyle değişir. */
function scaleChildren(children: readonly TicketChildLine[], qty: number): TicketChildLine[] {
  return children.map((c) => ({ ...c, quantity: c.unitQuantity * qty, total: c.unitPrice * c.unitQuantity * qty, children: scaleChildren(c.children, qty) }));
}

function sameChoices(a: TicketChildLine[], b: TicketChildLine[]): boolean {
  return a.length === b.length && a.every((x, i) => {
    const y = b[i];
    return x.kind === y.kind && x.optionId === y.optionId && x.menuItemId === y.menuItemId &&
      x.name === y.name && x.slotName === y.slotName && x.unitQuantity === y.unitQuantity &&
      x.unitPrice === y.unitPrice && sameChoices(x.children ?? [], y.children ?? []);
  });
}

// Ekran ve ana kasanın yayını aynı birleştirme kuralını kullanır. İlk kalemin
// eklenme anını koru. Mutfağa giden satırın adedi sonradan değişmez.
function appendItem(lines: ViewLine[], item: SaleItem, next: ViewLine, entry: PendingOp, customPrice: boolean,
  settled: ReadonlySet<string>, commandStart = lines.length) {
  // İleri saatli iki ayrı işlem aynı hesap anına çekilebilir. Seçimli üründe
  // yalnız bu komutta eklenen adetler birleşir, saatin eşit olması yetmez.
  const sameOrderOnly = (entry.offline ?? (entry.outbox || entry.queued)) && needsDialog(item);
  const same = customPrice || item.openPrice || item.saleUnit === 'KG' || next.note ? -1 :
    lines.findIndex((l, i) => l.menuItemId === item.id && l.name === next.name && l.unitPrice === next.unitPrice &&
      (!sameOrderOnly || i >= commandStart) && !settled.has(l.id) &&
      (l.sent === false || (l.sent == null && l.localAdd)) &&
      l.taxRateBp === next.taxRateBp && !l.note && !l.treat && !l.discount && !l.localTaxIncomplete &&
      sameChoices(l.children ?? [], next.children));
  if (same < 0) { lines.push(next); return; }
  const row = lines[same];
  const quantity = row.quantity + next.quantity;
  lines[same] = { ...row, quantity, total: lineTotal(row.unitPrice, quantity), displayTotal: lineTotal(pricingUnit(row), quantity),
    children: scaleChildren(row.children ?? [], quantity), ...(next.queued ? { queued: true } : {}),
    mergedAdds: [...(row.mergedAdds ?? []), { opId: entry.opId, quantity: next.quantity }] };
}

/** Sunucu adisyonu + bekleyen komutlar → ekranda gösterilecek adisyon. */
export function applyOptimistic(
  ticket: Ticket | null,
  pending: PendingOp[],
  items: ReadonlyMap<string, SaleItem>,
  groups: ReadonlyMap<string, SaleOptionGroup> = NO_GROUPS,
  pricing?: PriceRules | null,
): TicketView | null {
  // İlk kuyruk tahsilatı fiyatlandırma sınırıdır. Daha sonra eklenen ürünler
  // eski ödemeye kampanya kazandıramaz, saat geçince ödenmiş fiş açılamaz.
  const first = pending.findIndex(p => p.outbox && p.cmd.type === 'PAY');
  if (first < 0) return applyBatch(ticket, pending, items, groups, pricing);
  const settled = new Set<string>();
  const paid = applyBatch(ticket, pending.slice(0, first + 1), items, groups, pricing, settled, pending[first].createdAt);
  if (!paid || first + 1 === pending.length) return paid;
  return applyBatch(paid, pending.slice(first + 1), items, groups, pricing, settled);
}

function applyBatch(ticket: Ticket | null, pending: PendingOp[], items: ReadonlyMap<string, SaleItem>,
  groups: ReadonlyMap<string, SaleOptionGroup>, pricing?: PriceRules | null, settled = new Set<string>(), firstPaymentAt?: string): TicketView | null {
  if (!ticket && !pending.some((p) => p.cmd.type === 'ADD_ITEM' && p.cmd.menuItemId)) return ticket;
  let unknown = false;
  let base = ticket ?? EMPTY;
  const clock = promotionClock(base, firstPaymentAt);
  const missing = new Set(base.hubUnpricedLines);
  let lines: ViewLine[] = [...(ticket?.lines ?? [])];
  let touched = false;
  for (const entry of pending) {
    const { opId, cmd, queued } = entry;
    if (cmd.type === 'PAY' && entry.outbox) {
      // Tahsilattan önceki kalemler kayda geçer. Yeni ürünleri bunlara
      // katma. Ödemeyi mutfağa gönderim sayıp fiş basımını engelleme.
      for (const line of lines) settled.add(line.id);
      continue;
    }
    if (kitchenSend(cmd)) {
      lines = markKitchenLines(lines, cmd);
      touched = true;
      continue;
    }
    const mark: Pick<ViewLine, 'pending' | 'queued'> = queued ? { queued: true } : { pending: true };
    if (cmd.type === 'SET_INFO') {
      base = { ...base, ...(cmd.guestCount !== undefined ? { guestCount: cmd.guestCount } : {}),
        ...(cmd.customerName !== undefined ? { customerName: cmd.customerName } : {}) };
      touched = true;
    } else if (cmd.type === 'SET_CUSTOMER') {
      base = { ...base, customerLabel: cmd.customer?.trim() || null };
      touched = true;
    } else if (cmd.type === 'ADD_ITEM' && cmd.menuItemId && cmd.units?.length) {
      // POS-2b: adet boyunca dağıtılan ekleme; aynı seçimli adetler tek kalem.
      const item = items.get(cmd.menuItemId);
      if (!item) { unknown = true; continue; }
      const commandStart = lines.length;
      mergeUnits(cmd.units, cmd.unitPrice !== undefined).forEach(({ unit, quantity }, k) => {
        const p = pricedSelection(item, unit, groups, quantity, cmd.unitPrice);
        missing.delete(`tmp-${opId}-${k}`);
        appendItem(lines, item, { ...pendingLine(item, `tmp-${opId}-${k}`, p, quantity, unit.note, mark), createdAt: entry.createdAt, orderedAt: clock(entry.createdAt) }, entry, cmd.unitPrice !== undefined, settled, commandStart);
      });
      touched = true;
    } else if (cmd.type === 'ADD_ITEM' && cmd.menuItemId) {
      const item = items.get(cmd.menuItemId);
      if (!item) { unknown = true; continue; }
      missing.delete(`tmp-${opId}`);
      const qty = cmd.quantity ?? 1;
      const configured = !!(cmd.options || cmd.components || cmd.note?.trim()) || needsDialog(item);
      const price = cmd.unitPrice ?? item.price;
      const p = configured ? pricedSelection(item, cmd, groups, qty, cmd.unitPrice) : { name: item.name, unitPrice: price, unit: price, children: [] };
      appendItem(lines, item, { ...pendingLine(item, `tmp-${opId}`, p, qty, cmd.note, mark), createdAt: entry.createdAt, orderedAt: clock(entry.createdAt) }, entry, cmd.unitPrice !== undefined, settled);
      touched = true;
    } else if (cmd.type === 'UPDATE_LINE') {
      lines = lines.map((l) => {
        if (l.id !== cmd.lineId) return l;
        const quantity = cmd.quantity ?? l.quantity;
        const item = l.menuItemId ? items.get(l.menuItemId) : undefined;
        const note = cmd.note !== undefined ? { note: cmd.note?.trim() || null } : {};
        // Seçim değiştiyse ad, fiyat ve alt satırlar yeniden; yalnız adet değiştiyse ölçeklenir.
        if (!item && (cmd.options || cmd.components)) unknown = true;
        if (item && (cmd.options || cmd.components)) {
          missing.delete(l.id);
          const p = configuredLine(item, cmd, groups, quantity);
          return { ...l, ...note, ...mark, name: p.name, unitPrice: p.unitPrice, quantity, total: lineTotal(p.unitPrice, quantity), children: p.children, displayUnitPrice: p.unit, displayTotal: lineTotal(p.unit, quantity), netTotal: undefined };
        }
        return { ...l, ...note, ...mark, quantity, total: lineTotal(l.unitPrice, quantity), displayTotal: lineTotal(pricingUnit(l), quantity), netTotal: scaledNet(l, quantity), children: scaleChildren(l.children ?? [], quantity) };
      });
      touched = true;
    } else if (cmd.type === 'SET_NOTE') {
      lines = lines.map((l) => (l.id === cmd.lineId ? { ...l, note: cmd.note?.trim() || null, ...(queued ? { queued: true } : {}) } : l));
      touched = true;
    } else if (cmd.type === 'SET_QUANTITY') {
      lines =
        cmd.quantity <= 0
          ? lines.filter((l) => l.id !== cmd.lineId)
          : lines.map((l) =>
              l.id === cmd.lineId
                ? { ...l, quantity: cmd.quantity, total: lineTotal(l.unitPrice, cmd.quantity), displayTotal: lineTotal(pricingUnit(l), cmd.quantity), netTotal: scaledNet(l, cmd.quantity), children: scaleChildren(l.children ?? [], cmd.quantity), ...(queued ? { queued: true } : {}) }
                : l,
            );
      touched = true;
    } else if (cmd.type === 'REMOVE_LINE') {
      lines = lines.filter((l) => l.id !== cmd.lineId);
      touched = true;
    }
  }
  if (base.hubUnpricedLines?.length && !missing.size && base.localPriceIssue === 'INCOMPLETE') {
    base = { ...base, localPriceIssue: undefined, hubUnpricedLines: undefined };
  }
  const pays = pending.filter((p): p is PendingOp & { cmd: Extract<TicketCommand, { type: 'PAY' }> } => p.cmd.type === 'PAY' && !!p.outbox);
  if (unknown) {
    const unpriced: TicketView = { ...base, lines, total: 0, remaining: 0, localPriceIssue: 'INCOMPLETE' };
    return pays.length ? applyQueuedPayments(unpriced, pays) : unpriced;
  }
  if (!touched && !pays.length) return base;
  // Gönderim ve not işlemi de ilk tahsilata kadar saatli kampanyayı ilerletir.
  const timed = !base.paidTotal && !base.pendingTotal && hasTimedPromotions(pricing);
  const totals = touched && (timed || pending.some(p => changesPrice(p.cmd)))
    ? reprice(lines, base, items, pricing, promotionTime(base, pending, clock)) : null;
  // Sunucunun `remaining`'i eski toplamdandır: kuyruktaki ürünlerle kalan yeniden hesaplanır (ödeme tutarı bundan).
  const next: TicketView = totals ? { ...base, ...totals, ...(typeof base.remaining === 'number' ? { remaining: Math.max(0, totals.total - (base.paidTotal ?? 0) - (base.pendingTotal ?? 0)) } : {}) } : touched ? { ...base, lines } : base;
  return pays.length ? applyQueuedPayments(next, pays) : next;
}

/**
 * POS-10b: kuyruktaki (çevrimdışı) ödemeler. Tutar cihazda alınan nakittir
 * (`AMOUNT`, sunucu başka tutar almaz); para üstü alınan − tutar. Kalan 0
 * olunca adisyon yerelde kapanır: `status: 'PAID'`, `queuedClose` ("Kapandı
 * (kuyrukta)"). Sunucu yanıtı gelince sunucunun hali geçer.
 */
export function applyQueuedPayments(t: TicketView, pays: { opId: string; cmd: Extract<TicketCommand, { type: 'PAY' }>; closes?: boolean; createdAt?: string }[]): TicketView {
  let paid = t.paidTotal ?? 0;
  let change = t.changeGiven ?? 0;
  let tip = t.tipTotal ?? 0;
  const payments = [...(t.payments ?? [])];
  for (const { opId, cmd, createdAt } of pays) {
    const amount = cmd.amount ?? 0;
    const ptip = cmd.tip ?? 0;
    const tendered = cmd.tendered ?? null;
    const ch = tendered !== null ? Math.max(0, tendered - amount - ptip) : 0;
    paid += amount;
    change += ch;
    tip += ptip;
    payments.push({
      id: `tmp-pay-${opId}`,
      kind: cmd.matchLater ? 'CARD' : 'CASH',
      name: cmd.matchLater ? 'Kart (sonra eşle)' : 'Nakit',
      amount,
      tendered,
      change: ch,
      tip: ptip,
      takenByName: '',
      createdAt: createdAt ?? new Date().toISOString(),
      status: 'SUCCESS',
      mode: 'AMOUNT',
      offline: true,
      matchStatus: cmd.matchLater ? 'UNMATCHED' : null,
      queued: true,
    });
  }
  const pendingTotal = t.pendingTotal ?? 0;
  const remaining = Math.max(0, t.total - paid - pendingTotal);
  const closed = !t.localPriceIssue && t.status === 'OPEN' && remaining === 0 && pendingTotal === 0 && t.total > 0 && pays.some((p) => p.closes !== false);
  return {
    ...t,
    payments,
    paidTotal: paid,
    changeGiven: change,
    tipTotal: tip,
    remaining,
    ...(closed ? { status: 'PAID' as const, closedAt: pays.at(-1)?.createdAt ?? new Date().toISOString(), queuedClose: true, canClose: false } : {}),
  };
}

function pendingLine(
  item: SaleItem,
  id: string,
  p: { name: string; unitPrice: number; unit: number; children: TicketChildLine[] },
  qty: number,
  note: string | null | undefined,
  mark: Pick<ViewLine, 'pending' | 'queued'> = { pending: true },
): ViewLine {
  return {
    id,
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
    note: note?.trim() || null,
    configKey: null,
    localAdd: true,
    children: p.children,
    displayUnitPrice: p.unit,
    displayTotal: lineTotal(p.unit, qty),
    ...mark,
  };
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
