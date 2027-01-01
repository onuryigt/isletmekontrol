import { ticketPrices, type LocateTable, type PriceCatalog } from './ticketPrices';
import { unapplied, uncertainAdd } from './appliedOps';
import { dropsLimited, type PriceRules } from './automaticPricing';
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

import { applyMoneyCommand, type DiscountRule, isMoneyCommand } from './offline/moneyOps';
import { kitchenSend, markKitchenLines } from './offline/kitchenGuard';
import { tmpOwner } from './offline/outbox';
import { assigned } from './offline/waiter';
import { changesPrice, lastPriceTime, reprice } from './ticketPricing';
export { vatOf } from '../../lib/posPricing/money';

export interface PendingOp {
  sentFromVersion?: number | null;
  createdAt?: string;
  opId: string;
  cmd: TicketCommand;
  /** POS-10a: kalıcı kuyrukta bekliyor (gönderilmiyor; kalem düzenlenebilir, "Kuyrukta" rozeti). */
  queued?: boolean;
  /** POS-10b: kalıcı kuyruktan (gönderiliyor olsa da): kuyruktaki ödeme yanıt gelene kadar görünümde kalır. */
  outbox?: boolean;
  /** POS-10b: bu ödeme adisyonu cihazda kapatır (kalan sıfırlandı ve otomatik kapanış açık). */
  closes?: boolean;
  /** Kesintide uygulanan tanımlı indirimin o anki kuralı. */
  discountRule?: DiscountRule;
  /** Kesintide seçilen garsonun adı. */
  waiterName?: string;
  /** Bu eklemeyi başka kasa mutfağa bastı (ana kasanın yayınından). */
  kitchenSent?: boolean;
}

/**
 * `pending`: sunucuya gidiyor (düğmeler kısa süre kapalı). `queued`: POS-10a
 * kalıcı kuyrukta bekliyor (bağlantı yok ya da sırada): kalem düzenlenebilir,
 * "Kuyrukta" rozetiyle görünür.
 */
export type ViewLine = TicketLine & { pending?: boolean; queued?: true; localAdd?: true; mergedAdds?: { opId: string; quantity: number }[] };
/** POS-10a: çevrimdışı açılan adisyonun geçici numarası (`number` 0). */
export type TicketView = Omit<Ticket, 'lines'> & { lines: ViewLine[]; tempNumber?: number; localOnly?: true };

// Gel-al da TAKEAWAY olarak gelir ama garsonu yoktur. Eski yerel kayıtlarda alan eksik olabilir.
export function isOpenQuickSale(ticket: Pick<Ticket, 'status' | 'tableId' | 'orderType' | 'waiterMembershipId'>) {
  return ticket.status === 'OPEN' && !ticket.tableId && ticket.orderType === 'TAKEAWAY' && ticket.waiterMembershipId !== null;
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
        total: lineTotal(unitPrice, uq * qty),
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

/** Alt satırların adedi üst satırın adediyle değişir. */
const childrenTotal = (children: readonly TicketChildLine[] | undefined): number => (children ?? []).reduce((sum, c) => sum + c.total + childrenTotal(c.children), 0);

/** Kalemin yeni adetle tutarları: alt satırlar sunucudaki gibi ayrı ayrı yuvarlanır. */
export function scaledLine(l: ViewLine, quantity: number): ViewLine {
  const tree = l.total + childrenTotal(l.children) === shownTotal(l);
  const total = lineTotal(l.unitPrice, quantity);
  const children = scaleChildren(l.children ?? [], quantity);
  return { ...l, quantity, total, displayTotal: tree ? total + childrenTotal(children) : lineTotal(shownUnitPrice(l), quantity), netTotal: scaledNet(l, quantity), children };
}

const configuredTotal = (item: SaleItem, p: { unitPrice: number; unit: number; children: TicketChildLine[] }, qty: number) =>
  item.kind === 'SET' ? lineTotal(p.unit, qty) : lineTotal(p.unitPrice, qty) + childrenTotal(p.children);

function scaleChildren(children: readonly TicketChildLine[], qty: number): TicketChildLine[] {
  return children.map((c) => ({ ...c, quantity: c.unitQuantity * qty, total: lineTotal(c.unitPrice, c.unitQuantity * qty), children: scaleChildren(c.children, qty) }));
}

export function sameChoices(a: TicketChildLine[], b: TicketChildLine[]): boolean {
  return a.length === b.length && a.every((x, i) => {
    const y = b[i];
    return x.kind === y.kind && x.optionId === y.optionId && x.menuItemId === y.menuItemId &&
      x.name === y.name && x.slotName === y.slotName && x.unitQuantity === y.unitQuantity &&
      x.unitPrice === y.unitPrice && sameChoices(x.children ?? [], y.children ?? []);
  });
}

// Ekran ve ana kasanın yayını aynı birleştirme kuralını kullanır. İlk kalemin
// eklenme anını koru. Mutfağa giden satırın adedi sonradan değişmez.
function appendItem(lines: ViewLine[], item: SaleItem, next: ViewLine, opId: string, customPrice: boolean) {
  const same = customPrice || item.openPrice || item.saleUnit === 'KG' || next.note ? -1 :
    lines.findIndex(l => l.menuItemId === item.id && l.name === next.name && l.unitPrice === next.unitPrice &&
      (l.sent === false || (l.sent == null && l.localAdd)) &&
      l.taxRateBp === next.taxRateBp && !l.note && !l.treat && !l.discount && !l.localTaxIncomplete &&
      sameChoices(l.children ?? [], next.children));
  if (same < 0) { lines.push(next); return; }
  const row = lines[same];
  const quantity = row.quantity + next.quantity;
  lines[same] = { ...scaledLine(row, quantity), ...(next.queued ? { queued: true } : {}),
    mergedAdds: [...(row.mergedAdds ?? []), { opId, quantity: next.quantity }] };
}

/** Sunucu adisyonu + bekleyen komutlar → ekranda gösterilecek adisyon. */
export function applyOptimistic(
  ticket: Ticket | null,
  pending: PendingOp[],
  items: ReadonlyMap<string, SaleItem>,
  groups: ReadonlyMap<string, SaleOptionGroup> = NO_GROUPS,
  pricing?: PriceRules | null,
  catalog?: PriceCatalog,
): TicketView | null {
  pending = unapplied(ticket, pending);
  // Kuyruğu koru, çift sayma ve yanıt netleşmeden ödeme alma.
  if (ticket && pending.length) {
    const base = ticket;
    const safe = pending.filter(p => p.cmd.type !== 'ADD_ITEM' || !uncertainAdd(base, p.sentFromVersion));
    if (safe.length !== pending.length) {
      ticket = { ...ticket, localPriceIssue: ticket.localPriceIssue ?? 'INCOMPLETE' };
      pending = safe;
    }
  }
  // Ana kasada birleşip ardından silinen veya adedi değiştirilen ekleme
  // artık ayrı bir satır değildir. Yalnız yerel görüntüde tekrarını önle.
  if (ticket?.hubLineOps?.length) {
    const seen = new Set(ticket.hubLineOps);
    pending = pending.filter(op => !seen.has(op.opId));
  }
  if (ticket?.hubAdjustedAdds?.length) {
    const applied = new Set(ticket.hubAdjustedAdds);
    pending = pending.filter(op => op.cmd.type !== 'ADD_ITEM' || !applied.has(op.opId));
  }
  // İlk kuyruk tahsilatı fiyatlandırma sınırıdır. Daha sonra eklenen ürünler
  // eski ödemeye kampanya kazandıramaz, saat geçince ödenmiş fiş açılamaz.
  const first = pending.findIndex(p => p.outbox && p.cmd.type === 'PAY');
  if (first < 0) return applyBatch(ticket, pending, items, groups, pricing, catalog);
  const paid = applyBatch(ticket, pending.slice(0, first + 1), items, groups, pricing, catalog);
  if (!paid || first + 1 === pending.length) return paid;
  const next = catalog && paid.tableId && paid.tableId !== ticket?.tableId && !catalog.locate
    ? { ...catalog, areaId: undefined } : catalog;
  return applyBatch(paid, pending.slice(first + 1), items, groups, pricing, next);
}

export function movedTicket(base: Ticket, cmd: Extract<TicketCommand, { type: 'MOVE_TABLE' }>, locate?: LocateTable): Ticket {
  if (cmd.fromTableId === undefined || cmd.fromTableId !== (base.tableId ?? null)) return base;
  const target = locate?.(cmd.tableId);
  // Yeni masa başka merkezde olabilir: kural sunucu söyleyene kadar menü paketinden okunur.
  return { ...base, centerRules: undefined, tableId: cmd.tableId, tableName: target?.tableName ?? null,
    areaName: target?.areaName ?? null, orderType: 'DINE_IN' };
}

function applyBatch(ticket: Ticket | null, pending: PendingOp[], items: ReadonlyMap<string, SaleItem>,
  groups: ReadonlyMap<string, SaleOptionGroup>, pricing?: PriceRules | null, catalog?: PriceCatalog): TicketView | null {
  if (!ticket && !pending.some((p) => p.cmd.type === 'ADD_ITEM' && (p.cmd.menuItemId || p.cmd.customItem))) return ticket;
  let unknown = false;
  let base = ticket ?? EMPTY;
  // Komutları son seçilen tarifeyle topluca fiyatlandırma. Her ekleme kendi
  // anındaki türü kullanır. Ödeme sınırından sonra da son tür base'den gelir.
  function selectPrices() {
    if (!catalog) return;
    // Ekran hedef menüye geçmiş olsa bile eski eklemeler kendi kanalında kalır.
    const menu = catalog.byChannel ? catalog.byChannel(!!base.tableId) : catalog.menu;
    const areaId = base.tableId && catalog.locate ? catalog.locate(base.tableId)?.areaId
      : base.tableId === ticket?.tableId ? catalog.areaId : undefined;
    if (!menu || (base.tableId && menu.areaPrices?.length && !areaId)) {
      unknown = true;
      return;
    }
    if (menu === catalog.menu && !menu.areaPrices?.length && !menu.typePrices?.length && !menu.centerTaxes &&
        !pending.some(p => p.cmd.type === 'MOVE_TABLE')) return;
    const pkg = ticketPrices(menu, areaId, base.typeName);
    items = new Map(pkg.items.map(i => [i.id, i]));
    groups = new Map(pkg.optionGroups.map(g => [g.id, g]));
  }
  if (pending.length) selectPrices();
  const missing = new Set(base.hubUnpricedLines);
  let lines: ViewLine[] = [...(ticket?.lines ?? [])];
  let touched = false;
  const adjusted = new Set(base.hubAdjustedAdds);
  // Başka kasanın bastığı eklemeler tamamlanınca satırları "kayda geçti" olur: yeniden basılmaz, sonraki ürün ayrı satıra girer.
  const sentOps = new Set(pending.filter(p => p.kitchenSent).map(p => p.opId));
  const lastSent = pending.reduce((n, p, i) => (p.kitchenSent ? i : n), -1);
  const markSentElsewhere = () => {
    lines = lines.map(l => {
      const owner = tmpOwner(l.id);
      return owner && sentOps.has(owner) && (l.mergedAdds ?? []).every(a => sentOps.has(a.opId)) ? { ...l, sent: true } : l;
    });
  };
  for (const [i, entry] of pending.entries()) {
    if (i === lastSent + 1 && sentOps.size) markSentElsewhere();
    const { opId, cmd, queued } = entry;
    if (cmd.type === 'REMOVE_LINE' || cmd.type === 'SET_QUANTITY' ||
        (cmd.type === 'UPDATE_LINE' && cmd.quantity !== undefined)) {
      const row = lines.find(line => line.id === cmd.lineId);
      if (row?.mergedAdds?.length) {
        const keep = row.mergedAdds.filter(add => {
          // Birden fazla seçeneğe dağıtılmış eklemenin diğer parçalarını silme.
          const source = pending.find(op => op.opId === add.opId)?.cmd;
          if (source?.type !== 'ADD_ITEM' || source.units?.length) return true;
          adjusted.add(add.opId);
          return false;
        });
        lines = lines.map(line => line === row ? { ...row, mergedAdds: keep.length ? keep : undefined } : line);
      }
    }
    if (kitchenSend(cmd)) {
      lines = markKitchenLines(lines, cmd);
      touched = true;
      continue;
    }
    const mark: Pick<ViewLine, 'pending' | 'queued'> = queued ? { queued: true } : { pending: true };
    if (isMoneyCommand(cmd)) {
      const done = applyMoneyCommand(base, lines, cmd, opId, entry.discountRule, scaledLine, mark);
      if (done) ({ base, lines } = done);
      else base = { ...base, localPriceIssue: base.localPriceIssue ?? 'INCOMPLETE' };
      touched = true;
      continue;
    }
    if (cmd.type === 'SET_WAITER') {
      base = assigned(base, cmd.membershipId, entry.waiterName);
      continue;
    }
    if (cmd.type === 'MOVE_TABLE') {
      base = movedTicket(base, cmd, catalog?.locate);
      selectPrices();
      continue;
    }
    if (cmd.type === 'SET_INFO') {
      if (cmd.typeName !== undefined) {
        base = { ...base, typeName: cmd.typeName };
        selectPrices();
      }
      base = { ...base, ...(cmd.guests ? { guests: cmd.guests } : cmd.guestCount !== undefined && cmd.guestCount !== base.guestCount ? { guests: null } : {}),
        ...(cmd.guestCount !== undefined ? { guestCount: cmd.guestCount } : {}),
        ...(cmd.boardingPass !== undefined ? { boardingPass: cmd.boardingPass } : {}),
        ...(cmd.customerName !== undefined ? { customerName: cmd.customerName } : {}) };
      touched = true;
    } else if (cmd.type === 'SET_CUSTOMER') {
      base = { ...base, customerLabel: cmd.customer?.trim() || null };
      touched = true;
    } else if (cmd.type === 'ADD_ITEM' && cmd.customItem) {
      const { name, price, taxRateBp } = cmd.customItem;
      const quantity = cmd.quantity ?? 1;
      const total = lineTotal(price, quantity);
      const id = 'tmp-' + opId;
      missing.delete(id);
      // Sunucu her girişi ayrı tutar. Aynı ad ve fiyat birleştirme nedeni değildir.
      lines.push({ id, menuItemId: null, kind: 'ITEM', name, code: null, categoryName: null,
        unitPrice: price, quantity, total, taxRateBp, addedByName: '', note: cmd.note?.trim() || null,
        configKey: null, localAdd: true, children: [], displayUnitPrice: price, displayTotal: total,
        createdAt: entry.createdAt, ...mark });
      touched = true;
    } else if (cmd.type === 'ADD_ITEM' && cmd.menuItemId && cmd.units?.length) {
      // POS-2b: adet boyunca dağıtılan ekleme; aynı seçimli adetler tek kalem.
      const item = items.get(cmd.menuItemId);
      if (!item) { unknown = true; continue; }
      mergeUnits(cmd.units).forEach(({ unit, quantity }, k) => {
        const p = configuredLine(item, unit, groups, quantity);
        missing.delete(`tmp-${opId}-${k}`);
        appendItem(lines, item, { ...pendingLine(item, `tmp-${opId}-${k}`, p, quantity, unit.note, mark), createdAt: entry.createdAt }, opId, false);
      });
      touched = true;
    } else if (cmd.type === 'ADD_ITEM' && cmd.menuItemId) {
      const item = items.get(cmd.menuItemId);
      if (!item) { unknown = true; continue; }
      missing.delete(`tmp-${opId}`);
      const qty = cmd.quantity ?? 1;
      const configured = !!(cmd.options || cmd.components || cmd.note?.trim()) || needsDialog(item);
      const price = cmd.unitPrice ?? item.price;
      const p = configured ? configuredLine(item, cmd, groups, qty) : { name: item.name, unitPrice: price, unit: price, children: [] };
      appendItem(lines, item, { ...pendingLine(item, `tmp-${opId}`, p, qty, cmd.note, mark), createdAt: entry.createdAt }, opId, cmd.unitPrice !== undefined);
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
          return { ...l, ...note, ...mark, name: p.name, unitPrice: p.unitPrice, quantity, total: lineTotal(p.unitPrice, quantity), children: p.children, displayUnitPrice: p.unit, displayTotal: configuredTotal(item, p, quantity), netTotal: undefined };
        }
        return { ...scaledLine(l, quantity), ...note, ...mark };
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
                ? { ...scaledLine(l, cmd.quantity), ...(queued ? { queued: true } : {}) }
                : l,
            );
      touched = true;
    } else if (cmd.type === 'REMOVE_LINE') {
      lines = lines.filter((l) => l.id !== cmd.lineId);
      touched = true;
    }
  }
  if (lastSent >= 0 && lastSent === pending.length - 1) markSentElsewhere();
  if (base.hubUnpricedLines?.length && !missing.size && base.localPriceIssue === 'INCOMPLETE') {
    base = { ...base, localPriceIssue: undefined, hubUnpricedLines: undefined };
  }
  const pays = pending.filter((p): p is PendingOp & { cmd: Extract<TicketCommand, { type: 'PAY' }> } => p.cmd.type === 'PAY' && !!p.outbox);
  if (unknown) {
    const unpriced: TicketView = { ...base, lines, total: 0, remaining: 0, localPriceIssue: 'INCOMPLETE' };
    return pays.length ? applyQueuedPayments(unpriced, pays) : unpriced;
  }
  const drop = dropsLimited(base, pricing);
  if (!drop && !touched && !pays.length) return base;
  // Not değişikliği sunucunun net tutarını ve dağıtımını aynen korur.
  const edits = pending.filter(p => changesPrice(p.cmd));
  const totals = drop || touched && edits.length ? reprice(lines, base, items, pricing, lastPriceTime(edits, base, pricing)) : null;
  // Sunucunun `remaining`'i eski toplamdandır: kuyruktaki ürünlerle kalan yeniden hesaplanır (ödeme tutarı bundan).
  const next: TicketView = totals ? { ...base, ...totals, ...(typeof base.remaining === 'number' ? { remaining: Math.max(0, totals.total - (base.paidTotal ?? 0) - (base.pendingTotal ?? 0)) } : {}) } : touched ? { ...base, lines } : base;
  const view = adjusted.size ? { ...next, hubAdjustedAdds: [...adjusted] } : next;
  return pays.length ? applyQueuedPayments(view, pays) : view;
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
    displayTotal: configuredTotal(item, p, qty),
    ...mark,
  };
}

/** Adet metni: "2", "0,5". */
export const qtyText = (q: number) => q.toLocaleString('tr-TR', { maximumFractionDigits: 3 });

/** "₺12,50" → 1250 kuruş; "12", "12.5", "12,50" kabul edilir. Geçersizse null. */
export function parseMoneyInput(text: string): number | null {
  // İki tutarı birleştirmemek için ayırıcıları yalnız geçerli gruplarda kaldır.
  const raw = text.trim();
  const value = raw.startsWith('₺') ? raw.slice(1).trim() : raw.replace(/₺$/, '').trim();
  const spaced = /^[1-9]\d{0,2}(?:[ \u00a0\u202f]\d{3})+(?:[.,]\d{0,2})?$/.test(value);
  const dotted = /^[1-9]\d{0,2}(?:\.\d{3})+,\d{0,2}$/.test(value);
  const plain = spaced ? value.replace(/[ \u00a0\u202f]/g, '') : dotted ? value.replace(/\./g, '') : value;
  const match = /^(\d+)(?:[.,](\d{0,2}))?$/.exec(plain);
  if (!match) return null;
  const cents = Number(match[1] + (match[2] ?? '').padEnd(2, '0'));
  return Number.isSafeInteger(cents) ? cents : null;
}
