/**
 * POS-10a/10b testleri için sahte satış ekranı sunucusu (istemci kimlikli
 * açılış, clientOpId tekrarı, toplu yeniden oynatma, eşitleme raporu; POS-10b:
 * ödeme, `GET /pos/ops/:id`, kasa farkı, kuyruk özeti) ve satış ekranı.
 */
import { CacheProvider } from '@emotion/react';
import { ThemeProvider } from '@mui/material/styles';
import { render } from '@testing-library/react';
import { IDBFactory } from 'fake-indexeddb';
import { vi } from 'vitest';

import type { SalePackage, StaffSession, TerminalHome, Ticket, TicketLine } from '../../lib/pos';
import type { TerminalOps } from '../../lib/posTicketOps';
import { lineTotal } from '../../lib/pos';
import { DEFAULT_SETTINGS } from '../../lib/posFloor';
import { POS_SESSION_KEY, POS_TERMINAL_KEY } from '../../lib/posTerminal';
import { freshEmotionCache } from '../../test/emotion';
import { makeTheme } from '../../theme';

import { HubLink } from './offline/hub/link';
import { PosScreen } from './PosScreenPage';

export const terminal = { id: 'term-1', name: 'Kasa 1', branchName: 'Kadıköy', businessName: 'Yılmaz Kafe', timezone: 'Europe/Istanbul', currency: 'TRY' };
export const home: TerminalHome = {
  terminal,
  staff: [
    { membershipId: 'm-ayse', name: 'Ayşe Yılmaz', initials: 'AY', locked: false },
    { membershipId: 'm-ali', name: 'Ali Demir', initials: 'AD', locked: false },
  ],
};
export const session: StaffSession = { sessionToken: 'pss_ayse', expiresAt: new Date(Date.now() + 8 * 3600_000).toISOString(), staff: { membershipId: 'm-ayse', name: 'Ayşe Yılmaz', initials: 'AY' } };
export const ITEM_CAY = '0a000000-0000-4000-8000-000000000001';
export const ITEM_TOST = '0a000000-0000-4000-8000-000000000002';
export const pkg: SalePackage = {
  version: 'v1',
  terminal,
  categories: [{ id: 'c1', name: 'Kafe', color: null, sortOrder: 0 }],
  items: [
    { id: ITEM_CAY, categoryId: 'c1', name: 'Çay', code: null, barcode: null, price: 1500, taxRateBp: 1000, color: null, sortOrder: 0, kind: 'ITEM', groupIds: [], slots: [] },
    { id: ITEM_TOST, categoryId: 'c1', name: 'Tost', code: null, barcode: null, price: 6000, taxRateBp: 1000, color: null, sortOrder: 1, kind: 'ITEM', groupIds: [], slots: [] },
  ],
  optionGroups: [],
  notePresets: [],
  paymentMethods: [
    { id: '0b000000-0000-4000-8000-000000000001', kind: 'CASH', name: 'Nakit' },
    { id: '0b000000-0000-4000-8000-000000000002', kind: 'CARD', name: 'Kredi kartı' },
  ],
};

export type Json = Record<string, any>;

/** `GET /pos/terminal/ops`: servis yok, kampanya yok, bütün yetkiler açık. */
export const terminalOps = (o: Partial<TerminalOps> = {}): TerminalOps => ({
  reasons: {}, discounts: [], policy: { serviceChargeType: 'NONE', serviceChargeValue: 0, serviceChargeAuto: false, serviceChargeOrderTypes: [], allowedDiscountRates: [], onlyDefinedDiscounts: false },
  autoPromotions: { timezone: 'Europe/Istanbul', items: [] }, rules: [], limit: null, mergeUndoMinutes: 10,
  can: { treat: true, void: true, waste: true, discount: true, priceOverride: true, moveTable: true, mergeTable: true, moveLines: true, approve: true }, ...o,
});

/** Yeni sunucu (POS-10a): istemci kimlikli açılış, clientOpId tekrarı, toplu yeniden oynatma, eşitleme raporu. */
export function offlineServer(opts: { tables?: boolean; assignWaiter?: boolean; customItems?: boolean; appliedOps?: boolean; ticketOwner?: string | null; unsent?: boolean; replay?: boolean; allowCash?: boolean; cardLater?: boolean; drawerOpen?: boolean; ops?: Partial<TerminalOps> | null; serviceBp?: number; layout?: 'PHONE' | 'AUTO'; priceForType?: (itemId: string, typeName?: string | null) => number | undefined } = {}) {
  const tickets = new Map<string, Ticket>();
  const seen = new Map<string, Ticket>();
  /** POS-10a sunucusu: eklemenin kalemi (tekrar gelen istekte de döner). */
  const added = new Map<string, string[]>();
  /** Sunucuya ulaşan her komut (tek uç ya da toplu). */
  const applied: Json[] = [];
  const opens: Json[] = [];
  const replays: Json[][] = [];
  const reports: Json[] = [];
  /** POS-10b: kasa farkı kayıtları ve kuyruk özetleri. */
  const cashDiffs: Json[] = [];
  const queueStatus: Json[] = [];
  const net = { down: false };
  let menu = pkg;
  /** POS-8 şube kasası (nakit açık kasa ister). */
  const drawer = { open: opts.drawerOpen ?? true };
  let n = 40;
  const json = (status: number, body?: unknown) => new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const err = (status: number, code: string, message: string, extra: Json = {}) => ({ status, body: { statusCode: status, code, message, ...extra } });

  function recalc(t: Ticket): Ticket {
    const net = t.lines.reduce((s, l) => s + l.total, 0);
    const service = opts.serviceBp ? { serviceCharge: { type: 'PERCENT' as const, value: opts.serviceBp, amount: Math.round((net * opts.serviceBp) / 10_000), guestCountMissing: false } } : {};
    const total = net + (service.serviceCharge?.amount ?? 0);
    // Gerçek sunucu gibi `remaining` da döner (istemci kuyruktaki ürünlerle yeniden hesaplamalı).
    return { ...t, ...service, serviceChargeTotal: service.serviceCharge?.amount ?? 0, total, remaining: Math.max(0, total - t.payments.reduce((s, p) => s + p.amount, 0)), itemCount: t.lines.reduce((s, l) => s + l.quantity, 0) };
  }
  const remainingOf = (t: Ticket) => Math.max(0, t.total - t.payments.reduce((s, p) => s + p.amount, 0));
  /** clientOpId → ödeme satırı (aynı ödeme iki kez gelirse tek satır). */
  const paymentsByOp = new Map<string, Json>();
  function open(body: Json): { status: number; body: Json } {
    if (seen.has(body.clientOpId)) return { status: 200, body: { ticket: seen.get(body.clientOpId), duplicate: true } };
    opens.push(body);
    const id = body.id ?? `srv-${n + 1}`;
    const t: Ticket = { ...(opts.ticketOwner !== undefined && { ownerMembershipId: opts.ticketOwner }), id, number: ++n, status: 'OPEN', version: 1, orderType: 'TAKEAWAY', openedAt: new Date().toISOString(), openedByName: 'Ayşe Yılmaz', closedAt: null, closedByName: null, terminalName: 'Kasa 1', businessDate: '2026-12-13', total: 0, taxTotal: 0, paidTotal: 0, changeGiven: 0, itemCount: 0, customerLabel: null, hasSale: false, lines: [], payments: [] };
    if (opts.appliedOps) t.appliedOps = [body.clientOpId];
    tickets.set(id, t);
    seen.set(body.clientOpId, t);
    return { status: 200, body: { ticket: t, duplicate: false } };
  }
  function command(id: string, body: Json): { status: number; body: Json } {
    if (seen.has(body.clientOpId)) return { status: 200, body: { ticket: seen.get(body.clientOpId), duplicate: true, ...(added.has(body.clientOpId) ? { addedLineIds: added.get(body.clientOpId) } : {}) } };
    const t = tickets.get(id);
    if (!t) return err(404, 'TICKET_NOT_FOUND', 'Adisyon bulunamadı.');
    if (t.status !== 'OPEN') return err(409, 'TICKET_CLOSED', 'Bu adisyon ödenip kapanmış.', { ticket: t });
    if (body.version !== t.version) return err(409, 'TICKET_VERSION', 'Adisyon başka bir işlemle değişti; güncel hali yüklendi.', { ticket: t });
    applied.push({ ticketId: id, ...body });
    let lines = [...t.lines];
    if (body.type === 'ADD_ITEM' && body.customItem) {
      const { name, price, taxRateBp } = body.customItem;
      const quantity = body.quantity ?? 1;
      const total = lineTotal(price, quantity);
      const lineId = 'custom-' + body.clientOpId;
      lines.push({ id: lineId, menuItemId: null, kind: 'ITEM', name, code: null, categoryName: null,
        unitPrice: price, quantity, total, taxRateBp, addedByName: 'Ayşe Yılmaz', note: body.note ?? null,
        configKey: null, children: [], displayUnitPrice: price, displayTotal: total });
      added.set(body.clientOpId, [lineId]);
    } else if (body.type === 'ADD_ITEM') {
      const base = menu.items.find((i) => i.id === body.menuItemId)!;
      const item = { ...base, price: opts.priceForType?.(base.id, t.typeName) ?? base.price };
      const i = lines.findIndex((l) => l.menuItemId === item.id && l.unitPrice === item.price);
      const qty = (i >= 0 ? lines[i].quantity : 0) + (body.quantity ?? 1);
      const line: TicketLine = { ...(opts.unsent ? { sent: false } : {}), id: i >= 0 ? lines[i].id : `line-${item.id.slice(-1)}${opts.priceForType ? '-' + item.price : ''}`, menuItemId: item.id, kind: 'ITEM', name: item.name, code: null, categoryName: null, unitPrice: item.price, quantity: qty, total: lineTotal(item.price, qty), taxRateBp: 1000, addedByName: 'Ayşe Yılmaz', note: null, configKey: null, children: [], displayUnitPrice: item.price, displayTotal: lineTotal(item.price, qty) };
      if (i >= 0) lines[i] = line;
      else lines.push(line);
      added.set(body.clientOpId, [line.id]);
    } else if (body.type === 'SET_QUANTITY') lines = lines.map((l) => (l.id === body.lineId ? { ...l, quantity: body.quantity, total: lineTotal(l.unitPrice, body.quantity), displayTotal: lineTotal(l.unitPrice, body.quantity) } : l));
    else if (body.type === 'SET_NOTE') lines = lines.map(l => l.id === body.lineId ? { ...l, note: body.note } : l);
    else if (body.type === 'REMOVE_LINE') lines = lines.filter((l) => l.id !== body.lineId);
    else if (body.type === 'PAY') {
      const remaining = remainingOf(t);
      if (body.expectedRemaining !== undefined && body.expectedRemaining !== remaining) {
        applied.pop();
        return err(409, 'POS_OFFLINE_PAY_STALE', 'Adisyonun kalanı değişti.', { ticket: t, remaining, expectedRemaining: body.expectedRemaining, amount: body.amount, total: t.total });
      }
      if (body.amount > remaining) {
        applied.pop();
        return err(400, 'POS_PAYMENT_AMOUNT', 'Ödeme tutarı kalan tutardan fazla.', { ticket: t });
      }
      const pm = menu.paymentMethods.find((p) => p.id === body.paymentMethodId)!;
      if (pm.kind === 'CASH' && !drawer.open) {
        applied.pop();
        return err(409, 'DRAWER_REQUIRED', 'Nakit işlem için kasayı başlatın.');
      }
      const tendered = pm.kind === 'CASH' ? (body.tendered ?? body.amount) : null;
      const change = tendered !== null ? tendered - body.amount : 0;
      const offline = body.expectedRemaining !== undefined;
      const payment = { status: 'SUCCESS', paymentMethodId: pm.id, id: `pay-${paymentsByOp.size + 1}`, kind: pm.kind, name: pm.name, amount: body.amount, tendered, change, takenByName: 'Ayşe Yılmaz', createdAt: new Date().toISOString(), offline, matchStatus: body.matchLater ? 'UNMATCHED' : null };
      paymentsByOp.set(body.clientOpId, payment);
      const payments = [...t.payments, payment] as Ticket['payments'];
      const paidTotal = payments.reduce((s, p) => s + p.amount, 0);
      const done = paidTotal >= t.total;
      const next: Ticket = { ...t, payments, paidTotal, remaining: Math.max(0, t.total - paidTotal), changeGiven: (t.changeGiven ?? 0) + change, version: t.version + 1, ...(done ? { status: 'PAID', closedAt: body.clientAt ?? new Date().toISOString(), closedByName: 'Ayşe Yılmaz' } : {}) };
      if (opts.appliedOps) next.appliedOps = [...(t.appliedOps ?? []), body.clientOpId];
      tickets.set(id, next);
      seen.set(body.clientOpId, next);
      return { status: 200, body: { ticket: next, duplicate: false } };
    }
    const next = recalc({ ...t, ...(body.type === 'SET_INFO' && 'typeName' in body ? { typeName: body.typeName } : {}), lines, version: t.version + 1 });
    if (opts.appliedOps) next.appliedOps = [...(t.appliedOps ?? []), body.clientOpId];
    tickets.set(id, next);
    seen.set(body.clientOpId, next);
    return { status: 200, body: { ticket: next, duplicate: false, ...(added.has(body.clientOpId) ? { addedLineIds: added.get(body.clientOpId) } : {}) } };
  }

  const ctl: { loseResponses: () => boolean } = { loseResponses: () => false };
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const res = await handle(input, init);
    // Yanıt yolda kaybolur (istek sunucuda uygulandı): ağ hatası gibi.
    const path = new URL(String(input), 'http://test.local').pathname;
    if (ctl.loseResponses() && (path.endsWith('/replay') || path.endsWith('/commands'))) {
      net.down = true;
      throw new TypeError('Failed to fetch');
    }
    return res;
  }) as typeof fetch;
  const handle = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://test.local');
    const path = url.pathname.replace(/^\/api/, '');
    const method = (init?.method ?? 'GET').toUpperCase();
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    if (net.down) throw new TypeError('Failed to fetch');
    if (path === '/health') return json(200, { ok: true });
    if (path === '/pos/stream') return json(404, {});
    if (opts.tables && path === '/pos/floor') return json(200, {
      serverNow: new Date().toISOString(), settingsVersion: 'v', dayClosed: false, quickTickets: [],
      areas: [{ id: 'a1', name: 'Salon', gridCols: 4, gridRows: 3, showPlan: false, colorRules: [], fixtures: [],
        tables: [{ id: 'tb-4', name: 'Masa 4', shape: 'RECT', x: 1, y: 0, w: 1, h: 1, rotation: 0, seats: 4, dirtyAt: null, state: 'EMPTY', minutesOpen: null, tickets: [] }, { id: 'tb-3', name: 'Masa 3', shape: 'RECT', x: 0, y: 0, w: 1, h: 1, rotation: 0, seats: 4,
          dirtyAt: null, state: 'EMPTY', minutesOpen: null, tickets: [] }] }],
    });
    if (opts.tables && path === '/pos/terminal') return json(200, { ...home, settings: {
      role: 'CASHIER', roleLabel: 'Kasa', profile: null, bridge: null, source: {}, version: 'v',
      ...(opts.assignWaiter && { can: { takeover: true, stockOut: true, assignWaiter: true } }),
      settings: { ...DEFAULT_SETTINGS, askGuestCount: false, askCustomerName: false, tableSales: true, quickSales: true, startPage: 'QUICK' },
      offline: { enabled: true, maxMinutes: 240, allowCash: true },
    } });
    if (method === 'GET' && path === '/pos/terminal') return json(200, opts.layout ? { ...home, settings: { role: 'CASHIER', roleLabel: 'Kasa', profile: null, bridge: null, settings: { ...DEFAULT_SETTINGS, tableSales: false, quickSales: true, startPage: 'QUICK', customItems: !!opts.customItems, layout: opts.layout }, source: {}, version: 'telefon', offline: { enabled: true, maxMinutes: 240, allowCash: true } } } : opts.allowCash === false ? { ...home, settings: { role: 'CASHIER', roleLabel: 'Kasa', profile: null, bridge: null, settings: { ...DEFAULT_SETTINGS, tableSales: false, quickSales: true, startPage: 'QUICK' }, source: {}, version: 'nakitsiz', offline: { enabled: true, maxMinutes: 240, allowCash: false } } } : home);
    if (method === 'GET' && path === '/pos/terminal/ops' && opts.ops !== null) return json(200, terminalOps(opts.ops));
    if (method === 'GET' && path === '/pos/menu/terminal') return json(200, menu);

    if (method === 'POST' && path === '/pos/session') return body.pin === '1234' ? json(200, { ...session, staff: { ...session.staff, membershipId: body.membershipId } }) : json(401, { statusCode: 401, code: 'POS_PIN_INVALID', attemptsLeft: 4, message: 'PIN hatalı. 4 deneme hakkınız kaldı.' });
    if (method === 'GET' && path === '/pos/tickets') return json(200, [...tickets.values()].filter((t) => t.status === 'OPEN'));
    if (method === 'POST' && path === '/pos/tickets') {
      const r = open(body);
      return json(r.status, r.body);
    }
    if (method === 'GET' && path === '/pos/drawers/status') return json(200, { open: drawer.open });
    if (method === 'POST' && path === '/pos/terminal/queue-status') {
      queueStatus.push(body);
      return json(201, { ok: true });
    }
    if (method === 'POST' && path === '/pos/offline/cash-diffs') {
      cashDiffs.push(body);
      return json(201, { id: `diff-${cashDiffs.length}`, ...body });
    }
    const op = /^\/pos\/ops\/([^/]+)$/.exec(path);
    if (method === 'GET' && op) {
      const opId = decodeURIComponent(op[1]);
      const t = seen.get(opId);
      if (!t) return json(200, { clientOpId: opId, applied: false, cashDiff: null, print: null });
      const now = tickets.get(t.id) ?? t;
      return json(200, { clientOpId: opId, applied: true, ticketId: t.id, ticket: now, payment: paymentsByOp.get(opId) ?? null, cashDiff: null, print: null });
    }
    if (method === 'POST' && path === '/pos/terminal/sync-reports') {
      reports.push(body);
      return json(201, { ok: true });
    }
    if (method === 'POST' && path === '/pos/replay') {
      if (!opts.replay) return json(404, { statusCode: 404, message: 'Cannot POST /pos/replay' });
      replays.push(body.ops);
      const failed = new Set<string>();
      const results = body.ops.map((op: Json) => {
        const opId = op.body.clientOpId;
        const tid = op.kind === 'OPEN' ? op.body.id : op.ticketId;
        if (failed.has(tid)) return { opId, status: 'skipped' };
        const r = op.kind === 'OPEN' ? open(op.body) : command(op.ticketId, op.body);
        if (r.status !== 200) {
          failed.add(tid);
          return { opId, status: 'error', error: { status: r.status, code: r.body.code, message: r.body.message, details: r.body } };
        }
        return { opId, status: r.body.duplicate ? 'duplicate' : 'ok', ticket: r.body.ticket, ...(r.body.addedLineIds ? { addedLineIds: r.body.addedLineIds } : {}) };
      });
      return json(200, { results });
    }
    const m = /^\/pos\/tickets\/([^/]+)(\/commands)?$/.exec(path);
    if (m && method === 'GET' && !m[2]) {
      const t = tickets.get(m[1]);
      return t ? json(200, t) : json(404, { statusCode: 404, code: 'TICKET_NOT_FOUND', message: 'Adisyon bulunamadı.' });
    }
    if (m && method === 'POST' && m[2]) {
      const r = command(m[1], body);
      return json(r.status, r.body);
    }
    return json(404, { message: 'Not Found' });
  };

  return {
    fetchImpl,
    set menu(value: SalePackage) { menu = value; },
    set loseResponses(fn: () => boolean) {
      ctl.loseResponses = fn;
    },
    net,
    drawer,
    tickets,
    applied,
    opens,
    replays,
    reports,
    cashDiffs,
    queueStatus,
    /** clientOpId → sunucudaki ödeme satırı. */
    paymentsByOp,
    /** Başka cihazdan gelen komut (sürüm sunucudakiyle). */
    otherDevice(id: string, body: Json) {
      return command(id, { clientOpId: crypto.randomUUID(), version: tickets.get(id)!.version, ...body });
    },
    /** Başka cihazda kapandı. */
    close(id: string) {
      const t = tickets.get(id)!;
      tickets.set(id, { ...t, status: 'PAID', version: t.version + 1 });
    },
  };
}

export function renderPos(srv: ReturnType<typeof offlineServer>, opts: { signedIn?: boolean; paired?: boolean; factory?: IDBFactory } = {}) {
  if (opts.paired !== false) localStorage.setItem(POS_TERMINAL_KEY, 'ipt_device');
  if (opts.signedIn) sessionStorage.setItem(POS_SESSION_KEY, JSON.stringify(session));
  return render(
    <CacheProvider value={freshEmotionCache()}>
      <ThemeProvider theme={makeTheme('light')}>
        <PosScreen
          fetchImpl={srv.fetchImpl}
          retryDelays={[5]}
          liveBackoffMs={[50, 50]}
          idbFactory={opts.factory ?? new IDBFactory()}
          pinIterations={1000}
          connectivity={{ failRetryMs: 20, offlineProbeMs: 40, onlineProbeMs: 60_000 }}
        />
      </ThemeProvider>
    </CacheProvider>,
  );
}


/**
 * §24 ekran testleri: ikinci kasanın ana kasa bağlantısı (`HubLink`) sınırında taklit
 * edilir. Yol `hub`; ayırma (`payCheck`) verilen yanıtı döner, kesin kayıt (`sendPay`) kaydedilir.
 */
export function stubHub(answer: (id: string) => Awaited<ReturnType<HubLink['payCheck']>>) {
  const checks: unknown[] = [];
  const sent: string[] = [];
  vi.spyOn(HubLink.prototype, 'route', 'get').mockReturnValue('hub');
  vi.spyOn(HubLink.prototype, 'payCheck').mockImplementation(async (e) => {
    checks.push(e.cmd);
    return answer(e.ticketId);
  });
  vi.spyOn(HubLink.prototype, 'sendPay').mockImplementation(async (opId) => {
    sent.push(opId);
  });
  return { checks, sent, restore: () => vi.restoreAllMocks() };
}
