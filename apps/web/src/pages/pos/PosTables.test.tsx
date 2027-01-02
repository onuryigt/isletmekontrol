import { terminalOps } from './offlineTestKit';
import { openBasketTools } from './ticketPanelTestTools';
/**
 * POS-3 satış ekranı: masa planı, masa açma, kira (kilit) ve devralma,
 * sipariş terminali, canlı akış (olay, yeniden bağlanma, kopma), tükendi.
 */
import { CacheProvider } from '@emotion/react';
import { ThemeProvider } from '@mui/material/styles';
import { IDBFactory } from 'fake-indexeddb';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { SalePackage, StaffSession, TerminalHome, Ticket } from '../../lib/pos';
import { colorFor, DEFAULT_SETTINGS, sortTables, ticketWarnings, type FloorTable, type FloorView, layoutProblem, lockedByOther, matchTable, minutesSince, openMinutes, serverClock, tableState, type TerminalSettings } from '../../lib/posFloor';
import { POS_SESSION_KEY, POS_TERMINAL_KEY, writeCachedPackage } from '../../lib/posTerminal';
import { freshEmotionCache } from '../../test/emotion';
import { type FakeRequest, fakeApi, reply, type Route } from '../../test/fakeApi';
import { makeTheme } from '../../theme';
import { connectLive, parseSse } from './liveStream';
import { PosScreen } from './PosScreenPage';

afterEach(() => {
  sessionStorage.clear();
  localStorage.clear();
});

// ---- Saf mantık ----

describe('masa durumu, renk eşiği, arama (posFloor)', () => {
  const t = (o: Partial<{ itemCount: number; billRequestedAt: string | null; payingAt: string | null }> = {}) => ({ itemCount: 0, billRequestedAt: null, payingAt: null, ...o });
  it('altı durum ve çoklu adisyonda en ileri durum', () => {
    expect(tableState([], null)).toBe('EMPTY');
    expect(tableState([], '2026-12-13T10:00:00Z')).toBe('DIRTY');
    expect(tableState([t()], null)).toBe('WAITING');
    expect(tableState([t({ itemCount: 1 })], null)).toBe('OPEN');
    expect(tableState([t({ itemCount: 1 }), t({ billRequestedAt: 'x' })], null)).toBe('BILL');
    expect(tableState([t({ payingAt: 'x' })], null)).toBe('PAYING');
  });
  it('30/60 dk eşikli renk (saat sahte)', () => {
    const rules = [
      { minutes: 30, color: '#E6A700' },
      { minutes: 60, color: '#D14343' },
    ];
    const opened = '2026-12-13T12:00:00Z';
    const at = (min: number) => Date.parse(opened) + min * 60_000;
    expect(colorFor(openMinutes([{ openedAt: opened }], at(29)), rules)).toBeNull();
    expect(colorFor(openMinutes([{ openedAt: opened }], at(30)), rules)).toBe('#E6A700');
    expect(colorFor(openMinutes([{ openedAt: opened }], at(61)), rules)).toBe('#D14343');
    expect(colorFor(null, rules)).toBeNull();
  });
  it('sunucu saati farkı ve süre', () => {
    const clock = serverClock('2026-12-13T12:00:00.000Z', Date.parse('2026-12-13T11:50:00.000Z'));
    expect(clock(Date.parse('2026-12-13T11:50:00.000Z'))).toBe(Date.parse('2026-12-13T12:00:00.000Z'));
    expect(minutesSince('2026-12-13T11:00:00Z', Date.parse('2026-12-13T12:15:30Z'))).toBe(75);
  });
  it('masa arama: numara tam eşleşir, metin bölümle', () => {
    const area = { name: 'Bahçe' };
    expect(matchTable({ name: 'Masa 3' }, area, '3')).toBe(true);
    expect(matchTable({ name: 'Masa 13' }, area, '3')).toBe(false);
    expect(matchTable({ name: 'Masa 3' }, area, 'bahçe 3')).toBe(true);
  });
  it('kira personel bazlı ve süreli', () => {
    const lock = { membershipId: 'm-ali', name: 'Ali', terminalId: 'x', terminalName: 'El 1', since: null, expiresAt: '2026-12-13T12:01:00Z' };
    expect(lockedByOther(lock, 'm-ayse', Date.parse('2026-12-13T12:00:00Z'))).toBe(true);
    expect(lockedByOther(lock, 'm-ali', Date.parse('2026-12-13T12:00:00Z'))).toBe(false);
    expect(lockedByOther(lock, 'm-ayse', Date.parse('2026-12-13T12:02:00Z'))).toBe(false);
  });
  it('yerleşim denetimi döndürülmüş masayı hesaba katar', () => {
    expect(layoutProblem({ cols: 4, rows: 2 }, [{ name: 'A', x: 0, y: 0, w: 2, h: 1, rotation: 90 }])).toBeNull();
    expect(layoutProblem({ cols: 4, rows: 2 }, [{ name: 'A', x: 0, y: 1, w: 2, h: 1, rotation: 90 }])).toMatch(/taşıyor/);
  });
});

describe('anomali, sıralama ve süzgeç (posFloor)', () => {
  const N = Date.parse('2026-12-13T12:00:00Z');
  const tk = (o: Partial<FloorTable['tickets'][number]>) => ({ id: 'x', number: 1, version: 1, tableId: null, total: 1000, itemCount: 1, guestCount: null, customerName: null, customerLabel: null, waiterMembershipId: null, waiterName: null, openedAt: '2026-12-13T11:00:00Z', openedByName: 'A', lastOrderAt: null, billRequestedAt: null, payingAt: null, lock: null, ...o });
  it('12 saatten uzun açık, eksi toplam, kalemli sıfır toplam uyarı verir', () => {
    expect(ticketWarnings(tk({}), N)).toEqual([]);
    expect(ticketWarnings(tk({ openedAt: '2026-12-12T17:00:00Z', total: -500 }), N)).toEqual(['STALE', 'NEGATIVE']);
    expect(ticketWarnings(tk({ total: 0, itemCount: 2 }), N)).toEqual(['ZERO']);
    expect(ticketWarnings(tk({ total: 0, itemCount: 0 }), N)).toEqual([]);
    const due = (ms: number) => ({ courseDueAt: new Date(N + ms).toISOString() });
    expect(ticketWarnings(tk(due(60_000)), N)).toEqual([]);
    expect(ticketWarnings(tk(due(0)), N)).toEqual(['COURSE']);
    expect(ticketWarnings(tk({ ...due(0), hidden: true }), N)).toEqual([]);
  });
  it('sıralama kararlı; süzgeç dolu/boş/hesap/uyarılı', () => {
    const rows = [
      { t: table({ id: '1', name: 'M1' }) },
      { t: table({ id: '2', name: 'M2', tickets: [tk({ total: 5000, lastOrderAt: '2026-12-13T11:50:00Z' })] }) },
      { t: table({ id: '3', name: 'M3', tickets: [tk({ total: 9000, openedAt: '2026-12-13T09:00:00Z', billRequestedAt: 'x' })] }) },
      { t: table({ id: '4', name: 'M4', tickets: [tk({ total: -100, openedAt: '2026-12-12T10:00:00Z' })] }) },
    ];
    const names = (sort: Parameters<typeof sortTables>[1], filter: Parameters<typeof sortTables>[2] = 'ALL') => sortTables(rows, sort, filter, N).map((r) => r.t.name);
    expect(names('DEFAULT')).toEqual(['M1', 'M2', 'M3', 'M4']);
    expect(names('STATE')).toEqual(['M3', 'M2', 'M4', 'M1']);
    expect(names('TOTAL')).toEqual(['M3', 'M2', 'M1', 'M4']);
    expect(names('OPEN_LONGEST')).toEqual(['M4', 'M3', 'M2', 'M1']);
    expect(names('LAST_ORDER')[0]).toBe('M2');
    expect(names('DEFAULT', 'OPEN')).toEqual(['M2', 'M3', 'M4']);
    expect(names('DEFAULT', 'EMPTY')).toEqual(['M1']);
    expect(names('DEFAULT', 'BILL')).toEqual(['M3']);
    expect(names('DEFAULT', 'ALERT')).toEqual(['M4']);
  });
});

describe('canlı akış (liveStream)', () => {
  it('SSE ayrıştırma: yarım blok bekletilir, yorum atlanır', () => {
    const r = parseSse('retry: 3000\n\n: ping\n\nevent: ticket\ndata: {"ticketId":"t1"}\n\nevent: fl');
    expect(r.events).toEqual([{ event: 'ticket', data: '{"ticketId":"t1"}' }]);
    expect(r.rest).toBe('event: fl');
  });

  it('kopunca yoklamaya düşer, yeniden bağlanınca tazeleme ister; 401 kalıcıdır', async () => {
    const statuses: string[] = [];
    const events: string[] = [];
    let call = 0;
    let fatal: unknown = null;
    const fetchImpl = (async () => {
      call++;
      if (call === 1) return sse(['event: hello\ndata: {}\n\n', 'event: ticket\ndata: {"ticketId":"t1","version":2}\n\n']); // sonra kapanır
      if (call === 2) throw new TypeError('ağ yok');
      if (call === 3) return sse(['event: hello\ndata: {}\n\n'], true);
      return new Response(JSON.stringify({ statusCode: 401, code: 'POS_SESSION_REQUIRED', message: 'x' }), { status: 401 });
    }) as typeof fetch;
    const stop = connectLive({ fetchImpl, headers: () => ({}), onEvent: (e) => events.push(e.type), onStatus: (s) => statuses.push(s), onReconnected: () => events.push('reconnected'), onFatal: (e) => (fatal = e), backoffMs: [1, 1, 1] });
    await waitFor(() => expect(events).toContain('reconnected'));
    expect(events.slice(0, 2)).toEqual(['hello', 'ticket']);
    expect(statuses).toContain('polling');
    expect(statuses[statuses.length - 1]).toBe('live');
    stop();
    expect(fatal).toBeNull();

    // Kalıcı hata: yeniden denenmez.
    const calls: number[] = [];
    let f2: unknown = null;
    const stop2 = connectLive({ fetchImpl: (async () => { calls.push(1); return new Response('{}', { status: 401 }); }) as typeof fetch, headers: () => ({}), onEvent: () => undefined, onStatus: () => undefined, onFatal: (e) => (f2 = e), backoffMs: [1] });
    await waitFor(() => expect(f2).not.toBeNull());
    await new Promise((r) => setTimeout(r, 20));
    expect(calls).toHaveLength(1);
    stop2();
  });
});

/** SSE gövdesi; `hold` true ise akış açık kalır. */
function sse(chunks: string[], hold = false) {
  const enc = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      for (const ch of chunks) c.enqueue(enc.encode(ch));
      if (!hold) c.close();
    },
  });
  return new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
}

/** Testin denetlediği canlı akış: `push` ile olay gönderilir. */
function liveChannel() {
  const enc = new TextEncoder();
  let ctrl: ReadableStreamDefaultController<Uint8Array> | null = null;
  let opened = 0;
  return {
    get opened() {
      return opened;
    },
    response() {
      opened++;
      const body = new ReadableStream<Uint8Array>({
        start(c) {
          ctrl = c;
          c.enqueue(enc.encode('event: hello\ndata: {"serverNow":"2026-12-13T12:00:00.000Z"}\n\n'));
        },
      });
      return new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
    },
    push(type: string, data: object) {
      ctrl?.enqueue(enc.encode(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`));
    },
    drop() {
      ctrl?.error(new Error('koptu'));
    },
  };
}

// ---- Ekran ----

const terminal = { id: 'term-1', name: 'Salon 1', branchName: 'Kadıköy', businessName: 'Yılmaz Kafe', timezone: 'Europe/Istanbul', currency: 'TRY' };
const session: StaffSession = { sessionToken: 'pss_ayse', expiresAt: new Date(Date.now() + 8 * 3600_000).toISOString(), staff: { membershipId: 'm-ayse', name: 'Ayşe Yılmaz', initials: 'AY' } };
const ITEM_CAY = '0a000000-0000-4000-8000-000000000001';
const ITEM_TOST = '0a000000-0000-4000-8000-000000000002';
const pkg: SalePackage = {
  version: 'v1',
  terminal,
  categories: [{ id: 'c1', name: 'İçecekler', color: null, sortOrder: 0 }],
  items: [
    { id: ITEM_CAY, categoryId: 'c1', name: 'Çay', code: null, barcode: null, price: 1500, taxRateBp: 1000, color: null, sortOrder: 0, kind: 'ITEM', groupIds: [], slots: [] },
    { id: ITEM_TOST, categoryId: 'c1', name: 'Tost', code: null, barcode: null, price: 6000, taxRateBp: 1000, color: null, sortOrder: 1, kind: 'ITEM', groupIds: [], slots: [], soldOut: true },
  ],
  optionGroups: [],
  notePresets: [],
  paymentMethods: [{ id: '0b000000-0000-4000-8000-000000000001', kind: 'CASH', name: 'Nakit' }],
};

function cfgOf(over: Partial<typeof DEFAULT_SETTINGS> = {}, role: TerminalSettings['role'] = 'CASHIER', can = { takeover: true, stockOut: true, assignWaiter: true }): TerminalSettings {
  return { role, roleLabel: role, profile: { id: 'p1', name: 'Salon' }, bridge: null, settings: { ...DEFAULT_SETTINGS, ...over }, source: {} as TerminalSettings['source'], version: JSON.stringify([over, role]), can };
}

const now = new Date().toISOString();
const table = (o: Partial<FloorTable>): FloorTable => ({ id: 'tb-1', name: 'Masa 1', shape: 'RECT', x: 0, y: 0, w: 1, h: 1, rotation: 0, seats: 4, dirtyAt: null, state: 'EMPTY', minutesOpen: null, tickets: [], ...o });

function ticketOf(o: Partial<Ticket> = {}): Ticket {
  return {
    id: 'tk-1', number: 41, status: 'OPEN', version: 1, orderType: 'DINE_IN', openedAt: now, openedByName: 'Ayşe Yılmaz', closedAt: null, closedByName: null, terminalName: 'Salon 1', businessDate: '2026-12-13',
    total: 0, taxTotal: 0, paidTotal: 0, changeGiven: 0, itemCount: 0, customerLabel: null, hasSale: false, lines: [], payments: [],
    tableId: 'tb-1', tableName: 'Masa 1', areaName: 'Salon', guestCount: 3, customerName: null, waiterMembershipId: 'm-ayse', waiterName: 'Ayşe Yılmaz', billRequestedAt: null, payingAt: null, lastOrderAt: null, lock: null,
    ...o,
  };
}

function floorOf(tables: FloorTable[], quick: FloorView['quickTickets'] = []): FloorView {
  return {
    serverNow: new Date().toISOString(),
    settingsVersion: 'v',
    areas: [
      { id: 'a1', name: 'Salon', gridCols: 4, gridRows: 3, showPlan: true, colorRules: [{ minutes: 30, color: '#E6A700' }], fixtures: [{ id: 'f1', kind: 'CASHIER', x: 3, y: 2, w: 1, h: 1, rotation: 0 }], tables },
      { id: 'a2', name: 'Bahçe', gridCols: 4, gridRows: 3, showPlan: false, colorRules: [], fixtures: [], tables: [table({ id: 'tb-9', name: 'B1', x: 0, y: 0 })] },
    ],
    quickTickets: quick,
  };
}

function renderPos(routes: Record<string, Route>, live?: ReturnType<typeof liveChannel>, network?: { down: boolean }) {
  localStorage.setItem(POS_TERMINAL_KEY, 'ipt_device');
  sessionStorage.setItem(POS_SESSION_KEY, JSON.stringify(session));
  const api = fakeApi(routes);
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (network?.down) throw new TypeError('offline');
    if (String(input).endsWith('/pos/stream')) {
      if (!live) return new Response('{}', { status: 404 });
      return live.response();
    }
    return api.fetchImpl(input, init);
  }) as typeof fetch;
  render(
    <CacheProvider value={freshEmotionCache()}>
      <ThemeProvider theme={makeTheme('light')}>
        <PosScreen idbFactory={network ? new IDBFactory() : undefined} fetchImpl={fetchImpl} retryDelays={[5]} liveBackoffMs={[5, 5, 5]} />
      </ThemeProvider>
    </CacheProvider>,
  );
  return api;
}

function baseRoutes(cfg: TerminalSettings, floor: () => FloorView, extra: Record<string, Route> = {}): Record<string, Route> {
  const home: TerminalHome = { terminal, staff: [{ membershipId: 'm-ayse', name: 'Ayşe Yılmaz', initials: 'AY', locked: false }, { membershipId: 'm-ali', name: 'Ali Demir', initials: 'AD', locked: false }], settings: cfg };
  return {
    'GET /pos/terminal': home,
    'GET /pos/session': { staff: session.staff, terminal },
    'GET /pos/terminal/settings': cfg,
    'GET /pos/menu/terminal': pkg,
    'GET /pos/floor': () => floor(),
    'GET /pos/tickets': [],
    'POST /pos/tickets/tk-1/unlock': { ticket: ticketOf(), released: true },
    ...extra,
  };
}

describe('masa planı (POS-3)', () => {
  it('masalarda olaylar yanıttan sık gelse de ilk kopya yazılır ve tek ek okuma yapılır', async () => {
    const { Snapshots } = await import('./offline/snapshots');
    const saved = vi.spyOn(Snapshots.prototype, 'saveOpenTickets');
    const live = liveChannel();
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    let requests = 0;
    try {
      renderPos(baseRoutes(cfgOf({ startPage: 'TABLES' }), () => floorOf([table({})]), {
        'GET /pos/tickets': async () => {
          const version = ++requests;
          if (version === 1) await gate;
          return [ticketOf({ version })];
        },
      }), live);
      await waitFor(() => expect(requests).toBe(1));
      for (const version of [2, 3, 4]) {
        live.push('ticket', { type: 'ticket', ticketId: 'tk-1', tableId: 'tb-1', version });
        await act(async () => { await new Promise(resolve => setTimeout(resolve, 200)); });
      }
      release();
      await waitFor(() => expect(saved.mock.calls.map(([rows]) => rows[0]?.version)).toEqual([1, 2]));
      expect(requests).toBe(2);
    } finally {
      release();
      saved.mockRestore();
    }
  });

  it.each(['TABLES', 'QUICK'] as const)('ilk ekranda 104 açık adisyonun tamamını saklar (%s)', async startPage => {
    const { Snapshots } = await import('./offline/snapshots');
    const saved = vi.spyOn(Snapshots.prototype, 'saveOpenTickets');
    const list = Array.from({ length: 104 }, (_, i) => ticketOf({ id: 'open-' + i }));
    try {
      renderPos(baseRoutes(cfgOf({ startPage }), () => floorOf([table({})]), {
        'GET /pos/tickets': ({ query }: FakeRequest) => {
          const skip = Number(query.get('skip'));
          return list.slice(skip, skip + 100);
        },
      }), liveChannel());
      await waitFor(() => expect(saved.mock.calls.some(([rows]) => rows.length === 104)).toBe(true), { timeout: 4000 });
      expect(saved.mock.calls.every(([rows]) => rows.length === 104)).toBe(true);
    } finally { saved.mockRestore(); }
  });

  it('Benim masalarım seçimini adisyondan dönüşte korur, tarayıcıya kaydetmez', async () => {
    const ticket = ticketOf();
    const own = table({ tickets: [{
      id: 'tk-1', number: 41, version: 1, tableId: 'tb-1', total: 0, itemCount: 0, guestCount: 3,
      customerName: null, customerLabel: null, waiterMembershipId: 'm-ayse', waiterName: 'Ayşe Yılmaz',
      openedAt: now, openedByName: 'Ayşe Yılmaz', lastOrderAt: null, billRequestedAt: null, payingAt: null, lock: null,
    }] });
    renderPos(baseRoutes(cfgOf({ startPage: 'TABLES', afterOrder: 'TABLES', myTablesTab: true }),
      () => ({ ...floorOf([own]), startAreaId: 'a2' }), {
        'GET /pos/tickets/tk-1': ticket,
        'POST /pos/tickets/tk-1/lock': { ticket },
      }));
    expect(await screen.findByRole('tab', { name: /Bahçe/, selected: true })).toBeVisible();
    await userEvent.click(screen.getByRole('tab', { name: /Benim masalarım/ }));
    await userEvent.click(screen.getByRole('button', { name: /^Salon, Masa 1,/ }));
    expect(await screen.findByRole('heading', { name: 'Masa 1 · #41' })).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: /Kaydet ve masa planı/ }));
    expect(await screen.findByRole('tab', { name: /Benim masalarım/, selected: true })).toBeVisible();
    expect(sessionStorage.getItem('ik.pos.area.m-ayse')).toBeNull();
  });

  it('terminal açılış bölümü Bahçe olsa da siparişten seçilen Salon bölümüne döner', async () => {
    const ticket = ticketOf();
    renderPos(baseRoutes(cfgOf({ startPage: 'TABLES', askGuestCount: false, afterOrder: 'TABLES' }),
      () => ({ ...floorOf([table({})]), startAreaId: 'a2' }), {
        'POST /pos/tickets': { ticket, duplicate: false },
        'POST /pos/tickets/tk-1/lock': { ticket },
      }));
    expect(await screen.findByRole('tab', { name: /Bahçe/, selected: true })).toBeVisible();
    await userEvent.click(screen.getByRole('tab', { name: /Salon/ }));
    await userEvent.click(screen.getByRole('button', { name: /^Masa 1, Boş/ }));
    expect(await screen.findByRole('heading', { name: 'Masa 1 · #41' })).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: /Kaydet ve masa planı/ }));
    expect(await screen.findByRole('tab', { name: /Salon/, selected: true })).toBeVisible();
  });

  it('kişi sayısı yalnız kuralı açan merkezin masasında sorulur', async () => {
    const routes = (areaId: string) => baseRoutes(cfgOf({ startPage: 'TABLES', askGuestCount: false, askCustomerName: false }), () => floorOf([table({})]), {
      'GET /pos/menu/terminal': { ...pkg, centerRules: { terminal: {}, areas: [{ areaId, rules: { guestCountRequired: true } }] } },
      'POST /pos/tickets': { ticket: ticketOf(), duplicate: false },
      'POST /pos/tickets/tk-1/lock': { ticket: ticketOf() },
    });
    const other = renderPos(routes('a2'));
    await waitFor(() => expect(other.find('GET', '/pos/menu/terminal').length).toBeGreaterThan(1));
    await userEvent.click(await screen.findByRole('button', { name: /^Masa 1, Boş/ }));
    await waitFor(() => expect(other.find('POST', '/pos/tickets')).toHaveLength(1));
    cleanup();
    const api = renderPos(routes('a1'));
    await waitFor(() => expect(api.find('GET', '/pos/menu/terminal').length).toBeGreaterThan(1));
    await userEvent.click(await screen.findByRole('button', { name: /^Masa 1, Boş/ }));
    const dlg = await screen.findByRole('dialog', { name: 'Salon · Masa 1' });
    expect(within(dlg).getByRole('button', { name: 'Kişi sayısını seçin' })).toBeDisabled();
    expect(api.find('POST', '/pos/tickets')).toHaveLength(0);
  });

  it('salon profili masa planıyla açılır; boş masaya kişi sayısıyla adisyon açılır; Kaydet masa planına döner', async () => {
    let opened: Ticket | null = null;
    const cmds: FakeRequest[] = [];
    const api = renderPos(
      baseRoutes(cfgOf({ startPage: 'TABLES', askGuestCount: true, afterOrder: 'TABLES' }), () => floorOf([table({}), table({ id: 'tb-2', name: 'Masa 2', x: 1, tickets: [{ id: 'tk-2', number: 40, version: 3, tableId: 'tb-2', total: 4500, itemCount: 2, guestCount: 2, customerName: null, customerLabel: null, waiterMembershipId: 'm-ali', waiterName: 'Ali Demir', openedAt: new Date(Date.now() - 45 * 60_000).toISOString(), openedByName: 'Ali Demir', lastOrderAt: null, billRequestedAt: null, payingAt: null, lock: { membershipId: 'm-ali', name: 'Ali Demir', terminalId: 'term-2', terminalName: 'El 2', since: null, expiresAt: new Date(Date.now() + 60_000).toISOString() } }] })]), {
        'POST /pos/tickets': (req: FakeRequest) => {
          opened = ticketOf({ guestCount: req.body.guestCount });
          return { ticket: opened, duplicate: false };
        },
        'POST /pos/tickets/tk-1/lock': () => ({ ticket: opened ?? ticketOf() }),
        'POST /pos/tickets/tk-1/commands': (req: FakeRequest) => {
          cmds.push(req);
          opened = ticketOf({ version: opened!.version + 1, lines: [{ id: 'l1', menuItemId: ITEM_CAY, kind: 'ITEM', name: 'Çay', code: null, categoryName: null, unitPrice: 1500, quantity: 1, total: 1500, taxRateBp: 1000, addedByName: 'Ayşe Yılmaz', note: null, configKey: null, children: [], displayUnitPrice: 1500, displayTotal: 1500 }], total: 1500, lastOrderAt: now });
          return { ticket: opened, duplicate: false };
        },
      }),
    );

    // Kroki: bölüm sekmeleri, masa kartları, aksesuar; dolu masada tutar, garson, kilit.
    expect(await screen.findByRole('tab', { name: /Salon/ })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: /Benim masalarım/ })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Salon 1' })).toHaveAttribute('title', 'Kadıköy · Salon 1');
    const busy = screen.getByRole('button', { name: /^Masa 2, Açık, ₺45,00, 2 kişi, 45 dk açık, garson Ali Demir, Ali Demir düzenliyor/ });
    expect(busy).toHaveAttribute('data-state', 'OPEN');
    // Açık adisyonlar paneli ve açık toplam.
    const aside = screen.getByRole('complementary', { name: 'Açık adisyonlar' });
    expect(within(aside).getByLabelText('Açık toplam')).toHaveTextContent('₺45,00');

    // Boş masa → kişi sayısı → açılış.
    await userEvent.click(screen.getByRole('button', { name: /^Masa 1, Boş/ }));
    const dlg = await screen.findByRole('dialog', { name: 'Salon · Masa 1' });
    await userEvent.click(within(dlg).getByRole('radio', { name: '3' }));
    await userEvent.click(within(dlg).getByRole('button', { name: 'Masayı aç' }));
    await waitFor(() => expect(api.find('POST', '/pos/tickets')).toHaveLength(1));
    expect(api.find('POST', '/pos/tickets')[0].body).toMatchObject({ tableId: 'tb-1', guestCount: 3 });

    // Adisyon: masa başlığı, kişi, garson; kira alınır.
    expect(await screen.findByRole('heading', { name: 'Masa 1 · #41' })).toBeInTheDocument();
    expect(screen.getByLabelText('Kişi sayısı 3, değiştir')).toBeInTheDocument();
    await waitFor(() => expect(api.find('POST', '/pos/tickets/tk-1/lock').length).toBeGreaterThan(0));
    await userEvent.click(await screen.findByRole('button', { name: /^Çay, ₺15,00/ }));
    await waitFor(() => expect(cmds).toHaveLength(1));

    // Tükendi ürün pasif.
    expect(screen.getByRole('button', { name: /^Tost, ₺60,00, tükendi/ })).toBeDisabled();

    // Kaydet → masa planı (kira bırakılır).
    await userEvent.click(screen.getByRole('button', { name: /Kaydet ve masa planı/ }));
    expect(await screen.findByRole('tab', { name: /Salon/ })).toBeInTheDocument();
    await waitFor(() => expect(api.find('POST', '/pos/tickets/tk-1/unlock').length).toBeGreaterThan(0));
  });

  it('dolu masa (çoklu adisyon kapalı) doğrudan adisyonu açar; başkası düzenliyorsa salt okunur ve Devral', async () => {
    let takeover = false;
    const t = () => ticketOf({ waiterMembershipId: 'm-ali', waiterName: 'Ali Demir', total: 1500, lock: takeover ? null : { membershipId: 'm-ali', name: 'Ali Demir', terminalId: 'term-2', terminalName: 'El 2', since: null, expiresAt: new Date(Date.now() + 60_000).toISOString() } });
    const api = renderPos(
      baseRoutes(cfgOf({ startPage: 'TABLES' }), () => floorOf([table({ tickets: [{ id: 'tk-1', number: 41, version: 1, tableId: 'tb-1', total: 1500, itemCount: 1, guestCount: 3, customerName: null, customerLabel: null, waiterMembershipId: 'm-ali', waiterName: 'Ali Demir', openedAt: now, openedByName: 'Ali Demir', lastOrderAt: null, billRequestedAt: null, payingAt: null, lock: null }] })]), {
        'GET /pos/tickets/tk-1': () => t(),
        'POST /pos/tickets/tk-1/lock': (req: FakeRequest) => {
          // Devralan artık kilidin sahibidir; gerçek sunucu gibi 4 sn'lik yenilemesi de kabul edilir.
          if (req.body.takeover) takeover = true;
          if (takeover) return { ticket: t() };
          return reply(409, { statusCode: 409, code: 'TICKET_LOCKED', message: 'Bu adisyonu Ali Demir (El 2) düzenliyor; salt okunur açıldı.', lock: t().lock, ticket: t() });
        },
      }),
    );
    await userEvent.click(await screen.findByRole('button', { name: /^Masa 1, Açık/ }));
    expect(await screen.findByText('Ali Demir (El 2) bu adisyonu düzenliyor. Salt okunur açıldı.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Nakit ile öde' })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Devral' }));
    await waitFor(() => expect(api.find('POST', '/pos/tickets/tk-1/lock').some((c) => c.body.takeover)).toBe(true));
    await waitFor(() => expect(screen.queryByText(/salt okunur/i)).not.toBeInTheDocument());
    await openBasketTools();
    expect(screen.getByRole('button', { name: /^Müşteri/ })).toBeEnabled();
  });

  it('sipariş terminali (el terminali) ödeme alamaz; Hesap iste SET_STAGE BILL gönderir', async () => {
    let tk = ticketOf({ total: 1500, lines: [{ id: 'l1', menuItemId: ITEM_CAY, kind: 'ITEM', name: 'Çay', code: null, categoryName: null, unitPrice: 1500, quantity: 1, total: 1500, taxRateBp: 1000, addedByName: 'Ayşe Yılmaz', note: null, configKey: null, children: [], displayUnitPrice: 1500, displayTotal: 1500 }] });
    const cmds: FakeRequest[] = [];
    renderPos(
      baseRoutes(cfgOf({ startPage: 'TABLES' }, 'ORDER'), () => floorOf([table({ tickets: [{ id: 'tk-1', number: 41, version: 1, tableId: 'tb-1', total: 1500, itemCount: 1, guestCount: 3, customerName: null, customerLabel: null, waiterMembershipId: 'm-ayse', waiterName: 'Ayşe Yılmaz', openedAt: now, openedByName: 'Ayşe Yılmaz', lastOrderAt: null, billRequestedAt: null, payingAt: null, lock: null }] })]), {
        'GET /pos/tickets/tk-1': () => tk,
        'POST /pos/tickets/tk-1/lock': () => ({ ticket: tk }),
        'POST /pos/tickets/tk-1/commands': (req: FakeRequest) => {
          cmds.push(req);
          tk = { ...tk, version: tk.version + 1, billRequestedAt: now };
          return { ticket: tk, duplicate: false };
        },
      }),
    );
    await userEvent.click(await screen.findByRole('button', { name: /^Masa 1, Açık/ }));
    expect(await screen.findByText(/Bu terminal ödeme almaz/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Nakit ile öde' })).not.toBeInTheDocument();
    await openBasketTools();
    await userEvent.click(screen.getByRole('button', { name: 'Hesap iste' }));
    await waitFor(() => expect(cmds).toHaveLength(1));
    expect(cmds[0].body).toMatchObject({ type: 'SET_STAGE', stage: 'BILL', version: 1 });
    expect(await screen.findByRole('button', { name: 'Hesap istedi' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('canlı akış: olay gelince masa planı tazelenir; akış koparsa yeniden bağlanıp tam özet okunur', async () => {
    const live = liveChannel();
    let tables = [table({})];
    const api = renderPos(baseRoutes(cfgOf({ startPage: 'TABLES' }), () => floorOf(tables)), live);
    expect(await screen.findByRole('button', { name: /^Masa 1, Boş/ })).toBeInTheDocument();
    await waitFor(() => expect(live.opened).toBe(1));
    const before = api.find('GET', '/pos/floor').length;

    // Başka terminal masayı açtı: ticket olayı → özet yeniden okunur, masa 2 sn içinde dolu görünür.
    tables = [table({ tickets: [{ id: 'tk-9', number: 50, version: 1, tableId: 'tb-1', total: 0, itemCount: 0, guestCount: 2, customerName: null, customerLabel: null, waiterMembershipId: 'm-ali', waiterName: 'Ali Demir', openedAt: now, openedByName: 'Ali Demir', lastOrderAt: null, billRequestedAt: null, payingAt: null, lock: null }] })];
    live.push('ticket', { type: 'ticket', ticketId: 'tk-9', tableId: 'tb-1', version: 1 });
    expect(await screen.findByRole('button', { name: /^Masa 1, Sipariş bekliyor/ }, { timeout: 2000 })).toBeInTheDocument();
    expect(api.find('GET', '/pos/floor').length).toBeGreaterThan(before);

    // Bağlantı koptu → yeniden bağlanır, tam özet tazelenir.
    tables = [table({})];
    live.drop();
    await waitFor(() => expect(live.opened).toBe(2));
    expect(await screen.findByRole('button', { name: /^Masa 1, Boş/ }, { timeout: 2000 })).toBeInTheDocument();
  });

  it('katalog yayımlanınca açık satış ekranı menüyü kendiliğinden yeniler: yeni fiyat ve yeni ürün dokunmadan görünür', async () => {
    const live = liveChannel();
    let menu = pkg;
    renderPos(baseRoutes(cfgOf({ startPage: 'QUICK' }), () => floorOf([table({})]), { 'GET /pos/menu/terminal': () => menu }), live);
    expect(await screen.findByRole('button', { name: /^Çay, ₺15,00/ })).toBeInTheDocument();
    await waitFor(() => expect(live.opened).toBe(1));
    menu = { ...pkg, version: 'v2', items: [{ ...pkg.items[0], price: 1800 }, pkg.items[1], { ...pkg.items[0], id: '0a000000-0000-4000-8000-000000000003', name: 'Ayran', price: 2500, sortOrder: 2 }] };
    live.push('menu', { type: 'menu' });
    expect(await screen.findByRole('button', { name: /^Çay, ₺18,00/ }, { timeout: 10_000 })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Ayran, ₺25,00/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Çay, ₺15,00/ })).toBeNull();
  });

  it('bağlantı kopukken yayımlanan katalog, bağlantı geri gelince satış ekranında hemen okunur', async () => {
    const live = liveChannel();
    let menu = pkg;
    renderPos(baseRoutes(cfgOf({ startPage: 'QUICK' }), () => floorOf([table({})]), { 'GET /pos/menu/terminal': () => menu }), live);
    expect(await screen.findByRole('button', { name: /^Çay, ₺15,00/ })).toBeInTheDocument();
    await waitFor(() => expect(live.opened).toBe(1));
    menu = { ...pkg, version: 'v2', items: [{ ...pkg.items[0], price: 1800 }, pkg.items[1]] };
    live.drop();
    await waitFor(() => expect(live.opened).toBe(2));
    expect(await screen.findByRole('button', { name: /^Çay, ₺18,00/ }, { timeout: 5000 })).toBeInTheDocument();
  });

  it.each([true, false])('ilk satışta eksik ödeme yöntemini bir kez yeniler (menü önce geldi: %s)', async menuFirst => {
    const { loadKit } = await import('./offline/localPrint');
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    let calls = 0;
    const methods = [{ id: pkg.paymentMethods[0].id, name: 'Nakit', openDrawer: true, printReceipt: true }];
    renderPos(baseRoutes(cfgOf({ startPage: 'QUICK' }), () => floorOf([table({})]), {
      'GET /pos/menu/terminal': async () => {
        if (!menuFirst) await gate;
        return pkg;
      },
      'GET /pos/print/kit': async () => {
        const first = ++calls === 1;
        if (menuFirst) await gate;
        return { version: 1, printers: [], methods: first ? [] : methods };
      },
    }), liveChannel());
    try {
      if (menuFirst) await screen.findByRole('button', { name: /^Çay, ₺15,00/ }, { timeout: 5000 });
      else await waitFor(() => expect(loadKit()?.methods).toEqual([]));
      expect(calls).toBe(1);
    } finally { release(); }
    await waitFor(() => expect(loadKit()?.methods).toEqual(methods), { timeout: 3000 });
    expect(calls).toBe(2);
  });

  it.each([true, false])('yazıcı ayarları yüklenirken bağlantı dönerse eksik yöntemleri beklemeden alır (akış koptu: %s)', async dropStream => {
    const { loadKit } = await import('./offline/localPrint');
    const network = { down: false };
    const live = liveChannel();
    let calls = 0;
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const methods = [{ id: pkg.paymentMethods[0].id, name: 'Nakit', openDrawer: true, printReceipt: true }];
    renderPos(baseRoutes(cfgOf({ startPage: 'QUICK' }), () => floorOf([table({})]), {
      'GET /health': { ok: true },
      'GET /pos/print/kit': async () => {
        const request = ++calls;
        if (request === 2) {
          await gate;
          throw new TypeError('kesinti');
        }
        return { version: 1, printers: [], methods: request === 1 ? [] : methods };
      },
    }), live, network);
    await waitFor(() => expect(calls).toBe(2), { timeout: 5000 });
    network.down = true;
    fireEvent(window, new Event('offline'));
    release();
    if (dropStream) live.drop();
    await screen.findByText(/Çevrimdışı: satış sürüyor/);
    expect(loadKit()?.methods).toEqual([]);
    network.down = false;
    fireEvent(window, new Event('online'));
    await waitFor(() => expect(loadKit()?.methods).toEqual(methods), { timeout: 4000 });
    expect(calls).toBeLessThanOrEqual(dropStream ? 4 : 3);
  });

  it.each([true, false])('ilk paket doluysa yeniden istemez, sürekli boşsa döngüye girmez (dolu: %s)', async full => {
    const { loadKit } = await import('./offline/localPrint');
    const live = liveChannel();
    let calls = 0;
    const methods = full ? [{ id: pkg.paymentMethods[0].id, name: 'Nakit', openDrawer: false, printReceipt: false }] : [];
    renderPos(baseRoutes(cfgOf({ startPage: 'QUICK' }), () => floorOf([table({})]), {
      'GET /pos/print/kit': () => ({ version: 1, printers: [], terminalName: 'Kasa ' + ++calls, methods }),
    }), live);
    await screen.findByRole('button', { name: /^Çay, ₺15,00/ }, { timeout: 5000 });
    const expected = full ? 1 : 2;
    await waitFor(() => expect(loadKit()?.terminalName).toBe('Kasa ' + expected));
    expect(loadKit()?.methods).toEqual(methods);
    expect(calls).toBe(expected);
  });

  it('yazdırma paketi açılışta alınır, ayar değişince eski logo beklemeden kaldırılır', async () => {
    const { loadKit } = await import('./offline/localPrint');
    const live = liveChannel();
    let logo = true;
    const kit = () => ({ version: 1, printers: [], terminalName: logo ? 'Önce' : 'Sonra',
      ...(logo ? { billLogoByColumns: {} } : {}) });
    renderPos(baseRoutes(cfgOf({}), () => floorOf([table({})]), { 'GET /pos/print/kit': kit }), live);
    await waitFor(() => expect(live.opened).toBe(1));
    await waitFor(() => expect(loadKit()?.terminalName).toBe('Önce'), { timeout: 3000 });
    logo = false;
    live.push('settings', { type: 'settings' });
    await waitFor(() => expect(loadKit()?.terminalName).toBe('Sonra'), { timeout: 3000 });
    expect(loadKit()?.billLogoByColumns).toBeUndefined();
  });

  it('ayar değişince açık ekran yeni ayarı kendiliğinden uygular: başlangıç ekranı masalara dönünce masa planı açılır', async () => {
    const live = liveChannel();
    let cfg = cfgOf({ startPage: 'QUICK' });
    renderPos(baseRoutes(cfg, () => floorOf([table({})]), { 'GET /pos/terminal/settings': () => cfg }), live);
    expect(await screen.findByRole('button', { name: /^Çay, ₺15,00/ })).toBeInTheDocument();
    await waitFor(() => expect(live.opened).toBe(1));
    expect(screen.queryByRole('button', { name: /^Masa 1, Boş/ })).toBeNull();
    cfg = cfgOf({ startPage: 'TABLES' });
    live.push('settings', { type: 'settings' });
    expect(await screen.findByRole('button', { name: /^Masa 1, Boş/ }, { timeout: 10_000 })).toBeInTheDocument();
  });

  it('akış yokken (bağlantı kurulamıyor) "Bağlantı zayıf" görünür ve 5 sn yoklama yapılır', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const api = renderPos(baseRoutes(cfgOf({ startPage: 'TABLES' }), () => floorOf([table({})]))); // akış 404
      expect(await screen.findByRole('button', { name: /^Masa 1, Boş/ })).toBeInTheDocument();
      // POS-10a: üç durumlu gösterge; canlı akış kopuk ama sunucu yanıt veriyor → "Bağlantı zayıf".
      expect(await screen.findByRole('button', { name: /^Bağlantı: Bağlantı zayıf/ })).toBeInTheDocument();
      const n = api.find('GET', '/pos/floor').length;
      await act(async () => { await vi.advanceTimersByTimeAsync(5_100); });
      await waitFor(() => expect(api.find('GET', '/pos/floor').length).toBeGreaterThan(n));
    } finally {
      vi.useRealTimers();
    }
  });

  it.each(['QUICK', 'TABLES'] as const)('%s açıkken diğer satış türünün fiyatı kesintide de günceldir', async startPage => {
    const priced = (price: number) => ({ ...pkg, version: String(price), items: pkg.items.map(i => ({ ...i, price })) });
    writeCachedPackage(priced(1000), 'TAKEAWAY');
    writeCachedPackage(priced(1000), 'DINE_IN');
    const net = { down: false };
    const quick = startPage === 'QUICK';
    const openTable = async () => {
      await userEvent.click(await screen.findByRole('button', { name: /^Masa 1, Boş/ }));
    };
    renderPos(baseRoutes(cfgOf({ startPage, askGuestCount: false, askCustomerName: false }), () => floorOf([table({})]), {
      'GET /pos/menu/terminal': (req: FakeRequest) => priced(req.query.get('channel') === 'DINE_IN' ? 1200 : 1400),
      'POST /pos/tickets': { ticket: ticketOf(), duplicate: false },
      'POST /pos/tickets/tk-1/lock': { ticket: ticketOf() },
    }), undefined, net);
    if (!quick) await openTable();
    expect(await screen.findByRole('button', { name: quick ? /^Çay, ₺14,00/ : /^Çay, ₺12,00/ })).toBeVisible();
    const activeKey = `ik.pos.active.${terminal.id}`;
    if (!quick) expect(sessionStorage.getItem(activeKey)).toBeNull();
    net.down = true;
    fireEvent(window, new Event('offline'));
    await userEvent.click(await screen.findByRole('button', { name: 'Masalar' }));
    if (quick) await openTable();
    else await userEvent.click(await screen.findByRole('button', { name: 'Hızlı satış' }));
    await userEvent.click(await screen.findByRole('button', { name: quick ? /^Çay, ₺12,00/ : /^Çay, ₺14,00/ }));
    await waitFor(() => expect(screen.getByLabelText('Toplam')).toHaveTextContent(quick ? '₺12,00' : '₺14,00'));
    if (quick) expect(sessionStorage.getItem(activeKey)).toBeNull();
    else await waitFor(() => expect(sessionStorage.getItem(activeKey)).toBeTruthy());
    expect(sessionStorage.getItem(activeKey)).not.toBe('tk-1');
  });

  /** Açık bir masa ve sunucuda tutulan adisyonlar (hızlı satış ilk ürünle açılır). */
  function openTable(startPage: 'TABLES' | 'QUICK' = 'TABLES') {
    const line = (id: string) => ({ id, menuItemId: ITEM_CAY, kind: 'ITEM', name: 'Çay', code: null, categoryName: null, unitPrice: 1500, quantity: 1, total: 1500, taxRateBp: 1000, addedByName: 'Ayşe Yılmaz', note: null, configKey: null, children: [], displayUnitPrice: 1500, displayTotal: 1500 });
    const store = new Map<string, Ticket>([[TABLE_TICKET, ticketOf({ id: TABLE_TICKET, total: 1500, itemCount: 1, lines: [line('l-masa')] })]]);
    const commands: { id: string; type: string }[] = [];
    const routes = baseRoutes(cfgOf({ startPage, quickSales: true }), () => floorOf([table({ state: 'OPEN', minutesOpen: 5, tickets: [{ ...(ticketOf({ id: TABLE_TICKET, total: 1500, itemCount: 1 }) as unknown as FloorTable['tickets'][number]) }] })]), {
      // Masalar ekranı da listeyi okur. Tekil okuma ve liste aynı açık hesapları göstermeli.
      'GET /pos/tickets': ({ query }: FakeRequest) => query.get('view') === 'OPEN' ? [...store.values()].filter(t => t.status === 'OPEN') : [],
      'POST /pos/tickets': (req: FakeRequest) => {
        const id = req.body.id as string;
        const t = ticketOf({ id, number: 42, orderType: 'TAKEAWAY', tableId: null, tableName: null, areaName: null, guestCount: null });
        store.set(id, t);
        for (const [path, route] of Object.entries(ticketRoutes(id))) routes[path] = route;
        return { ticket: t, duplicate: false };
      },
    });
    const ticketRoutes = (id: string): Record<string, Route> => ({
      [`GET /pos/tickets/${id}`]: () => store.get(id),
      [`POST /pos/tickets/${id}/lock`]: () => ({ ticket: store.get(id) }),
      [`POST /pos/tickets/${id}/unlock`]: () => ({ ticket: store.get(id), released: true }),
      [`POST /pos/tickets/${id}/commands`]: (req: FakeRequest) => {
        const t = store.get(id)!;
        commands.push({ id, type: req.body.type });
        const lines = [...t.lines, line(`l-${commands.length}`)];
        const next = { ...t, version: t.version + 1, lines, total: lines.length * 1500, itemCount: lines.length };
        store.set(id, next);
        return { ticket: next, duplicate: false };
      },
    });
    Object.assign(routes, ticketRoutes(TABLE_TICKET));
    return { routes, store, commands };
  }
  const TABLE_TICKET = '0c000000-0000-4000-8000-000000000001';

  it('masaya bakıp çıkınca Hızlı satış boş açılır; eklenen ürün masaya yazılmaz', async () => {
    const { routes, commands } = openTable();
    renderPos(routes);
    await userEvent.click(await screen.findByRole('button', { name: /^Masa 1, Açık/ }));
    expect(await screen.findByRole('heading', { name: 'Masa 1 · #41' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Masalar' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Hızlı satış' }));
    await userEvent.click(await screen.findByRole('button', { name: /^Çay, ₺15,00/ }));
    await waitFor(() => expect(commands).toHaveLength(1));
    expect(commands[0].id).not.toBe(TABLE_TICKET);
    expect(screen.queryByRole('heading', { name: 'Masa 1 · #41' })).not.toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: 'Adisyon #42' })).toBeInTheDocument();
  });

  it('eski sürümden kalan kayıt masa ise yok sayılır', async () => {
    const { routes, commands } = openTable();
    renderPos(routes);
    await userEvent.click(await screen.findByRole('button', { name: /^Masa 1, Açık/ }));
    await screen.findByRole('heading', { name: 'Masa 1 · #41' });
    await userEvent.click(screen.getByRole('button', { name: 'Masalar' }));
    await screen.findByRole('button', { name: 'Hızlı satış' });
    sessionStorage.setItem(`ik.pos.active.${terminal.id}`, TABLE_TICKET);
    await userEvent.click(screen.getByRole('button', { name: 'Hızlı satış' }));
    await waitFor(() => expect(sessionStorage.getItem(`ik.pos.active.${terminal.id}`)).toBeNull());
    await userEvent.click(await screen.findByRole('button', { name: /^Çay, ₺15,00/ }));
    await waitFor(() => expect(commands).toHaveLength(1));
    expect(commands[0].id).not.toBe(TABLE_TICKET);
  });

  it('yarım hızlı satış, araya masa girse de geri gelir; masaya aktarılmışsa gelmez', async () => {
    const { routes, store, commands } = openTable();
    renderPos(routes);
    // Her geçişte tüm ürünlerin erişilebilir adını yeniden hesaplamadan aynı düğmeleri doğrula.
    const navigate = async (name: 'Masalar' | 'Hızlı satış') => {
      const button = name === 'Masalar'
        ? screen.getByLabelText(name, { selector: 'button' })
        : await screen.findByText(name, { selector: 'button' });
      expect(button).toHaveRole('button');
      expect(button).toHaveAccessibleName(name);
      expect(button).toBeVisible();
      return button;
    };
    await userEvent.click(await navigate('Hızlı satış'));
    await userEvent.click(await screen.findByRole('button', { name: /^Çay, ₺15,00/ }));
    await waitFor(() => expect(commands).toHaveLength(1));
    const quick = commands[0].id;
    await userEvent.click(await navigate('Masalar'));
    await userEvent.click(await screen.findByRole('button', { name: /^Masa 1, Açık/ }));
    await screen.findByRole('heading', { name: 'Masa 1 · #41' });
    await userEvent.click(await navigate('Masalar'));
    await userEvent.click(await navigate('Hızlı satış'));
    expect(await screen.findByRole('heading', { name: 'Adisyon #42' })).toBeInTheDocument();

    await userEvent.click(await navigate('Masalar'));
    const quickButton = await navigate('Hızlı satış');
    store.set(quick, { ...store.get(quick)!, version: 9, orderType: 'DINE_IN', tableId: 'tb-9', tableName: 'B1' });
    await userEvent.click(quickButton);
    await waitFor(() => expect(sessionStorage.getItem(`ik.pos.active.${terminal.id}`)).toBeNull());
    expect(screen.queryByRole('heading', { name: /#42/ })).not.toBeInTheDocument();
  });

  it('sunucu geçici hata verirse (502) yarım hızlı satış kaybolmaz', async () => {
    const { routes, commands } = openTable();
    renderPos(routes);
    await userEvent.click(await screen.findByRole('button', { name: 'Hızlı satış' }));
    await userEvent.click(await screen.findByRole('button', { name: /^Çay, ₺15,00/ }));
    await waitFor(() => expect(commands).toHaveLength(1));
    await userEvent.click(screen.getByRole('button', { name: 'Masalar' }));
    routes[`GET /pos/tickets/${commands[0].id}`] = () => reply(502, {});
    await userEvent.click(await screen.findByRole('button', { name: 'Hızlı satış' }));
    expect(await screen.findByRole('heading', { name: 'Adisyon #42' })).toBeInTheDocument();
    expect(sessionStorage.getItem(`ik.pos.active.${terminal.id}`)).toBe(commands[0].id);
  });

  it.each(['TABLES', 'QUICK'] as const)('masada iken sayfa yenilenince aynı masaya dönülür (açılış sayfası %s)', async (startPage) => {
    window.history.replaceState(null, '', '/satis?ekran=masalar');
    try {
      const { routes } = openTable(startPage);
      renderPos(routes);
      await userEvent.click(await screen.findByRole('button', { name: /^Masa 1, Açık/ }));
      await screen.findByRole('heading', { name: 'Masa 1 · #41' });
      await waitFor(() => expect(new URLSearchParams(window.location.search).get('adisyon')).toBe(TABLE_TICKET));
      cleanup();
      renderPos(routes);
      expect(await screen.findByRole('heading', { name: 'Masa 1 · #41' })).toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', { name: 'Masalar' }));
      await waitFor(() => expect(window.location.search).not.toContain(TABLE_TICKET));
    } finally {
      window.history.replaceState(null, '', '/');
    }
  });

  it('bar profili hızlı satışla açılır ve masa planına dönüş sunar', async () => {
    renderPos(baseRoutes(cfgOf({ startPage: 'QUICK' }), () => floorOf([])));
    expect(await screen.findByRole('button', { name: /^Çay, ₺15,00/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Masalar' })).toBeInTheDocument();
    const cart = within(screen.getByRole('complementary', { name: 'Adisyon' }));
    expect(cart.getByRole('button', { name: 'Ödeme ekranı' })).toBeDisabled();
  });

  it('mutfak ekranı rolündeki terminal satış yapmaz', async () => {
    renderPos(baseRoutes(cfgOf({}, 'KDS'), () => floorOf([])));
    expect(await screen.findByRole('heading', { name: /Salon 1: KDS/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Çay/ })).not.toBeInTheDocument();
  });

  it('tükendi penceresi ürün ve seçeneği işaretler; paket yeniden okunur', async () => {
    const api = renderPos(baseRoutes(cfgOf({ startPage: 'QUICK' }), () => floorOf([]), { 'PUT /pos/stock-outs': { ok: true, out: true, name: 'Çay' } }));
    await userEvent.click(await screen.findByRole('button', { name: 'Diğer işlemler' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: /tükendi/i }));
    const dlg = await screen.findByRole('dialog', { name: 'Tükenen ürünler' });
    const before = api.find('GET', '/pos/menu/terminal').length;
    await userEvent.click(within(dlg).getByRole('switch', { name: 'Çay tükendi' }));
    await waitFor(() => expect(api.find('PUT', '/pos/stock-outs')).toHaveLength(1));
    expect(api.find('PUT', '/pos/stock-outs')[0].body).toEqual({ menuItemId: ITEM_CAY, out: true });
    // Kalan adet sayacı: yazıp Enter.
    const qty = within(dlg).getByRole('textbox', { name: 'Çay kalan adet' });
    await userEvent.type(qty, '5{Enter}');
    await waitFor(() => expect(api.find('PUT', '/pos/stock-outs')).toHaveLength(2));
    expect(api.find('PUT', '/pos/stock-outs')[1].body).toEqual({ menuItemId: ITEM_CAY, out: true, remaining: 5 });
    await waitFor(() => expect(api.find('GET', '/pos/menu/terminal').length).toBeGreaterThan(before));
  });
});

it.each([
  [null, '21,00'],
  ['Misafir', '17,00'],
] as const)('özel fiyat masanın bölümünü ve sipariş türünü izler (%s)', async (typeName, expected) => {
  const live = liveChannel();
  let ticket = { ...ticketOf({ total: 1500, lines: [
    { id: 'l1', menuItemId: ITEM_CAY, kind: 'ITEM', name: 'Çay', code: null, categoryName: null, unitPrice: 1500, quantity: 1, total: 1500, taxRateBp: 1000, addedByName: 'Ayşe', note: null, configKey: null, children: [], displayUnitPrice: 1500, displayTotal: 1500 },
  ] }), typeName };
  renderPos(baseRoutes(cfgOf({ startPage: 'TABLES', askGuestCount: true }), () => floorOf([table({})]), {
    'GET /pos/menu/terminal': {
      ...pkg,
      areaPrices: [{ name: 'Salon', areaIds: ['a1'], prices: [{ target: 'item:' + ITEM_CAY, price: 2100 }] },
        { name: 'Bahçe', areaIds: ['a2'], currency: 'EUR', prices: [{ target: 'item:' + ITEM_CAY, price: 2500, foreign: 50 }] }],
      typePrices: [{ name: 'Özel', orderTypes: ['Misafir'], prices: [{ target: 'item:' + ITEM_CAY, price: 1700 }] }],
    },
    'POST /pos/tickets': { ticket, duplicate: false },
    'POST /pos/tickets/tk-1/lock': () => ({ ticket }),
    'GET /pos/tickets/tk-1': () => ticket,
  }), live);
  await userEvent.click(await screen.findByRole('button', { name: /^Masa 1, Boş/ }));
  const dlg = await screen.findByRole('dialog', { name: 'Salon · Masa 1' });
  await userEvent.click(within(dlg).getByRole('radio', { name: '3' }));
  await userEvent.click(within(dlg).getByRole('button', { name: 'Masayı aç' }));
  const tea = await screen.findByRole('button', { name: /^Çay, ₺/ });
  expect(tea).toHaveAccessibleName(new RegExp('^Çay, ₺' + expected));
  expect(screen.getByRole('button', { name: /^Tost, ₺60,00, tükendi/ })).toBeDisabled();
  expect(screen.getByLabelText('Toplam')).toHaveTextContent('₺15,00');
  await waitFor(() => expect(live.opened).toBe(1));
  ticket = { ...ticket, version: 2, tableId: 'tb-9', tableName: 'B1', areaName: 'Bahçe' };
  live.push('ticket', { type: 'ticket', ticketId: 'tk-1', tableId: 'tb-9', version: 2 });
  await screen.findByRole('heading', { name: 'B1 · #41' });
  expect(screen.getByRole('button', { name: /^Çay, ₺/ })).toHaveAccessibleName(
    new RegExp('^Çay, ₺' + (typeName ? '17,00(?!, €)' : '25,00, €0,50')),
  );
  expect(screen.getByLabelText('Toplam')).toHaveTextContent('₺15,00');
  // Plan yenilenmeden yeni bir bölümde şube fiyatı önerilmemeli.
  ticket = { ...ticket, version: 3, tableId: 'tb-new', tableName: 'Yeni masa' };
  live.push('ticket', { type: 'ticket', ticketId: 'tk-1', tableId: 'tb-new', version: 3 });
  await screen.findByRole('heading', { name: 'Yeni masa · #41' });
  expect(screen.queryByRole('button', { name: /^Çay, ₺/ })).toBeNull();
  expect(screen.getByLabelText('Toplam')).toHaveTextContent('₺15,00');
}, 30_000);

it.each(['kg', 'açık fiyat'])('fiyat yenilenince eski ürün penceresi kapanır (%s)', async kind => {
  const live = liveChannel();
  const priced = (version: string, price: number): SalePackage => ({
    ...pkg, version, items: [{ ...pkg.items[0], price, saleUnit: kind === 'kg' ? 'KG' : 'PIECE', openPrice: kind !== 'kg' }],
  });
  let menu = priced('ilk', 1500);
  const api = renderPos(baseRoutes(cfgOf({ startPage: 'QUICK' }), () => floorOf([table({})]), {
    'GET /pos/menu/terminal': () => menu,
  }), live);
  await userEvent.click(await screen.findByRole('button', { name: /^Çay, ₺15,00/ }));
  await screen.findByRole('dialog');
  await waitFor(() => expect(live.opened).toBe(1));
  menu = priced('ikinci', 2000);
  live.push('menu', { type: 'menu' });
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull(), { timeout: 4000 });
  expect(screen.getByRole('button', { name: /^Çay, ₺20,00/ })).toBeEnabled();
  expect(api.find('POST', '/pos/tickets')).toHaveLength(0);
}, 20_000);

it.each(['QUICK', 'TABLES'] as const)('sipariş türü seçimi ve standart tarifeye dönüş (%s)', async startPage => {
  const menu: SalePackage = { ...pkg, typePrices: [
    { name: 'Üyeler', orderTypes: ['Üye'], prices: [{ target: 'item:' + ITEM_CAY, price: 1100 }] },
  ] };
  let current = ticketOf(startPage === 'QUICK' ? { orderType: 'TAKEAWAY', tableId: null, tableName: null, areaName: null } : {});
  const commands: FakeRequest[] = [];
  renderPos(baseRoutes(cfgOf({ startPage, orderTypes: ['Üye'], askGuestCount: false }), () => floorOf([table({})]), {
    'GET /pos/menu/terminal': menu,
    'POST /pos/tickets': () => ({ ticket: current, duplicate: false }),
    'POST /pos/tickets/tk-1/lock': () => ({ ticket: current }),
    'POST /pos/tickets/tk-1/commands': (req: FakeRequest) => {
      commands.push(req);
      current = { ...current, typeName: req.body.typeName, version: current.version + 1 };
      return { ticket: current, duplicate: false };
    },
  }));
  if (startPage === 'TABLES') await userEvent.click(await screen.findByRole('button', { name: /^Masa 1, Boş/ }));
  await screen.findByRole('button', { name: /^Çay, ₺15,00/ });
  const selector = () => screen.getByRole('combobox', { name: 'Sipariş türü' });
  await userEvent.selectOptions(selector(), 'Üye');
  await screen.findByRole('button', { name: /^Çay, ₺11,00/ });
  await waitFor(() => expect(selector()).toBeEnabled());
  await userEvent.selectOptions(selector(), '');
  await screen.findByRole('button', { name: /^Çay, ₺15,00/ });
  await waitFor(() => expect(commands).toHaveLength(2));
  expect(commands.map(c => [c.body.type, c.body.typeName])).toEqual([['SET_INFO', 'Üye'], ['SET_INFO', null]]);
}, 30_000);

it.each(['F7', 'F8', 'sunucu', 'muaf'])('ödeme öncesi tür kontrolü (%s)', async mode => {
  let ticket = ticketOf({ orderTypeExempt: mode === 'muaf', total: 1500, itemCount: 1, lines: [
    { id: 'l1', menuItemId: ITEM_CAY, kind: 'ITEM', name: 'Çay', code: null, categoryName: null, unitPrice: 1500, quantity: 1, total: 1500, taxRateBp: 1000, addedByName: 'Ayşe', note: null, configKey: null, children: [], displayUnitPrice: 1500, displayTotal: 1500 },
  ] });
  const sent: string[] = [];
  renderPos(baseRoutes(cfgOf({ startPage: 'TABLES', askGuestCount: false, orderTypes: ['Üye'], orderTypeRequired: mode !== 'sunucu' }), () => floorOf([table({})]), {
    'GET /pos/drawers/status': { open: true },
    'GET /pos/menu/terminal': { ...pkg, paymentMethods: [{ ...pkg.paymentMethods[0], fastPayment: true, showChangeCalculator: false }] },
    'POST /pos/tickets': () => ({ ticket, duplicate: false }),
    'POST /pos/tickets/tk-1/lock': () => ({ ticket }),
    'POST /pos/tickets/tk-1/commands': (req: FakeRequest) => {
      sent.push(req.body.type);
      if (req.body.type === 'PAY') return reply(400, { statusCode: 400, code: 'POS_ORDER_TYPE_REQUIRED', message: 'Ödemeden önce sipariş türünü seçin.' });
      ticket = { ...ticket, typeName: req.body.typeName, version: ticket.version + 1 };
      return { ticket, duplicate: false };
    },
  }));
  await userEvent.click(await screen.findByRole('button', { name: /^Masa 1, Boş/ }));
  await waitFor(() => expect(screen.getByRole('button', { name: /^Nakit ile öde/ })).toBeEnabled());
  await userEvent.keyboard(mode === 'F7' ? '{F7}' : '{F8}');
  if (mode === 'muaf') {
    await waitFor(() => expect(sent).toEqual(['PAY']));
    return;
  }
  const dlg = await screen.findByRole('dialog', { name: 'Sipariş türü' });
  expect(sent).toEqual(mode === 'sunucu' ? ['PAY'] : []);
  await userEvent.click(within(dlg).getByRole('button', { name: 'Üye' }));
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Sipariş türü' })).toBeNull());
  expect(sent).toEqual(mode === 'sunucu' ? ['PAY', 'SET_INFO'] : ['SET_INFO']);
  expect(screen.getByRole('combobox', { name: 'Sipariş türü' })).toHaveValue('Üye');
}, 30_000);

it('eski ana kasa türü bilinmeyen adisyonda varsayılan ürün ve hızlı tahsilat açılmaz', async () => {
  const ticket = ticketOf({ hubTypeUnknown: true, total: 1500, itemCount: 1, lines: [
    { id: 'l1', menuItemId: ITEM_CAY, kind: 'ITEM', name: 'Çay', code: null, categoryName: null, unitPrice: 1500, quantity: 1, total: 1500, taxRateBp: 1000, addedByName: 'Ayşe', note: null, configKey: null, children: [], displayUnitPrice: 1500, displayTotal: 1500 },
  ] });
  const api = renderPos(baseRoutes(cfgOf({ startPage: 'TABLES', askGuestCount: false, orderTypes: ['Üye'] }), () => floorOf([table({})]), {
    'GET /pos/menu/terminal': { ...pkg, typePrices: [{ name: 'Üye', orderTypes: ['Üye'], prices: [{ target: 'item:' + ITEM_CAY, price: 1100 }] }] },
    'POST /pos/tickets': { ticket, duplicate: false },
    'POST /pos/tickets/tk-1/lock': () => ({ ticket }),
  }));
  await userEvent.click(await screen.findByRole('button', { name: /^Masa 1, Boş/ }));
  const selector = await screen.findByRole('combobox', { name: 'Sipariş türü' });
  expect(selector).toBeDisabled();
  expect(selector).toHaveAccessibleDescription(/Ana kasa/);
  expect(screen.queryByRole('button', { name: /^Çay, ₺/ })).toBeNull();
  await userEvent.keyboard('{F7}{F8}');
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(api.find('POST', '/pos/tickets/tk-1/commands')).toHaveLength(0);
});

describe('rezervasyondan oturtma', () => {
  const reservation = { id: 'r1', name: 'Deniz', partySize: 3, startsAt: now, minutesUntil: 0, late: false };
  const detail = { ...reservation, status: 'CONFIRMED', version: 7, time: '18:30', tables: [{ id: 'tb-1', name: 'Masa 1' }] };
  const get = 'GET /pos/terminal/reservations/r1';
  const post = '/pos/terminal/reservations/r1/seat';
  const seated = { ...detail, status: 'SEATED', ticket: { id: 'tk-1', number: 41, status: 'OPEN' } };
  const setup = (allowed: boolean, extra: Record<string, Route>, multiTicket = false) => {
    const cfg = cfgOf({ startPage: 'TABLES', multiTicket });
    cfg.can = { ...cfg.can!, reservation: allowed };
    return renderPos(baseRoutes(cfg, () => floorOf([table({ reservation })]), {
      [get]: detail, 'GET /pos/tickets/tk-1': ticketOf(), ...extra,
    }));
  };
  const start = async () => userEvent.click(await screen.findByRole('button', { name: 'Masa 1 · Misafiri oturt' }));
  const confirm = async () => screen.findByRole('button', { name: 'Misafiri oturt' });

  it('önceden seçtiklerini gösterir; eklenemeyen varsa adisyona geçmeden söyler', async () => {
    const api = setup(true, {
      [get]: { ...detail, preorder: { items: [{ name: 'Köfte', quantity: 2, detail: 'Az pişmiş' }] } },
      ['POST ' + post]: { ...seated, preorder: { items: [{ name: 'Köfte', quantity: 2 }], missing: ['Künefe'] } },
    });
    await start();
    expect(await screen.findByText('2 × Köfte · Az pişmiş')).toBeVisible();
    await userEvent.click(await confirm());
    expect(await screen.findByText(/adisyona eklenmedi: Künefe/)).toBeVisible();
    expect(screen.queryByRole('heading', { name: 'Masa 1 · #41' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Adisyonu aç' }));
    expect(await screen.findByRole('heading', { name: 'Masa 1 · #41' })).toBeVisible();
    expect(api.find('POST', post)).toHaveLength(1);
  });

  it.each([false, true])('salon değiştirip misafiri oturtunca aynı salona döner, yanıt kaybı %s', async lost => {
    const cfg = cfgOf({ startPage: 'TABLES', afterOrder: 'TABLES' });
    cfg.can = { ...cfg.can!, reservation: true };
    let first = true;
    const api = renderPos(baseRoutes(cfg, () => ({ ...floorOf([table({ reservation })]), startAreaId: 'a2' }), {
      [get]: detail, 'GET /pos/tickets/tk-1': ticketOf(),
      ['POST ' + post]: () => {
        if (first && lost) {
          first = false;
          return reply(503, { message: 'Yanıt alınamadı' });
        }
        return seated;
      },
    }));
    expect(await screen.findByRole('tab', { name: /Bahçe/, selected: true })).toBeVisible();
    expect(screen.queryByRole('button', { name: /Masa 1 · Misafiri oturt/ })).toBeNull();
    await userEvent.click(screen.getByRole('tab', { name: /Salon/ }));
    await start();
    const button = await confirm();
    await act(async () => { fireEvent.click(button); fireEvent.click(button); });
    if (lost) await userEvent.click(await screen.findByRole('button', { name: 'Tekrar dene' }));
    expect(await screen.findByRole('heading', { name: 'Masa 1 · #41' })).toBeVisible();
    const calls = api.find('POST', post);
    expect(calls).toHaveLength(lost ? 2 : 1);
    expect(calls[0].body).toMatchObject({ clientRequestId: expect.any(String), tableIds: ['tb-1'], version: 7 });
    expect(calls.at(-1)?.body).toEqual(calls[0].body);
    expect(api.find('POST', '/pos/tickets')).toHaveLength(0);
    await userEvent.click(screen.getByRole('button', { name: /Kaydet ve masa planı/ }));
    expect(await screen.findByRole('tab', { name: /Salon/, selected: true })).toBeVisible();
  });

  it.each(['iptal', 'kişi sayısı', 'yetki', 'kesinti'] as const)('oturtma penceresi açıkken değişiklik: %s', async change => {
    const live = liveChannel();
    const network = { down: false };
    const cfg = cfgOf({ startPage: 'TABLES' });
    cfg.can = { ...cfg.can!, reservation: true };
    let current: FloorTable['reservation'] = reservation;
    let settings = cfg;
    const api = renderPos(baseRoutes(cfg, () => floorOf([table({ reservation: current })]), {
      [get]: detail, 'GET /pos/terminal/settings': () => settings,
    }), live, network);
    await start();
    await confirm();
    await waitFor(() => expect(live.opened).toBe(1));
    if (change === 'yetki') {
      settings = { ...cfg, can: { ...cfg.can!, reservation: false } };
      live.push('settings', { type: 'settings' });
    } else if (change === 'kesinti') {
      network.down = true;
      fireEvent(window, new Event('offline'));
    } else {
      current = change === 'iptal' ? null : { ...reservation, partySize: 6 };
      live.push('floor', { type: 'floor' });
    }
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Misafiri oturt' })).toBeNull(), { timeout: 2500 });
    expect(screen.queryByText(/Deniz/)).toBeNull();
    expect(api.find('POST', post)).toHaveLength(0);
    if (change === 'iptal') {
      // Aynı özet geri gelse bile eski onay artık geçerli değil.
      const seatButton = () => document.querySelector('[aria-label="Masa 1 · Misafiri oturt"]');
      expect(seatButton()).toBeNull();
      current = reservation;
      live.push('floor', { type: 'floor' });
      await waitFor(() => expect(seatButton()).not.toBeNull(), { timeout: 2500 });
      expect(screen.getByText('Rezervasyon değişti. Masa planını yenileyin.')).toBeVisible();
      expect(screen.queryByRole('button', { name: 'Misafiri oturt' })).toBeNull();
    }
    if (change === 'kesinti') {
      network.down = false;
      fireEvent(window, new Event('online'));
      expect(await screen.findByRole('button', { name: 'Masa 1 · Misafiri oturt' })).toBeVisible();
      expect(screen.queryByRole('dialog', { name: 'Rezervasyon' })).toBeNull();
    }
  });

  it.each([false, true])('yanıt kaybolunca yalnız görünür hesaba yönlendirir (gizli %s)', async hidden => {
    const live = liveChannel();
    const cfg = cfgOf({ startPage: 'TABLES' });
    cfg.can = { ...cfg.can!, reservation: true };
    let current = table({ reservation });
    const api = renderPos(baseRoutes(cfg, () => floorOf([current]), {
      [get]: detail,
      ['POST ' + post]: () => reply(503, { message: 'Yanıt alınamadı' }),
    }), live);
    await start();
    await userEvent.click(await confirm());
    await screen.findByRole('button', { name: 'Tekrar dene' });
    current = table({ state: 'OPEN', reservation: null, tickets: [
      { ...(ticketOf() as unknown as FloorTable['tickets'][number]), hidden },
    ] });
    live.push('floor', { type: 'floor' });
    expect(await screen.findByText(hidden ? 'Rezervasyon değişti. Masa planını yenileyin.'
      : 'Yanıt alınamadı. Masada açık adisyon var. Tekrar işlem yapmadan önce masayı kontrol edin.', {}, { timeout: 2500 })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Tekrar dene' })).toBeNull();
    expect(api.find('POST', post)).toHaveLength(1);
  });

  it('kendi oturtma işleminin salon bildirimi yanıttan önce gelince adisyonu bir kez açar', async () => {
    const live = liveChannel();
    const cfg = cfgOf({ startPage: 'TABLES' });
    cfg.can = { ...cfg.can!, reservation: true };
    let current: FloorTable['reservation'] = reservation;
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const api = renderPos(baseRoutes(cfg, () => floorOf([table({ reservation: current })]), {
      [get]: detail,
      ['POST ' + post]: async () => {
        current = null;
        live.push('floor', { type: 'floor' });
        await gate;
        return seated;
      },
      'GET /pos/tickets/tk-1': ticketOf(),
    }), live);
    await start();
    await userEvent.click(await confirm());
    try {
      await waitFor(() => expect(screen.queryByRole('button', { name: 'Misafiri oturt' })).toBeNull());
      expect(screen.getByRole('progressbar')).toBeVisible();
    } finally { release(); }
    expect(await screen.findByRole('heading', { name: 'Masa 1 · #41' })).toBeVisible();
    expect(api.find('POST', post)).toHaveLength(1);
  });

  it('izinsiz personel yalnız kısa bilgiyi görür', async () => {
    const api = setup(false, {});
    expect(await screen.findByRole('button', { name: /^Masa 1, Boş.*Rezervasyon/ })).toBeVisible();
    expect(screen.queryByRole('button', { name: /Misafiri oturt/ })).toBeNull();
    expect(api.find('GET', '/pos/terminal/reservations/r1')).toHaveLength(0);
  });

  it('kaybolan yanıtta aynı istekle dener, çift dokunuş yeni adisyon açmaz', async () => {
    let first = true;
    const api = setup(true, { ['POST ' + post]: () => {
      if (!first) return seated;
      first = false;
      return reply(503, { message: 'Yanıt alınamadı' });
    } });
    await start();
    const seat = await confirm();
    await act(async () => { fireEvent.click(seat); fireEvent.click(seat); });
    const retry = await screen.findByRole('button', { name: 'Tekrar dene' });
    expect(api.find('POST', post)).toHaveLength(1);
    await userEvent.click(retry);
    await screen.findByRole('heading', { name: 'Masa 1 · #41' });
    const calls = api.find('POST', post);
    expect(calls).toHaveLength(2);
    expect(calls[0].body).toEqual({ clientRequestId: expect.any(String), version: 7, tableIds: ['tb-1'] });
    expect(calls[1].body).toEqual(calls[0].body);
    expect(api.find('POST', '/pos/tickets')).toHaveLength(0);
  });

  it.each([false, true])('dolu masada açık seçim ister, gizli ve başka masadaki adisyonu sunmaz (çoklu %s)', async multi => {
    const api = setup(true, { ['POST ' + post]: (req: FakeRequest) => req.body.ticketId || req.body.newTicket ? seated :
      reply(409, { code: 'TABLE_OCCUPIED', message: 'Masa dolu', tickets: [
        { id: 'hidden', number: 42, hidden: true }, { id: 'other', number: 43, tableId: 'tb-2' },
        { id: 'tk-1', number: 41, tableId: 'tb-1' },
      ] }) }, multi);
    await start();
    await userEvent.click(await confirm());
    const join = await screen.findByRole('button', { name: /#41/ });
    expect(screen.queryByRole('button', { name: /#42|#43/ })).toBeNull();
    const separate = screen.queryByRole('button', { name: 'Ayrı adisyon aç' });
    expect(!!separate).toBe(multi);
    await userEvent.click(multi ? separate! : join);
    await screen.findByRole('heading', { name: 'Masa 1 · #41' });
    const requests = api.find('POST', post);
    expect(requests[1].body).toEqual({ clientRequestId: expect.any(String), version: 7, tableIds: ['tb-1'], ...(multi ? { newTicket: true } : { ticketId: 'tk-1' }) });
    expect(requests[1].body.clientRequestId).not.toBe(requests[0].body.clientRequestId);
  });

  it('iki masa ayrıldığında seçilen masa başta kalır ve sürüm çakışmasında yeni adisyon denenmez', async () => {
    const api = setup(true, {
      [get]: { ...detail, tables: [{ id: 'tb-2', name: 'Masa 2' }, ...detail.tables] },
      ['POST ' + post]: reply(409, { code: 'RESERVATION_VERSION', message: 'Kayıt değişti' }),
    });
    await start();
    await userEvent.click(await confirm());
    expect(await screen.findByText('Kayıt değişti')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Misafiri oturt' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Tekrar dene' })).toBeNull();
    expect(api.find('POST', post)).toHaveLength(1);
    expect(api.find('POST', post)[0].body.tableIds).toEqual(['tb-1', 'tb-2']);
  });

  it('yalnız gizli adisyon kaldığında numara veya ayrı adisyon seçeneği göstermez', async () => {
    const api = setup(true, { ['POST ' + post]: reply(409, {
      code: 'TABLE_OCCUPIED', message: 'Masada açık adisyon var (#42).', tickets: [{ id: 'hidden', hidden: true, number: 42 }],
    }) });
    await start();
    await userEvent.click(await confirm());
    expect(await screen.findByText('Bu masada açık adisyon var.')).toBeVisible();
    expect(screen.queryByText(/#42/)).toBeNull();
    expect(screen.getByText('Adisyonu görebilen bir yetkiliden yardım isteyin.')).toBeVisible();
    expect(screen.queryByRole('button', { name: /#42|Ayrı adisyon aç|^Misafiri oturt$/ })).toBeNull();
    expect(api.find('POST', post)).toHaveLength(1);
  });

  it('başka masaya taşınan rezervasyonu eski plandan oturtmaz', async () => {
    const api = setup(true, { [get]: { ...detail, tables: [{ id: 'tb-2', name: 'Masa 2' }] } });
    await start();
    expect(await screen.findByText('Rezervasyon değişti. Masa planını yenileyin.')).toBeVisible();
    expect(api.find('POST', post)).toHaveLength(0);
  });
});

it.each(['CHILD', 'ADULTS'] as const)('kişi dağılımı açılış ve düzenlemede toplamla birlikte gider (%s)', async guestMix => {
  const cfg = cfgOf({ startPage: 'TABLES', askGuestCount: true, guestCountRequired: true });
  Object.assign(cfg.settings, { guestMix });
  let current = ticketOf();
  const api = renderPos(baseRoutes(cfg, () => floorOf([table({})]), {
    'POST /pos/tickets': ({ body }: FakeRequest) => {
      current = ticketOf({ guestCount: body.guestCount, guests: body.guests });
      return { ticket: current, duplicate: false };
    },
    'POST /pos/tickets/tk-1/lock': () => ({ ticket: current }),
    'POST /pos/tickets/tk-1/commands': ({ body }: FakeRequest) => {
      current = { ...current, version: current.version + 1, guestCount: body.guestCount, guests: body.guests };
      return { ticket: current, duplicate: false };
    },
  }));
  await userEvent.click(await screen.findByRole('button', { name: /^Masa 1, Boş/ }));
  const dlg = within(await screen.findByRole('dialog', { name: 'Salon · Masa 1' }));
  expect(dlg.getByText('Kişi sayısını seçin')).toBeDisabled();
  await userEvent.click(dlg.getByLabelText('Kadın artır'));
  await userEvent.click(dlg.getByLabelText('Erkek artır'));
  const children = guestMix === 'CHILD' ? 1 : 0;
  if (children) await userEvent.click(dlg.getByLabelText('Çocuk artır'));
  else expect(dlg.queryByLabelText('Çocuk artır')).toBeNull();
  await userEvent.click(dlg.getByText('Masayı aç'));
  const guestCount = 2 + children;
  await screen.findByRole('heading', { name: 'Masa 1 · #41' });
  expect(api.find('POST', '/pos/tickets')[0].body).toMatchObject({ guestCount, guests: { women: 1, men: 1, children } });
  await userEvent.click(screen.getByLabelText(`Kişi sayısı ${guestCount}, değiştir`));
  const edit = within(await screen.findByRole('dialog', { name: 'Kişi sayısı ve müşteri' }));
  await userEvent.click(edit.getByLabelText('Erkek azalt'));
  await userEvent.click(edit.getByText('Kaydet'));
  await waitFor(() => expect(api.find('POST', '/pos/tickets/tk-1/commands')[0]?.body).toMatchObject({
    type: 'SET_INFO', guestCount: guestCount - 1, guests: { women: 1, men: 0, children },
  }));
  expect(api.find('POST', '/pos/tickets/tk-1/commands')[0].body).not.toHaveProperty('customerName');
});

it.each([true, false])('paket satışı üyeyi doğrular, ödemeyi kendiliğinden yinelemez (ilk deneme üye %s)', async firstMember => {
  let member = firstMember;
  let ticket = ticketOf({ total: 1500, itemCount: 1, lines: [
    { id: 'l1', menuItemId: ITEM_CAY, kind: 'ITEM', name: 'Çay paketi', code: null, categoryName: null, unitPrice: 1500, quantity: 1, total: 1500, taxRateBp: 1000, addedByName: 'Ayşe', note: null, configKey: null, children: [], displayUnitPrice: 1500, displayTotal: 1500 },
  ] });
  const sent: string[] = [];
  renderPos(baseRoutes(cfgOf({ startPage: 'TABLES', askGuestCount: false }), () => floorOf([table({})]), {
    'GET /pos/terminal/packages': () => ({ member: member ? { id: 'm', blocked: false } : null, packages: [] }),
    'GET /pos/drawers/status': { open: true },
    'GET /pos/menu/terminal': { ...pkg, paymentMethods: [{ ...pkg.paymentMethods[0], fastPayment: true, showChangeCalculator: false }] },
    'POST /pos/tickets': () => ({ ticket, duplicate: false }),
    'POST /pos/tickets/tk-1/lock': () => ({ ticket }),
    'POST /pos/tickets/tk-1/commands': (req: FakeRequest) => {
      sent.push(req.body.type);
      if (req.body.type === 'PAY') return reply(422, { statusCode: 422, code: 'PACKAGE_MEMBER_REQUIRED', message: 'Üye gerekli.' });
      ticket = { ...ticket, customerLabel: 'Ada', version: ticket.version + 1 };
      return { ticket, duplicate: false };
    },
  }));
  await userEvent.click(await screen.findByRole('button', { name: /^Masa 1, Boş/ }));
  await waitFor(() => expect(screen.getByRole('button', { name: /^Nakit ile öde/ })).toBeEnabled());
  await userEvent.keyboard('{F8}');
  const dialog = within(await screen.findByRole('dialog', { name: 'Müşteri ekle' }));
  expect(sent).toEqual(['PAY']);
  await userEvent.type(dialog.getByRole('textbox'), 'KART123');
  await userEvent.click(dialog.getByRole('button', { name: 'Ekle' }));
  if (!firstMember) {
    expect(await dialog.findByText(/Üyelik bulunamadı/)).toBeVisible();
    expect(sent).toEqual(['PAY', 'SET_CUSTOMER']);
    member = true;
    await userEvent.clear(dialog.getByRole('textbox'));
    await userEvent.type(dialog.getByRole('textbox'), 'KART456');
    await userEvent.click(dialog.getByRole('button', { name: 'Ekle' }));
  }
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Müşteri ekle' })).toBeNull());
  expect(sent).toEqual(firstMember ? ['PAY', 'SET_CUSTOMER'] : ['PAY', 'SET_CUSTOMER', 'SET_CUSTOMER']);
}, 30_000);

it('üyenin paketini adisyondan bir kez kullanır ve son hakkı aynı üründe geri alır', async () => {
  let ticket = ticketOf({ customerLabel: 'Ada', total: 1500, itemCount: 1, lines: [
    { id: 'l1', menuItemId: ITEM_CAY, kind: 'ITEM', name: 'Çay', code: null, categoryName: null, unitPrice: 1500, quantity: 1, total: 1500, taxRateBp: 1000, addedByName: 'Ayşe', note: null, configKey: null, children: [], displayUnitPrice: 1500, displayTotal: 1500 },
  ] });
  const sent: unknown[] = [];
  const queries: (string | null)[] = [];
  renderPos(baseRoutes(cfgOf({ startPage: 'TABLES', askGuestCount: false }), () => floorOf([table({})]), {
    'POST /pos/tickets': () => ({ ticket, duplicate: false }),
    'POST /pos/tickets/tk-1/lock': () => ({ ticket }),
    'GET /pos/terminal/packages': (req: FakeRequest) => {
      queries.push(req.query.get('ticketId'));
      return { member: { id: 'm', blocked: false }, packages: sent.length ? [] : [
        { id: 'g', name: 'Çay hakkı', left: 1, total: 5, leftToday: 1, lineIds: ['l1'] },
      ] };
    },
    'POST /pos/tickets/tk-1/commands': (req: FakeRequest) => {
      sent.push(req.body);
      const using = req.body.type === 'USE_PACKAGE';
      ticket = { ...ticket, version: ticket.version + 1, total: using ? 0 : 1500,
        lines: [{ ...ticket.lines[0], packageGrantId: using ? 'g' : null,
          discount: using ? { type: 'AMOUNT', amount: 1500, value: 1500, name: 'Çay hakkı', byName: 'Ayşe', reason: null } : null }] };
      return { ticket, duplicate: false };
    },
  }));
  await userEvent.click(await screen.findByRole('button', { name: /^Masa 1, Boş/ }));
  const open = async () => {
    const button = await screen.findByRole('button', { name: 'Ürün paketleri' });
    await waitFor(() => expect(button).toBeEnabled());
    await userEvent.click(button);
    return within(await screen.findByRole('dialog', { name: /Ürün paketleri/ }));
  };
  const dlg = await open();
  await userEvent.click(await dlg.findByRole('button', { name: '1 × Çay' }));
  await userEvent.click(await dlg.findByRole('button', { name: '1 hak kullan' }));
  await waitFor(() => expect(screen.queryByRole('dialog', { name: /Ürün paketleri/ })).toBeNull());
  expect(sent).toMatchObject([{ type: 'USE_PACKAGE', packageGrantId: 'g', lineId: 'l1', quantity: 1, version: 1 }]);
  expect(await screen.findByText(/Paket · Çay hakkı/)).toBeVisible();
  const second = await open();
  await userEvent.click(await second.findByRole('button', { name: 'Kullanımı geri al' }));
  await waitFor(() => expect(sent).toHaveLength(2));
  expect(sent[1]).toMatchObject({ type: 'REMOVE_DISCOUNT', lineId: 'l1', version: 2 });
  expect(queries.every(id => id === 'tk-1')).toBe(true);
}, 30_000);

it.each([true, false])('paket üyesi yoksa menüye bakmadan nakitten önce müşteri ister (kayıt izni %s)', async allowed => {
  const ticket = ticketOf({ requiresPackageMember: true, total: 1500, itemCount: 1, lines: [
    { id: 'l1', menuItemId: ITEM_CAY, kind: 'ITEM', name: 'Çay paketi', code: null, categoryName: null, unitPrice: 1500, quantity: 1, total: 1500, taxRateBp: 1000, addedByName: 'Ayşe', note: null, configKey: null, children: [], displayUnitPrice: 1500, displayTotal: 1500 },
  ] });
  const sent: unknown[] = [];
  renderPos(baseRoutes(cfgOf({ startPage: 'TABLES', askGuestCount: false }), () => floorOf([table({})]), {
    'GET /pos/terminal/ops': terminalOps({ can: { ...terminalOps().can, addMember: allowed } }),
    'GET /pos/drawers/status': { open: true },
    'GET /pos/menu/terminal': { ...pkg, paymentMethods: [{ ...pkg.paymentMethods[0], fastPayment: true, showChangeCalculator: false }] },
    'POST /pos/tickets': () => ({ ticket, duplicate: false }),
    'POST /pos/tickets/tk-1/lock': () => ({ ticket }),
    'POST /pos/terminal/members': (req: FakeRequest) => {
      sent.push(req.body);
      return { created: true, label: 'Ada' };
    },
    'GET /pos/terminal/packages': { member: { id: 'member', blocked: false }, packages: [] },
    'POST /pos/tickets/tk-1/commands': (req: FakeRequest) => {
      sent.push(req.body);
      return { ticket: { ...ticket, version: 2, requiresPackageMember: undefined, customerLabel: 'Ada' }, duplicate: false };
    },
  }));
  await userEvent.click(await screen.findByRole('button', { name: /^Masa 1, Boş/ }));
  await waitFor(() => expect(screen.getByRole('button', { name: /^Nakit ile öde/ })).toBeEnabled());
  await userEvent.keyboard('{F8}');
  const dlg = within(await screen.findByRole('dialog', { name: 'Müşteri ekle' }));
  expect(sent).toEqual([]);
  if (!allowed) return expect(dlg.queryByText('Yeni üye')).toBeNull();
  await userEvent.click(dlg.getByText('Yeni üye'));
  await userEvent.type(dlg.getByLabelText('Ad soyad'), 'Ada');
  await userEvent.type(dlg.getByLabelText('Cep telefonu'), '05000000000');
  const save = dlg.getByRole('button', { name: 'Kaydet ve ekle' });
  expect(save).toBeDisabled();
  expect(dlg.getByRole('checkbox')).not.toBeChecked();
  await userEvent.click(dlg.getByRole('checkbox'));
  await userEvent.click(save);
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(sent).toMatchObject([{ name: 'Ada', phone: '05000000000', consent: true }, { type: 'SET_CUSTOMER', customer: '05000000000' }]);
}, 30_000);

it.each([[false, 1], [true, 0]])('boş görünen masa doluysa içindeki tek adisyon ilk dokunuşta açılır; gizliyse açılmaz (gizli: %s)', async (hidden, opened) => {
  const moved = ticketOf({ id: 'tk-9' });
  const api = renderPos(baseRoutes(cfgOf({ startPage: 'TABLES', askGuestCount: false }), () => floorOf([table({})]), {
    'POST /pos/tickets': reply(409, { code: 'TABLE_OCCUPIED', message: 'Masa 1 masasında açık adisyon var (#40).', tickets: [{ id: 'tk-9', number: 40, ...(hidden ? { hidden: true } : {}) }] }),
    'GET /pos/tickets/tk-9': moved,
    'POST /pos/tickets/tk-9/lock': { ticket: moved },
  }));
  await userEvent.click(await screen.findByRole('button', { name: /^Masa 1, Boş/ }));
  expect(await screen.findByText(hidden ? 'Bu masada açık adisyon var.' : /Masa 1 masasında açık adisyon var/)).toBeVisible();
  if (hidden) expect(screen.queryByText(/#40/)).toBeNull();
  if (opened) expect(await screen.findByRole('textbox', { name: 'Ürün ara' })).toBeVisible();
  expect(api.find('GET', '/pos/tickets/tk-9')).toHaveLength(opened);
  expect(api.find('POST', '/pos/tickets')).toHaveLength(1);
});

it('çoklu adisyonda boş görünen masa boş diye açılır; dolu masaya bilerek eklenen adisyon bunu istemez', async () => {
  const other = { id: 'tk-8', number: 40, total: 0, itemCount: 0 } as unknown as FloorTable['tickets'][number];
  const api = renderPos(baseRoutes(cfgOf({ startPage: 'TABLES', askGuestCount: false, multiTicket: true }), () => floorOf([table({}), table({ id: 'tb-2', name: 'Masa 2', state: 'OPEN', tickets: [other] })]), {
    'POST /pos/tickets': reply(409, { code: 'POS_X', message: 'Olmadı' }),
  }));
  await userEvent.click(await screen.findByRole('button', { name: /^Masa 1, Boş/ }));
  await waitFor(() => expect(api.find('POST', '/pos/tickets')).toHaveLength(1));
  await userEvent.click(screen.getByRole('button', { name: /^Masa 2/ }));
  await userEvent.click(await screen.findByRole('button', { name: /Yeni adisyon/ }));
  await waitFor(() => expect(api.find('POST', '/pos/tickets')).toHaveLength(2));
  expect(api.find('POST', '/pos/tickets').map(r => r.body.expectEmpty)).toEqual([true, undefined]);
});
