import { openBasketTools, openLineTools } from './ticketPanelTestTools';
/**
 * POS-4 satış ekranı: kayda geçmiş kalemin iptali ve yerinde yönetici onayı,
 * sebep/açıklama zorunluluğu, indirim penceresi, ikram ve toplam dökümü,
 * birleştirme ve geri alma, açık fiyatlı ürün.
 */
import { CacheProvider } from '@emotion/react';
import { ThemeProvider } from '@mui/material/styles';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import type { ManualPromotion, SalePackage, StaffSession, TerminalHome, Ticket, TicketLine } from '../../lib/pos';
import { DEFAULT_SETTINGS, type FloorTable, type FloorTicket, type FloorView, type TerminalSettings } from '../../lib/posFloor';
import type { TerminalOps } from '../../lib/posTicketOps';
import { POS_SESSION_KEY, POS_TERMINAL_KEY } from '../../lib/posTerminal';
import { freshEmotionCache } from '../../test/emotion';
import { type FakeRequest, fakeApi, reply, type Route } from '../../test/fakeApi';
import { scanBarcode } from '../../test/scanBarcode';
import { makeTheme } from '../../theme';
import { PosScreen } from './PosScreenPage';

afterEach(() => {
  sessionStorage.clear();
  localStorage.clear();
});

const terminal = { id: 'term-1', name: 'Salon 1', branchName: 'Kadıköy', businessName: 'Yılmaz Kafe', timezone: 'Europe/Istanbul', currency: 'TRY' };
const session: StaffSession = { sessionToken: 'pss_ayse', expiresAt: new Date(Date.now() + 8 * 3600_000).toISOString(), staff: { membershipId: 'm-ayse', name: 'Ayşe Yılmaz', initials: 'AY' } };
const ITEM_CAY = '0a000000-0000-4000-8000-000000000001';
const ITEM_TOST = '0a000000-0000-4000-8000-000000000002';
const ITEM_CORBA = '0a000000-0000-4000-8000-000000000003';
const pkg: SalePackage = {
  version: 'v1',
  terminal,
  categories: [{ id: 'c1', name: 'Mutfak', color: null, sortOrder: 0 }],
  items: [
    { id: ITEM_CAY, categoryId: 'c1', name: 'Çay', code: null, barcode: null, price: 1500, taxRateBp: 1000, color: null, sortOrder: 0, kind: 'ITEM', groupIds: [], slots: [] },
    { id: ITEM_TOST, categoryId: 'c1', name: 'Tost', code: null, barcode: null, price: 6000, taxRateBp: 1000, color: null, sortOrder: 1, kind: 'ITEM', groupIds: [], slots: [] },
    { id: ITEM_CORBA, categoryId: 'c1', name: 'Günün çorbası', code: null, barcode: null, price: 4500, taxRateBp: 1000, color: null, sortOrder: 2, kind: 'ITEM', groupIds: [], slots: [], openPrice: true, frequentPrices: [4000, 5500] },
  ],
  optionGroups: [],
  notePresets: [],
  paymentMethods: [{ id: '0b000000-0000-4000-8000-000000000001', kind: 'CASH', name: 'Nakit' }],
};

const SINCE = new Date(Date.now() - 10 * 60_000).toISOString();
const OLD = new Date(Date.now() - 60 * 60_000).toISOString();

const baseOps = (over: Partial<TerminalOps> = {}): TerminalOps => ({
  reasons: {
    VOID: [
      { name: 'Müşteri vazgeçti', needsNote: false },
      { name: 'Diğer', needsNote: true },
    ],
    WASTE: [
      { name: 'Yere düştü / döküldü', needsNote: false },
      { name: 'Diğer', needsNote: true },
    ],
    TREAT: [{ name: 'Sadık müşteri', needsNote: false }],
    CANCEL: [{ name: 'Müşteri ayrıldı', needsNote: false }],
    DISCOUNT: [{ name: 'Sadık müşteri', needsNote: false }],
    PRICE: [{ name: 'Fiyat hatalı', needsNote: false }],
  },
  discounts: [{ id: 'd-ogr', name: 'Öğrenci', type: 'PERCENT', value: 1500, scope: 'ANY' }],
  policy: { serviceChargeType: 'PERCENT', serviceChargeValue: 1000, serviceChargeAuto: false, serviceChargeOrderTypes: ['DINE_IN'], allowedDiscountRates: [], onlyDefinedDiscounts: false },
  rules: [],
  limit: null,
  can: { treat: true, void: true, waste: true, discount: true, priceOverride: true, moveTable: true, mergeTable: true, moveLines: true, approve: false },
  mergeUndoMinutes: 30,
  ...over,
});

function line(o: Partial<TicketLine>): TicketLine {
  const qty = o.quantity ?? 1;
  const unit = o.unitPrice ?? 1500;
  return {
    id: 'l-cay', menuItemId: ITEM_CAY, kind: 'ITEM', name: 'Çay', code: null, categoryName: null, unitPrice: unit, quantity: qty, total: unit * qty, taxRateBp: 1000, addedByName: 'Ayşe Yılmaz', note: null, configKey: null, children: [],
    displayUnitPrice: unit, displayTotal: unit * qty, addedByMembershipId: 'm-ayse', createdAt: OLD, sent: true, treat: null, discount: null, listUnitPrice: null, priceReason: null,
    ...o,
  };
}

/** Sunucu gibi toplamlar: ikram, kalem indirimi, servis ücreti (yüzde). */
function priced(t: Ticket): Ticket {
  const lines = t.lines.map((l) => {
    const gross = l.displayTotal;
    const disc = l.treat ? 0 : l.discount ? (l.discount.type === 'PERCENT' ? Math.round((gross * l.discount.value) / 10_000) : Math.min(gross, l.discount.value)) : 0;
    const promo = l.treat || l.discount ? 0 : (l.promo?.amount ?? 0);
    return { ...l, total: l.unitPrice * l.quantity, discount: l.discount ? { ...l.discount, amount: disc } : null, promo: promo ? l.promo : null, netTotal: l.treat ? 0 : gross - disc - promo };
  });
  const subtotal = lines.reduce((a, l) => a + l.displayTotal, 0);
  const treatTotal = lines.filter((l) => l.treat).reduce((a, l) => a + l.displayTotal, 0);
  const discountTotal = lines.reduce((a, l) => a + (l.discount?.amount ?? 0), 0);
  const net = lines.reduce((a, l) => a + (l.netTotal ?? 0), 0);
  const svc = t.serviceCharge ? Math.round((net * t.serviceCharge.value) / 10_000) : 0;
  const total = net + svc;
  return {
    ...t, lines, subtotal, treatTotal, discountTotal, serviceChargeTotal: svc, promoTotal: lines.reduce((a, l) => a + (l.promo?.amount ?? 0), 0), total, taxTotal: Math.round(total / 11),
    itemCount: lines.reduce((a, l) => a + l.quantity, 0),
    serviceCharge: t.serviceCharge ? { ...t.serviceCharge, amount: svc } : null,
  };
}

function ticketOf(o: Partial<Ticket> = {}): Ticket {
  return priced({
    id: 'tk-1', number: 41, status: 'OPEN', version: 1, orderType: 'DINE_IN', openedAt: OLD, openedByName: 'Ayşe Yılmaz', closedAt: null, closedByName: null, terminalName: 'Salon 1', businessDate: '2026-12-13',
    total: 0, taxTotal: 0, paidTotal: 0, changeGiven: 0, itemCount: 0, customerLabel: null, hasSale: false, lines: [], payments: [],
    tableId: 'tb-1', tableName: 'Masa 1', areaName: 'Salon', guestCount: 2, customerName: null, waiterMembershipId: 'm-ayse', waiterName: 'Ayşe Yılmaz', billRequestedAt: null, payingAt: null, lastOrderAt: null,
    lock: { membershipId: 'm-ayse', name: 'Ayşe Yılmaz', terminalId: 'term-1', terminalName: 'Salon 1', since: SINCE, expiresAt: new Date(Date.now() + 60_000).toISOString() },
    discount: null, serviceCharge: null, serviceChargeRemoved: false, cancel: null, mergedIntoId: null, removed: [],
    ...o,
  });
}

const summary = (t: Ticket): FloorTicket => ({
  id: t.id, number: t.number, version: t.version, tableId: t.tableId ?? null, total: t.total, itemCount: t.itemCount, guestCount: t.guestCount ?? null, customerName: null, customerLabel: null,
  waiterMembershipId: 'm-ayse', waiterName: 'Ayşe Yılmaz', openedAt: t.openedAt, openedByName: 'Ayşe Yılmaz', lastOrderAt: null, billRequestedAt: null, payingAt: null, lock: null,
});
const table = (o: Partial<FloorTable>): FloorTable => ({ id: 'tb-1', name: 'Masa 1', shape: 'RECT', x: 0, y: 0, w: 1, h: 1, rotation: 0, seats: 4, dirtyAt: null, state: 'OPEN', minutesOpen: 10, tickets: [], ...o });

function cfgOf(over: Partial<typeof DEFAULT_SETTINGS> = {}): TerminalSettings {
  return { role: 'CASHIER', roleLabel: 'Kasa', profile: { id: 'p1', name: 'Salon' }, bridge: null, settings: { ...DEFAULT_SETTINGS, startPage: 'TABLES', ...over }, source: {} as TerminalSettings['source'], version: JSON.stringify(over), can: { takeover: true, stockOut: true, assignWaiter: true } };
}

const MANAGER = { membershipId: '9c000000-0000-4000-8000-000000000001', name: 'Mehmet Yönetici' };

/**
 * Durumlu sahte sunucu: tk-1 (Masa 1) ve tk-2 (Masa 2). `approval` listesindeki
 * komut türleri onaysız gelirse 403 POS_APPROVAL_REQUIRED; onay PIN'i 2468.
 */
const REQUESTED_AT = '2026-12-13T10:00:00.000Z';

/** POS-4b: elle kampanya. */
const promo = (o: Partial<ManualPromotion>): ManualPromotion => ({ id: 'pr-1', name: 'Öğrenci menüsü', description: null, selected: false, eligible: true, amount: 300, reason: null, itemIds: [], categoryIds: [], endsAt: null, ...o });

function opsServer(
  opts: {
    lines?: TicketLine[];
    ops?: TerminalOps;
    approval?: string[];
    garden?: boolean;
    cfg?: TerminalSettings;
    noteRequiredFor?: string;
    /** POS-4b: onaylayabilecek kimse yok (403 POS_NO_APPROVER). */
    noApprover?: boolean;
    /** POS-4b: elle kampanyalar (GET /pos/terminal/promotions). */
    promos?: ManualPromotion[];
    /** POS-4b: kupon kodu → kampanya adı; listede olmayan kod 400 POS_COUPON_INVALID. */
    coupons?: Record<string, string>;
    /** POS-4b: ürün → ADD_ITEM yanıtındaki kampanya seçenekleri. */
    campaignFor?: Record<string, ManualPromotion[]>;
    /** POS-4b: kalem işlemleri sunucusu (geri alma önerileri, UNDO_REMOVE/UNDO_MOVE, kişi başı servis, çoklu fiyat). */
    kalem?: boolean;
    ignoreGuests?: boolean;
    /** UNDO_* komutuna verilecek hata kodu. */
    undoError?: string;
  } = {},
) {
  const tickets: Record<string, Ticket> = {
    'tk-1': ticketOf({ lines: opts.lines ?? [line({ quantity: 2 })] }),
    'tk-2': ticketOf({ id: 'tk-2', number: 40, tableId: 'tb-2', tableName: 'Masa 2', areaName: opts.garden ? 'Bahçe' : 'Salon', guestCount: 3, lines: [line({ id: 'l-tost', menuItemId: ITEM_TOST, name: 'Tost', unitPrice: 6000 })], lock: null }),
  };
  const cmds: FakeRequest[] = [];
  let mergeState: { source: Ticket; lineIds: string[] } | null = null;
  const events: Record<string, { ticket: Ticket }> = {};
  const bad = (status: number, body: object) => reply(status, { statusCode: status, ...body });

  function apply(id: string, b: Record<string, any>) {
    const t = tickets[id];
    if (t.status !== 'OPEN') return bad(409, { code: 'TICKET_CLOSED', message: 'Bu adisyon kapatılmış.', ticket: t });
    const across = b.type === 'MERGE' && opts.ops?.can.mergeTable && opts.ops.can.mergeAreas === false &&
      tickets[b.targetTicketId]?.areaName !== t.areaName;
    if (across || (opts.approval ?? []).includes(b.type)) {
      if (across && !b.approval) return bad(403, {
        code: 'POS_APPROVAL_REQUIRED', approvalRequired: true, message: 'Birleştirme için yönetici onayı gerekli.',
        action: 'MERGE', actionLabel: 'Birleştirme', reasons: ['PERMISSION'], details: ['Bu işlem için yetkiniz yok.'],
        approvers: [MANAGER], requestedAt: REQUESTED_AT,
      });
      if (!b.approval) {
        if (opts.noApprover) {
          return bad(403, {
            code: 'POS_NO_APPROVER', approvalRequired: true, message: 'Kalem iptali için yönetici onayı gerekli, ancak bu şubede bu işleme onay verebilecek kimse yok. Yöneticinize başvurun.', action: 'LINE_VOID', actionLabel: 'Kalem iptali', amount: 1500, reasons: ['PERMISSION'], details: [], approvers: [], requestedAt: REQUESTED_AT,
          });
        }
        return bad(403, {
          code: 'POS_APPROVAL_REQUIRED', approvalRequired: true, message: 'Kalem iptali için yönetici onayı gerekli.', action: 'LINE_VOID', actionLabel: 'Kalem iptali', amount: 1500, reasons: ['PERMISSION'], details: ['Bu işlem için yetkiniz yok.'], approvers: [MANAGER], requestedAt: REQUESTED_AT,
        });
      }
      if (b.approval.pin !== '2468') return bad(403, { code: 'POS_APPROVER_PIN_INVALID', attemptsLeft: 4, message: "Onay PIN'i hatalı. 4 deneme hakkı kaldı." });
    }
    let next: Ticket = { ...t, lines: [...t.lines] };
    let undo: object | undefined;
    let result: Record<string, unknown> | undefined;
    const offer = (type: 'UNDO_REMOVE' | 'UNDO_MOVE', ms: number, extra: object = {}) => {
      const eventId = `ev-${cmds.length}`;
      undo = { type, eventId, ticketId: id, expiresAt: new Date(Date.now() + ms).toISOString(), ...extra };
      events[eventId] = { ticket: t };
    };
    if (opts.kalem && (b.type === 'UNDO_REMOVE' || b.type === 'UNDO_MOVE')) {
      if (opts.undoError) return bad(409, { code: opts.undoError, message: opts.undoError === 'POS_UNDO_STALE' ? 'Kalem o arada değişti; geri alınamaz.' : 'Bilgileri kontrol edin.' });
      const before = events[b.eventId]?.ticket;
      if (!before) return bad(400, { code: 'POS_UNDO_INVALID', message: 'Bu işlem geri alınamaz.' });
      delete events[b.eventId];
      next = { ...next, lines: before.lines, tableId: before.tableId, tableName: before.tableName, removed: before.removed };
    }
    const find = () => next.lines.findIndex((l) => l.id === b.lineId);
    switch (b.type) {
      case 'SET_STAGE':
        next.payingAt = b.stage === 'PAYING' ? new Date().toISOString() : null;
        break;
      case 'REMOVE_LINE': {
        const l = next.lines[find()];
        next.lines = next.lines.filter((x) => x.id !== b.lineId);
        if (opts.kalem) {
          offer('UNDO_REMOVE', 15_000, { buttonSeconds: 5 });
          result = { lineId: l.id, name: l.name, quantity: l.quantity };
        }
        break;
      }
      case 'PRICE_OVERRIDE': {
        const ids: string[] = b.lineIds ?? [b.lineId];
        const skippedLines: object[] = [];
        let changed = 0;
        for (const lid of ids) {
          const i = next.lines.findIndex((l) => l.id === lid);
          const l = next.lines[i];
          if (l.kind === 'SET') skippedLines.push({ lineId: lid, name: l.name, reason: 'SET', message: 'Menü ürününün fiyatı değiştirilemez.' });
          else if (l.unitPrice === b.unitPrice) skippedLines.push({ lineId: lid, name: l.name, reason: 'SAME_PRICE', message: 'Fiyat zaten aynı.' });
          else {
            changed++;
            next.lines[i] = { ...l, unitPrice: b.unitPrice, displayUnitPrice: b.unitPrice, displayTotal: b.unitPrice * l.quantity, listUnitPrice: l.listUnitPrice ?? l.unitPrice, priceReason: b.reason };
          }
        }
        result = { changed, skipped: skippedLines.length, skippedLines };
        break;
      }
      case 'SET_QUANTITY': {
        const i = find();
        if (next.lines[i].sent && b.quantity < next.lines[i].quantity) return bad(400, { code: 'POS_LINE_SENT', lineId: b.lineId, message: 'Kayda geçti.' });
        next.lines[i] = { ...next.lines[i], quantity: b.quantity, displayTotal: next.lines[i].unitPrice * b.quantity };
        break;
      }
      case 'VOID_LINE':
      case 'WASTE_LINE': {
        if (!b.reason) return bad(400, { code: 'POS_REASON_REQUIRED', message: 'Sebep seçin.', kind: 'VOID', options: [] });
        if (opts.noteRequiredFor === b.reason && !b.reasonNote) return bad(422, { code: 'NOTE_REQUIRED', kind: 'WASTE', message: 'Bu işlemde açıklama zorunlu.' });
        const i = find();
        const l = next.lines[i];
        const q = b.quantity ?? l.quantity;
        if (q < l.quantity) next.lines[i] = { ...l, quantity: l.quantity - q, displayTotal: l.unitPrice * (l.quantity - q) };
        else next.lines.splice(i, 1);
        if (opts.kalem) {
          offer('UNDO_REMOVE', 15_000, { buttonSeconds: 5 });
          result = { lineId: l.id, name: l.name, quantity: q };
        }
        next.removed = [...(next.removed ?? []), { id: `r${cmds.length}`, name: l.name, quantity: q, total: l.unitPrice * q, kind: b.type === 'WASTE_LINE' ? 'WASTE' : 'VOID', reason: b.reason, note: b.reasonNote ?? null, byName: 'Ayşe Yılmaz', at: new Date().toISOString() }];
        break;
      }
      case 'TREAT': {
        const i = find();
        next.lines[i] = { ...next.lines[i], treat: { reason: b.reason, note: null, byName: 'Ayşe Yılmaz' } };
        break;
      }
      case 'DISCOUNT': {
        const i = find();
        next.lines[i] = { ...next.lines[i], discount: { type: b.discountType, value: b.discountValue, name: null, reason: b.reason, byName: 'Ayşe Yılmaz', amount: 0 } };
        break;
      }
      case 'SET_TICKET_NOTE':
        next.ticketNote = b.ticketNote ?? null;
        break;
      case 'SERVICE_CHARGE':
        if (opts.kalem && (opts.ops ?? baseOps()).policy.serviceChargeType === 'PER_GUEST') {
          const g = b.guestCount ?? t.guestCount;
          if (!g) return bad(400, { code: 'POS_GUEST_COUNT_REQUIRED', message: 'Kişi başı servis ücreti için kişi sayısını girin.' });
          next.guestCount = g;
          if (b.guests && !opts.ignoreGuests) next.guests = b.guests;
        }
        next.serviceCharge = { type: 'PERCENT', value: 1000, amount: 0, guestCountMissing: false };
        break;
      case 'SET_INFO':
        if (b.guests) next.guests = b.guests;
        if (b.guestCount !== undefined) next.guestCount = b.guestCount;
        if (b.boardingPass !== undefined) next.boardingPass = b.boardingPass;
        next.needsGuestCount = false;
        break;
      case 'ADD_ITEM': {
        const item = pkg.items.find((x) => x.id === b.menuItemId)!;
        if (item.openPrice && b.unitPrice === undefined) return bad(400, { code: 'POS_PRICE_REQUIRED', message: 'Fiyatı girin.', menuItemId: item.id, suggested: item.price });
        next.lines.push(line({ id: `l-${next.lines.length + 1}`, menuItemId: item.id, name: item.name, unitPrice: b.unitPrice ?? item.price, sent: false, createdAt: new Date().toISOString(), listUnitPrice: item.openPrice ? item.price : null }));
        break;
      }
      case 'MOVE_TABLE': {
        if (b.tableId === 'tb-2') return bad(409, { code: 'TABLE_OCCUPIED', message: 'Masa 2 masasında açık adisyon var (#40); birleştirmeyi seçebilirsiniz.', tickets: [{ id: 'tk-2', number: 40, total: tickets['tk-2'].total }] });
        if (opts.kalem) offer('UNDO_MOVE', 30 * 60_000);
        next.tableId = b.tableId;
        next.tableName = b.tableId === 'tb-3' ? 'Masa 3' : 'Masa 1';
        break;
      }
      case 'CANCEL_TICKET':
        if (!b.reason) return bad(400, { code: 'POS_REASON_REQUIRED', message: 'Sebep seçin.', kind: 'CANCEL', options: [] });
        next = { ...next, status: 'CANCELLED', cancel: { reason: b.reason, note: b.reasonNote ?? null, byName: 'Ayşe Yılmaz' }, lock: null };
        break;
      case 'MERGE': {
        const target = tickets[b.targetTicketId];
        mergeState = { source: t, lineIds: t.lines.map((l) => l.id) };
        tickets[target.id] = priced({ ...target, version: target.version + 1, lines: [...target.lines, ...t.lines], guestCount: (target.guestCount ?? 0) + (t.guestCount ?? 0) });
        next = { ...next, status: 'MERGED', mergedIntoId: target.id, lines: [], lock: null };
        break;
      }
      case 'APPLY_PROMOTION': {
        const selected = next.selectedPromotionIds ?? [];
        let id: string;
        let name: string;
        let mode: 'MANUAL' | 'COUPON' = 'MANUAL';
        if (b.couponCode) {
          const hit = Object.entries(opts.coupons ?? {}).find(([k]) => k === String(b.couponCode).toUpperCase());
          if (!hit) return bad(400, { code: 'POS_COUPON_INVALID', reason: 'NOT_FOUND', message: 'Bilgileri kontrol edin.' });
          id = `cp-${hit[0]}`;
          name = hit[1];
          mode = 'COUPON';
        } else {
          const p = [...(opts.promos ?? []), ...Object.values(opts.campaignFor ?? {}).flat()].find((x) => x.id === b.promotionId);
          if (!p) return bad(400, { code: 'POS_PROMO_NOT_FOUND', message: 'Promosyon bulunamadı.' });
          if (selected.includes(p.id)) return bad(400, { code: 'POS_PROMO_ALREADY_SELECTED', message: `${p.name} bu adisyonda zaten seçili.` });
          id = p.id;
          name = p.name;
        }
        next.selectedPromotionIds = [...selected, id];
        next.promotions = [...(next.promotions ?? []), { promotionId: id, name, applied: true, amount: 300, text: 'Uygulandı', mode, selected: true }];
        break;
      }
      case 'REMOVE_PROMOTION':
        next.selectedPromotionIds = (next.selectedPromotionIds ?? []).filter((x) => x !== b.promotionId);
        next.promotions = (next.promotions ?? []).filter((n) => n.promotionId !== b.promotionId);
        break;
      case 'UNDO_MERGE': {
        const src = mergeState!.source;
        tickets[src.id] = priced({ ...src, version: src.version + 2 });
        next.lines = next.lines.filter((l) => !mergeState!.lineIds.includes(l.id));
        next.guestCount = 3;
        mergeState = null;
        break;
      }
    }
    tickets[id] = priced({ ...next, version: t.version + 1 });
    const choices = b.type === 'ADD_ITEM' ? opts.campaignFor?.[b.menuItemId] : undefined;
    return { ticket: tickets[id], duplicate: false, eventId: `ev-${cmds.length}`, ...(choices ? { campaignChoices: choices } : {}), ...(undo ? { undo } : {}), ...(result ? { result } : {}) };
  }

  const cfg = opts.cfg ?? cfgOf();
  const floor = (): FloorView => ({
    serverNow: new Date().toISOString(),
    settingsVersion: 'v',
    areas: [
      {
        id: 'a1', name: 'Salon', gridCols: 4, gridRows: 2, showPlan: true, colorRules: [], fixtures: [],
        // Masadaki adisyonlar güncel `tableId`den (taşıma sonrası da doğru).
        tables: [
          ['tb-1', 'Masa 1', 0],
          ['tb-2', 'Masa 2', 1],
          ['tb-3', 'Masa 3', 2],
        ].map(([id, name, x]) => {
          const on = Object.values(tickets).filter((t) => t.status === 'OPEN' && t.tableId === id);
          return table({ id: id as string, name: name as string, x: x as number, tickets: on.map(summary), state: on.length ? 'OPEN' : 'EMPTY', minutesOpen: on.length ? 10 : null });
        }),
      },
    ],
    quickTickets: [],
  });
  const home: TerminalHome = { terminal, staff: [{ membershipId: 'm-ayse', name: 'Ayşe Yılmaz', initials: 'AY', locked: false }], settings: cfg };
  const routes: Record<string, Route> = {
    'GET /pos/terminal': home,
    'GET /pos/session': { staff: session.staff, terminal },
    'GET /pos/terminal/settings': cfg,
    'GET /pos/terminal/ops': opts.ops ?? baseOps(),
    'GET /pos/terminal/approvers': [MANAGER],
    'GET /pos/menu/terminal': pkg,
    'GET /pos/floor': () => {
      const view = floor();
      if (opts.garden) {
        const salon = view.areas[0];
        const tables = salon.tables.splice(1, 1);
        view.areas.push({ ...salon, id: 'a2', name: 'Bahçe', tables });
      }
      return view;
    },
    'GET /pos/tickets': [],
    'GET /pos/terminal/promotions': (req: FakeRequest) => {
      const t = tickets[req.query.get('ticketId') ?? ''];
      const sel = t?.selectedPromotionIds ?? [];
      return { promotions: (opts.promos ?? []).map((p) => ({ ...p, selected: sel.includes(p.id) })) };
    },
  };
  for (const id of ['tk-1', 'tk-2']) {
    routes[`GET /pos/tickets/${id}`] = () => tickets[id];
    routes[`POST /pos/tickets/${id}/lock`] = () => ({ ticket: tickets[id] });
    routes[`POST /pos/tickets/${id}/unlock`] = () => ({ ticket: tickets[id], released: true });
    routes[`POST /pos/tickets/${id}/commands`] = (req: FakeRequest) => {
      cmds.push({ ...req, path: id });
      return apply(id, req.body);
    };
  }
  return { routes, cmds, tickets };
}

function renderPos(routes: Record<string, Route>) {
  localStorage.setItem(POS_TERMINAL_KEY, 'ipt_device');
  sessionStorage.setItem(POS_SESSION_KEY, JSON.stringify(session));
  const api = fakeApi(routes);
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => (String(input).endsWith('/pos/stream') ? new Response('{}', { status: 404 }) : api.fetchImpl(input, init))) as typeof fetch;
  render(
    <CacheProvider value={freshEmotionCache()}>
      <ThemeProvider theme={makeTheme('light')}>
        <PosScreen fetchImpl={fetchImpl} retryDelays={[5]} liveBackoffMs={[5, 5, 5]} />
      </ThemeProvider>
    </CacheProvider>,
  );
  return api;
}

/** Masa 1'i açar ve işlem ayarının gelmesini bekler. */
async function openTable1(api: ReturnType<typeof fakeApi>) {
  await userEvent.click(await screen.findByRole('button', { name: /^Masa 1, Açık/ }));
  expect(await screen.findByRole('heading', { name: 'Masa 1 · #41' })).toBeInTheDocument();
  await waitFor(() => expect(api.find('GET', '/pos/terminal/ops').length).toBeGreaterThan(0));
  await screen.findByRole('button', { name: 'Sepet araçları' });
}

describe('adisyon işlemleri (POS-4)', () => {
  it.each([
    { areaId: 'a1', codes: ['USD'], euro: true, dollar: false },
    { areaId: 'a1', codes: [], euro: true, dollar: true },
    { areaId: 'a2', codes: [], euro: false, dollar: true },
  ])('dövizde masa bölümü önceliği $areaId $codes', async ({ areaId, codes, euro, dollar }) => {
    const srv = opsServer();
    srv.routes['GET /pos/drawers/status'] = { open: true };
    const api = renderPos({ ...srv.routes, 'GET /pos/menu/terminal': {
      ...pkg, currencyRates: [{ code: 'EUR', rate: 40 }, { code: 'USD', rate: 35 }],
      paymentMethods: pkg.paymentMethods.map(method => ({ ...method, showChangeCalculator: true, fastPayment: true })),
      centerCurrencies: { terminal: ['EUR'], areas: [{ areaId, codes }] },
    } });
    await openTable1(api);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Nakit ile öde' })).toBeEnabled());
    await userEvent.click(await screen.findByRole('button', { name: 'Nakit ile öde' }));
    const cash = within(await screen.findByRole('dialog', { name: 'Nakit ile ödeme' }));
    expect(!!cash.queryByRole('button', { name: 'EUR' })).toBe(euro);
    expect(!!cash.queryByRole('button', { name: 'USD' })).toBe(dollar);
    expect(srv.cmds.filter(c => c.body.type === 'PAY')).toHaveLength(0);
  });

  it.each([
    { areaId: 'a1', asks: true },
    { areaId: 'a2', asks: false },
  ])('sipariş türü yalnız kuralı açan merkezin masasında ödemeden önce sorulur $areaId', async ({ areaId, asks }) => {
    const srv = opsServer({ cfg: cfgOf({ orderTypes: ['İçeride'] }) });
    srv.routes['GET /pos/drawers/status'] = { open: true };
    const api = renderPos({ ...srv.routes, 'GET /pos/menu/terminal': {
      ...pkg, paymentMethods: pkg.paymentMethods.map(method => ({ ...method, showChangeCalculator: true, fastPayment: true })),
      centerRules: { terminal: {}, areas: [{ areaId, rules: { orderTypeRequired: true } }] },
    } });
    await openTable1(api);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Nakit ile öde' })).toBeEnabled());
    await userEvent.click(screen.getByRole('button', { name: 'Nakit ile öde' }));
    expect(await screen.findByRole('dialog', { name: asks ? 'Sipariş türü' : 'Nakit ile ödeme' })).toBeVisible();
  });

  it('biniş kartı zorunluysa ödeme önce kartı ister; okutulan kart yolcu adı olmadan adisyona yazılır', async () => {
    const srv = opsServer({ cfg: cfgOf({ boardingPass: 'REQUIRED' }) });
    const api = renderPos(srv.routes);
    await openTable1(api);
    await userEvent.keyboard('{F7}');
    const dlg = within(await screen.findByRole('dialog', { name: 'Biniş kartı' }));
    await userEvent.type(dlg.getByRole('textbox'), 'merhaba{Enter}');
    expect(dlg.getByText(/Uçuş okunamadı/)).toBeVisible();
    fireEvent.change(dlg.getByRole('textbox'), { target: { value: 'M1DESMARAIS/LUC       EABC123 YULFRAAC 0834 326J001A0025 100' } });
    await userEvent.click(dlg.getByRole('button', { name: 'Kaydet' }));
    expect(await screen.findByRole('button', { name: 'AC834 · YUL-FRA · 1A' })).toBeVisible();
    const sent = srv.cmds.find(c => c.body.type === 'SET_INFO')!.body;
    expect(sent.boardingPass).toMatchObject({ flight: 'AC834', from: 'YUL', to: 'FRA', seat: '1A' });
    expect(JSON.stringify(sent)).not.toContain('DESMARAIS');
    await userEvent.keyboard('{F7}');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Biniş kartı' })).toBeNull());
    expect(await screen.findByRole('dialog', { name: /Ödeme/ })).toBeVisible();
  });

  const CARD = 'M1DESMARAIS/LUC-MAX   EABC123 YULFRAAC 0834 326J12XA0025 100';
  const lineQty = (srv: ReturnType<typeof opsServer>) => srv.cmds.filter(c => c.body.type !== 'SET_INFO' && c.body.type !== 'SET_STAGE').map(c => c.body);

  it('okutulan biniş kartı uçuşu yazar; karttaki rakam, X ve - adedi değiştirmez, çarpan bırakmaz', async () => {
    const srv = opsServer({ cfg: cfgOf({ boardingPass: 'OPTIONAL' }) });
    const api = renderPos(srv.routes);
    await openTable1(api);
    await openLineTools('Çay');
    await act(async () => scanBarcode(CARD));
    expect(await screen.findByRole('button', { name: /^AC834 · YUL-FRA/ })).toBeVisible();
    expect(lineQty(srv)).toEqual([]);
    await userEvent.click(screen.getByRole('button', { name: /^Çay, ₺/ }));
    await waitFor(() => expect(lineQty(srv)).toHaveLength(1));
    expect(lineQty(srv)[0]).toMatchObject({ type: 'ADD_ITEM' });
    expect(lineQty(srv)[0]).not.toHaveProperty('quantity');
  });

  it('kart penceresi açıkken okutulan kart, odak alanda değilken de alınır', async () => {
    const srv = opsServer({ cfg: cfgOf({ boardingPass: 'REQUIRED' }) });
    const api = renderPos(srv.routes);
    await openTable1(api);
    await userEvent.keyboard('{F7}');
    const dlg = await screen.findByRole('dialog', { name: 'Biniş kartı' });
    within(dlg).getByRole('button', { name: 'Vazgeç' }).focus();
    await act(async () => scanBarcode(CARD));
    expect(await screen.findByRole('button', { name: /^AC834 · YUL-FRA/ })).toBeVisible();
  });

  it.each([['ayar kapalıyken', 'OFF', CARD, /ürün olarak eklenmez/], ['uçuşu boş kartta', 'OPTIONAL', CARD.replace('YULFRAAC 0834', '             '), /Uçuş okunamadı/]] as const)(
    '%s okutulan biniş kartı hiçbir yere gönderilmez', async (_ad, boardingPass, code, text) => {
      const srv = opsServer({ cfg: cfgOf({ boardingPass }) });
      const api = renderPos(srv.routes);
      await openTable1(api);
      await act(async () => scanBarcode(code));
      expect(await screen.findByText(text)).toBeVisible();
      expect(srv.cmds.map(c => c.body.type)).not.toContain('ADD_ITEM');
    });

  it('arama kutusuna okutulan biniş kartı aranmaz; uçuş yazılır, yolcunun adı ekranda kalmaz', async () => {
    const srv = opsServer({ cfg: cfgOf({ boardingPass: 'OPTIONAL' }) });
    const api = renderPos(srv.routes);
    await openTable1(api);
    const box = screen.getByLabelText('Ürün ara');
    fireEvent.change(box, { target: { value: CARD } });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(await screen.findByRole('button', { name: /^AC834 · YUL-FRA/ })).toBeVisible();
    expect(box).toHaveValue('');
    expect(screen.queryByText(/DESMARAIS/)).toBeNull();
  });

  it('bağlantı düğmesi seçildiği indirim ve ödeme ekranında çıkar', async () => {
    const link = { name: 'Kampanya sitesi', url: 'https://kampanya.example/{adisyon}' };
    const srv = opsServer({ cfg: cfgOf({ tillLinks: [{ ...link, screens: ['DISCOUNT'] }, { ...link, name: 'Hesap ayırıcı', screens: ['PAYMENT'] }] }) });
    const api = renderPos(srv.routes);
    await openTable1(api);
    await openLineTools('Çay');
    await userEvent.click(screen.getByRole('button', { name: 'Çay işlemleri' }));
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Çay' })).getByRole('menuitem', { name: 'İndirim' }));
    const dlg = within(await screen.findByRole('dialog', { name: 'Çay: indirim' }));
    expect(dlg.getByRole('link', { name: 'Kampanya sitesi' })).toHaveAttribute('href', 'https://kampanya.example/41');
    expect(dlg.queryByRole('link', { name: 'Hesap ayırıcı' })).toBeNull();
    // Düğmedeyken Enter bağlantıyı açar; indirim ya da ödeme başlatmaz.
    expect(fireEvent.keyDown(dlg.getByRole('link', { name: 'Kampanya sitesi' }), { key: 'Enter' })).toBe(true);
    await userEvent.click(dlg.getByRole('button', { name: /Vazgeç/ }));
    await userEvent.keyboard('{F7}');
    const pay = await screen.findByRole('link', { name: 'Hesap ayırıcı' });
    expect(pay).toHaveAttribute('href', 'https://kampanya.example/41');
    expect(fireEvent.keyDown(pay, { key: 'Enter' })).toBe(true);
    expect(screen.queryByRole('dialog', { name: 'Nakit ile ödeme' })).toBeNull();
  });

  it('açık masalar şeridinden diğer adisyona geçerken güncel fişi yükler', async () => {
    const srv = opsServer({});
    const api = renderPos({ ...srv.routes, 'GET /pos/tickets': () => Object.values(srv.tickets) });
    await openTable1(api);
    const rail = await screen.findByLabelText('Açık masalar');
    const before = api.find('GET', '/pos/tickets/tk-2').length;
    await userEvent.click(within(rail).getByText('2'));
    expect(await screen.findByRole('heading', { name: 'Masa 2 · #40' })).toBeInTheDocument();
    expect(api.find('GET', '/pos/tickets/tk-2').length).toBeGreaterThan(before);
    expect(srv.cmds.some(c => ['PAY', 'SET_SPLIT', 'MOVE_TABLE'].includes(c.body.type))).toBe(false);
  });

  it.each([
    ['bu arada kapanmışsa', (t: Ticket): Route => ({ ...t, status: 'PAID' }), /artık açık değil/],
    ['bulunamazsa', (): Route => reply(404, { message: 'Adisyon bulunamadı.' }), /Adisyon bulunamadı/],
  ])('geçilecek adisyon %s eski adisyonun kilidi geri alınır ve kayıt sürer', async (_ad, cevap, uyari) => {
    const srv = opsServer({});
    let held = true;
    const lock = srv.routes['POST /pos/tickets/tk-1/lock']!;
    const api = renderPos({
      ...srv.routes,
      'GET /pos/tickets': () => Object.values(srv.tickets),
      'GET /pos/tickets/tk-2': cevap(srv.tickets['tk-2']!),
      'POST /pos/tickets/tk-1/lock': (r: FakeRequest) => { held = true; return typeof lock === 'function' ? lock(r) : lock; },
      // Sunucu gibi: kilit bu kasada değilse bırakma başarısız döner.
      'POST /pos/tickets/tk-1/unlock': () => { const released = held; held = false; return { ticket: srv.tickets['tk-1'], released }; },
    });
    await openTable1(api);
    await userEvent.click(within(await screen.findByLabelText('Açık masalar')).getByText('2'));
    expect(await screen.findByText(uyari)).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: 'Masa 1 · #41' })).toBeInTheDocument();
    await waitFor(() => expect(held).toBe(true));
    expect(api.find('POST', '/pos/tickets/tk-1/unlock')).toHaveLength(1);
  });

  it('ödenmiş adedi iptal ve zayi seçimine katmaz', async () => {
    const srv = opsServer({ lines: [line({ quantity: 2, paidQuantity: 1, paidAmount: 1500 })] });
    await openTable1(renderPos(srv.routes));
    await openLineTools('Çay');
    await userEvent.click(screen.getByRole('button', { name: 'Çay kalemini iptal et' }));
    const dlg = await screen.findByRole('dialog', { name: 'Çay: iptal / zayi' });
    expect(within(dlg).getByLabelText('İptal edilecek tutar')).toHaveTextContent('₺15,00');
    expect(within(dlg).queryByText('Tümü (2)')).toBeNull();
  });

  it('kayda geçmiş kalemin iptali yönetici onayı ister; yanlış PIN kalan hakkı söyler; doğru PIN ile aynı komut onayla yeniden gider', async () => {
    const srv = opsServer({ approval: ['VOID_LINE'] });
    const api = renderPos(srv.routes);
    await openTable1(api);

    // Kayda geçmiş kalemde "sil" iptal penceresini açar.
    expect(screen.getByLabelText('Kayda geçti')).toBeInTheDocument();
    await openLineTools('Çay');
    await userEvent.click(screen.getByRole('button', { name: 'Çay kalemini iptal et' }));
    const dlg = await screen.findByRole('dialog', { name: 'Çay: iptal / zayi' });
    expect(within(dlg).getByRole('button', { name: 'İptal' })).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(within(dlg).getByRole('radio', { name: 'Müşteri vazgeçti' }));
    await userEvent.click(within(dlg).getByRole('button', { name: 'Adet azalt' }));
    expect(within(dlg).getByLabelText('İptal edilecek tutar')).toHaveTextContent('₺15,00');
    await userEvent.click(within(dlg).getByRole('button', { name: 'İptal et · ₺15,00' }));

    // Onay penceresi: ne onaylanıyor, kim onaylayabilir.
    const ap = await screen.findByRole('dialog', { name: 'Yönetici onayı' });
    expect(within(ap).getByText('Kalem iptali')).toBeInTheDocument();
    expect(within(ap).getByText('Bu işlem için yetkiniz yok.')).toBeInTheDocument();
    expect(within(ap).getByRole('radio', { name: 'Mehmet Yönetici' })).toHaveAttribute('aria-checked', 'true');
    const manager = userEvent.setup();
    const one = within(ap).getByRole('button', { name: '1' });
    for (let i = 0; i < 4; i++) await manager.click(one);
    await manager.click(within(ap).getByRole('button', { name: 'Onayla' }));
    expect(await within(ap).findByText("Onay PIN'i hatalı. 4 deneme hakkı kaldı.")).toBeInTheDocument();
    expect(within(ap).getByRole('status', { name: "Onay PIN'i: 0 hane girildi" })).toBeInTheDocument();

    for (const k of '2468') await manager.click(within(ap).getByRole('button', { name: k }));
    await manager.click(within(ap).getByRole('button', { name: 'Onayla' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Yönetici onayı' })).not.toBeInTheDocument());
    expect(screen.queryByRole('dialog', { name: 'Çay: iptal / zayi' })).not.toBeInTheDocument();

    const voids = srv.cmds.filter((c) => c.body.type === 'VOID_LINE');
    expect(voids).toHaveLength(3);
    expect(voids[0].body).toMatchObject({ lineId: 'l-cay', quantity: 1, reason: 'Müşteri vazgeçti' });
    expect(voids[0].body.approval).toBeUndefined();
    expect(voids[2].body).toMatchObject({ lineId: 'l-cay', quantity: 1, reason: 'Müşteri vazgeçti', approval: { membershipId: MANAGER.membershipId, pin: '2468' } });
    expect(new Set(voids.map((v) => v.body.clientOpId)).size).toBe(3);
    // İz: iptal edilenler listesi.
    await userEvent.click(await screen.findByRole('button', { name: /İptal\/zayi edilenler \(1\)/ }));
    expect(within(screen.getByRole('list', { name: 'İptal/zayi edilenler' })).getByText(/Müşteri vazgeçti/)).toBeInTheDocument();
  });

  it('sebep zorunlu; "Diğer" ve ayar açıklama ister; sunucunun 422 NOTE_REQUIRED yanıtı açıklama alanını zorunlu yapar', async () => {
    const srv = opsServer({ noteRequiredFor: 'Yere düştü / döküldü' });
    const api = renderPos(srv.routes);
    await openTable1(api);
    await openLineTools('Çay');
    await userEvent.click(screen.getByRole('button', { name: 'Çay kalemini iptal et' }));
    const dlg = await screen.findByRole('dialog', { name: 'Çay: iptal / zayi' });
    await userEvent.click(within(dlg).getByRole('button', { name: /^İptal et/ }));
    expect(within(dlg).getByText('Bir sebep seçin.')).toBeInTheDocument();
    await userEvent.click(within(dlg).getByRole('radio', { name: 'Diğer' }));
    expect(within(dlg).getByLabelText(/Açıklama \(zorunlu\)/)).toBeInTheDocument();
    await userEvent.click(within(dlg).getByRole('button', { name: /^İptal et/ }));
    expect(within(dlg).getByText('Bu işlemde açıklama zorunlu.')).toBeInTheDocument();
    expect(srv.cmds.filter((c) => c.body.type === 'VOID_LINE')).toHaveLength(0);

    // Zayi sekmesi: sunucu açıklama ister.
    await userEvent.click(within(dlg).getByRole('button', { name: 'Zayi' }));
    await userEvent.click(within(dlg).getByRole('radio', { name: 'Yere düştü / döküldü' }));
    expect(within(dlg).getByLabelText(/Açıklama \(isteğe bağlı\)/)).toBeInTheDocument();
    await userEvent.click(within(dlg).getByRole('button', { name: /^Zayi olarak düş/ }));
    expect(await within(dlg).findByRole('alert')).toHaveTextContent('Bu işlemde açıklama zorunlu.');
    expect(within(dlg).getByLabelText(/Açıklama \(zorunlu\)/)).toBeInTheDocument();
    await userEvent.type(within(dlg).getByLabelText(/Açıklama \(zorunlu\)/), 'Garson tepsiyi düşürdü');
    await userEvent.click(within(dlg).getByRole('button', { name: /^Zayi olarak düş/ }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Çay: iptal / zayi' })).not.toBeInTheDocument());
    const last = srv.cmds.filter((c) => c.body.type === 'WASTE_LINE').pop()!;
    expect(last.body).toMatchObject({ lineId: 'l-cay', reason: 'Yere düştü / döküldü', reasonNote: 'Garson tepsiyi düşürdü' });
    expect(last.body.quantity).toBeUndefined();
  });

  it('ayar açıkken (iptalde açıklama zorunlu) açıklama baştan zorunludur', async () => {
    const srv = opsServer({ cfg: cfgOf({ noteOnVoid: true }) });
    const api = renderPos(srv.routes);
    await openTable1(api);
    await openLineTools('Çay');
    await userEvent.click(screen.getByRole('button', { name: 'Çay kalemini iptal et' }));
    const dlg = await screen.findByRole('dialog', { name: 'Çay: iptal / zayi' });
    await userEvent.click(within(dlg).getByRole('radio', { name: 'Müşteri vazgeçti' }));
    expect(within(dlg).getByLabelText(/Açıklama \(zorunlu\)/)).toBeInTheDocument();
  });

  it('etiket yanıtı beklenirken menüyü kapatıp açmak ikinci baskı başlatmaz', async () => {
    const srv = opsServer();
    let finish!: () => void;
    const wait = new Promise<void>(resolve => { finish = resolve; });
    const api = renderPos({ ...srv.routes,
      'GET /pos/print/status': { labelPrinterId: 'p' },
      'POST /pos/print/labels': async () => {
        await wait;
        return { jobs: [{ id: 'a', status: 'PENDING', duplicate: false }] };
      },
    });
    await openTable1(api);
    const show = async () => {
      await openLineTools('Çay');
      await userEvent.click(screen.getByRole('button', { name: 'Çay işlemleri' }));
    };
    await show();
    await userEvent.click(await screen.findByRole('button', { name: 'Etiket bas' }));
    await waitFor(() => expect(api.find('POST', '/pos/print/labels')).toHaveLength(1));
    await userEvent.click(within(screen.getByRole('dialog', { name: 'Çay' })).getByRole('button', { name: /Kapat/ }));
    await show();
    const next = await screen.findByRole('button', { name: /Etiket bas|Gönderiliyor/ });
    expect(next).toBeDisabled();
    fireEvent.click(next);
    await act(async () => finish());
    await screen.findByText('İş kuyruğa alındı.');
    expect(api.find('POST', '/pos/print/labels')).toHaveLength(1);
  });

  it('kalemden etiket basmak adisyonu değiştirmez ve fiyatı sunucuya bırakır', async () => {
    const srv = opsServer({ ops: baseOps() });
    const api = renderPos({ ...srv.routes,
      'GET /pos/print/status': { labelPrinterId: 'p' },
      'POST /pos/print/labels': { jobs: [{ id: 'a', status: 'PENDING', duplicate: false }] },
    });
    await openTable1(api);
    await openLineTools('Çay');
    await userEvent.click(screen.getByRole('button', { name: 'Çay işlemleri' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Etiket bas' }));
    await screen.findByText('İş kuyruğa alındı.');
    expect(api.find('POST', '/pos/print/labels').map(r => r.body)).toEqual([
      { menuItemId: ITEM_CAY, copies: 1, clientRequestId: expect.any(String) },
    ]);
    expect(srv.cmds).toHaveLength(0);
  });

  it('indirim penceresi: izinli oranlardan seçilir, önizleme indirim tutarını ve yeni tutarı gösterir; tutar sekmesi tuş takımıyla', async () => {
    const srv = opsServer({ ops: baseOps({ policy: { ...baseOps().policy, allowedDiscountRates: [10, 20] } }) });
    const api = renderPos(srv.routes);
    await openTable1(api);
    await openLineTools('Çay');
    await userEvent.click(screen.getByRole('button', { name: 'Çay işlemleri' }));
    const menu = await screen.findByRole('dialog', { name: 'Çay' });
    await userEvent.click(within(menu).getByRole('menuitem', { name: 'İndirim' }));
    const dlg = await screen.findByRole('dialog', { name: 'Çay: indirim' });
    expect(within(dlg).getByRole('tab', { name: 'Tanımlı' })).toBeInTheDocument();
    // Serbest yüzde yok: yalnız izinli oranlar.
    expect(within(dlg).queryByRole('group', { name: 'Yüzde tuş takımı' })).not.toBeInTheDocument();
    expect(within(dlg).getAllByRole('radio').slice(0, 2).map((r) => r.textContent)).toEqual(['%10', '%20']);
    await userEvent.click(within(dlg).getByRole('radio', { name: '%20' }));
    expect(within(dlg).getByLabelText('İndirim tutarı')).toHaveTextContent('−₺6,00');
    expect(within(dlg).getByLabelText('Yeni tutar')).toHaveTextContent('₺24,00');

    // Tutar sekmesi: tuş takımı.
    await userEvent.click(within(dlg).getByRole('tab', { name: 'Tutar' }));
    const pad = within(dlg).getByRole('group', { name: 'Tutar tuş takımı' });
    await userEvent.click(within(pad).getByRole('button', { name: '5' }));
    expect(within(dlg).getByLabelText('İndirim tutarı')).toHaveTextContent('−₺5,00');
    expect(within(dlg).getByLabelText('Yeni tutar')).toHaveTextContent('₺25,00');

    await userEvent.click(within(dlg).getByRole('tab', { name: 'Yüzde' }));
    await userEvent.click(within(dlg).getByRole('radio', { name: '%10' }));
    await userEvent.click(within(dlg).getByRole('button', { name: /^İndirim uygula/ }));
    expect(within(dlg).getByText('Bir sebep seçin.')).toBeInTheDocument();
    await userEvent.click(within(dlg).getByRole('radio', { name: 'Sadık müşteri' }));
    await userEvent.click(within(dlg).getByRole('button', { name: 'İndirim uygula · −₺3,00' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Çay: indirim' })).not.toBeInTheDocument());
    expect(srv.cmds.find((c) => c.body.type === 'DISCOUNT')!.body).toMatchObject({ lineId: 'l-cay', discountType: 'PERCENT', discountValue: 1000, reason: 'Sadık müşteri' });
    expect(await screen.findByLabelText('İndirim -%10')).toBeInTheDocument();
    expect(screen.getByLabelText('Toplam')).toHaveTextContent('₺27,00');
  });

  it('ikram: kalemde "İkram" rozeti ve çizili tutar; toplam dökümü ara toplam, ikram, servis ücreti', async () => {
    const srv = opsServer({ lines: [line({ quantity: 2 }), line({ id: 'l-tost', menuItemId: ITEM_TOST, name: 'Tost', unitPrice: 6000 })] });
    const api = renderPos(srv.routes);
    await openTable1(api);
    await openLineTools('Tost');
    await userEvent.click(screen.getByRole('button', { name: 'Tost işlemleri' }));
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Tost' })).getByRole('menuitem', { name: /^İkram/ }));
    const dlg = await screen.findByRole('dialog', { name: 'Tost: ikram' });
    expect(within(dlg).getByLabelText('İkram tutarı')).toHaveTextContent('₺60,00');
    await userEvent.click(within(dlg).getByRole('radio', { name: 'Sadık müşteri' }));
    await userEvent.click(within(dlg).getByRole('button', { name: 'İkram et · ₺60,00' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Tost: ikram' })).not.toBeInTheDocument());
    expect(srv.cmds.find((c) => c.body.type === 'TREAT')!.body).toMatchObject({ lineId: 'l-tost', reason: 'Sadık müşteri' });

    const row = (await screen.findByText('İkram', { selector: 'li span' })).closest('li')!;
    expect(within(row).getByLabelText('Liste tutarı ₺60,00')).toBeInTheDocument();
    expect(within(row).getByText('0,00')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Toplam dökümü' }));
    const totals = screen.getByRole('definition', { name: 'İkram' });
    expect(totals).toHaveTextContent('−₺60,00');
    expect(screen.getByRole('definition', { name: 'Ara toplam' })).toHaveTextContent('₺90,00');
    expect(screen.getByLabelText('Toplam')).toHaveTextContent('₺30,00');

    // Adisyon menüsü: servis ücreti uygula → dökümde görünür.
    await openBasketTools();
    await userEvent.click(screen.getByRole('button', { name: 'Adisyon işlemleri' }));
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Adisyon işlemleri' })).getByRole('menuitem', { name: /^Servis ücreti uygula/ }));
    expect(await screen.findByRole('definition', { name: 'Servis ücreti' })).toHaveTextContent('+₺3,00');
    expect(screen.getByLabelText('Toplam')).toHaveTextContent('₺33,00');
  });

  it('kayda geçmiş kalemde eksi iptal/zayi penceresini 1 adetle açar; gönderilmemiş kalemde adet doğrudan azalır', async () => {
    const srv = opsServer({ lines: [line({ quantity: 3 }), line({ id: 'l-tost', menuItemId: ITEM_TOST, name: 'Tost', unitPrice: 6000, quantity: 2, sent: false, createdAt: new Date().toISOString() })] });
    const api = renderPos(srv.routes);
    await openTable1(api);
    await openLineTools('Çay');
    await userEvent.click(screen.getByRole('button', { name: 'Çay adedini azalt' }));
    const dlg = await screen.findByRole('dialog', { name: 'Çay: iptal / zayi' });
    expect(within(dlg).getByLabelText('Adet: 1')).toBeInTheDocument();
    expect(within(dlg).getByLabelText('İptal edilecek tutar')).toHaveTextContent('₺15,00');
    await userEvent.click(within(dlg).getByRole('button', { name: /^Vazgeç/ }));
    expect(srv.cmds).toHaveLength(0);

    await openLineTools('Tost');
    await userEvent.click(screen.getByRole('button', { name: 'Tost adedini azalt' }));
    await waitFor(() => expect(srv.cmds).toHaveLength(1));
    expect(srv.cmds[0].body).toMatchObject({ type: 'SET_QUANTITY', lineId: 'l-tost', quantity: 1 });
    expect(screen.queryByRole('dialog', { name: /iptal \/ zayi/ })).not.toBeInTheDocument();
  });

  it('masa birleştirme izni varken bölümler arası izin yoksa yönetici onayı olmadan birleşmez', async () => {
    const ops = baseOps();
    ops.can.mergeTable = true;
    ops.can.mergeAreas = false;
    const srv = opsServer({ ops, garden: true });
    const api = renderPos(srv.routes);
    await openTable1(api);
    await openBasketTools();
    await userEvent.click(screen.getByRole('button', { name: 'Adisyon işlemleri' }));
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Adisyon işlemleri' })).getByRole('menuitem', { name: /^Masa birleştir/ }));
    const pick = await screen.findByRole('dialog', { name: 'Hangi adisyonla birleştirilsin?' });
    expect(within(pick).getByRole('button', { name: /^Masa 3, Boş/ })).toBeDisabled();
    await userEvent.click(await within(pick).findByRole('button', { name: /^Masa 2, Açık, ₺60,00/ }));
    const confirm = await screen.findByRole('dialog', { name: 'Birleştirme' });
    expect(within(confirm).getByTestId('merge-summary')).toHaveTextContent('Birleşince Bahçe · Masa 2: ₺90,00, 5 kişi. Bu adisyon kapanır; 30 dakika içinde geri alınabilir.');
    await userEvent.click(within(confirm).getByRole('button', { name: 'Birleştir' }));

    const approval = await screen.findByRole('dialog', { name: 'Yönetici onayı' });
    expect(within(approval).getByText('Birleştirme')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Masa 2 · #40' })).not.toBeInTheDocument();
    const requests = () => srv.cmds.filter(c => c.body.type === 'MERGE');
    expect(requests()).toHaveLength(1);
    expect(requests()[0].body.approval).toBeUndefined();
    for (const key of '2468') await userEvent.click(within(approval).getByRole('button', { name: key }));
    await userEvent.click(within(approval).getByRole('button', { name: 'Onayla' }));
    expect(await screen.findByRole('heading', { name: 'Masa 2 · #40' })).toBeInTheDocument();
    expect(requests()).toHaveLength(2);
    // İlk istek kesin olarak reddedildi. Yönetici onayı yeni istekle, aynı hedefe gider.
    expect(requests()[0]).toMatchObject({ path: 'tk-1', body: { targetTicketId: 'tk-2' } });
    expect(requests()[1].body.clientOpId).not.toBe(requests()[0].body.clientOpId);
    expect(requests()[1]).toMatchObject({ path: 'tk-1', body: { targetTicketId: 'tk-2',
      approval: { membershipId: MANAGER.membershipId, requestedAt: REQUESTED_AT } } });
  });

  it('birleştirme: hedef masa seçilir, özet onaylanır, birleşen adisyona geçilir; "Geri al" UNDO_MERGE gönderir ve eski adisyon döner', async () => {
    const srv = opsServer();
    const api = renderPos(srv.routes);
    await openTable1(api);
    await openBasketTools();
    await userEvent.click(screen.getByRole('button', { name: 'Adisyon işlemleri' }));
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Adisyon işlemleri' })).getByRole('menuitem', { name: /^Masa birleştir/ }));
    const pick = await screen.findByRole('dialog', { name: 'Hangi adisyonla birleştirilsin?' });
    expect(within(pick).getByRole('button', { name: /^Masa 3, Boş/ })).toBeDisabled();
    await userEvent.click(await within(pick).findByRole('button', { name: /^Masa 2, Açık, ₺60,00/ }));
    const confirm = await screen.findByRole('dialog', { name: 'Birleştirme' });
    expect(within(confirm).getByTestId('merge-summary')).toHaveTextContent('Birleşince Salon · Masa 2: ₺90,00, 5 kişi. Bu adisyon kapanır; 30 dakika içinde geri alınabilir.');
    await userEvent.click(within(confirm).getByRole('button', { name: 'Birleştir' }));

    expect(await screen.findByRole('heading', { name: 'Masa 2 · #40' })).toBeInTheDocument();
    expect(srv.cmds.find((c) => c.body.type === 'MERGE')).toMatchObject({ path: 'tk-1', body: { targetTicketId: 'tk-2' } });
    expect(await screen.findByText('Masa 1 (#41) → Masa 2 (#40) birleştirildi.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Geri al' }));
    await waitFor(() => expect(srv.cmds.some((c) => c.body.type === 'UNDO_MERGE')).toBe(true));
    expect(srv.cmds.find((c) => c.body.type === 'UNDO_MERGE')).toMatchObject({ path: 'tk-2', body: { targetTicketId: 'tk-1' } });
    expect(await screen.findByRole('heading', { name: 'Masa 1 · #41' })).toBeInTheDocument();
    expect(await screen.findByText(/Birleştirme geri alındı/)).toBeInTheDocument();
  });

  it('açık fiyatlı ürün eklenmeden önce fiyat sorar (katalog fiyatı önerilir) ve ADD_ITEM fiyatla gider', async () => {
    const srv = opsServer();
    const api = renderPos(srv.routes);
    await openTable1(api);
    await userEvent.click(screen.getByRole('button', { name: /^Günün çorbası, ₺45,00/ }));
    const dlg = await screen.findByRole('dialog', { name: 'Günün çorbası: fiyat' });
    const input = within(dlg).getByLabelText('Birim fiyat');
    expect(input).toHaveValue('45,00');
    await userEvent.clear(input);
    await userEvent.type(input, '52,50');
    await userEvent.click(within(dlg).getByRole('button', { name: 'Adisyona ekle' }));
    await waitFor(() => expect(srv.cmds.some((c) => c.body.type === 'ADD_ITEM')).toBe(true));
    expect(srv.cmds.find((c) => c.body.type === 'ADD_ITEM')!.body).toMatchObject({ menuItemId: ITEM_CORBA, unitPrice: 5250 });
    expect(await screen.findByText('Liste ₺45,00')).toBeInTheDocument();
  });

  it('açık fiyatlı üründe sık yazılan fiyat tek dokunuşla eklenir', async () => {
    const srv = opsServer();
    const api = renderPos(srv.routes);
    await openTable1(api);
    await userEvent.click(screen.getByRole('button', { name: /^Günün çorbası, ₺45,00/ }));
    const dlg = await screen.findByRole('dialog', { name: 'Günün çorbası: fiyat' });
    const group = within(dlg).getByRole('group', { name: 'Sık yazılan fiyatlar' });
    expect(within(group).getAllByRole('button').map((b) => b.textContent)).toEqual(['₺40,00', '₺55,00']);
    // Ürüne çift dokunuşun ikincisi yeni açılan pencereye düşer: hiçbir şey eklemez.
    fireEvent.click(within(group).getByRole('button', { name: '₺55,00' }));
    await act(() => new Promise((r) => setTimeout(r, 450)));
    expect(srv.cmds.some((c) => c.body.type === 'ADD_ITEM')).toBe(false);
    const behind = screen.getByRole('button', { name: /^Günün çorbası, ₺45,00/, hidden: true });
    const hit = vi.fn();
    behind.addEventListener('click', hit);
    fireEvent.click(within(group).getByRole('button', { name: '₺55,00' }), { clientX: 300, clientY: 400 });
    // Çift dokunuşun ikincisi pencerenin arkasındaki ürüne geçmez.
    fireEvent.click(behind, { clientX: 304, clientY: 398 });
    expect(hit).not.toHaveBeenCalled();
    await waitFor(() => expect(srv.cmds.find((c) => c.body.type === 'ADD_ITEM')?.body).toMatchObject({ menuItemId: ITEM_CORBA, unitPrice: 5500 }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Günün çorbası: fiyat' })).toBeNull());
  });

  it('açık adisyon kesintide e-Arşiv satışına dönüşmez, bağlantı gelince fiş durumunu yeniden okur', async () => {
    const srv = opsServer();
    const path = '/pos/terminal/fiscal/tk-1';
    const api = renderPos({ ...srv.routes, ['GET ' + path]: { documents: [], offices: [] } });
    await openTable1(api);
    await openBasketTools();
    await userEvent.click(screen.getByText('ÖKC ve belge'));
    expect(await screen.findByText('e-Adisyon')).toBeInTheDocument();
    const original = Object.getOwnPropertyDescriptor(navigator, 'onLine');
    try {
      Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });
      await act(async () => { window.dispatchEvent(new Event('offline')); });
      expect(screen.queryByText('e-Arşiv')).not.toBeInTheDocument();
      expect(screen.queryByText('e-Fatura')).not.toBeInTheDocument();
      expect(screen.getByText('İnternet gerekli')).toBeInTheDocument();
    } finally {
      if (original) Object.defineProperty(navigator, 'onLine', original);
      else Reflect.deleteProperty(navigator, 'onLine');
      await act(async () => { window.dispatchEvent(new Event('online')); });
    }
    await waitFor(() => expect(api.find('GET', path)).toHaveLength(2));
    expect(await screen.findByText('e-Adisyon')).toBeInTheDocument();
    expect(api.find('POST', '/pos/terminal/fiscal/document/tk-1')).toHaveLength(0);
  });

  it('bağlantı yokken işlemler kapalıdır ve nedeni yazılır', async () => {
    const srv = opsServer();
    const api = renderPos(srv.routes);
    await openTable1(api);
    Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false });
    window.dispatchEvent(new Event('offline'));
    try {
      await openLineTools('Çay');
      await userEvent.click(screen.getByRole('button', { name: 'Çay işlemleri' }));
      const menu = await screen.findByRole('dialog', { name: 'Çay' });
      expect(within(menu).getByText(/^İnternet gerekli: bu işlem sunucu kararı ister/)).toBeInTheDocument();
      expect(within(menu).getByRole('menuitem', { name: /^İkram/ })).toBeDisabled();
    } finally {
      Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => true });
      window.dispatchEvent(new Event('online'));
    }
  });

  it.each([
    { terminal: [], areas: [{ areaId: 'a1', categoryIds: ['c1'] }], blocked: true },
    { terminal: ['c1'], areas: [{ areaId: 'a1', categoryIds: [] }], blocked: false },
    { terminal: ['c1'], areas: [{ areaId: 'a2', categoryIds: [] }], blocked: true },
  ])('merkez menüsü terminal $terminal, bölümler $areas için satış durumunu belirler', async ({ terminal, areas, blocked }) => {
    const srv = opsServer();
    const api = renderPos({ ...srv.routes, 'GET /pos/menu/terminal': {
      ...pkg, centerMenus: { terminal, areas },
      items: pkg.items.map(i => i.id === ITEM_CAY ? { ...i, barcode: '123456' } : i),
    } });
    await openTable1(api);
    const item = await screen.findByRole('button', { name: /^Çay, ₺/ });
    if (!blocked) {
      expect(item).toBeEnabled();
      return;
    }
    expect(item).toBeDisabled();
    expect(item).toHaveAccessibleName(/Bu bölümde satılmıyor/);
    expect(item).not.toHaveAccessibleName(/tükendi/i);
    const search = screen.getByRole('textbox', { name: 'Ürün ara' });
    for (const query of ['Çay', '123456']) {
      fireEvent.change(search, { target: { value: query } });
      fireEvent.keyDown(search, { key: 'Enter' });
      expect(await screen.findByText('Çay · Bu bölümde satılmıyor')).toBeInTheDocument();
    }
    expect(srv.cmds).toHaveLength(0);
    await openLineTools('Çay');
    expect(screen.getByRole('button', { name: 'Çay işlemleri' })).toBeEnabled();
  });

  it('masa taşıma: boş masaya taşınır ve "Geri al" eski masaya taşır; dolu masaya taşımada birleştirme önerilir', async () => {
    const srv = opsServer();
    const api = renderPos(srv.routes);
    await openTable1(api);
    await userEvent.keyboard('{F6}');
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Adisyon işlemleri' })).getByRole('menuitem', { name: /^Masa taşı/ }));
    let pick = await screen.findByRole('dialog', { name: 'Hangi masaya taşınsın?' });
    await userEvent.click(await within(pick).findByRole('button', { name: 'Sadece boşlar' }));
    expect(within(pick).queryByRole('button', { name: /^Masa 2, Açık/ })).not.toBeInTheDocument();
    await userEvent.click(await within(pick).findByRole('button', { name: /^Masa 3, Boş/ }));
    let confirm = await screen.findByRole('dialog', { name: 'Masa taşıma' });
    await userEvent.click(within(confirm).getByRole('button', { name: 'Taşı' }));
    expect(await screen.findByRole('heading', { name: 'Masa 3 · #41' })).toBeInTheDocument();
    expect(srv.cmds.find((c) => c.body.type === 'MOVE_TABLE')!.body).toMatchObject({ tableId: 'tb-3' });
    await userEvent.click(await screen.findByRole('button', { name: 'Geri al' }));
    await waitFor(() => expect(srv.cmds.filter((c) => c.body.type === 'MOVE_TABLE')).toHaveLength(2));
    expect(srv.cmds.filter((c) => c.body.type === 'MOVE_TABLE')[1].body).toMatchObject({ tableId: 'tb-1' });
    expect(await screen.findByRole('heading', { name: 'Masa 1 · #41' })).toBeInTheDocument();

    // Dolu masa: sunucu 409 TABLE_OCCUPIED → "#40 ile birleştir".
    await openBasketTools();
    await userEvent.click(screen.getByRole('button', { name: 'Adisyon işlemleri' }));
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Adisyon işlemleri' })).getByRole('menuitem', { name: /^Masa taşı/ }));
    pick = await screen.findByRole('dialog', { name: 'Hangi masaya taşınsın?' });
    await userEvent.click(await within(pick).findByRole('button', { name: /^Masa 2, Açık/ }));
    confirm = await screen.findByRole('dialog', { name: 'Masa taşıma' });
    await userEvent.click(within(confirm).getByRole('button', { name: 'Taşı' }));
    expect(await within(confirm).findByRole('alert')).toHaveTextContent('Masa 2 masasında açık adisyon var');
    await userEvent.click(within(confirm).getByRole('button', { name: /#40 ile birleştir/ }));
    const merge = await screen.findByRole('dialog', { name: 'Birleştirme' });
    await userEvent.click(within(merge).getByRole('button', { name: 'Birleştir' }));
    expect(await screen.findByRole('heading', { name: 'Masa 2 · #40' })).toBeInTheDocument();
    expect(srv.cmds.find((c) => c.body.type === 'MERGE')!.body).toMatchObject({ targetTicketId: 'tk-2' });
  });

  it('başlıktaki not simgesi hazır notları açar, Enter ile kaydedilince düzenlemeye geçer', async () => {
    const srv = opsServer();
    const api = renderPos({ ...srv.routes, 'GET /pos/menu/terminal': { ...pkg, notePresets: [{ id: 'n1', text: 'Acele' }] } });
    await openTable1(api);
    await openBasketTools();
    await userEvent.click(await screen.findByRole('button', { name: 'Adisyon notu ekle' }));
    const dlg = await screen.findByRole('dialog', { name: 'Adisyon #41: not' });
    await userEvent.click(within(dlg).getByRole('button', { name: 'Acele' }));
    await waitFor(() => expect(within(dlg).getByLabelText('Adisyon notu')).toHaveFocus());
    await userEvent.keyboard('{Enter}');
    expect(await screen.findByRole('note', { name: 'Adisyon notu' })).toHaveTextContent('Acele');
    expect(await screen.findByRole('button', { name: 'Adisyon notunu düzenle' })).toBeEnabled();
  });

  it('adisyon notu: adisyon menüsünden yazılır, panelde görünür, boş bırakılınca kaldırılır', async () => {
    const srv = opsServer();
    const api = renderPos(srv.routes);
    await openTable1(api);
    await userEvent.keyboard('{F6}');
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Adisyon işlemleri' })).getByRole('menuitem', { name: /^Adisyon notu/ }));
    let dlg = await screen.findByRole('dialog', { name: 'Adisyon #41: not' });
    await userEvent.type(within(dlg).getByLabelText('Adisyon notu'), 'Doğum günü');
    await userEvent.click(within(dlg).getByRole('button', { name: 'Kaydet' }));
    expect(await screen.findByRole('note', { name: 'Adisyon notu' })).toHaveTextContent('Doğum günü');
    expect(srv.cmds.find((c) => c.body.type === 'SET_TICKET_NOTE')!.body).toMatchObject({ ticketNote: 'Doğum günü' });
    await userEvent.keyboard('{F6}');
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Adisyon işlemleri' })).getByRole('menuitem', { name: /^Adisyon notu/ }));
    dlg = await screen.findByRole('dialog', { name: 'Adisyon #41: not' });
    await userEvent.clear(within(dlg).getByLabelText('Adisyon notu'));
    await userEvent.click(within(dlg).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(screen.queryByRole('note', { name: 'Adisyon notu' })).not.toBeInTheDocument());
    expect(srv.cmds.filter((c) => c.body.type === 'SET_TICKET_NOTE')[1].body).toMatchObject({ ticketNote: null });
  });

  it('kayda geçmiş kalemi olan adisyonda "Temizle" sebepli adisyon iptaline gider; iptal sonrası masa planına dönülür', async () => {
    const srv = opsServer();
    const api = renderPos(srv.routes);
    await openTable1(api);
    await openBasketTools();
    await userEvent.click(screen.getByRole('button', { name: 'Temizle' }));
    const dlg = await screen.findByRole('dialog', { name: 'Adisyon #41: iptal' });
    expect(within(dlg).getByLabelText('İptal edilecek tutar')).toHaveTextContent('₺30,00');
    await userEvent.click(within(dlg).getByRole('radio', { name: 'Müşteri ayrıldı' }));
    await userEvent.click(within(dlg).getByRole('button', { name: 'Adisyonu iptal et' }));
    await waitFor(() => expect(srv.cmds.some((c) => c.body.type === 'CANCEL_TICKET')).toBe(true));
    expect(srv.cmds.find((c) => c.body.type === 'CANCEL_TICKET')!.body).toMatchObject({ reason: 'Müşteri ayrıldı' });
    expect(srv.cmds.some((c) => c.body.type === 'REMOVE_LINE' || c.body.type === 'DISCARD')).toBe(false);
    expect(await screen.findByRole('tab', { name: /Salon/ })).toBeInTheDocument();
  });

  it('promosyon: kalemde promosyon rozeti, toplamda "Promosyon" satırı, "Neden bu indirim?" açıklamaları; elle indirim penceresi promosyonun yerine geçeceğini söyler', async () => {
    const srv = opsServer({ lines: [line({ quantity: 2, promo: { name: 'Happy hour', amount: 600 } })] });
    srv.tickets['tk-1'] = {
      ...srv.tickets['tk-1'],
      promotions: [
        { promotionId: 'p1', name: 'Happy hour', applied: true, amount: 600, text: '1 kalemde %20' },
        { promotionId: 'p2', name: 'Öğle menüsü', applied: false, amount: 0, text: 'Saat dışında (11:30–14:00)' },
      ],
    };
    const api = renderPos(srv.routes);
    await openTable1(api);
    expect(screen.getByLabelText('Promosyon Happy hour, −₺6,00')).toBeInTheDocument();
    expect(screen.getByLabelText('Liste tutarı ₺30,00')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Toplam dökümü' }));
    expect(screen.getByRole('definition', { name: 'Promosyon' })).toHaveTextContent('−₺6,00');
    expect(screen.getByLabelText('Toplam')).toHaveTextContent('₺24,00');
    // Elle indirim düğmesi yok: promosyon kaldırılamaz; neden açıklaması katlanır.
    await userEvent.click(screen.getByRole('button', { name: /Neden bu indirim\?/ }));
    const notes = screen.getByRole('list', { name: 'Promosyon açıklamaları' });
    expect(within(notes).getByText(/1 kalemde %20/)).toBeInTheDocument();
    expect(within(notes).getByText(/Saat dışında/)).toBeInTheDocument();
    expect(within(notes).getByText(/uygulanmadı/)).toBeInTheDocument();

    await openLineTools('Çay');
    await userEvent.click(screen.getByRole('button', { name: 'Çay işlemleri' }));
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Çay' })).getByRole('menuitem', { name: 'İndirim' }));
    const dlg = await screen.findByRole('dialog', { name: 'Çay: indirim' });
    expect(within(dlg).getByText(/Elle indirim promosyonun yerine geçer/)).toBeInTheDocument();
  });
});


// ---- POS-4b ----

// jsdom'da PointerEvent yok: MouseEvent üstüne pointerType/pointerId.
if (typeof window.PointerEvent === 'undefined') {
  class PE extends MouseEvent {
    pointerType: string;
    pointerId: number;
    constructor(type: string, init: PointerEventInit = {}) {
      super(type, init);
      this.pointerType = init.pointerType ?? 'mouse';
      this.pointerId = init.pointerId ?? 1;
    }
  }
  (window as unknown as { PointerEvent: typeof PE }).PointerEvent = PE;
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('satış ekranı ekleri (POS-4b)', () => {
  it('onay: onaylı yeniden gönderim 403 gövdesindeki requestedAt\'i approval.requestedAt olarak taşır', async () => {
    const srv = opsServer({ approval: ['VOID_LINE'] });
    const api = renderPos(srv.routes);
    await openTable1(api);
    await openLineTools('Çay');
    await userEvent.click(screen.getByRole('button', { name: 'Çay kalemini iptal et' }));
    const dlg = await screen.findByRole('dialog', { name: 'Çay: iptal / zayi' });
    await userEvent.click(within(dlg).getByRole('radio', { name: 'Müşteri vazgeçti' }));
    await userEvent.click(within(dlg).getByRole('button', { name: /^İptal et/ }));
    const ap = await screen.findByRole('dialog', { name: 'Yönetici onayı' });
    // Sebep çipleri yok: ayrıntı maddesi yeterli.
    expect(within(ap).queryByText('Yetki')).not.toBeInTheDocument();
    for (const k of '2468') await userEvent.click(within(ap).getByRole('button', { name: k }));
    await userEvent.click(within(ap).getByRole('button', { name: 'Onayla' }));
    await waitFor(() => expect(srv.cmds.filter((c) => c.body.type === 'VOID_LINE')).toHaveLength(2));
    expect(srv.cmds.filter((c) => c.body.type === 'VOID_LINE')[1].body.approval).toEqual({ membershipId: MANAGER.membershipId, pin: '2468', requestedAt: REQUESTED_AT });
  });

  it('onay: onaylayabilecek kimse yoksa (POS_NO_APPROVER) PIN penceresi açılmaz, anlaşılır mesaj görünür', async () => {
    const srv = opsServer({ approval: ['VOID_LINE'], noApprover: true });
    const api = renderPos(srv.routes);
    await openTable1(api);
    await openLineTools('Çay');
    await userEvent.click(screen.getByRole('button', { name: 'Çay kalemini iptal et' }));
    const dlg = await screen.findByRole('dialog', { name: 'Çay: iptal / zayi' });
    await userEvent.click(within(dlg).getByRole('radio', { name: 'Müşteri vazgeçti' }));
    await userEvent.click(within(dlg).getByRole('button', { name: /^İptal et/ }));
    expect(await within(dlg).findByRole('alert')).toHaveTextContent('onay verebilecek kimse yok');
    expect(screen.queryByRole('dialog', { name: 'Yönetici onayı' })).not.toBeInTheDocument();
    expect(srv.cmds.filter((c) => c.body.type === 'VOID_LINE')).toHaveLength(1);
  });

  it('yetkisiz kişiye açık kuralda onay seçeneği gösterilir, kural kapalıysa işlem gizlenir', async () => {
    const ops = baseOps({ can: { ...baseOps().can, discount: false, treat: false, void: false }, rules: [{ action: 'DISCOUNT', threshold: 0 }] });
    const srv = opsServer({ ops, lines: [line({ discount: { type: 'AMOUNT', value: 500, amount: 500, name: null, reason: 'Deneme', byName: null } })] });
    const api = renderPos(srv.routes);
    await openTable1(api);
    await openLineTools('Çay');
    await userEvent.click(screen.getByRole('button', { name: 'Çay işlemleri' }));
    const menu = within(await screen.findByRole('menu', { name: 'Çay işlemleri' }));
    expect(menu.queryByRole('menuitem', { name: /^İkram/ })).toBeNull();
    expect(menu.getByRole('menuitem', { name: /^İndirimi kaldır/ })).toHaveTextContent('Onay iste');
    await userEvent.keyboard('{Escape}');
    await userEvent.keyboard('{F6}');
    const ticketMenu = within(await screen.findByRole('menu', { name: 'Adisyon işlemleri' }));
    expect(ticketMenu.queryByRole('menuitem', { name: /^Adisyonu iptal et/ })).toBeNull();
    expect(ticketMenu.getByRole('menuitem', { name: /^Adisyon indirimi/ })).toHaveTextContent('Onay iste');
  });

  it('adisyona bağlı müşterinin kampanya hakkını gösterir ve başka kasada kullanılan hakkı yeniler', async () => {
    const srv = opsServer();
    srv.tickets['tk-1'].customerLabel = 'Deniz';
    let remaining = 2;
    srv.routes['GET /pos/terminal/promotions'] = (req: FakeRequest) => {
      expect(req.query.get('ticketId')).toBe('tk-1');
      return { promotions: [], customerRights: [{ id: 'p', name: 'Kahve hakkı', personal: true, applyMode: 'AUTO',
        endsAt: null, limit: 3, limitDays: 7, used: 3 - remaining, left: remaining }] };
    };
    const api = renderPos(srv.routes);
    await openTable1(api);
    await userEvent.keyboard('{F6}');
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Adisyon işlemleri' })).getByRole('menuitem', { name: /^Kampanya \/ kupon/ }));
    const dlg = within(await screen.findByRole('dialog', { name: 'Kampanya / kupon' }));
    expect(await dlg.findByText('Kalan hak: 2')).toBeVisible();
    remaining = 1;
    await userEvent.click(dlg.getByRole('button', { name: 'Yenile' }));
    expect(await dlg.findByText('Kalan hak: 1')).toBeVisible();
    expect(dlg.queryByText('Kalan hak: 2')).toBeNull();
    expect(srv.cmds.filter(c => c.body.type === 'APPLY_PROMOTION')).toEqual([]);
  });

  it('seçildikten sonra kapatılan elle kampanya adisyondan kaldırılabilir', async () => {
    const srv = opsServer({ promos: [] });
    srv.tickets['tk-1'] = {
      ...srv.tickets['tk-1'],
      selectedPromotionIds: ['old'],
      promotions: [{ promotionId: 'old', name: 'Eski', selected: true, mode: 'MANUAL', applied: false, amount: 0, text: 'Kampanya kapalı.' }],
    };
    const api = renderPos(srv.routes);
    await openTable1(api);
    await userEvent.keyboard('{F6}');
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Adisyon işlemleri' })).getByRole('menuitem', { name: /^Kampanya \/ kupon/ }));
    const dlg = await screen.findByRole('dialog', { name: 'Kampanya / kupon' });
    await userEvent.click(await within(dlg).findByRole('button', { name: 'Eski: Kaldır' }));
    await waitFor(() => expect(srv.cmds.find((c) => c.body.type === 'REMOVE_PROMOTION')?.body).toMatchObject({ promotionId: 'old' }));
    expect(await within(dlg).findByText(/Bu şubede elle seçilen kampanya yok/)).toBeInTheDocument();
  });

  it('kampanya / kupon: uygun kampanya seçilir, uygun olmayanda neden yazar; seçili rozet ve kaldırma; kupon hatası Türkçe, doğru kupon uygulanır', async () => {
    const srv = opsServer({
      promos: [promo({}), promo({ id: 'pr-2', name: 'Doğum günü', eligible: false, amount: 0, reason: 'Adisyonda müşteri yok.' })],
      coupons: { INDIR25: 'Yaz kuponu' },
    });
    const api = renderPos(srv.routes);
    await openTable1(api);
    await userEvent.keyboard('{F6}');
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Adisyon işlemleri' })).getByRole('menuitem', { name: /^Kampanya \/ kupon/ }));
    const dlg = await screen.findByRole('dialog', { name: 'Kampanya / kupon' });
    expect(await within(dlg).findByText('Öğrenci menüsü')).toBeInTheDocument();
    expect(within(dlg).getByText(/Adisyonda müşteri yok\./)).toBeInTheDocument();
    expect(within(dlg).getByRole('button', { name: /^Doğum günü: Seç/ })).toBeDisabled();
    await userEvent.click(within(dlg).getByRole('button', { name: 'Öğrenci menüsü: Seç' }));
    await waitFor(() => expect(srv.cmds.find((c) => c.body.type === 'APPLY_PROMOTION')?.body).toMatchObject({ promotionId: 'pr-1' }));
    expect(await within(dlg).findByRole('button', { name: 'Öğrenci menüsü: Kaldır' })).toBeInTheDocument();
    // Adisyonda rozet.
    // Pencere açıkken arka plan erişilebilirlik ağacından gizli.
    expect(screen.getByRole('button', { name: /^Kampanya: Öğrenci menüsü −₺3,00/, hidden: true })).toBeInTheDocument();

    // Hatalı kupon: nedenin Türkçe karşılığı.
    await userEvent.type(within(dlg).getByLabelText('Kupon kodu'), 'yok1');
    await userEvent.click(within(dlg).getByRole('button', { name: 'Kuponu uygula' }));
    expect(await within(dlg).findByText('Bu kodla bir kupon yok. Kodu kontrol edin.')).toBeInTheDocument();
    await userEvent.clear(within(dlg).getByLabelText('Kupon kodu'));
    await userEvent.type(within(dlg).getByLabelText('Kupon kodu'), 'indir25{Enter}');
    await waitFor(() => expect(srv.cmds.filter((c) => c.body.type === 'APPLY_PROMOTION').at(-1)?.body).toMatchObject({ couponCode: 'INDIR25' }));
    expect(await within(dlg).findByRole('button', { name: 'Kupon: Yaz kuponu: Kaldır' })).toBeInTheDocument();

    await userEvent.click(within(dlg).getByRole('button', { name: 'Öğrenci menüsü: Kaldır' }));
    await waitFor(() => expect(srv.cmds.find((c) => c.body.type === 'REMOVE_PROMOTION')?.body).toMatchObject({ promotionId: 'pr-1' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Kampanya: Öğrenci menüsü/, hidden: true })).not.toBeInTheDocument());
  });

  it('ürün eklerken "Kampanya seçiniz": seçilen kampanya APPLY_PROMOTION ile gider; "Kampanyasız ekle" komut göndermez', async () => {
    const srv = opsServer({ campaignFor: { [ITEM_TOST]: [promo({ id: 'pr-t', name: 'Tost + çay', amount: 0, eligible: false, reason: 'Çay eklenince uygulanır.' })] } });
    const api = renderPos(srv.routes);
    await openTable1(api);
    await userEvent.click(screen.getByRole('button', { name: /^Tost, ₺60,00/ }));
    let dlg = await screen.findByRole('dialog', { name: 'Kampanya seçiniz' });
    expect(within(dlg).getByText(/Çay eklenince uygulanır/)).toBeInTheDocument();
    await userEvent.click(within(dlg).getByRole('button', { name: /^Kampanyasız ekle/ }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Kampanya seçiniz' })).not.toBeInTheDocument());
    expect(srv.cmds.some((c) => c.body.type === 'APPLY_PROMOTION')).toBe(false);

    await userEvent.click(screen.getByRole('button', { name: /^Tost, ₺60,00/ }));
    dlg = await screen.findByRole('dialog', { name: 'Kampanya seçiniz' });
    await userEvent.click(within(dlg).getByRole('button', { name: /^Tost \+ çay/ }));
    await waitFor(() => expect(srv.cmds.find((c) => c.body.type === 'APPLY_PROMOTION')?.body).toMatchObject({ promotionId: 'pr-t' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Kampanya seçiniz' })).not.toBeInTheDocument());
  });

  it('kalem satırı: uzun basış (dokunmatik) ve sağ tık kalem işlemlerini açar; kaydırmada iptal olur; Shift+F10 klavye karşılığı', async () => {
    const srv = opsServer();
    const api = renderPos(srv.routes);
    await openTable1(api);
    const row = () => screen.getByRole('button', { name: /^Çay, 2 adet/ }).closest('li')!;

    // Kayan parmak: menü açılmaz.
    fireEvent.pointerDown(row(), { pointerType: 'touch', pointerId: 3, clientX: 10, clientY: 10 });
    fireEvent.pointerMove(row(), { pointerType: 'touch', pointerId: 3, clientX: 10, clientY: 60 });
    await wait(600);
    fireEvent.pointerUp(row(), { pointerType: 'touch', pointerId: 3 });
    expect(screen.queryByRole('dialog', { name: 'Çay' })).not.toBeInTheDocument();

    // Basılı tutmak (≈500 ms): menü parmak kalkmadan açılır; ardından gelen tıklama yutulur.
    const li = row();
    fireEvent.pointerDown(li, { pointerType: 'touch', pointerId: 4, clientX: 10, clientY: 10 });
    await wait(600);
    expect(await screen.findByRole('dialog', { name: 'Çay' })).toBeInTheDocument();
    fireEvent.pointerUp(li, { pointerType: 'touch', pointerId: 4 });
    fireEvent.click(li.querySelector('button')!);
    expect(screen.queryByRole('dialog', { name: /Çay: / })).not.toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Çay' })).not.toBeInTheDocument());

    // Sağ tık.
    fireEvent.contextMenu(row());
    expect(await screen.findByRole('dialog', { name: 'Çay' })).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Çay' })).not.toBeInTheDocument());

    // Klavye: odaklı kalemde Shift+F10.
    screen.getByRole('button', { name: /^Çay, 2 adet/ }).focus();
    await userEvent.keyboard('{Shift>}{F10}{/Shift}');
    expect(await screen.findByRole('dialog', { name: 'Çay' })).toBeInTheDocument();
  });

  it('masa taşıma "Geri al" terminalde kalıcı: ekran yeniden açılınca adisyon menüsünde süresiyle sunulur', async () => {
    const srv = opsServer();
    let api = renderPos(srv.routes);
    await openTable1(api);
    await userEvent.keyboard('{F6}');
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Adisyon işlemleri' })).getByRole('menuitem', { name: /^Masa taşı/ }));
    const pick = await screen.findByRole('dialog', { name: 'Hangi masaya taşınsın?' });
    await userEvent.click(await within(pick).findByRole('button', { name: /^Masa 3, Boş/ }));
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Masa taşıma' })).getByRole('button', { name: 'Taşı' }));
    expect(await screen.findByRole('heading', { name: 'Masa 3 · #41' })).toBeInTheDocument();

    // Ekran yeniden açılır (kilit/yeniden giriş): bellek sıfırlanır, terminaldeki iz kalır.
    cleanup();
    api = renderPos(srv.routes);
    await userEvent.click(await screen.findByRole('button', { name: /^Masa 3, Açık/ }));
    expect(await screen.findByRole('heading', { name: 'Masa 3 · #41' })).toBeInTheDocument();
    await waitFor(() => expect(api.find('GET', '/pos/terminal/ops').length).toBeGreaterThan(0));
    await openBasketTools();
    await userEvent.click(await screen.findByRole('button', { name: 'Adisyon işlemleri' }));
    const menu = await screen.findByRole('dialog', { name: 'Adisyon işlemleri' });
    const undo = within(menu).getByRole('menuitem', { name: 'Masa taşımayı geri al (Masa 1)' });
    expect(within(menu).getByText(/30 dk içinde geri alınabilir/)).toBeInTheDocument();
    await userEvent.click(undo);
    await waitFor(() => expect(srv.cmds.filter((c) => c.body.type === 'MOVE_TABLE')).toHaveLength(2));
    expect(srv.cmds.filter((c) => c.body.type === 'MOVE_TABLE')[1].body).toMatchObject({ tableId: 'tb-1' });
  });

  it('toplam dökümü: kalem ve adisyon indirimi ayrı satır; uygulanan promosyon yoksa "Promosyonlar"; ekran okuyucu metni sayfayı genişletmez', async () => {
    const srv = opsServer({ lines: [line({ quantity: 2, discount: { type: 'AMOUNT', value: 500, name: null, reason: 'Sadık müşteri', byName: null, amount: 500 } })] });
    const t = srv.tickets['tk-1'];
    srv.tickets['tk-1'] = {
      ...t,
      discount: { type: 'PERCENT', value: 1000, name: null, reason: 'Sadık müşteri', byName: null, amount: 250 },
      discountTotal: 750,
      total: t.total - 250,
      promotions: [{ promotionId: 'p2', name: 'Öğle menüsü', applied: false, amount: 0, text: 'Saat dışında' }],
    };
    const api = renderPos(srv.routes);
    await openTable1(api);
    await userEvent.click(screen.getByRole('button', { name: 'Toplam dökümü' }));
    expect(screen.getByRole('definition', { name: 'Kalem indirimleri' })).toHaveTextContent('−₺5,00');
    expect(screen.getByRole('definition', { name: 'Adisyon indirimi' })).toHaveTextContent('−₺2,50');
    expect(screen.getByText('Adisyon indirimi (%10)')).toBeInTheDocument();
    expect(screen.getByText('Ara toplam (KDV dahil)')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Neden bu indirim/ })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Promosyonlar/ }));
    const hidden = screen.getByText('(uygulanmadı)', { exact: false });
    expect(getComputedStyle(hidden).width).toBe('1px');
    expect(screen.getByLabelText('Personel: Ayşe Yılmaz')).toBeInTheDocument();
  });

  it('ürün taşıma özeti adet ve kalemi ayrı yazar; çok adetli kalemde adet seçici baştan görünür', async () => {
    const srv = opsServer({ lines: [line({ quantity: 3 }), line({ id: 'l-tost', menuItemId: ITEM_TOST, name: 'Tost', unitPrice: 6000 })] });
    const api = renderPos(srv.routes);
    await openTable1(api);
    await userEvent.keyboard('{F6}');
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Adisyon işlemleri' })).getByRole('menuitem', { name: /^Ürünleri taşı/ }));
    const pick = await screen.findByRole('dialog', { name: 'Ürünler nereye taşınsın?' });
    await userEvent.click(await within(pick).findByRole('button', { name: /^Masa 3, Boş/ }));
    const dlg = await screen.findByRole('dialog', { name: 'Ürün taşıma' });
    expect(within(dlg).getByText(/4 adet · 2 kalem/)).toBeInTheDocument();
    await userEvent.click(within(dlg).getByRole('button', { name: 'Çay taşınacak adet artır' }));
    expect(within(dlg).getByText(/Taşınacak:/)).toHaveTextContent('Taşınacak: 1 adet · 1 kalem · ₺15,00');
  });
});

describe('masa planı: menü ve sürükle-bırak (POS-4b)', () => {
  const card = (name: RegExp) => screen.getByRole('button', { name });

  it.each([
    { action: /^Masa taşı/, tableId: 'tb-3', tableName: 'Masa 3' },
    { action: /^Masa birleştir/, tableId: null, tableName: null },
  ])('adisyon kaynak masadan ayrıldığında $action durur ve plan yenilenir', async ({ action, tableId, tableName }) => {
    const srv = opsServer();
    renderPos(srv.routes);
    fireEvent.contextMenu(await screen.findByRole('button', { name: /^Masa 1, Açık/ }));
    const menu = await screen.findByRole('dialog', { name: 'Salon · Masa 1' });
    srv.tickets['tk-1'] = { ...srv.tickets['tk-1'], tableId, tableName, version: 2 };
    await userEvent.click(within(menu).getByRole('menuitem', { name: action }));
    expect(await screen.findByText(/Adisyon #41 artık Masa 1 masasında değil/)).toBeVisible();
    expect(await screen.findByRole('button', { name: /^Masa 1, Boş/ })).toBeVisible();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(srv.cmds).toHaveLength(0);
  });

  it('dokunmatik kısayol yalnız dolu masaları sunar, onaydan önce taşımaz ve geri alır', async () => {
    const srv = opsServer();
    renderPos(srv.routes);
    await userEvent.click(await screen.findByRole('button', { name: 'Masa taşı' }));
    const source = within(await screen.findByRole('dialog', { name: 'Hangi masa taşınsın?' }));
    expect(source.queryByRole('button', { name: /^Masa 3/ })).toBeNull();
    await userEvent.click(source.getByRole('button', { name: /^Masa 1 / }));
    const pick = await screen.findByRole('dialog', { name: 'Hangi masaya taşınsın?' });
    await userEvent.click(within(pick).getByRole('button', { name: /^Masa 3, Boş/ }));
    const confirm = await screen.findByRole('dialog', { name: 'Masa taşıma' });
    expect(srv.cmds).toHaveLength(0);
    await userEvent.click(within(confirm).getByRole('button', { name: 'Taşı' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Geri al' }));
    await waitFor(() => expect(srv.cmds).toMatchObject([
      { path: 'tk-1', body: { type: 'MOVE_TABLE', tableId: 'tb-3', version: 1 } },
      { path: 'tk-1', body: { type: 'MOVE_TABLE', tableId: 'tb-1', version: 2 } },
    ]));
  });

  it('salon planında onaycı listesi boşken taşıma için uzaktan onay ister', async () => {
    const srv = opsServer();
    const path = '/pos/terminal/approvals/ticket/tk-1';
    srv.routes['POST /pos/tickets/tk-1/commands'] = reply(403, {
      code: 'POS_APPROVAL_REQUIRED', approvalRequired: true, action: 'MOVE_TABLE', actionLabel: 'Masa taşıma',
      details: [], approvers: [], reasons: ['PERMISSION'], requestedAt: REQUESTED_AT,
    });
    srv.routes['GET /pos/terminal/approvers'] = [];
    srv.routes['POST ' + path] = { id: 'req-1' };
    const api = renderPos(srv.routes);
    const masa1 = await screen.findByRole('button', { name: /^Masa 1, Açık/ });
    fireEvent.contextMenu(masa1);
    const menu = await screen.findByRole('dialog', { name: 'Salon · Masa 1' });
    await userEvent.click(within(menu).getByRole('menuitem', { name: /^Masa taşı/ }));
    const pick = await screen.findByRole('dialog', { name: 'Hangi masaya taşınsın?' });
    await userEvent.click(await within(pick).findByRole('button', { name: /^Masa 3, Boş/ }));
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Masa taşıma' })).getByRole('button', { name: 'Taşı' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Uzaktan onay iste' }));
    expect(await screen.findByText('Talep gönderildi. Yönetici kararı bekleniyor.')).toBeVisible();
    expect(api.find('POST', path).map(r => r.body)).toEqual([expect.objectContaining({
      type: 'MOVE_TABLE', tableId: 'tb-3', version: 1, clientOpId: expect.any(String),
    })]);
    expect(api.find('POST', '/pos/tickets/tk-1/commands')).toHaveLength(1);
  });

  it('sağ tıkla masa menüsü: "Masa taşı" hedef seçimi ve özetle taşır; "Geri al" bildirimi', async () => {
    const srv = opsServer();
    renderPos(srv.routes);
    const masa1 = await screen.findByRole('button', { name: /^Masa 1, Açık/ });
    fireEvent.contextMenu(masa1);
    const menu = await screen.findByRole('dialog', { name: 'Salon · Masa 1' });
    await userEvent.click(within(menu).getByRole('menuitem', { name: /^Masa taşı/ }));
    const pick = await screen.findByRole('dialog', { name: 'Hangi masaya taşınsın?' });
    await userEvent.click(await within(pick).findByRole('button', { name: /^Masa 3, Boş/ }));
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Masa taşıma' })).getByRole('button', { name: 'Taşı' }));
    await waitFor(() => expect(srv.cmds.find((c) => c.body.type === 'MOVE_TABLE')).toMatchObject({ path: 'tk-1', body: { tableId: 'tb-3', version: 1 } }));
    expect(await screen.findByText('Adisyon #41 Masa 3 masasına taşındı.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Geri al' }));
    await waitFor(() => expect(srv.cmds.filter((c) => c.body.type === 'MOVE_TABLE')).toHaveLength(2));
    expect(srv.cmds.filter((c) => c.body.type === 'MOVE_TABLE')[1].body).toMatchObject({ tableId: 'tb-1' });
  });

  it('sürükle-bırak: boş masaya bırakınca masa taşıma özeti, dolu masaya bırakınca birleştirme özeti açılır', async () => {
    const srv = opsServer();
    renderPos(srv.routes);
    const masa1 = await screen.findByRole('button', { name: /^Masa 1, Açık/ });
    await waitFor(() => expect(srv.routes['GET /pos/terminal/ops']).toBeDefined());
    const drop = async (target: HTMLElement) => {
      const orig = document.elementFromPoint;
      document.elementFromPoint = () => target;
      try {
        fireEvent.pointerDown(card(/^Masa 1, Açık/), { pointerType: 'mouse', pointerId: 1, button: 0, clientX: 10, clientY: 10 });
        fireEvent.pointerMove(card(/^Masa 1, Açık/), { pointerType: 'mouse', pointerId: 1, clientX: 60, clientY: 10 });
        fireEvent.pointerMove(card(/^Masa 1, Açık/), { pointerType: 'mouse', pointerId: 1, clientX: 200, clientY: 10 });
        await waitFor(() => expect(target).toHaveAttribute('data-drop'));
        fireEvent.pointerUp(card(/^Masa 1, Açık/), { pointerType: 'mouse', pointerId: 1, clientX: 200, clientY: 10 });
      } finally {
        document.elementFromPoint = orig;
      }
    };
    // ops gelmeden sürükleme yok: yüklenmesini bekle.
    await wait(50);
    await drop(card(/^Masa 3, Boş/));
    let confirm = await screen.findByRole('dialog', { name: 'Masa taşıma' });
    expect(within(confirm).getByLabelText('Özet')).toHaveTextContent('Masa 3');
    await userEvent.click(within(confirm).getByRole('button', { name: 'Geri' }));
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(masa1).toBeInTheDocument();

    await drop(card(/^Masa 2, Açık/));
    confirm = await screen.findByRole('dialog', { name: 'Birleştirme' });
    await userEvent.click(within(confirm).getByRole('button', { name: 'Birleştir' }));
    await waitFor(() => expect(srv.cmds.find((c) => c.body.type === 'MERGE')).toMatchObject({ path: 'tk-1', body: { targetTicketId: 'tk-2' } }));
    expect(await screen.findByText('Masa 1 (#41) → Masa 2 (#40) birleştirildi.')).toBeInTheDocument();
  });

  it('yetki yoksa taşıma kısayolu görünmez ve sürükleme başlamaz', async () => {
    const srv = opsServer({ ops: baseOps({ can: { ...baseOps().can, moveTable: false, mergeTable: false } }) });
    const api = renderPos(srv.routes);
    await screen.findByRole('button', { name: /^Masa 1, Açık/ });
    await waitFor(() => expect(api.find('GET', '/pos/terminal/ops').length).toBeGreaterThan(0));
    const target = card(/^Masa 3, Boş/);
    const orig = document.elementFromPoint;
    document.elementFromPoint = () => target;
    try {
      fireEvent.pointerDown(card(/^Masa 1, Açık/), { pointerType: 'mouse', pointerId: 1, button: 0, clientX: 10, clientY: 10 });
      fireEvent.pointerMove(card(/^Masa 1, Açık/), { pointerType: 'mouse', pointerId: 1, clientX: 200, clientY: 10 });
      fireEvent.pointerUp(card(/^Masa 1, Açık/), { pointerType: 'mouse', pointerId: 1, clientX: 200, clientY: 10 });
    } finally {
      document.elementFromPoint = orig;
    }
    expect(screen.queryByRole('button', { name: 'Masa taşı' })).toBeNull();
    expect(target).not.toHaveAttribute('data-drop');
    await wait(50);
    expect(screen.queryByRole('dialog', { name: 'Masa taşıma' })).not.toBeInTheDocument();
  });
});

describe('kalem işlemleri ekleri (POS-4b)', () => {
  it('taslak kalem silinince 5 sn "Geri al" bildirimi; Geri al UNDO_REMOVE {eventId} gönderir ve kalem döner', async () => {
    const srv = opsServer({ kalem: true, lines: [line({ id: 'l-tost', menuItemId: ITEM_TOST, name: 'Tost', unitPrice: 6000, sent: false, createdAt: new Date().toISOString() })] });
    const api = renderPos(srv.routes);
    await openTable1(api);
    await openLineTools('Tost');
    await userEvent.click(screen.getByRole('button', { name: 'Tost kalemini sil' }));
    expect(await screen.findByText(/1 × Tost çıkarıldı\./)).toBeInTheDocument();
    expect(screen.getByText(/· \d sn/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Geri al' }));
    await waitFor(() => expect(srv.cmds.find((c) => c.body.type === 'UNDO_REMOVE')?.body).toMatchObject({ eventId: expect.stringMatching(/^ev-/) }));
    expect(await screen.findByRole('button', { name: /^Tost, 1 adet/ })).toBeInTheDocument();
    expect(await screen.findByText('Geri alındı: kalem adisyona döndü.')).toBeInTheDocument();
  });

  it('iptal sonrası "Geri al" klavyeyle (Ctrl+Z) çalışır; süre dolmuşsa anlaşılır mesaj', async () => {
    const srv = opsServer({ kalem: true, undoError: 'POS_UNDO_EXPIRED' });
    const api = renderPos(srv.routes);
    await openTable1(api);
    await openLineTools('Çay');
    await userEvent.click(screen.getByRole('button', { name: 'Çay kalemini iptal et' }));
    const dlg = await screen.findByRole('dialog', { name: 'Çay: iptal / zayi' });
    await userEvent.click(within(dlg).getByRole('radio', { name: 'Müşteri vazgeçti' }));
    await userEvent.click(within(dlg).getByRole('button', { name: /^İptal et/ }));
    expect(await screen.findByText(/2 × Çay iptal edildi\./)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Geri al' })).toHaveAttribute('aria-keyshortcuts', 'Control+Z');
    await userEvent.keyboard('{Control>}z{/Control}');
    await waitFor(() => expect(srv.cmds.some((c) => c.body.type === 'UNDO_REMOVE')).toBe(true));
    expect(await screen.findByText('Geri alma süresi doldu.')).toBeInTheDocument();
  });

  it('masa taşıma geri alma sunucunun önerisiyle UNDO_MOVE {eventId} gönderir', async () => {
    const srv = opsServer({ kalem: true });
    const api = renderPos(srv.routes);
    await openTable1(api);
    await userEvent.keyboard('{F6}');
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Adisyon işlemleri' })).getByRole('menuitem', { name: /^Masa taşı/ }));
    await userEvent.click(await within(await screen.findByRole('dialog', { name: 'Hangi masaya taşınsın?' })).findByRole('button', { name: /^Masa 3, Boş/ }));
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Masa taşıma' })).getByRole('button', { name: 'Taşı' }));
    expect(await screen.findByRole('heading', { name: 'Masa 3 · #41' })).toBeInTheDocument();
    await userEvent.click(await screen.findByRole('button', { name: 'Geri al' }));
    await waitFor(() => expect(srv.cmds.find((c) => c.body.type === 'UNDO_MOVE')?.body).toMatchObject({ eventId: expect.stringMatching(/^ev-/) }));
    expect(srv.cmds.filter((c) => c.body.type === 'MOVE_TABLE')).toHaveLength(1);
    expect(await screen.findByRole('heading', { name: 'Masa 1 · #41' })).toBeInTheDocument();
  });

  it('kişi dağılımı eksik kuver uyarısından girilir', async () => {
    const cfg = cfgOf();
    Object.assign(cfg.settings, { guestMix: 'CHILD' });
    const ops = baseOps({ policy: { ...baseOps().policy, serviceChargeType: 'PER_GUEST', serviceChargeValue: 1500 }, serviceChargeNeedsGuestCount: true });
    const srv = opsServer({ cfg, kalem: true, ops });
    srv.tickets['tk-1'] = { ...srv.tickets['tk-1'], guestCount: null, needsGuestCount: true };
    await openTable1(renderPos(srv.routes));
    await userEvent.click(screen.getByRole('button', { name: 'Kişi sayısını gir' }));
    const dlg = within(await screen.findByRole('dialog', { name: 'Kişi sayısı' }));
    await userEvent.click(dlg.getByLabelText('Kadın artır'));
    await userEvent.click(dlg.getByLabelText('Çocuk artır'));
    await userEvent.click(dlg.getByText('Kaydet'));
    await waitFor(() => expect(srv.cmds.find(c => c.body.type === 'SET_INFO')?.body)
      .toMatchObject({ guestCount: 2, guests: { women: 1, men: 0, children: 1 } }));
  });

  it.each([false, true])('kişi dağılımı ve kişi başı servis çift basışta tek komutla işlenir (eski sunucu %s)', async ignoreGuests => {
    const cfg = cfgOf();
    Object.assign(cfg.settings, { guestMix: 'CHILD' });
    const ops = baseOps({ policy: { ...baseOps().policy, serviceChargeType: 'PER_GUEST', serviceChargeValue: 1500 }, serviceChargeNeedsGuestCount: true });
    const srv = opsServer({ cfg, kalem: true, ops, ignoreGuests });
    srv.tickets['tk-1'] = { ...srv.tickets['tk-1'], guestCount: null };
    await openTable1(renderPos(srv.routes));
    await userEvent.keyboard('{F6}');
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Adisyon işlemleri' })).getByRole('menuitem', { name: /^Servis ücreti uygula/ }));
    const dlg = within(await screen.findByRole('dialog', { name: 'Kişi sayısı' }));
    await userEvent.click(dlg.getByLabelText('Erkek artır'));
    await userEvent.click(dlg.getByLabelText('Çocuk artır'));
    const apply = dlg.getByText('Servis ücretini uygula');
    fireEvent.click(apply);
    fireEvent.click(apply);
    await screen.findByText(ignoreGuests ? /Kişi dağılımı doğrulanamadı/ : 'Servis ücreti uygulandı (2 kişi).');
    expect(srv.cmds.filter(c => ['SERVICE_CHARGE', 'SET_INFO'].includes(c.body.type)).map(c => c.body)).toMatchObject([
      { type: 'SERVICE_CHARGE', serviceCharge: 'APPLY', guestCount: 2, guests: { women: 0, men: 1, children: 1 } },
    ]);
    if (ignoreGuests) expect(screen.queryByText(/Servis ücreti uygulandı/)).toBeNull();
  });

  it('kişi başı servis: kişi sayısı yoksa tuş takımıyla sorulur ve SERVICE_CHARGE guestCount ile gider; needsGuestCount uyarısından kişi sayısı girilir', async () => {
    const ops = baseOps({ policy: { ...baseOps().policy, serviceChargeType: 'PER_GUEST', serviceChargeValue: 1500 }, serviceChargeNeedsGuestCount: true });
    const srv = opsServer({ kalem: true, ops });
    srv.tickets['tk-1'] = { ...srv.tickets['tk-1'], guestCount: null, needsGuestCount: true };
    const api = renderPos(srv.routes);
    await openTable1(api);
    expect(screen.getByText('Kişi sayısı girilmedi, servis ücreti uygulanmadı.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Kişi sayısını gir' }));
    let dlg = await screen.findByRole('dialog', { name: 'Kişi sayısı' });
    await userEvent.click(within(dlg).getByRole('button', { name: '3 kişi' }));
    await userEvent.click(within(dlg).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(srv.cmds.find((c) => c.body.type === 'SET_INFO')?.body).toMatchObject({ guestCount: 3 }));
    await waitFor(() => expect(screen.queryByText('Kişi sayısı girilmedi, servis ücreti uygulanmadı.')).not.toBeInTheDocument());

    // Servis ücreti uygula: sunucu kişi sayısı isterse pencere açılır, sayı ile yeniden gider.
    srv.tickets['tk-1'] = { ...srv.tickets['tk-1'], guestCount: null, version: srv.tickets['tk-1'].version };
    await userEvent.keyboard('{F6}');
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Adisyon işlemleri' })).getByRole('menuitem', { name: /^Servis ücreti uygula/ }));
    dlg = await screen.findByRole('dialog', { name: 'Kişi sayısı' });
    await userEvent.keyboard('{Backspace}{Backspace}12');
    expect(within(dlg).getByRole('status', { name: 'Kişi sayısı: 12' })).toBeInTheDocument();
    await userEvent.click(within(dlg).getByRole('button', { name: 'Servis ücretini uygula' }));
    await waitFor(() => expect(srv.cmds.filter((c) => c.body.type === 'SERVICE_CHARGE').at(-1)?.body).toMatchObject({ serviceCharge: 'APPLY', guestCount: 12 }));
  });

  it('çoklu fiyat: kalemler seçilir, tek fiyat; sonuç tek bildirimde "N kalem değişti, M atlandı (neden)"; artış yetkisi yoksa "Onay iste"', async () => {
    const srv = opsServer({
      kalem: true,
      ops: baseOps({ can: { ...baseOps().can, priceIncrease: false } }),
      lines: [line({ quantity: 2 }), line({ id: 'l-tost', menuItemId: ITEM_TOST, name: 'Tost', unitPrice: 6000 }), line({ id: 'l-cay2', name: 'Çay (büyük)', unitPrice: 2000 })],
    });
    const api = renderPos(srv.routes);
    await openTable1(api);
    await userEvent.keyboard('{F6}');
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Adisyon işlemleri' })).getByRole('menuitem', { name: /^Fiyat değiştir \(çoklu\)/ }));
    const dlg = await screen.findByRole('dialog', { name: 'Fiyat değiştir (çoklu)' });
    await userEvent.type(within(dlg).getByLabelText('Yeni birim fiyat'), '20');
    // Çay ₺15 → ₺20 artış: yetki yok.
    expect(within(dlg).getByText('Fiyat artırma yetkiniz yok: yönetici onayı gerekir.')).toBeInTheDocument();
    expect(within(dlg).getByRole('button', { name: 'Onay iste · Fiyatı değiştir' })).toBeInTheDocument();
    await userEvent.click(within(dlg).getByRole('checkbox', { name: 'Çay' }));
    await userEvent.click(within(dlg).getByRole('radio', { name: 'Fiyat hatalı' }));
    expect(within(dlg).queryByText('Fiyat artırma yetkiniz yok: yönetici onayı gerekir.')).not.toBeInTheDocument();
    await userEvent.click(within(dlg).getByRole('button', { name: 'Fiyatı değiştir (2 kalem)' }));
    await waitFor(() => expect(srv.cmds.find((c) => c.body.type === 'PRICE_OVERRIDE')?.body).toMatchObject({ lineIds: ['l-tost', 'l-cay2'], unitPrice: 2000, reason: 'Fiyat hatalı' }));
    expect(await screen.findByText('1 kalem değişti (₺20,00), 1 atlandı (Çay (büyük): Fiyat zaten aynı).')).toBeInTheDocument();
  });

  it('kategori indirimi genel oran sıfırken ürünün oranıyla uygulanır', async () => {
    const ops = baseOps({ discounts: [{ id: 'cat', name: 'Sıcak', type: 'PERCENT', value: 0, scope: 'ANY',
      categoryRates: [{ categoryId: 'c1', value: 2000 }] }] });
    const srv = opsServer({ ops });
    const api = renderPos(srv.routes);
    await openTable1(api);
    await openLineTools('Çay');
    await userEvent.click(screen.getByRole('button', { name: 'Çay işlemleri' }));
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Çay' })).getByRole('menuitem', { name: 'İndirim' }));
    const dlg = await screen.findByRole('dialog', { name: 'Çay: indirim' });
    await userEvent.click(within(dlg).getByRole('tab', { name: 'Tanımlı' }));
    await userEvent.click(within(dlg).getByRole('radio', { name: /Sıcak, Kategoriye göre/ }));
    await userEvent.click(within(dlg).getByRole('button', { name: 'İndirim uygula · −₺6,00' }));
    await waitFor(() => expect(srv.cmds.at(-1)?.body).toMatchObject({ type: 'DISCOUNT', lineId: 'l-cay', discountId: 'cat' }));
    expect(srv.cmds.at(-1)?.body).not.toHaveProperty('discountValue');
  });

  it('kategori indirimi toplu seçimde en yüksek oranla onay ister ve kapsam dışı üründe durur', async () => {
    const { BulkLinesDialog } = await import('./BulkLinesDialog');
    const ticket = ticketOf({ lines: [
      line({ id: 'a', name: 'Çay', menuItemId: ITEM_CAY, unitPrice: 1000 }),
      line({ id: 'b', name: 'Tost', menuItemId: ITEM_TOST, unitPrice: 9000 }),
    ] });
    const ops = baseOps({ discounts: [0, 500].map(value => ({
      id: String(value), name: value ? 'Genel' : 'Sıcak', type: 'PERCENT', value, scope: 'ANY',
      categoryRates: [{ categoryId: 'c1', value: 3000 }],
    })), limit: { maxDiscountPercent: 20, maxDiscountAmount: null, maxTreatDaily: null,
      maxVoidCountDaily: null, maxVoidAmountDaily: null, maxPriceDropPercent: null } });
    const menu = { items: [{ id: ITEM_CAY, categoryId: 'c1' }, { id: ITEM_TOST, categoryId: null }], categories: [{ id: 'c1' }] };
    const submit = vi.fn();
    render(<BulkLinesDialog menu={menu} ticket={ticket} ops={ops} settings={DEFAULT_SETTINGS}
      blocked={null} onClose={() => {}} submit={submit} />);
    for (const name of [/Çay/, /Tost/]) fireEvent.click(screen.getByRole('checkbox', { name }));
    fireEvent.click(screen.getByRole('button', { name: 'İndirim uygula' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Tanımlı' }));
    fireEvent.click(screen.getByRole('radio', { name: /^Genel,/ }));
    expect(screen.getByLabelText('Yeni tutar')).toHaveTextContent('₺92,50');
    expect(screen.getByText(/Rol limitiniz en çok %20/)).toBeVisible();
    fireEvent.click(screen.getByRole('radio', { name: /^Sıcak,/ }));
    expect(screen.getByRole('button', { name: 'İndirim uygula' })).toBeDisabled();
    expect(submit).not.toHaveBeenCalled();
  });

  it('kategori indirimi adisyonda yalnız uygun ürüne dağıtılır', async () => {
    const ops = baseOps({ discounts: [{ id: 'cat', name: 'Sıcak', type: 'PERCENT', value: 0, scope: 'TICKET',
      categoryRates: [{ categoryId: 'c1', value: 2000 }] }] });
    const srv = opsServer({ ops, lines: [line({ quantity: 2 }), line({ id: 'b', menuItemId: null, name: 'Diğer' })] });
    const api = renderPos(srv.routes);
    await openTable1(api);
    await openBasketTools();
    await userEvent.click(screen.getByRole('button', { name: 'Adisyon işlemleri' }));
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Adisyon işlemleri' })).getByRole('menuitem', { name: /^Adisyon indirimi/ }));
    const dlg = within(await screen.findByRole('dialog', { name: /^Adisyon #.*: indirim/ }));
    await userEvent.click(dlg.getByRole('tab', { name: 'Tanımlı' }));
    await userEvent.click(dlg.getByRole('radio', { name: /Sıcak, Kategoriye göre/ }));
    expect(dlg.getByLabelText('Yeni tutar')).toHaveTextContent('₺39,00');
    await userEvent.click(dlg.getByRole('button', { name: 'İndirim uygula · −₺6,00' }));
    await waitFor(() => expect(srv.cmds.at(-1)?.body).toMatchObject({ type: 'DISCOUNT', discountId: 'cat' }));
    expect(srv.cmds.at(-1)?.body).not.toHaveProperty('lineId');
  });

  it('kategori indirimi arşivlenmiş ürün bulunan adisyonda sunucuya bırakılır', async () => {
    const ops = baseOps({ discounts: [{ id: 'cat', name: 'Sıcak', type: 'PERCENT', value: 0, scope: 'TICKET',
      categoryRates: [{ categoryId: 'c1', value: 2000 }] }] });
    const srv = opsServer({ ops, lines: [line({ quantity: 2 }), line({ id: 'b', menuItemId: 'arsiv', name: 'Eski tost', unitPrice: 9000 })] });
    const api = renderPos(srv.routes);
    await openTable1(api);
    await openBasketTools();
    await userEvent.click(screen.getByRole('button', { name: 'Adisyon işlemleri' }));
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Adisyon işlemleri' })).getByRole('menuitem', { name: /^Adisyon indirimi/ }));
    const dlg = within(await screen.findByRole('dialog', { name: /^Adisyon #.*: indirim/ }));
    await userEvent.click(dlg.getByRole('tab', { name: 'Tanımlı' }));
    await userEvent.click(dlg.getByRole('radio', { name: /Sıcak, Kategoriye göre/ }));
    expect(dlg.getByText('Menüde olmayan ürün var. İndirim tutarını sunucu hesaplayacak.')).toBeVisible();
    expect(dlg.queryByLabelText('Yeni tutar')).toBeNull();
    expect(dlg.getByRole('radio', { name: /Sıcak, Kategoriye göre/ })).not.toHaveTextContent('₺');
    await userEvent.click(dlg.getByRole('button', { name: 'İndirim uygula' }));
    await waitFor(() => expect(srv.cmds.at(-1)?.body).toMatchObject({ type: 'DISCOUNT', discountId: 'cat' }));
    const cmd = srv.cmds.at(-1)?.body;
    for (const key of ['lineId', 'lineIds', 'discountValue', 'addDiscount']) expect(cmd).not.toHaveProperty(key);
  });

  it('indirim türleri: pasif/arşivli görünmez; üst sınır önizlemede uygulanır; not zorunlu tür açıklama ister; rol kısıtlı tür rozetle onaya düşeceğini söyler', async () => {
    const ops = baseOps({
      discounts: [
        { id: 'd-cap', name: 'Personel', type: 'PERCENT', value: 5000, scope: 'ANY', maxAmount: 1000, noteRequired: true },
        { id: 'd-mgr', name: 'Müdür', type: 'PERCENT', value: 2000, scope: 'ANY', restricted: true },
        { id: 'd-off', name: 'Eski kampanya', type: 'PERCENT', value: 1000, scope: 'ANY', active: false },
      ],
    });
    const srv = opsServer({ ops });
    const api = renderPos(srv.routes);
    await openTable1(api);
    await openLineTools('Çay');
    await userEvent.click(screen.getByRole('button', { name: 'Çay işlemleri' }));
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Çay' })).getByRole('menuitem', { name: 'İndirim' }));
    const dlg = await screen.findByRole('dialog', { name: 'Çay: indirim' });
    await userEvent.click(within(dlg).getByRole('tab', { name: 'Tanımlı' }));
    expect(within(dlg).queryByRole('radio', { name: /^Eski kampanya/ })).not.toBeInTheDocument();
    expect(within(dlg).getByRole('radio', { name: /^Müdür.*Rol kısıtı/ })).toBeInTheDocument();
    await userEvent.click(within(dlg).getByRole('radio', { name: /^Personel/ }));
    // ₺30 × %50 = ₺15, üst sınır ₺10.
    expect(within(dlg).getByLabelText('İndirim tutarı')).toHaveTextContent('−₺10,00');
    expect(within(dlg).getByText(/Üst sınır uygulandı/)).toBeInTheDocument();
    expect(within(dlg).getByLabelText(/^Açıklama \(zorunlu\)/)).toBeInTheDocument();
    await userEvent.click(within(dlg).getByRole('radio', { name: /^Müdür/ }));
    expect(within(dlg).getByText('Bu indirim türü rolünüze kapalı: yönetici onayı gerekir.')).toBeInTheDocument();
  });

  it('onay penceresinde ROLE gerekçesi "Rol kısıtı" diye yazılır', async () => {
    const { APPROVAL_REASON_LABEL } = await import('../../lib/posTicketOps');
    expect(APPROVAL_REASON_LABEL.ROLE).toBe('Rol kısıtı');
  });
});

describe('ardışık adisyon indirimleri', () => {
  const first = { id: 'first', type: 'PERCENT' as const, value: 1000, amount: 300, name: null, reason: null, byName: null, maxAmount: null };
  const second = { ...first, id: 'next', name: 'Üye', amount: 270 };

  async function menu(multi = false) {
    const srv = opsServer({ ops: baseOps({ rules: [{ action: 'DISCOUNT', threshold: 500 }], policy: { ...baseOps().policy, allowedDiscountRates: [10, 20] } }) });
    const amount = multi ? 570 : 300;
    Object.assign(srv.tickets['tk-1'], { discounts: multi ? [first, second] : [first], discount: { ...first, amount }, discountTotal: amount, total: 3000 - amount });
    await openTable1(renderPos(srv.routes));
    if (multi) {
      expect(screen.getByLabelText('1. adisyon indirimi')).toHaveTextContent('−₺3,00');
      expect(screen.getByLabelText('2. adisyon indirimi')).toHaveTextContent('−₺2,70');
    }
    await openBasketTools();
    await userEvent.click(screen.getByRole('button', { name: 'Adisyon işlemleri' }));
    const panel = within(await screen.findByRole('dialog', { name: 'Adisyon işlemleri' }));
    return { srv, panel };
  }

  it('kesintide de yüzde 10 ardından yüzde 10 toplam yüzde 19 eder', async () => {
    const { priceRows } = await import('./ticketPricing');
    const p = priceRows([{ id: 'a', quantity: 1, total: 10000, taxRateBp: 1000 }], { discount: first, discounts: [first, second] }, 0);
    expect(p.ticketDiscounts).toEqual([1000, 900]);
    expect(p.total).toBe(8100);
  });

  it('öncekini değiştirmeden kalan tutara ekler', async () => {
    const { panel, srv } = await menu();
    await userEvent.click(panel.getByRole('menuitem', { name: /^Ek indirim/ }));
    const dialog = within(await screen.findByRole('dialog', { name: /ek indirim/ }));
    await userEvent.click(dialog.getByRole('radio', { name: '%10' }));
    expect(dialog.getByLabelText('Yeni tutar')).toHaveTextContent('₺24,30');
    expect(dialog.getByLabelText('Toplam adisyon indirimi')).toHaveTextContent('−₺5,70');
    expect(dialog.getByText(/ve üstü yönetici onayı ister/)).toBeInTheDocument();
    await userEvent.click(dialog.getByRole('radio', { name: 'Sadık müşteri' }));
    await userEvent.click(dialog.getByRole('button', { name: /^İndirim uygula/ }));
    await waitFor(() => expect(srv.cmds.at(-1)?.body).toMatchObject({ type: 'DISCOUNT', addDiscount: true, discountValue: 1000 }));
  });

  it('tek bir indirim kaldırılırken bütün liste silinmez', async () => {
    const { panel, srv } = await menu(true);
    expect(panel.queryByRole('menuitem', { name: /^Adisyon indirimini değiştir/ })).toBeNull();
    await userEvent.click(panel.getByRole('menuitem', { name: /^2\. indirimi kaldır/ }));
    await waitFor(() => expect(srv.cmds.at(-1)?.body).toMatchObject({ type: 'REMOVE_DISCOUNT', discountKey: 'next' }));
  });
});

describe('toplu kalem', () => {
  it('yüzde yuvarlaması, sabit tutar ve üst sınır her satırda ayrı hesaplanır', async () => {
    const { selectionPreview } = await import('./DiscountDialog');
    expect(selectionPreview([105, 105], { type: 'PERCENT', value: 1000 }).amount).toBe(22);
    expect(selectionPreview([3000, 9000], { type: 'AMOUNT', value: 500 })).toMatchObject({ amount: 1000, after: 11000 });
    expect(selectionPreview([3000, 9000], { type: 'PERCENT', value: 1000, maxAmount: 400 })).toMatchObject({ amount: 700, capped: true });
  });

  async function show(extra: Partial<TicketLine> = {}) {
    const { BulkLinesDialog } = await import('./BulkLinesDialog');
    const commands: unknown[] = [];
    const ticket = ticketOf({ lines: [
      line({ id: 'a', name: 'Çay', ...extra }),
      line({ id: 'b', name: 'Su', ...extra }),
      line({ id: 'c', name: 'Tost', paidQuantity: 0.5, paidAmount: 750 }),
    ] });
    const view = (blocked: string | null) => <BulkLinesDialog ticket={ticket} ops={baseOps()} settings={DEFAULT_SETTINGS}
      blocked={blocked} onClose={() => {}} submit={async command => { commands.push(command); }} />;
    const mounted = render(view(null));
    expect(screen.getByRole('checkbox', { name: /Tost/ })).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox', { name: /Çay/ }));
    expect(screen.queryByRole('button', { name: 'İptal et' })).toBeNull();
    fireEvent.click(screen.getByRole('checkbox', { name: /Su/ }));
    return { commands, block: () => mounted.rerender(view('Adisyon değişti.')) };
  }

  it.each([
    ['İptal et', 'Müşteri vazgeçti', 'VOID_LINE'],
    ['Zayi olarak düş', 'Yere düştü / döküldü', 'WASTE_LINE'],
    ['İkram et', 'Sadık müşteri', 'TREAT'],
  ])('%s için tek sebep ve tek komut', async (label, reason, type) => {
    const { commands } = await show();
    fireEvent.click(screen.getByRole('button', { name: label }));
    fireEvent.click(screen.getByRole('radio', { name: reason }));
    fireEvent.click(screen.getByRole('button', { name: label + ' · ₺30,00' }));
    await waitFor(() => expect(commands).toEqual([{ type, lineIds: ['a', 'b'], reason }]));
  });

  it('adisyon değiştiğinde eski seçim işlenemez', async () => {
    const { commands, block } = await show();
    block();
    expect(screen.getByRole('button', { name: 'İkram et' })).toBeDisabled();
    expect(commands).toEqual([]);
  });

  it('ikramı kaldırmadan önce kapsamı doğrulatır', async () => {
    const { commands } = await show({ treat: { reason: 'Misafir', byName: 'Ada', note: null } });
    fireEvent.click(screen.getByRole('button', { name: 'İkramı kaldır' }));
    expect(commands).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'İkramı kaldır' }));
    await waitFor(() => expect(commands).toEqual([{ type: 'UNTREAT', lineIds: ['a', 'b'] }]));
  });

  it('toplu sabit indirimde ortalamayı değil en yüksek satır oranını denetler', async () => {
    const { BulkLinesDialog } = await import('./BulkLinesDialog');
    const ticket = ticketOf({ lines: [
      line({ id: 'a', name: 'Çay', unitPrice: 1000 }),
      line({ id: 'b', name: 'Tost', unitPrice: 9000 }),
    ] });
    const ops = baseOps({ limit: { maxDiscountPercent: 20, maxDiscountAmount: null, maxTreatDaily: null,
      maxVoidCountDaily: null, maxVoidAmountDaily: null, maxPriceDropPercent: null } });
    const submit = vi.fn();
    render(<BulkLinesDialog ticket={ticket} ops={ops} settings={DEFAULT_SETTINGS}
      blocked={null} onClose={() => {}} submit={submit} />);
    for (const name of [/Çay/, /Tost/]) fireEvent.click(screen.getByRole('checkbox', { name }));
    fireEvent.click(screen.getByRole('button', { name: 'İndirim uygula' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Tutar' }));
    const pad = within(screen.getByRole('group', { name: 'Tutar tuş takımı' }));
    fireEvent.click(pad.getByRole('button', { name: '5' }));
    expect(screen.getByLabelText('Yeni tutar')).toHaveTextContent('₺90,00');
    expect(screen.getByText(/Rol limitiniz en çok %20/)).toBeVisible();
    expect(submit).not.toHaveBeenCalled();
  });

  it('her satıra sabit indirim uygular, toplamı gösterir ve tek komut gönderir', async () => {
    const { commands } = await show();
    fireEvent.click(screen.getByRole('button', { name: 'İndirim uygula' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Tutar' }));
    const pad = within(screen.getByRole('group', { name: 'Tutar tuş takımı' }));
    fireEvent.click(pad.getByRole('button', { name: '5' }));
    expect(screen.getByText(/Her kalemden ₺5,00/)).toBeInTheDocument();
    expect(screen.getByLabelText('Yeni tutar')).toHaveTextContent('₺20,00');
    fireEvent.click(screen.getByRole('radio', { name: 'Sadık müşteri' }));
    fireEvent.click(screen.getByRole('button', { name: 'İndirim uygula · −₺10,00' }));
    await waitFor(() => expect(commands).toEqual([{ type: 'DISCOUNT', discountType: 'AMOUNT', discountValue: 500, reason: 'Sadık müşteri', lineIds: ['a', 'b'] }]));
  });

  it('indirim kaldırmayı yalnız indirimli satırlarda sunar', async () => {
    const { commands } = await show({ discount: { type: 'AMOUNT', value: 100, amount: 100, name: null, byName: null, reason: null } });
    fireEvent.click(screen.getByRole('button', { name: 'İndirimi kaldır' }));
    expect(commands).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'İndirimi kaldır' }));
    await waitFor(() => expect(commands).toEqual([{ type: 'REMOVE_DISCOUNT', lineIds: ['a', 'b'] }]));
  });
});

describe('adisyon işlem para birimi', () => {
  function openWithCurrency(currency: string) {
    const srv = opsServer({ kalem: true, ops: baseOps(), lines: [line({ quantity: 2 }),
      line({ id: 'l-tost', menuItemId: ITEM_TOST, name: 'Tost', unitPrice: 6000 })] });
    const api = renderPos({ ...srv.routes, 'GET /pos/menu/terminal': { ...pkg, terminal: { ...terminal, currency } } });
    return openTable1(api);
  }

  it('avro menüde işlem ve indirim tutarı aynı birimde kalır', async () => {
    await openWithCurrency('EUR');
    await openLineTools('Çay');
    await userEvent.click(screen.getByRole('button', { name: 'Çay işlemleri' }));
    const menu = await screen.findByRole('dialog', { name: 'Çay' });
    expect.soft(menu).toHaveTextContent('€30,00');
    await userEvent.click(within(menu).getByRole('menuitem', { name: 'İndirim' }));
    const dlg = await screen.findByRole('dialog', { name: 'Çay: indirim' });
    await userEvent.click(within(dlg).getByRole('tab', { name: 'Tutar' }));
    const pad = within(dlg).getByRole('group', { name: 'Tutar tuş takımı' });
    await userEvent.click(within(pad).getByRole('button', { name: '5' }));
    expect(dlg).toHaveTextContent('EUR');
    expect(dlg).not.toHaveTextContent('₺');
    expect(within(dlg).getByLabelText('İndirim tutarı')).toHaveTextContent('−€5,00');
    expect(within(dlg).getByLabelText('Yeni tutar')).toHaveTextContent('€25,00');
  });

  it('dolar menüde çoklu fiyat listesi ve giriş alanı liraya dönmez', async () => {
    await openWithCurrency('USD');
    await userEvent.keyboard('{F6}');
    const menu = await screen.findByRole('dialog', { name: 'Adisyon işlemleri' });
    expect.soft(menu).toHaveTextContent('$90,00');
    await userEvent.click(within(menu).getByRole('menuitem', { name: /^Fiyat değiştir \(çoklu\)/ }));
    const dlg = await screen.findByRole('dialog', { name: 'Fiyat değiştir (çoklu)' });
    expect(dlg).toHaveTextContent('$15,00');
    expect(dlg).toHaveTextContent('USD');
    expect(dlg).not.toHaveTextContent('₺');
  });
});

it('salon para birimi masa menüsü, hedef liste ve birleşim özetinde korunur', async () => {
  const srv = opsServer();
  const eur = { ...terminal, currency: 'EUR' };
  renderPos({ ...srv.routes, 'GET /pos/terminal': { ...srv.routes['GET /pos/terminal'] as TerminalHome, terminal: eur }, 'GET /pos/menu/terminal': { ...pkg, terminal: eur } });
  fireEvent.contextMenu(await screen.findByRole('button', { name: /^Masa 1, Açık/ }));
  const menu = await screen.findByRole('dialog', { name: 'Salon · Masa 1' });
  expect.soft(menu).toHaveTextContent('€30,00');
  await userEvent.click(within(menu).getByRole('menuitem', { name: /^Masa birleştir/ }));
  const pick = await screen.findByRole('dialog', { name: 'Hangi adisyonla birleştirilsin?' });
  const target = await within(pick).findByRole('button', { name: /^Masa 2, Açık/ });
  expect.soft(target).toHaveAccessibleName(/€60,00/);
  await userEvent.click(target);
  expect(await screen.findByTestId('merge-summary')).toHaveTextContent('€90,00');
});

it('salon para birimi yönetici eşiğinde ve rol sınırında da korunur', async () => {
  const { approvalHint } = await import('../../lib/posTicketOps');
  const ops = baseOps({ rules: [{ action: 'DISCOUNT', threshold: 5000 }], limit: {
    maxDiscountPercent: null, maxDiscountAmount: 2000, maxTreatDaily: null,
    maxVoidCountDaily: null, maxVoidAmountDaily: null, maxPriceDropPercent: null } });
  expect.soft(approvalHint(ops, 'DISCOUNT', 6000, undefined, 'EUR')).toContain('€50,00');
  expect(approvalHint(ops, 'DISCOUNT', 3000, undefined, 'USD')).toContain('$20,00');
});

describe('İndirimde kişi ve referans', () => {
  async function dialog(loadStaff: () => Promise<{ id: string; name: string }[]>) {
    const { DiscountDialog } = await import('./DiscountDialog');
    const ops = baseOps({ discounts: [
      { id: 'a', name: 'Personel', type: 'PERCENT', value: 1000, scope: 'ANY', staffRequired: true, referenceRequired: true },
      { id: 'b', name: 'Belge', type: 'PERCENT', value: 2000, scope: 'ANY', referenceRequired: true },
      { id: 'c', name: 'Genel', type: 'PERCENT', value: 500, scope: 'ANY' },
    ] });
    const submit = vi.fn().mockResolvedValue(undefined);
    render(<DiscountDialog title="İndirim" scope="TICKET" base={5000} ops={ops} settings={DEFAULT_SETTINGS}
      loadStaff={loadStaff} onClose={() => {}} onSubmit={submit} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Tanımlı' }));
    return { submit, pick: (name: RegExp) => fireEvent.click(screen.getByRole('radio', { name })),
      apply: () => fireEvent.click(screen.getByRole('button', { name: /^İndirim uygula/ })) };
  }

  it('listeyi yalnız gerektiğinde alır, kişi ve dolu referans olmadan göndermez', async () => {
    const load = vi.fn().mockResolvedValue([{ id: 'm5', name: 'Ece' }]);
    const { submit, pick, apply } = await dialog(load);
    pick(/^Genel,/);
    expect(load).not.toHaveBeenCalled();
    pick(/^Personel,/);
    await screen.findByRole('option', { name: 'Ece' });
    apply();
    expect(submit).not.toHaveBeenCalled();
    fireEvent.change(screen.getByRole('combobox', { name: /Personel/ }), { target: { value: 'm5' } });
    const ref = screen.getByRole('textbox', { name: /Referans/ });
    fireEvent.change(ref, { target: { value: '   ' } });
    fireEvent.keyDown(ref, { key: 'Enter' });
    expect(submit).not.toHaveBeenCalled();
    fireEvent.change(ref, { target: { value: '  K-27 ' } });
    apply();
    await waitFor(() => expect(submit).toHaveBeenCalledWith({ discountId: 'a', discountStaffId: 'm5', discountReference: 'K-27' }, null, null));
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('liste alınamazsa tekrar dener, tür değişiminde kişi ve referansı taşımaz', async () => {
    const load = vi.fn().mockRejectedValueOnce(new Error('kapalı')).mockResolvedValue([{ id: 'm5', name: 'Ece' }]);
    const { submit, pick, apply } = await dialog(load);
    pick(/^Personel,/);
    fireEvent.click(await screen.findByRole('button', { name: 'Tekrar dene' }));
    await screen.findByRole('option', { name: 'Ece' });
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'm5' } });
    fireEvent.change(screen.getByRole('textbox', { name: /Referans/ }), { target: { value: 'eski' } });
    pick(/^Belge,/);
    expect(screen.getByRole('textbox', { name: /Referans/ })).toHaveValue('');
    apply();
    expect(submit).not.toHaveBeenCalled();
    pick(/^Genel,/);
    apply();
    await waitFor(() => expect(submit).toHaveBeenCalledWith({ discountId: 'c' }, null, null));
  });
});

it('kalem indiriminde terminalin döndürdüğü üyelik ve 60 karakterlik referans birlikte gönderilir', async () => {
  const ops = baseOps({ discounts: [{ id: 'd1', name: 'Çalışan', type: 'PERCENT', value: 1000, scope: 'ANY',
    staffRequired: true, referenceRequired: true }] });
  const srv = opsServer({ ops });
  const path = '/pos/terminal/discount-staff';
  const api = renderPos({ ...srv.routes, ['GET ' + path]: { staff: [{ membershipId: 'm-ece', name: 'Ece' }] } });
  await openTable1(api);
  await openLineTools('Çay');
  await userEvent.click(screen.getByRole('button', { name: 'Çay işlemleri' }));
  await userEvent.click(within(await screen.findByRole('dialog', { name: 'Çay' })).getByRole('menuitem', { name: 'İndirim' }));
  const dlg = within(await screen.findByRole('dialog', { name: 'Çay: indirim' }));
  fireEvent.click(dlg.getByRole('tab', { name: 'Tanımlı' }));
  expect(api.find('GET', path)).toHaveLength(0);
  fireEvent.click(dlg.getByRole('radio', { name: /^Çalışan,/ }));
  await dlg.findByRole('option', { name: 'Ece' });
  fireEvent.change(dlg.getByRole('combobox', { name: /Personel/ }), { target: { value: 'm-ece' } });
  const ref = dlg.getByRole('textbox', { name: /Referans/ });
  expect(ref).toHaveAttribute('maxlength', '60');
  fireEvent.change(ref, { target: { value: 'a'.repeat(61) } });
  fireEvent.click(dlg.getByRole('button', { name: /^İndirim uygula/ }));
  expect(srv.cmds.some(c => c.body.type === 'DISCOUNT')).toBe(false);
  fireEvent.change(ref, { target: { value: 'a'.repeat(60) } });
  fireEvent.click(dlg.getByRole('button', { name: /^İndirim uygula/ }));
  await waitFor(() => expect(srv.cmds.at(-1)?.body).toMatchObject({
    type: 'DISCOUNT', lineId: 'l-cay', discountId: 'd1', discountStaffId: 'm-ece', discountReference: 'a'.repeat(60),
  }));
  expect(api.find('GET', path)).toHaveLength(1);
});

it('toplu indirim geç gelen personeli yeni seçime taşımaz, tekrar dokununca iki komut göndermez', async () => {
  const { BulkLinesDialog } = await import('./BulkLinesDialog');
  const ticket = ticketOf({ lines: [
    line({ id: 'a', name: 'Çay', menuItemId: ITEM_CAY, unitPrice: 1000 }),
    line({ id: 'b', name: 'Tost', menuItemId: ITEM_TOST, unitPrice: 9000 }),
  ] });
  const ops = baseOps({ discounts: ['Öğle', 'Akşam'].map(name => ({
    id: name, name, type: 'PERCENT', value: 500, scope: 'ANY', staffRequired: true, referenceRequired: true,
  })) });
  let finish!: (people: { id: string; name: string }[]) => void;
  const load = vi.fn().mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
    .mockResolvedValue([{ id: 'u2', name: 'İpek' }]);
  const submit = vi.fn().mockImplementation(() => new Promise(() => {}));
  render(<BulkLinesDialog ticket={ticket} ops={ops} settings={DEFAULT_SETTINGS} loadStaff={load}
    blocked={null} onClose={() => {}} submit={submit} />);
  for (const name of [/Çay/, /Tost/]) fireEvent.click(screen.getByRole('checkbox', { name }));
  fireEvent.click(screen.getByRole('button', { name: 'İndirim uygula' }));
  fireEvent.click(screen.getByRole('tab', { name: 'Tanımlı' }));
  fireEvent.click(screen.getByRole('radio', { name: /^Öğle,/ }));
  fireEvent.click(screen.getByRole('radio', { name: /^Akşam,/ }));
  await screen.findByRole('option', { name: 'İpek' });
  await act(async () => { finish([{ id: 'u1', name: 'Ece' }]); });
  expect(screen.queryByRole('option', { name: 'Ece' })).toBeNull();
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'u2' } });
  fireEvent.change(screen.getByRole('textbox', { name: /Referans/ }), { target: { value: ' R-1 ' } });
  const save = screen.getByRole('button', { name: /^İndirim uygula/ });
  fireEvent.click(save);
  expect(save).toBeDisabled();
  fireEvent.click(save);
  expect(submit).toHaveBeenCalledTimes(1);
  expect(submit.mock.calls[0][0]).toEqual({ type: 'DISCOUNT', lineIds: ['a', 'b'], discountId: 'Akşam', discountStaffId: 'u2', discountReference: 'R-1' });
});

it.each([false, true])('ürünün geç yanıtında adisyon indirimini yalnız kendi tek sürüm artışında korur (arada değişiklik %s)', async changed => {
  const ops = baseOps({ discounts: [{ id: 'd1', name: 'Çalışan', type: 'PERCENT', value: 1000, scope: 'ANY', staffRequired: true, referenceRequired: true }] });
  const srv = opsServer({ ops });
  const key = 'POST /pos/tickets/tk-1/commands';
  const apply = srv.routes[key] as (r: FakeRequest) => unknown;
  let finish!: () => void;
  const wait = new Promise<void>(resolve => { finish = resolve; });
  const api = renderPos({ ...srv.routes, 'GET /pos/terminal/discount-staff': { staff: [{ membershipId: 'm-ece', name: 'Ece' }] },
    [key]: async (req: FakeRequest) => {
      if (req.body.type === 'ADD_ITEM') {
        await wait;
        if (changed) srv.tickets['tk-1'].version++;
      }
      return apply(req);
    } });
  await openTable1(api);
  fireEvent.click(screen.getByRole('button', { name: /^Tost, ₺60,00/ }));
  await openBasketTools();
  fireEvent.click(screen.getByRole('button', { name: 'Adisyon işlemleri' }));
  fireEvent.click(within(await screen.findByRole('dialog', { name: 'Adisyon işlemleri' })).getByRole('menuitem', { name: /^Adisyon indirimi/ }));
  const dlg = within(await screen.findByRole('dialog', { name: /^Adisyon #.*: indirim/ }));
  fireEvent.click(dlg.getByRole('tab', { name: 'Tanımlı' }));
  fireEvent.click(dlg.getByRole('radio', { name: /^Çalışan,/ }));
  await dlg.findByRole('option', { name: 'Ece' });
  fireEvent.change(dlg.getByRole('combobox'), { target: { value: 'm-ece' } });
  fireEvent.change(dlg.getByRole('textbox', { name: /Referans/ }), { target: { value: 'A-1' } });
  const save = dlg.getByRole('button', { name: /^İndirim uygula/ });
  expect(save).toBeDisabled();
  expect(save).toHaveTextContent('₺3,00');
  await act(async () => { finish(); });
  await waitFor(() => expect(srv.cmds.some(x => x.body.type === 'ADD_ITEM')).toBe(true));
  if (changed) {
    await dlg.findByText(/Adisyon değişti.*yeniden/);
    expect(save).toBeDisabled();
  } else {
    await waitFor(() => expect(save).toBeEnabled());
    expect(save).toHaveTextContent('₺9,00');
    expect(dlg.getByRole('combobox')).toHaveValue('m-ece');
    expect(dlg.getByRole('textbox', { name: /Referans/ })).toHaveValue('A-1');
    fireEvent.click(save);
    await waitFor(() => expect(srv.cmds.at(-1)?.body).toMatchObject({ type: 'DISCOUNT', discountStaffId: 'm-ece', discountReference: 'A-1' }));
  }
}, 30000);

it.each([1, 1.5, 2])('ikram ödenen adede dokunmaz (ödenen %s)', async paidQuantity => {
  const srv = opsServer({ lines: [line({ quantity: 2, paidQuantity, paidAmount: paidQuantity * 1500 })] });
  await openTable1(renderPos(srv.routes));
  await openLineTools('Çay');
  await userEvent.click(screen.getByRole('button', { name: 'Çay işlemleri' }));
  const menu = within(await screen.findByRole('dialog', { name: 'Çay' }));
  const item = menu.getByRole('menuitem', { name: /^İkram/ });
  expect(menu.getByRole('menuitem', { name: /^Fiyat değiştir/ })).toBeDisabled();
  expect(menu.getByRole('menuitem', { name: /^İndirim/ })).toBeDisabled();
  for (const name of [/^İptal/, /^Zayi/]) {
    const choice = menu.getByRole('menuitem', { name });
    if (paidQuantity === 2) expect(choice).toBeDisabled();
    else expect(choice).toBeEnabled();
  }
  if (paidQuantity === 2) {
    expect(item).toBeDisabled();
    return;
  }
  await userEvent.click(item);
  const dlg = within(await screen.findByRole('dialog', { name: 'Çay: ikram' }));
  expect(dlg.getByLabelText('İkram tutarı')).toHaveTextContent(paidQuantity === 1 ? '₺15,00' : '₺7,50');
  expect(dlg.queryByText('Tümü (2)')).toBeNull();
  await userEvent.click(dlg.getByRole('radio', { name: 'Sadık müşteri' }));
  await userEvent.click(dlg.getByRole('button', { name: /^İkram et ·/ }));
  await waitFor(() => expect(srv.cmds.filter(c => c.body.type === 'TREAT').map(c => c.body.quantity)).toEqual([2 - paidQuantity]));
});

it('ikram onay uyarısı yalnız kalan adedin güncel toplamı sınırı aşınca görünür', async () => {
  const ops = baseOps({
    usage: { day: new Intl.DateTimeFormat('en-CA', { timeZone: terminal.timezone }).format(new Date()), treatAmount: 1000, voidCount: 0, voidAmount: 0 },
    limit: { maxTreatDaily: 2499, maxVoidCountDaily: null, maxVoidAmountDaily: null, maxDiscountPercent: null, maxDiscountAmount: null, maxPriceDropPercent: null },
  });
  const srv = opsServer({ ops, lines: [line({ quantity: 2, paidQuantity: 1, paidAmount: 1500 })] });
  await openTable1(renderPos(srv.routes));
  await openLineTools('Çay');
  await userEvent.click(screen.getByRole('button', { name: 'Çay işlemleri' }));
  await userEvent.click(within(await screen.findByRole('dialog', { name: 'Çay' })).getByRole('menuitem', { name: /^İkram/ }));
  const dlg = within(await screen.findByRole('dialog', { name: 'Çay: ikram' }));
  expect(dlg.getByLabelText('İkram tutarı')).toHaveTextContent('₺15,00');
  expect(dlg.getByText(/Günlük ikram tutarı aşılacak/)).toBeVisible();
  expect(srv.cmds.filter(c => c.body.type === 'TREAT')).toHaveLength(0);
});

it.each([500, 800])('toplu seçimde ödenen kalemin kullandığı payı da hesaba katar (%i kuruş tavan)', async maxAmount => {
  const { BulkLinesDialog } = await import('./BulkLinesDialog');
  const ticket = ticketOf({ lines: [
    line({ id: 'paid', name: 'Eski', unitPrice: 1000, paidQuantity: 1, paidAmount: 500,
      discount: { type: 'PERCENT', value: 5000, name: 'Sıcak', amount: 500, maxAmount: 500, byName: null, reason: null } }),
    line({ id: 'a', name: 'Çay', unitPrice: 1000 }),
    line({ id: 'b', name: 'Kahve', unitPrice: 1000 }),
  ] });
  const ops = baseOps({ discountRateCap: true, discounts: [{ id: 'cat', name: 'Sıcak', scope: 'ANY', type: 'PERCENT', value: 0,
    categoryRates: [{ categoryId: 'c1', value: 5000 }], maxAmount }] });
  const submit = vi.fn();
  render(<BulkLinesDialog menu={{ items: [{ id: ITEM_CAY, categoryId: 'c1' }], categories: [{ id: 'c1' }] }}
    ticket={ticket} ops={ops} settings={DEFAULT_SETTINGS} blocked={null} onClose={vi.fn()} submit={submit} />);
  for (const name of [/Çay/, /Kahve/]) fireEvent.click(screen.getByRole('checkbox', { name }));
  fireEvent.click(screen.getByRole('button', { name: 'İndirim uygula' }));
  fireEvent.click(screen.getByRole('tab', { name: 'Tanımlı' }));
  fireEvent.click(screen.getByRole('radio', { name: /^Sıcak,/ }));
  if (maxAmount === 500) {
    expect(screen.getByText('Bu adisyonda indirim üst sınırı doldu.')).toBeVisible();
    expect(screen.getByRole('button', { name: 'İndirim uygula' })).toBeDisabled();
  } else {
    expect(screen.getByLabelText('Yeni tutar')).toHaveTextContent('₺17,00');
    expect(screen.getByRole('button', { name: 'İndirim uygula · −₺3,00' })).toBeEnabled();
  }
  expect(submit).not.toHaveBeenCalled();
});

it('diğer kasanın adisyon notu eski ekrandaki kayıtla ezilmez', async () => {
  const srv = opsServer();
  const path = 'POST /pos/tickets/tk-1/commands';
  const apply = srv.routes[path] as (r: FakeRequest) => unknown;
  let attempts = 0;
  srv.routes[path] = (r: FakeRequest) => {
    if (r.body.type === 'SET_TICKET_NOTE' && ++attempts === 1) {
      const fresh = { ...srv.tickets['tk-1'], version: 2, ticketNote: 'Fındık alerjisi' };
      srv.tickets['tk-1'] = fresh;
      return reply(409, { code: 'TICKET_VERSION', message: 'Adisyon değişti.', ticket: fresh });
    }
    return apply(r);
  };
  const api = renderPos({ ...srv.routes, 'GET /pos/menu/terminal': { ...pkg, notePresets: [{ id: 'n1', text: 'Acele' }] } });
  await openTable1(api);
  await openBasketTools();
  await userEvent.click(await screen.findByRole('button', { name: 'Adisyon notu ekle' }));
  const dlg = within(await screen.findByRole('dialog', { name: 'Adisyon #41: not' }));
  await userEvent.click(dlg.getByRole('button', { name: 'Acele' }));
  await userEvent.click(dlg.getByRole('button', { name: 'Kaydet' }));
  await waitFor(() => expect(attempts).toBeGreaterThan(0));
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Adisyon #41: not' })).toBeNull());
  expect(srv.tickets['tk-1'].ticketNote).toBe('Fındık alerjisi');
  expect(attempts).toBe(1);
});
