import type { PriceCatalog } from '../../ticketPrices';
import { unapplied, uncertainAdd } from '../../appliedOps';
import { appliedIds, dropsLimited, evaluateAutomatic, type PriceRules } from '../../automaticPricing';
/**
 * Yerel merkez: `HubTicket` ↔ ekran adisyonu dönüşümünün TEK yeri.
 *
 * - Ana kasa: kendi bildiği adisyondan (sunucu hali + kuyruktaki işlemler)
 *   yayına giden `HubTicket` ve `base` denetimi için kalem durumu.
 * - İstemci: yayındaki `HubTicket`'tan ekran adisyonu ve masa planı kaydı.
 *   İstemcinin kendi bekleyen işlemleri yayının ÜZERİNE uygulanır; yayında
 *   istemcinin kendi kuyruğundan gelen geçici kalemler atlanır (iki kez görünmesin).
 */
import { lineTotal, type LineDiscount, type SaleItem, type SaleOptionGroup, type Ticket, type TicketCommand, type TicketLine } from '../../../../lib/pos';
import type { FloorTicket, FloorView } from '../../../../lib/posFloor';
import { kitchenSend, markKitchenLines } from '../kitchenGuard';
import { isMoneyCommand } from '../moneyOps';
import { assigned, withHubWaiter } from '../waiter';
import type { LocalLine, PrintAs } from '../localPrint';
import { mergeUnits } from '../../../../lib/posOptions';
import { applyOptimistic, movedTicket, pricingUnit, scaledLine, type ViewLine } from '../../ticketModel';
import { addSentVersion, isTmpLine, type OutboxEntry, ticketCommand, tmpOwner } from '../outbox';
import { changesPrice, lastPriceTime, missingRules, stackedDiscount, priceRows, rowNet, ticketPromo } from '../../ticketPricing';
import type { HubDiscount, HubLine, HubTicket } from './protocol';
import type { HubTicketView } from './server';

// ------------------------------------------------------------ ana kasa → yayın

/** Satırlara ve indirime işlenen komutlar. Not, müşteri ve ödeme kendi kuyruğundan gösterilir. */
const LINE_OPS: ReadonlySet<string> = new Set(['ADD_ITEM', 'SET_QUANTITY', 'UPDATE_LINE', 'SET_NOTE', 'REMOVE_LINE', 'SEND', 'TREAT', 'VOID_LINE', 'WASTE_LINE', 'DISCOUNT']);

type AddItem = Extract<TicketCommand, { type: 'ADD_ITEM' }>;

/** Kuyruktaki eklemenin ana kasada görünen geçici kalem kimliği. */
export const pendingLineId = (opId: string) => `tmp-${opId}`;

/**
 * Ana kasanın bildiği adisyon. `base`: sunucudan son bilinen hal ya da kuyruktaki
 * açılıştan yerel adisyon; `entries`: bu adisyonun kuyruktaki kayıtları (sırayla).
 */
/** Ana kasanın kendi menü paketi (başka cihazın eklediği kalemi tamamlamak için). */
export interface HubMenu {
  catalog?: PriceCatalog;
  pricing?: PriceRules | null;
  items: ReadonlyMap<string, SaleItem>;
  groups: ReadonlyMap<string, SaleOptionGroup>;
}

function shareOptions({ children }: Pick<TicketLine, 'children'>): Pick<HubLine, 'options' | 'optionRefs'> {
  if (!children?.length) return {};
  return { options: children.map((c) => c.name), optionRefs: children.map((c) => (c.optionId ? { id: c.optionId, ...(c.unitPrice || c.priceDelta ? { paid: true as const } : {}) } : null)) };
}

/** Yayındaki seçenekler fiş ayrıntısı olarak. Eski ana kasa kimlik göndermez: seçenek gizlenmez, adla eşleme yapılmaz. */
export function hubOptions(l: HubLine): LocalLine['children'] {
  const names = Array.isArray(l.options) ? l.options : [];
  const refs = Array.isArray(l.optionRefs) && l.optionRefs.length === names.length ? l.optionRefs : [];
  return names.flatMap((name, i) => typeof name === 'string'
    ? [{ kind: 'OPTION', name, quantity: 1, groupName: null, ...(typeof refs[i]?.id === 'string' ? { optionId: refs[i].id, paid: !!refs[i].paid } : {}) }] : []);
}

/** Eldeki satırla yayındaki satır aynı ürün ve aynı seçim mi. Eski ana kasa kimlik göndermez: ada bakılır. */
function sameChoice(mine: TicketLine, row: HubLine): boolean {
  const own = shareOptions(mine);
  const text = (v: unknown) => JSON.stringify(v ?? []);
  return (row.menuItemId ?? null) === (mine.menuItemId ?? null) && text(own.options) === text(row.options) &&
    (!row.optionRefs || text(own.optionRefs) === text(row.optionRefs));
}

const scaled = (l: HubLine, quantity: number): HubLine =>
  l.unitPrice !== undefined ? { ...l, quantity, total: lineTotal(l.unitPrice, quantity) } : l.total !== undefined && l.quantity ? { ...l, quantity, total: Math.round((l.total / l.quantity) * quantity) } : { ...l, quantity };

/**
 * Ana kasadaki adisyon adı: masa adı (aktarılan açılışta ana kasanın kendi masa planından,
 * `localTicket`), yoksa sunucu numarası; masasız (paket, hızlı satış) geçici adisyonda
 * başka cihazınki ise "<cihaz> · Ç-n".
 */
export function hubLabel(base: { tableName?: string | null; number?: number; tempNumber?: number | null; terminalName?: string | null }): string {
  if (base.tableName) return base.tableName;
  if (base.number) return `#${base.number}`;
  if (base.tempNumber) return base.terminalName ? `${base.terminalName} · Ç-${base.tempNumber}` : `Ç-${base.tempNumber}`;
  return base.terminalName ? `${base.terminalName} · Adisyon` : 'Adisyon';
}

/**
 * Kuyruktaki eklemenin kalemleri. Ürün ana kasanın menüsündeyse ekranla aynı
 * hesap (ad, seçenekler, fiyat, KDV; adet dağıtımında `tmp-<op>-<k>`); yoksa
 * yalın kalem, `incomplete` işaretli. Bunlar yayındır, imzaya girmez.
 */
function addedLines(e: OutboxEntry, a: AddItem, itemName: (id: string) => string | undefined, menu?: HubMenu): HubLine[] {
  const item = a.menuItemId ? menu?.items.get(a.menuItemId) : undefined;
  if (a.customItem) {
    const { name, price, taxRateBp } = a.customItem;
    const quantity = a.quantity ?? 1;
    return [{ id: pendingLineId(e.opId), menuItemId: null, name, quantity, unitPrice: price,
      taxRateBp, note: a.note?.trim() || null, total: lineTotal(price, quantity) }];
  }
  if (item && menu) {
    const v = applyOptimistic(null, [{ opId: e.opId, cmd: a, queued: true }], menu.items, menu.groups);
    if (v?.lines.length) {
      return v.lines.map((l) => ({
        id: l.id, name: l.name, quantity: l.quantity, note: l.note, total: l.displayTotal ?? l.total,
        menuItemId: l.menuItemId, unitPrice: pricingUnit(l), taxRateBp: l.taxRateBp,
        ...shareOptions(l),
      }));
    }
  }
  const name = (a.menuItemId && itemName(a.menuItemId)) || 'Ürün';
  const base = { name, note: a.note?.trim() || null, menuItemId: a.menuItemId ?? null, incomplete: true as const };
  if (a.units?.length) return mergeUnits(a.units).map(({ unit, quantity }, k) => ({ ...base, id: `${pendingLineId(e.opId)}-${k}`, quantity, note: unit.note?.trim() || null }));
  return [{ ...base, id: pendingLineId(e.opId), quantity: a.quantity ?? 1 }];
}

// Personel adı, indirim ve ikram gerekçeleri yayınlanmaz.
function shareDiscount(d: LineDiscount | null | undefined, amount?: number): HubDiscount | null {
  if (!d) return null;
  return { type: d.type, value: d.value, maxAmount: d.maxAmount, amount: amount ?? d.amount, name: d.name,
    ...(d.discountId === undefined ? {} : { discountId: d.discountId }) };
}

function readDiscount(d: HubDiscount | null | undefined): LineDiscount | null {
  return d ? { ...d, reason: null, byName: null } : null;
}

function rowTerms(l: HubLine) {
  return {
    discount: readDiscount(l.discount),
    treat: l.treat ? { reason: null, note: null, byName: null } : null,
    promo: l.promo ? { name: '', amount: l.promo } : null,
  };
}

function shareTaxParts(line: TicketLine) {
  const parts = [{ unit: line.unitPrice, rate: line.taxRateBp }];
  function collect(rows: TicketLine['children']) {
    for (const c of rows) {
      if (c.total && c.taxRateBp == null) return false;
      parts.push({ unit: c.unitPrice * c.unitQuantity, rate: c.taxRateBp ?? line.taxRateBp });
      if (!collect(c.children ?? [])) return false;
    }
    return true;
  }
  return collect(line.children) ? parts : undefined;
}

export function hubView(base: Ticket & { tempNumber?: number }, entries: OutboxEntry[], itemName: (id: string) => string | undefined, menu?: HubMenu, locate = menu?.catalog?.locate): HubTicketView {
  entries = unapplied(base, entries);
  // Menü yokken de istemciye aynı kalemi iki kez veya kesin bakiye olarak yayınlama.
  const safe = entries.filter(e => !uncertainAdd(base, addSentVersion(e)));
  if (safe.length !== entries.length) {
    base = { ...base, localPriceIssue: base.localPriceIssue ?? 'INCOMPLETE' };
    entries = safe;
  }
  // Ürünler biliniyorsa aynı komutları ekrandaki sırayla, aynı hesapta işle.
  // Menüde bulunmayan eklemeler aşağıda eksik kalem olarak bildirilir.
  // Hızlı satıştan masaya geçince ürün listesi de değişebilir. Yalnız
  // taşımadan sonraki satırları masa menüsünde ara, eksik fiyatı tahmin etme.
  let available: Pick<HubMenu['items'], 'has'> | undefined = menu?.items;
  let tableId = base.tableId ?? null;
  const canProject = menu && entries.every(({ cmd }) => {
    if (cmd?.type === 'MOVE_TABLE' && cmd.fromTableId === tableId) {
      if (tableId === null && menu.catalog?.byChannel) {
        const dine = menu.catalog.byChannel(true);
        available = dine && new Set(dine.items.map(item => item.id));
      }
      tableId = cmd.tableId;
    }
    if (cmd?.type === 'ADD_ITEM') return !!cmd.customItem || (!!cmd.menuItemId && available?.has(cmd.menuItemId));
    if (cmd?.type === 'UPDATE_LINE' && (cmd.options || cmd.components)) {
      const item = base.lines.find(l => l.id === cmd.lineId)?.menuItemId;
      return !!item && available?.has(item);
    }
    return true;
  });
  // Yerel ödemeler projeksiyonda toplama zaten ekleneceğinden önceki değeri sakla.
  const confirmedTip = base.tipTotal ?? 0;
  const projected = canProject && entries.length ? applyOptimistic(base, entries.flatMap(e => {
    const cmd = ticketCommand(e);
    return cmd ? [{ cmd, opId: e.opId, createdAt: e.createdAt, queued: true, outbox: true, closes: !!e.closes, ...(e.discountRule ? { discountRule: e.discountRule } : {}), ...(e.waiterName ? { waiterName: e.waiterName } : {}) }] : [];
  }), menu.items, menu.groups, menu.pricing, menu.catalog) : null;
  if (projected) base = projected;
  if (projected && base.tableId && locate && entries.some(e => e.cmd?.type === 'MOVE_TABLE')) {
    const location = locate(base.tableId);
    if (location) base = { ...base, tableName: location.tableName, areaName: location.areaName };
  }
  const edits = projected ? [] : entries;
  const addedAt = new Map(base.lines.map(l => [l.id, l.orderedAt ?? l.createdAt]));
  let lines: HubLine[] = base.lines.map((l: ViewLine) => ({
    ...(l.mergedAdds?.length ? { mergedAdds: l.mergedAdds } : {}),
    ...(l.children?.length ? { taxParts: shareTaxParts(l) } : {}),
    ...(l.discount ? { discount: shareDiscount(l.discount) } : {}),
    ...(l.treat ? { treat: true as const } : {}),
    ...(l.promo ? { promo: l.promo.amount } : {}),
    id: l.id, name: l.name, quantity: l.quantity, note: l.note, ...(l.sent !== undefined ? { sent: l.sent } : {}), total: l.displayTotal ?? l.total,
    menuItemId: l.menuItemId, unitPrice: pricingUnit(l), taxRateBp: l.taxRateBp,
    ...shareOptions(l),
  }));
  let open = base.status === 'OPEN';
  // §24: ödenen = sunucuda ödenen + bekleyen + kuyruktaki nakit ödemeler.
  const confirmed = base.paidTotal ?? 0;
  let paid = confirmed + (base.pendingTotal ?? 0);
  if (base.remaining != null && Number.isSafeInteger(base.remaining) && base.remaining >= 0 && base.remaining <= base.total) {
    paid = Math.max(paid, base.total - base.remaining);
  }
  // Eksik kalemde ödeme öncesi bakiyeyi yalnız kesintisiz tahsilat dizisi boyunca kullan.
  // Satır fiyatı yerine geçmez ve diğer kasalara doğrulanmış fiyat olarak yayılmaz.
  let paymentBalance: number | undefined;
  // Bundan sonraki eklemeler yerel kuyruk ödemeleri. Bekleyen kartı fişte ödenmiş sayma.
  const paidConfirmed = !base.localReceiptDeferred && paid === confirmed && !base.pendingTotal;
  const paidOps: Record<string, number> = {};
  const queuedTips: Record<string, number> = {};
  function recordPay(id: string, amount: number, tip = 0) {
    paidOps[id] = amount;
    if (amount > 0 && Number.isSafeInteger(tip) && tip > 0) queuedTips[id] = tip;
  }
  if (projected) {
    for (const e of entries) {
      if (e.cmd?.type !== 'PAY') continue;
      const cmd = ticketCommand(e);
      if (cmd?.type === 'PAY') recordPay(e.opId, cmd.amount ?? 0, cmd.tip);
      else recordPay(e.opId, 0);
    }
    if (entries.some(e => e.cmd?.type === 'PAY' && e.closes)) open = false;
  }
  // Menü yokken indirim ve iptal hesaba işlenemez: tutar kesin sayılmaz.
  const moneySkipped = edits.some(e => isMoneyCommand(e.cmd));
  for (const e of edits) {
    const c = e.cmd;
    if (c?.type !== 'PAY') paymentBalance = undefined;
    if (!c) continue;
    if (c.type === 'SET_WAITER') base = assigned(base, c.membershipId, e.waiterName);
    if (c.type === 'MOVE_TABLE') base = movedTicket(base, c, locate);
    if (c.type === 'SET_INFO' && c.typeName !== undefined) base = { ...base, typeName: c.typeName };
    if (c.type === 'SET_INFO' && c.guestCount !== undefined) {
      base = { ...base, guestCount: c.guestCount as number | null };
    } else if (c.type === 'SET_CUSTOMER') {
      base = { ...base, customerLabel: c.customer?.trim() || null };
    } else if (c.type === 'ADD_ITEM') {
      const added = addedLines(e, c as AddItem, itemName, menu);
      for (const l of added) addedAt.set(l.id, e.createdAt);
      lines = [...lines, ...added];
    } else if (c.type === 'SET_QUANTITY' && 'lineId' in c) {
      lines = c.quantity <= 0 ? lines.filter((l) => l.id !== c.lineId) : lines.map((l) => (l.id === c.lineId ? scaled(l, c.quantity) : l));
    } else if (c.type === 'UPDATE_LINE' && 'lineId' in c) {
      lines = lines.map((l) => {
        if (l.id !== c.lineId) return l;
        const next = c.quantity !== undefined ? scaled(l, c.quantity) : l;
        // Seçim değişikliği: yeni fiyatı ana kasa bilemez (sunucu hesaplar).
        return { ...next, ...(c.note !== undefined ? { note: c.note?.trim() || null } : {}), ...(c.options || c.components ? { incomplete: true as const } : {}) };
      });
    } else if (c.type === 'REMOVE_LINE' && 'lineId' in c) {
      lines = lines.filter((l) => l.id !== c.lineId);
    } else if (c.type === 'SET_NOTE' && 'lineId' in c) {
      lines = lines.map((l) => (l.id === c.lineId ? { ...l, note: c.note?.trim() || null } : l));
    }
    if (kitchenSend(c)) lines = markKitchenLines(lines, c);
    if (c.type === 'PAY') {
      const amount = typeof c.amount === 'number' ? Math.max(0, c.amount - (e.hubExcess ?? 0)) : 0;
      const before = c.expectedRemaining;
      paymentBalance = typeof before === 'number' && Number.isSafeInteger(before) &&
        Number.isSafeInteger(amount) && amount > 0 && !e.hubExcess && amount <= before &&
        (paid === 0 || paymentBalance === before) ? before - amount : undefined;
      paid += amount;
      recordPay(e.opId, amount, c.tip);
      if (e.closes) open = false;
    }
  }
  const changed = dropsLimited(base, menu?.pricing) || edits.some(e => e.cmd && changesPrice(e.cmd));
  const priced = lines.every(l => !l.incomplete && l.total != null);
  const auto = changed && menu ? evaluateAutomatic(base,
    lines.map(l => ({ ...l, createdAt: addedAt.get(l.id) })), menu.items, menu.pricing, lastPriceTime(edits.filter(e => e.cmd && changesPrice(e.cmd)), base, menu.pricing)) : null;
  const result = auto?.result;
  if (result) for (const l of lines) l.promo = result.lines.get(l.id)?.amount;
  const p = priceRows(lines.map(l => ({
    id: l.id, quantity: l.quantity, total: l.total ?? 0, taxRateBp: l.taxRateBp ?? 0, ...rowTerms(l),
  })), base, result?.ticket.amount ?? ticketPromo(base));
  const requiresRules = !!(base.discount || base.discountTotal || base.treatTotal || base.serviceCharge
    || base.serviceChargeTotal || base.promoTotal || base.selectedPromotionIds?.length
    || base.lines.some(l => l.treat || l.discount || l.promo || l.netTotal != null && l.netTotal !== (l.displayTotal ?? l.total)));
  // Eksik katalogla yapılan yedek hesap taşımadan sonraki fiyatı doğrulayamaz.
  const movedWithoutPrices = changed && edits.some(e => e.cmd?.type === 'MOVE_TABLE');
  const unverified = moneySkipped || movedWithoutPrices || stackedDiscount(base) || !!base.localPriceIssue || (changed && (auto?.valid === false || missingRules(base, !!result || auto?.frozen))) ||
    p.guestCountMissing || (!priced && (requiresRules || !!menu?.pricing?.autoPromotions?.items.length));
  // Ödeme ve not, son doğrulanmış adisyon tutarını değiştirmez.
  const total = !changed && Number.isSafeInteger(base.total) ? base.total : p.total;
  const taxTotal = !changed && Number.isSafeInteger(base.taxTotal) ? base.taxTotal : p.taxTotal;
  const original = new Map(base.lines.map(l => [l.id, l]));
  for (const l of lines) {
    if (l.incomplete) continue;
    const at = addedAt.get(l.id);
    if (at && Number.isFinite(Date.parse(at))) l.orderedAt = new Date(at).toISOString();
    const result = p.tops.get(l.id)!;
    l.net = (!changed ? original.get(l.id)?.netTotal : undefined) ?? rowNet(p, l.id, l.promo);
    if (l.discount && (changed || l.discount.amount == null)) l.discount.amount = result.lineDiscount;
    if (l.promo && changed) l.promo = result.treat ? 0 : Math.min(l.promo, result.gross - result.lineDiscount);
  }
  // Mutfağa gitmediği bilinen kalemi açıkça yaz: yoksa öteki kasa gitmiş sanır, kendi fişine almaz ve ürün internet gelene kadar mutfağa ulaşmaz.
  for (const l of lines) if (l.sent === undefined && isTmpLine(l.id)) l.sent = false;
  const label = hubLabel(base);
  const manual = base.hubManualPromotion || base.selectedPromotionIds?.length ||
    base.promotions?.some(p => p.applied && p.mode && p.mode !== 'AUTO');
  const promotionIds = result ? result.notes.filter(n => n.applied).map(n => n.promotionId) : appliedIds(base);
  const promotionsAt = auto?.promotionsAt ?? base.promotionsAt;
  const lineOps = projected && entries.length
    ? Object.fromEntries(entries.flatMap(e => e.cmd && LINE_OPS.has(e.cmd.type) ? [[e.opId, e.cmd.type]] : [])) : undefined;
  const ticket: HubTicket = {
    ...(base.appliedOps?.length ? { appliedOps: base.appliedOps } : {}),
    ...(promotionIds.length ? { promotionIds } : {}),
    ...(promotionsAt ? { promotionsAt } : {}),
    orderType: base.orderType,
    ...(base.hubTypeUnknown && base.typeName === undefined ? {} : { typeName: base.typeName ?? null }),
    ...(base.orderTypeExempt ? { orderTypeExempt: true } : {}),
    ...(manual ? { manualPromotion: true } : {}),
    id: base.id,
    openedAt: base.openedAt,
    tableId: base.tableId ?? null,
    label,
    ownerMembershipId: base.ownerMembershipId !== undefined ? base.ownerMembershipId : base.waiterMembershipId ?? undefined,
    ...(base.waiterName ? { waiterName: base.waiterName } : {}),
    ...(base.tempNumber ? { tempNumber: base.tempNumber } : {}),
    ...(base.number ? { number: base.number } : {}),
    ...(base.status === 'OPEN' && !base.tempNumber && base.version > 0 ? { serverVersion: base.version } : {}),
    version: base.version + entries.length,
    ...(projected?.hubAdjustedAdds?.length ? { adjustedAdds: projected.hubAdjustedAdds } : {}),
    ...(lineOps ? { lineOps } : {}),
    lines,
    total, taxTotal,
    ...(priced && !unverified ? { net: total, remaining: Math.max(0, total - paid) } : {}),
    ...((base.localClockIssue || auto?.clockIssue) && { clockIssue: true as const }),
    ...(unverified ? { priceIncomplete: true as const } : {}),
    subtotal: !changed ? base.subtotal ?? p.subtotal : p.subtotal,
    discountTotal: !changed ? base.discountTotal ?? p.discountTotal : p.discountTotal,
    treatTotal: !changed ? base.treatTotal ?? p.treatTotal : p.treatTotal,
    discount: shareDiscount(base.discount, !changed ? base.discount?.amount ?? p.ticketDiscount : p.ticketDiscount),
    promoTotal: !changed ? base.promoTotal ?? p.promoTotal : p.promoTotal,
    serviceCharge: base.serviceCharge
      ? {
          ...base.serviceCharge,
          amount: !changed ? base.serviceCharge.amount ?? base.serviceChargeTotal ?? p.serviceCharge : p.serviceCharge,
          guestCountMissing: !changed ? base.serviceCharge.guestCountMissing ?? p.guestCountMissing : p.guestCountMissing,
        }
      : p.serviceCharge ? { type: 'FIXED', value: p.serviceCharge, amount: p.serviceCharge, guestCountMissing: false } : null,
    guestCount: base.guestCount ?? null,
    paid,
    ...(paid > 0 && paidConfirmed ? { paidConfirmed: true as const } : {}),
    ...(paid > 0 && { confirmedTip }),
    ...(Object.keys(queuedTips).length > 0 && { queuedTips }),
    ...(Object.keys(paidOps).length ? { paidOps } : {}),
    lockedBy: null,
  };
  return {
    ticket,
    open,
    paymentBalance,
    lines: lines.map((l) => ({ id: l.id, quantity: l.quantity, note: l.note, sent: l.sent })),
  };
}

// ------------------------------------------------------------ yayın → istemci

/** Ekrandaki adisyon (yerel sayılır: `localOnly`; sunucu hali gelince yerini alır). */
export type HubLocalTicket = Ticket & { localOnly: true; tempNumber?: number; fromHub: true };

/**
 * Yayındaki adisyon → ekran adisyonu. `ownOps`: istemcinin kendi kuyruğundaki
 * işlem kimlikleri (bu işlemlerin ana kasadaki geçici kalemleri atlanır; ekran
 * onları kendi kuyruğundan gösterir).
 */
/** Yayındaki ödenen, cihazın kendi kuyruğundaki ödemeler hariç (ekran onları kendi kuyruğundan sayar). */
function paidSeen(h: HubTicket, ownOps: ReadonlySet<string>): number {
  if (typeof h.paid !== 'number') return 0;
  let own = 0;
  for (const [opId, amount] of Object.entries(h.paidOps ?? {})) if (ownOps.has(opId) && typeof amount === 'number') own += amount;
  return Math.max(0, h.paid - own);
}

export function tipSeen(h: HubTicket, ownOps: ReadonlySet<string>): number | undefined {
  let total = h.confirmedTip;
  if (total == null || !Number.isSafeInteger(total) || total < 0) return undefined;
  for (const [id, tip] of Object.entries(h.queuedTips ?? {})) {
    if (ownOps.has(id) || !h.paidOps?.[id]) continue;
    if (!Number.isSafeInteger(tip) || tip < 0 || !Number.isSafeInteger(total + tip)) return undefined;
    total += tip;
  }
  return total;
}

export function fromHubTicket(h: HubTicket, ownOps: ReadonlySet<string> = new Set()): HubLocalTicket {
  if (Array.isArray(h.appliedOps) && h.appliedOps.length) {
    const applied = new Set(h.appliedOps.map(id => id.toLowerCase()));
    const pending = new Set([...ownOps].filter(id => !applied.has(id.toLowerCase())));
    ownOps = pending;
  }
  const lineOps = Object.keys(h.lineOps ?? {}).filter(id => ownOps.has(id));
  const waiting = lineOps.length ? new Set([...ownOps].filter(id => !lineOps.includes(id))) : ownOps;
  const lines: TicketLine[] = h.lines
    .flatMap(l => {
      const own = isTmpLine(l.id) && waiting.has(tmpOwner(l.id) ?? '');
      if (!l.mergedAdds?.length) return own ? [] : [l];
      const others = l.mergedAdds.filter(a => !waiting.has(a.opId));
      const sum = (adds: typeof others) => adds.reduce((n, a) => n + a.quantity, 0);
      const quantity = own ? sum(others) : l.quantity - sum(l.mergedAdds) + sum(others);
      if (quantity <= 0) return [];
      return quantity === l.quantity ? [l] : [{ ...scaled(l, quantity), net: undefined }];
    })
    .map((l): TicketLine & { incomplete?: true; printAs?: PrintAs } => {
      const total = typeof l.total === 'number' ? l.total : 0;
      const unit = typeof l.unitPrice === 'number' ? l.unitPrice : l.quantity ? Math.round(total / l.quantity) : 0;
      const opts = Array.isArray(l.options) ? l.options.filter((x): x is string => typeof x === 'string') : [];
      // Ana kasa ürünü kendi menüsünde bulamadıysa kalem yalın gösterilir ve işaretlenir.
      const incomplete = l.incomplete === true || typeof l.total !== 'number';
      return {
        id: l.id, menuItemId: typeof l.menuItemId === 'string' ? l.menuItemId : null,
        name: `${l.name}${opts.length ? ` (${opts.join(', ')})` : ''}${incomplete ? ' · eksik bilgi' : ''}`,
        ...(typeof l.orderedAt === 'string' ? { orderedAt: l.orderedAt } : {}),
        code: null, categoryName: null, unitPrice: unit, quantity: l.quantity, total, taxRateBp: typeof l.taxRateBp === 'number' ? l.taxRateBp : 0,
        addedByName: '', kind: 'ITEM', note: l.note, configKey: null, children: [], displayUnitPrice: unit, displayTotal: total, sent: l.sent,
        ...rowTerms(l),
        ...(typeof l.net === 'number' ? { netTotal: l.net } : {}),
        ...(opts.length ? { localTaxIncomplete: true } : {}),
        // Seçenek ada yazılır; fişte ayrı satır olur ki gizlenen seçenek ayrılabilsin.
        ...(opts.length && !incomplete && Array.isArray(l.optionRefs) ? { printAs: { of: `${l.name} (${opts.join(', ')})`, name: l.name, children: hubOptions(l) } } : {}),
        ...(Array.isArray(l.taxParts) ? { localTaxParts: l.taxParts } : {}),
        ...(incomplete ? { incomplete: true as const } : {}),
      };
    });
  // Kendi geçici satırlarımızı daha sonra kuyruktan bir kez ekleyeceğiz.
  const terms = {
    discount: readDiscount(h.discount), serviceCharge: h.serviceCharge ?? null, guestCount: h.guestCount ?? null,
  };
  const promo = Math.max(0, (h.promoTotal ?? 0) - h.lines.reduce((a, l) => a + (l.promo ?? 0), 0));
  const p = priceRows(lines, terms, promo);
  const known = typeof h.net === 'number' && Number.isSafeInteger(h.net) && h.net >= 0
    && typeof h.paid === 'number' && Number.isSafeInteger(h.paid) && h.paid >= 0
    && !h.priceIncomplete && !h.lines.some(l => l.incomplete);
  // Eski yayında, indirimde veya ödenen tutar eksikse tek cihazın bilgisi yetmez.
  const canComplete = !h.priceIncomplete && !h.discount && !h.discountTotal && !h.promoTotal && !h.treatTotal && !h.serviceCharge &&
    !h.lines.some(l => l.discount || l.treat || l.promo) && Number.isSafeInteger(h.subtotal) &&
    typeof h.paid === 'number' && Number.isSafeInteger(h.paid) && h.paid >= 0;
  const whole = lines.length === h.lines.length && lines.every((l, i) => l.quantity === h.lines[i].quantity);
  const total = whole ? (known ? h.net ?? h.total : h.total) : p.total;
  const paid = paidSeen(h, ownOps);
  const adjustedAdds = Array.isArray(h.adjustedAdds) ? h.adjustedAdds.filter(id => ownOps.has(id)) : [];
  const at = new Date(0).toISOString();
  return {
    id: h.id,
    number: h.number ?? 0,
    ...(h.tempNumber ? { tempNumber: h.tempNumber } : {}),
    localOnly: true,
    fromHub: true,
    ...(Array.isArray(h.appliedOps) ? { appliedOps: h.appliedOps } : {}),
    ...(adjustedAdds.length ? { hubAdjustedAdds: adjustedAdds } : {}),
    ...(lineOps.length ? { hubLineOps: lineOps } : {}),
    status: 'OPEN',
    version: 0,
    ...(h.typeName === undefined ? { hubTypeUnknown: true as const } : { typeName: h.typeName }),
    ...(h.orderTypeExempt === true ? { orderTypeExempt: true } : {}),
    orderType: h.orderType ?? (h.tableId ? 'DINE_IN' : 'TAKEAWAY'),
    ...(h.promotionsAt ? { promotionsAt: h.promotionsAt } : {}),
    ...(Array.isArray(h.promotionIds) ? { hubPromotionIds: h.promotionIds } : {}),
    ...(h.manualPromotion ? { hubManualPromotion: true } : {}),
    openedAt: h.openedAt && Number.isFinite(Date.parse(h.openedAt)) ? h.openedAt : at,
    openedByName: '',
    closedAt: null,
    closedByName: null,
    terminalName: null,
    businessDate: null,
    ...terms, total, subtotal: whole ? h.subtotal ?? p.subtotal : p.subtotal,
    taxTotal: whole ? h.taxTotal ?? p.taxTotal : p.taxTotal,
    promoTotal: whole ? h.promoTotal ?? p.promoTotal : p.promoTotal,
    discountTotal: whole ? h.discountTotal ?? p.discountTotal : p.discountTotal,
    treatTotal: whole ? h.treatTotal ?? p.treatTotal : p.treatTotal,
    serviceChargeTotal: whole ? h.serviceCharge?.amount ?? p.serviceCharge : p.serviceCharge,
    needsGuestCount: !!h.serviceCharge?.guestCountMissing,
    ...(canComplete && !known && h.lines.some(l => l.incomplete)
      ? { hubUnpricedLines: h.lines.filter(l => l.incomplete).map(l => l.id) } : {}),
    ...(!known && h.clockIssue && { localClockIssue: true as const }),
    ...(!known ? { localPriceIssue: h.priceIncomplete || h.lines.some(l => l.incomplete) ? 'INCOMPLETE' as const : 'OLD_HUB' as const } : {}),
    // §24: ana kasanın bildirdiği ödenen; kalan buna göre (ikinci kasa nakit alırken `expectedRemaining`).
    paidTotal: paid,
    tipTotal: tipSeen(h, ownOps),
    ...(paid > 0 && h.paidConfirmed !== true ? { localReceiptDeferred: true } : {}),
    ...(typeof h.paid === 'number' ? { remaining: Math.max(0, total - paid) } : {}),
    changeGiven: 0,
    itemCount: lines.reduce((n, l) => n + l.quantity, 0),
    customerLabel: null,
    hasSale: false,
    lines,
    payments: [],
    tableId: h.tableId,
    tableName: h.tableId ? h.label : null,
    areaName: null,
    customerName: null,
    waiterMembershipId: null,
    ownerMembershipId: h.ownerMembershipId,
    waiterName: h.waiterName ?? h.lockedBy?.staffName ?? null,
    billRequestedAt: null,
    payingAt: null,
    lastOrderAt: null,
    lock: null,
  };
}

/** Ana kasanın kuyruğunda bu cihaza ait olmayan işlem var mı. Eski ana kasa bildirmez. */
const othersOps = (h: HubTicket, ownOps: ReadonlySet<string>) =>
  [...Object.keys(h.lineOps ?? {}), ...Object.keys(h.paidOps ?? {})].some(id => !ownOps.has(id));

/** Ana kasanın interneti önce döndü: kuyruğundaki işlemler sunucunun yeni sürümünün içinde, işlem listesi boş gelir.
 * Kendi işlemlerimizden hangilerinin işlendiği bilinmiyorsa (eski sunucu) iki kez sayılmasın diye yeni sürüm alınmaz. */
const movedOn = (base: Ticket, h: HubTicket, ownOps: ReadonlySet<string>) =>
  h.serverVersion! > base.version && (!ownOps.size || Array.isArray(h.appliedOps) || Array.isArray(base.appliedOps));

/**
 * İkinci kasa, kesinti: internet varken açılmış adisyonun bu cihazdaki kopyası, ana
 * kasanın sonradan yaptığı değişikliği bilmez. Yayın aynı ya da daha yeni sunucu
 * sürümünden geliyorsa kalem ve tutarlar ondan alınır; garson yayında farklıysa ondan;
 * müşteri, ödeme geçmişi ve değişmeyen kalemin ayrıntısı eldeki kopyadan kalır.
 */
export function seenAtHub<T extends Ticket>(known: T, h: HubTicket | undefined, ownOps: ReadonlySet<string>): T {
  const base = withHubWaiter(known, h);
  if (!h || h.id !== base.id || base.status !== 'OPEN' || !(typeof h.serverVersion === 'number' && h.serverVersion >= base.version) ||
    !(movedOn(base, h, ownOps) || othersOps(h, ownOps))) return base;
  const { id: _id, localOnly: _local, fromHub: _from, tempNumber: _temp, number: _number, version: _version, status: _status, openedAt: _opened, openedByName: _by,
    closedAt: _closed, closedByName: _closedBy, terminalName: _terminal, businessDate: _date, changeGiven: _change, customerLabel: _label, customerName: _name,
    hasSale: _sale, payments: _payments, tableName, areaName: _area, waiterMembershipId: _waiter, ownerMembershipId: _owner, waiterName: _waiterName,
    billRequestedAt: _bill, payingAt: _paying, lastOrderAt: _last, lock: _lock, ...seen } = fromHubTicket(h, ownOps);
  const kept = new Map(base.lines.map(l => [l.id, l]));
  const sent = new Map(h.lines.map(l => [l.id, l]));
  const lines = seen.lines.map(l => {
    const mine = kept.get(l.id);
    const row = sent.get(l.id);
    if (!mine || !row || !sameChoice(mine, row)) return l;
    const same = mine.quantity === l.quantity && (mine.note ?? null) === (l.note ?? null) && !!mine.treat === !!l.treat &&
      (mine.displayTotal ?? mine.total) === l.displayTotal && JSON.stringify(shareDiscount(mine.discount)) === JSON.stringify(row.discount ?? null) &&
      (mine.promo?.amount ?? 0) === (row.promo ?? 0) && mine.sent === l.sent;
    if (same) return mine;
    // Yayın seçimi yalnız ad olarak taşır. Fiyat aynıysa seçim ve kalemin öbür ayrıntısı eldeki kopyadan kalır.
    const own = scaledLine(mine, l.quantity);
    if (own.displayTotal !== l.displayTotal) return l;
    const { unpaidNet: _unpaid, ...detail } = own;
    return { ...detail, note: l.note, sent: l.sent, treat: l.treat, discount: l.discount, promo: l.promo, netTotal: l.netTotal };
  });
  const moved = (h.tableId ?? null) !== (base.tableId ?? null);
  const discount = JSON.stringify(shareDiscount(base.discount)) === JSON.stringify(h.discount ?? null) ? base.discount : seen.discount;
  // Bekleyen tutar yayındaki ödenenin içindedir; sonucu bilinmeden ödenmiş sayılmaz.
  const paidTotal = seen.paidTotal ?? 0;
  const pendingTotal = h.serverVersion === base.version ? Math.min(base.pendingTotal ?? 0, paidTotal) : 0;
  return { ...base, ...seen, lines, discount, paidTotal: paidTotal - pendingTotal, pendingTotal, ...(moved ? { tableName, areaName: null } : {}) };
}

function floorTicket(h: HubTicket): FloorTicket {
  return {
    id: h.id,
    fromHub: true,
    number: h.number ?? 0,
    ...(h.tempNumber ? { tempNumber: h.tempNumber } : {}),
    version: 0,
    tableId: h.tableId,
    total: h.net ?? h.total,
    itemCount: h.lines.reduce((n, l) => n + l.quantity, 0),
    guestCount: h.guestCount ?? null,
    customerName: null,
    customerLabel: null,
    waiterMembershipId: null,
    ownerMembershipId: h.ownerMembershipId,
    waiterName: h.waiterName ?? h.lockedBy?.staffName ?? null,
    // Eski ana kasa açılış saatini bildirmez: süre 1970'ten değil şimdiden sayılır.
    openedAt: h.openedAt && Number.isFinite(Date.parse(h.openedAt)) ? h.openedAt : new Date().toISOString(),
    openedByName: '',
    lastOrderAt: null,
    billRequestedAt: null,
    payingAt: null,
    lock: null,
  };
}

/** Masa planına ana kasanın bildiği (bu cihazın görmediği) adisyonları ekler. */
export function withHubTickets(floor: FloorView | null, hub: readonly HubTicket[]): FloorView | null {
  if (!floor || !hub.length) return floor;
  const known = new Set([...floor.quickTickets.map((t) => t.id), ...floor.areas.flatMap((a) => a.tables.flatMap((t) => t.tickets.map((x) => x.id)))]);
  const fresh = hub.filter((h) => !known.has(h.id));
  if (!fresh.length) return floor;
  const byTable = new Map<string, FloorTicket[]>();
  const quick: FloorTicket[] = [];
  for (const h of fresh) {
    const t = floorTicket(h);
    if (h.tableId) byTable.set(h.tableId, [...(byTable.get(h.tableId) ?? []), t]);
    else quick.push(t);
  }
  return {
    ...floor,
    quickTickets: [...floor.quickTickets, ...quick],
    areas: floor.areas.map((a) => ({
      ...a,
      tables: a.tables.map((t) => {
        const add = byTable.get(t.id);
        if (!add) return t;
        return { ...t, tickets: [...t.tickets, ...add], state: t.state === 'EMPTY' || t.state === 'DIRTY' ? (add.some((x) => x.itemCount > 0) ? 'OPEN' : 'WAITING') : t.state, minutesOpen: t.minutesOpen ?? 0 };
      }),
    })),
  };
}

/**
 * İmza bulutun doğruladığı gövdeyle aynı olsun diye açılışın yalnız sunucuya
 * giden alanları (`hub.sign.ts`: id, tableId, guestCount, customerName).
 */
export function signedOpen(o: NonNullable<OutboxEntry['open']>): NonNullable<OutboxEntry['open']> {
  return {
    id: o.id,
    ...(o.tableId ? { tableId: o.tableId } : {}),
    ...(o.guestCount ? { guestCount: o.guestCount } : {}),
    ...(o.customerName ? { customerName: o.customerName } : {}),
  };
}
