import { TicketChooser } from './TableDialogs';
import { cachedFloor } from './offline/cachedAccess';
import { TablePickerDialog } from './TableMoveDialogs';
import { openBasketTools } from './ticketPanelTestTools';
/**
 * POS-3 geriye dönük düzeltmeler, satış ekranı (Kardo çizelgesi §2.5):
 * masa aç + 1 ürün + kaydet dokunuş sayısı (D3-4), kişi sayısı zorunluyken
 * açılış penceresi kapanmaz, "Ad ver" çipi (D3-7), tükendi masa planından ve
 * kim/ne zaman (D3-8), dar ekranda açık adisyonlar (D3-9), renk tabanı
 * (D3-13), "Benim masalarım" (isMine) ve aksesuar şekli.
 */
import { CacheProvider } from '@emotion/react';
import { ThemeProvider } from '@mui/material/styles';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { SalePackage, StaffSession, TerminalHome, Ticket } from '../../lib/pos';
import { colorFor, DEFAULT_SETTINGS, type FloorTable, type FloorTicket, type FloorView, isMine, stockOutWhen, type TerminalSettings, ticketWarnings, timerMinutes, warningText } from '../../lib/posFloor';
import { POS_SESSION_KEY, POS_TERMINAL_KEY } from '../../lib/posTerminal';
import { freshEmotionCache } from '../../test/emotion';
import { type FakeRequest, fakeApi, reply, type Route } from '../../test/fakeApi';
import { makeTheme } from '../../theme';
import { idleHeld } from './hooks';
import { StockOutDialog } from './StockOutDialog';
import { PosScreen } from './PosScreenPage';

const realMatchMedia = window.matchMedia;
const now = '2026-12-13T12:00:00.000Z';
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(now));
});
afterEach(() => {
  vi.useRealTimers();
  sessionStorage.clear();
  localStorage.clear();
  window.matchMedia = realMatchMedia;
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1024 });
});

const terminal = { id: 'term-1', name: 'Salon 1', branchName: 'Kadıköy', businessName: 'Yılmaz Kafe', timezone: 'Europe/Istanbul', currency: 'TRY' };
const session: StaffSession = { sessionToken: 'pss_ayse', expiresAt: new Date(Date.parse(now) + 8 * 3600_000).toISOString(), staff: { membershipId: 'm-ayse', name: 'Ayşe Yılmaz', initials: 'AY' } };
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

function cfgOf(over: Partial<typeof DEFAULT_SETTINGS> = {}, can = { takeover: true, stockOut: true, assignWaiter: true }): TerminalSettings {
  return { role: 'CASHIER', roleLabel: 'Kasa', profile: { id: 'p1', name: 'Salon' }, bridge: null, settings: { ...DEFAULT_SETTINGS, startPage: 'TABLES', ...over }, source: {} as TerminalSettings['source'], version: JSON.stringify(over), can };
}

const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
const table = (o: Partial<FloorTable>): FloorTable => ({ id: 'tb-1', name: 'Masa 1', shape: 'RECT', x: 0, y: 0, w: 1, h: 1, rotation: 0, seats: 4, dirtyAt: null, state: 'EMPTY', minutesOpen: null, tickets: [], ...o });
const fticket = (o: Partial<FloorTicket> = {}): FloorTicket => ({ id: 'tk-2', number: 40, version: 3, tableId: 'tb-2', total: 4500, itemCount: 2, guestCount: 2, customerName: null, customerLabel: null, waiterMembershipId: 'm-ali', waiterName: 'Ali Demir', openedAt: ago(45), openedByName: 'Ali Demir', lastOrderAt: null, billRequestedAt: null, payingAt: null, lock: null, ...o });

function ticketOf(o: Partial<Ticket> = {}): Ticket {
  return {
    id: 'tk-1', number: 41, status: 'OPEN', version: 1, orderType: 'DINE_IN', openedAt: now, openedByName: 'Ayşe Yılmaz', closedAt: null, closedByName: null, terminalName: 'Salon 1', businessDate: '2026-12-13',
    total: 0, taxTotal: 0, paidTotal: 0, changeGiven: 0, itemCount: 0, customerLabel: null, hasSale: false, lines: [], payments: [],
    tableId: 'tb-1', tableName: 'Masa 1', areaName: 'Salon', guestCount: null, customerName: null, waiterMembershipId: 'm-ayse', waiterName: 'Ayşe Yılmaz', billRequestedAt: null, payingAt: null, lastOrderAt: null, lock: null,
    ...o,
  };
}

function floorOf(tables: FloorTable[], area: Partial<FloorView['areas'][number]> = {}, quick: FloorTicket[] = []): FloorView {
  return {
    serverNow: new Date().toISOString(),
    settingsVersion: 'v',
    areas: [{ id: 'a1', name: 'Salon', gridCols: 4, gridRows: 3, showPlan: true, colorRules: [{ minutes: 30, color: '#E6A700' }], fixtures: [{ id: 'f1', kind: 'POOL', x: 3, y: 2, w: 1, h: 1, rotation: 0, shape: 'ROUND' }], tables, ...area }],
    quickTickets: quick,
  };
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

function baseRoutes(cfg: TerminalSettings, floor: () => FloorView, extra: Record<string, Route> = {}): Record<string, Route> {
  const home: TerminalHome = { terminal, staff: [{ membershipId: 'm-ayse', name: 'Ayşe Yılmaz', initials: 'AY', locked: false }], settings: cfg };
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

/** Adisyon açma ve komut uçları: kalemler eklendikçe sürüm artar. */
function ticketRoutes(start: Partial<Ticket> = {}) {
  let tk: Ticket | null = null;
  const cmds: FakeRequest[] = [];
  const routes: Record<string, Route> = {
    'POST /pos/tickets': (req: FakeRequest) => {
      tk = ticketOf({ guestCount: req.body.guestCount ?? null, customerName: req.body.customerName ?? null, ...start });
      return { ticket: tk, duplicate: false };
    },
    'GET /pos/tickets/tk-1': () => tk ?? ticketOf(start),
    'POST /pos/tickets/tk-1/lock': () => ({ ticket: tk ?? ticketOf(start) }),
    'POST /pos/tickets/tk-1/commands': (req: FakeRequest) => {
      cmds.push(req);
      const cur = tk ?? ticketOf(start);
      if (req.body.type === 'ADD_ITEM') {
        tk = { ...cur, version: cur.version + 1, total: 1500, lastOrderAt: now, lines: [{ id: 'l1', menuItemId: ITEM_CAY, kind: 'ITEM', name: 'Çay', code: null, categoryName: null, unitPrice: 1500, quantity: 1, total: 1500, taxRateBp: 1000, addedByName: 'Ayşe Yılmaz', note: null, configKey: null, children: [], displayUnitPrice: 1500, displayTotal: 1500 }] };
      } else if (req.body.type === 'SET_INFO') {
        tk = { ...cur, version: cur.version + 1, ...(req.body.guestCount !== undefined ? { guestCount: req.body.guestCount } : {}), ...(req.body.customerName !== undefined ? { customerName: req.body.customerName } : {}) };
      }
      return { ticket: tk, duplicate: false };
    },
  };
  return { routes, cmds };
}

/** Kullanıcının dokunuşlarını sayan userEvent sarmalayıcısı. */
function tapCounter() {
  const user = userEvent.setup();
  let taps = 0;
  return {
    get taps() {
      return taps;
    },
    tap: async (el: Element) => {
      taps++;
      await user.click(el);
    },
  };
}

// ---- Saf mantık ----

describe('renk tabanı ve "Benim masalarım" (posFloor)', () => {
  const rules = [
    { minutes: 30, color: '#E6A700' },
    { minutes: 60, color: '#D14343' },
  ];
  const base = Date.parse('2026-12-13T12:00:00Z');
  const at = (min: number) => base + min * 60_000;
  const tk = (o: Partial<{ openedAt: string; lastOrderAt: string | null; billRequestedAt: string | null; payingAt: string | null; itemCount: number }> = {}) => ({ openedAt: '2026-12-13T12:00:00Z', lastOrderAt: null, billRequestedAt: null, payingAt: null, itemCount: 1, ...o });

  it('LAST_ORDER son siparişten, OPENED açılıştan sayar (saat sahte); sipariş yoksa açılış', () => {
    const t = [tk({ lastOrderAt: '2026-12-13T12:50:00Z' })];
    expect(timerMinutes(t, 'OPENED', at(70))).toBe(70);
    expect(timerMinutes(t, 'LAST_ORDER', at(70))).toBe(20);
    expect(colorFor(timerMinutes(t, 'OPENED', at(70)), rules)).toBe('#D14343');
    expect(colorFor(timerMinutes(t, 'LAST_ORDER', at(70)), rules)).toBeNull();
    expect(timerMinutes([tk()], 'LAST_ORDER', at(35))).toBe(35);
    // Çoklu adisyonda en son sipariş geçerli.
    expect(timerMinutes([tk({ lastOrderAt: '2026-12-13T12:10:00Z' }), tk({ lastOrderAt: '2026-12-13T12:40:00Z' })], 'LAST_ORDER', at(70))).toBe(30);
    // Taban bilinmiyorsa (eski sunucu) açılıştan.
    expect(timerMinutes(t, undefined, at(70))).toBe(70);
    expect(timerMinutes([], 'LAST_ORDER', at(70))).toBeNull();
  });

  it('hesap istenen ya da ödemesi alınan masada zamanlayıcı nötr', () => {
    expect(timerMinutes([tk({ billRequestedAt: '2026-12-13T12:30:00Z' })], 'OPENED', at(90))).toBeNull();
    expect(timerMinutes([tk(), tk({ payingAt: '2026-12-13T12:30:00Z' })], 'LAST_ORDER', at(90))).toBeNull();
  });

  it('basılmış fiş yalnız kendi hesap isteğini karşılar, yeni istek ve ödeme nötr kalır', () => {
    const printed = fticket({ billRequestedAt: ago(8), billPrintedAt: ago(5) });
    const time = Date.parse(now);
    expect(timerMinutes([printed], 'OPENED', time - 1)).toBeNull();
    expect(timerMinutes([printed], 'OPENED', time)).toBe(45);
    expect(timerMinutes([{ ...printed, billRequestedAt: ago(1) }], 'OPENED', time)).toBeNull();
    expect(timerMinutes([{ ...printed, payingAt: ago(1) }], 'OPENED', time)).toBeNull();
    expect(timerMinutes([printed, fticket({ id: 'tk-3', billRequestedAt: ago(1) })], 'OPENED', time)).toBeNull();
  });

  it('isMine: garsonu ben olan açık adisyonu olan masa', () => {
    expect(isMine(table({ tickets: [fticket({ waiterMembershipId: 'm-ayse' })] }), 'm-ayse')).toBe(true);
    expect(isMine(table({ tickets: [fticket({ waiterMembershipId: 'm-ali' }), fticket({ id: 'x', waiterMembershipId: 'm-ayse' })] }), 'm-ayse')).toBe(true);
    expect(isMine(table({ tickets: [fticket({ waiterMembershipId: 'm-ali' })] }), 'm-ayse')).toBe(false);
    expect(isMine(table({ tickets: [fticket({ waiterMembershipId: null })] }), 'm-ayse')).toBe(false);
    expect(isMine(table({}), 'm-ayse')).toBe(false);
  });

  it('uzun açık eşiği ayardan (C·P3-17): varsayılan 12 sa, 2 sa seçilince 3 saatlik adisyon uyarılı', () => {
    const t = { openedAt: '2026-12-13T12:00:00Z', total: 100, itemCount: 1 };
    expect(ticketWarnings(t, at(180))).toEqual([]);
    expect(ticketWarnings(t, at(180), 120)).toEqual(['STALE']);
    expect(ticketWarnings(t, at(12 * 60))).toEqual(['STALE']);
    expect(warningText('STALE')).toBe('12 saatten uzun açık');
    expect(warningText('STALE', 120)).toBe('2 saatten uzun açık');
    expect(warningText('STALE', 90)).toBe('1 sa 30 dk üstü açık');
  });

  it('tükendi saati gece yarısında şubenin gününe göre yazılır', () => {
    const ref = Date.parse('2026-12-13T21:15:00Z');
    const mark = '2026-12-13T20:55:00Z';
    expect(stockOutWhen(mark, 'Europe/Istanbul', ref, true)).toBe('13 Ara 23:55');
    expect(stockOutWhen(mark, 'UTC', ref)).toBe('Bugün 20:55');
  });

  it('sonradan açılan boş adisyon renk eşiğini sıfırlamaz', () => {
    const first = tk({ lastOrderAt: '2026-12-13T12:10:00Z' });
    const empty = tk({ openedAt: '2026-12-13T13:00:00Z', itemCount: 0 });
    expect(timerMinutes([first, empty], 'LAST_ORDER', at(70))).toBe(60);
  });
});

// ---- Ekran ----

describe('masa aç + 1 ürün + kaydet (D3-4)', () => {
  it('kişi ve ad sorusu kapalıyken 3 dokunuş: masa, ürün, Kaydet (Kardo 3)', async () => {
    const t = ticketRoutes();
    const api = renderPos(baseRoutes(cfgOf({ askGuestCount: false, askCustomerName: false, afterOrder: 'TABLES' }), () => floorOf([table({})]), t.routes));
    const c = tapCounter();
    await c.tap(await screen.findByRole('button', { name: /^Masa 1, Boş/ }));
    await c.tap(await screen.findByRole('button', { name: /^Çay, ₺15,00/ }));
    await waitFor(() => expect(t.cmds).toHaveLength(1));
    await c.tap(screen.getByRole('button', { name: /Kaydet ve masa planı/ }));
    expect(await screen.findByRole('tab', { name: /Salon/ })).toBeInTheDocument();
    expect(c.taps).toBe(3);
    expect(api.find('POST', '/pos/tickets')[0].body).toMatchObject({ tableId: 'tb-1' });
    expect(api.find('POST', '/pos/tickets')[0].body.guestCount).toBeUndefined();
    expect(t.cmds[0].body).toMatchObject({ type: 'ADD_ITEM', menuItemId: ITEM_CAY });
    await waitFor(() => expect(api.find('POST', '/pos/tickets/tk-1/unlock').length).toBeGreaterThan(0));
  });

  it('kişi sayısı isteğe bağlıyken pencere Esc ile kapanır; zorunluyken Esc ve dışarı dokunma kapatmaz, yalnız "Vazgeç"', async () => {
    renderPos(baseRoutes(cfgOf({ askGuestCount: true, guestCountRequired: false }), () => floorOf([table({})])));
    await userEvent.click(await screen.findByRole('button', { name: /^Masa 1, Boş/ }));
    await screen.findByRole('dialog', { name: 'Salon · Masa 1' });
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Salon · Masa 1' })).not.toBeInTheDocument());
  });

  it('kişi sayısı zorunluyken açılış penceresi kapatılamaz', async () => {
    const api = renderPos(baseRoutes(cfgOf({ askGuestCount: true, guestCountRequired: true }), () => floorOf([table({})])));
    await userEvent.click(await screen.findByRole('button', { name: /^Masa 1, Boş/ }));
    const dlg = await screen.findByRole('dialog', { name: 'Salon · Masa 1' });
    await userEvent.keyboard('{F4}{Escape}');
    expect(screen.getByRole('dialog', { name: 'Salon · Masa 1' })).toBeInTheDocument();
    // Arka plana dokunmak da kapatmaz.
    const backdrop = document.querySelector('.MuiBackdrop-root');
    if (backdrop) await userEvent.click(backdrop);
    expect(screen.getByRole('dialog', { name: 'Salon · Masa 1' })).toBeInTheDocument();
    expect(within(dlg).getByRole('button', { name: 'Kişi sayısını seçin' })).toBeDisabled();
    await userEvent.click(within(dlg).getByRole('button', { name: 'Vazgeç' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Salon · Masa 1' })).not.toBeInTheDocument());
    expect(api.find('POST', '/pos/tickets')).toHaveLength(0);
  });
});

describe('adisyona sonradan ad (D3-7)', () => {
  it('"müşteri adı sor" kapalıyken de "Ad ver" çipi ad penceresini açar ve SET_INFO gönderir', async () => {
    const t = ticketRoutes({ guestCount: 2 });
    renderPos(baseRoutes(cfgOf({ askGuestCount: false, askCustomerName: false }), () => floorOf([table({})]), t.routes));
    await userEvent.click(await screen.findByRole('button', { name: /^Masa 1, Boş/ }));
    await openBasketTools();
    await userEvent.click(await screen.findByRole('button', { name: 'Adisyona ad ver' }));
    const dlg = await screen.findByRole('dialog', { name: 'Kişi sayısı ve müşteri' });
    await userEvent.type(within(dlg).getByLabelText(/Müşteri adı/), 'Mehmet Bey');
    await userEvent.click(within(dlg).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(t.cmds.some((c) => c.body.type === 'SET_INFO')).toBe(true));
    const patch = t.cmds.find((c) => c.body.type === 'SET_INFO')!.body;
    expect(patch).toMatchObject({ type: 'SET_INFO', customerName: 'Mehmet Bey' });
    expect(patch).not.toHaveProperty('guestCount');
    expect(patch).not.toHaveProperty('guests');
    expect(await screen.findByLabelText('Kişi sayısı 2, değiştir')).toBeVisible();
    expect(await screen.findByRole('button', { name: 'Adisyon adı Mehmet Bey, değiştir' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Adisyona ad ver' })).not.toBeInTheDocument();
  });
});

describe('tükendi masa planından (D3-8)', () => {
  it.each(['TABLES', 'QUICK'] as const)('%s ekranında günlük sınır elle konan işaretten ayrı tutulur', async startPage => {
    const menu = { ...pkg, items: pkg.items.map(i => ({
      ...i, dailyLimits: Array(7).fill(2), dailyRemaining: 0, soldOut: true, manualSoldOut: i.id === ITEM_TOST,
    })) };
    renderPos(baseRoutes(cfgOf({ startPage }), () => floorOf([table({})]), {
      'GET /pos/menu/terminal': menu,
      'GET /pos/stock-outs': [{ menuItemId: ITEM_TOST, setByName: 'Görevli', createdAt: now }],
    }));
    await userEvent.click(await screen.findByRole('button', { name: 'Tükendi' }));
    const dlg = within(await screen.findByRole('dialog', { name: 'Tükenen ürünler' }));
    expect(await dlg.findByText('Tükendi: Görevli · bugün 15:00')).toBeInTheDocument();
    expect(idleHeld()).toBe(true);
    expect(dlg.getByRole('switch', { name: 'Çay tükendi' })).not.toBeChecked();
    expect(dlg.getByRole('switch', { name: 'Tost tükendi' })).toBeChecked();
    await userEvent.click(dlg.getByRole('tab', { name: 'Tükenenler (1)' }));
    expect(dlg.queryByRole('switch', { name: 'Çay tükendi' })).not.toBeInTheDocument();
    expect(dlg.getByRole('switch', { name: 'Tost tükendi' })).toBeChecked();
    await userEvent.click(dlg.getByRole('button', { name: 'Tamam' }));
    await waitFor(() => expect(idleHeld()).toBe(false));
  });

  it('masa planı üst çubuğunda "Tükendi"; pencerede kim ve ne zaman işaretlediği görünür', async () => {
    const mark = new Date('2026-12-13T11:32:00Z');
    const api = renderPos(
      baseRoutes(cfgOf({}), () => floorOf([table({})]), {
        'GET /pos/stock-outs': [{ id: 's1', menuItemId: ITEM_TOST, optionId: null, name: 'Tost', remaining: null, soldOut: true, setByName: 'Selin Sorumlu', createdAt: mark.toISOString() }],
      }),
    );
    await screen.findByRole('button', { name: /^Masa 1, Boş/ });
    await userEvent.click(screen.getByRole('button', { name: 'Tükendi' }));
    const dlg = await screen.findByRole('dialog', { name: 'Tükenen ürünler' });
    expect(await within(dlg).findByText('Tükendi: Selin Sorumlu · bugün 14:32')).toBeInTheDocument();
    expect(within(dlg).getByRole('switch', { name: 'Tost tükendi' })).toBeChecked();
    expect(api.find('GET', '/pos/stock-outs').length).toBeGreaterThan(0);
  });

  it('tükendi yetkisi olmayan personelde masa planında düğme yok', async () => {
    renderPos(baseRoutes(cfgOf({}, { takeover: false, stockOut: false, assignWaiter: false }), () => floorOf([table({})])));
    await screen.findByRole('button', { name: /^Masa 1, Boş/ });
    expect(screen.queryByRole('button', { name: 'Tükendi' })).not.toBeInTheDocument();
  });
});

describe('uzun açık eşiği satış ekranında (C·P3-17)', () => {
  it('işletme eşiği 2 saatken 3 saattir açık masa uyarılı; açık adisyonlarda metin eşiği söyler', async () => {
    renderPos(baseRoutes(cfgOf({ staleMinutes: 120 }), () => floorOf([table({ id: 'tb-2', name: 'Masa 2', tickets: [fticket({ tableId: 'tb-2', openedAt: ago(180) })] })])));
    expect(await screen.findByRole('button', { name: /^Masa 2, .*uyarı: 2 saatten uzun açık/ })).toBeInTheDocument();
    expect(within(screen.getByRole('complementary', { name: 'Açık adisyonlar' })).getByText('2 saatten uzun açık')).toBeInTheDocument();
  });
  it('varsayılan 12 saatte aynı masa uyarısız', async () => {
    renderPos(baseRoutes(cfgOf({}), () => floorOf([table({ id: 'tb-2', name: 'Masa 2', tickets: [fticket({ tableId: 'tb-2', openedAt: ago(180) })] })])));
    const card = await screen.findByRole('button', { name: /^Masa 2, / });
    expect(card.getAttribute('aria-label')).not.toMatch(/uyarı/);
  });
});

describe('dar ekranda açık adisyonlar (D3-9)', () => {
  it('360 px: yan panel yerine "Açık adisyonlar" düğmesi; çekmecede liste, satıra dokununca adisyon açılır', async () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 360 });
    window.matchMedia = ((query: string) => {
      // "max-width: 899.95px" gibi dar ekran sorguları 360 px'de doğru.
      const max = /max-width:\s*([\d.]+)px/.exec(query);
      const min = /min-width:\s*([\d.]+)px/.exec(query);
      const matches = (!max || 360 <= Number(max[1])) && (!min || 360 >= Number(min[1]));
      return { matches, media: query, onchange: null, addListener: () => undefined, removeListener: () => undefined, addEventListener: () => undefined, removeEventListener: () => undefined, dispatchEvent: () => false } as MediaQueryList;
    }) as typeof window.matchMedia;
    const t = ticketRoutes({ guestCount: 2 });
    renderPos(baseRoutes(cfgOf({}), () => floorOf([table({}), table({ id: 'tb-2', name: 'Masa 2', x: 1, tickets: [fticket({ id: 'tk-1', tableId: 'tb-2' })] })]), t.routes));
    const btn = await screen.findByRole('button', { name: /Açık adisyonlar · ₺45,00/ });
    expect(screen.queryByRole('complementary', { name: 'Açık adisyonlar' })).not.toBeInTheDocument();
    await userEvent.click(btn);
    const drawer = await screen.findByRole('dialog', { name: 'Açık adisyonlar' });
    expect(within(drawer).getByLabelText('Açık toplam')).toHaveTextContent('₺45,00');
    await userEvent.click(within(drawer).getByRole('button', { name: /^Adisyon #40, Masa 2/ }));
    expect(await screen.findByRole('heading', { name: 'Masa 1 · #41' })).toBeInTheDocument();
  });

  it('geniş ekranda yan panel var, düğme yok', async () => {
    renderPos(baseRoutes(cfgOf({}), () => floorOf([table({ tickets: [fticket({ tableId: 'tb-1' })] })])));
    expect(await screen.findByRole('complementary', { name: 'Açık adisyonlar' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Açık adisyonlar ·/ })).not.toBeInTheDocument();
  });
});

describe('renk tabanı ve aksesuar şekli satış ekranında (D3-13, D3-2)', () => {
  const open = (o: Partial<FloorTicket>) => table({ id: 'tb-2', name: 'Masa 2', tickets: [fticket({ tableId: 'tb-2', openedAt: ago(45), lastOrderAt: ago(5), ...o })] });

  it('son siparişten sayan bölümde 45 dk açık masa (son sipariş 5 dk önce) renksiz; açılıştan sayan bölümde renkli', async () => {
    vi.useRealTimers();
    vi.useFakeTimers({ now: new Date(now), toFake: ['Date', 'setInterval', 'clearInterval'] });
    let base: 'LAST_ORDER' | 'OPENED' = 'LAST_ORDER';
    renderPos(baseRoutes(cfgOf({}), () => floorOf([open({})], { colorBase: base })));
    const card = await screen.findByRole('button', { name: /^Masa 2, Açık/ });
    expect(card).not.toHaveAttribute('data-timer');
    expect(card).toHaveAccessibleName(/son sipariş 5 dk önce/);
    base = 'OPENED';
    // Akış yokken bir yoklama aralığı ilerlet, yeni bölüm ayarı aynı karta yansısın.
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(card).toHaveAttribute('data-timer', '#E6A700');
    expect(card).toHaveAccessibleName(/bekleme sınırı aşıldı/);
  });

  it('hesap istenen masada renk nötr', async () => {
    renderPos(baseRoutes(cfgOf({}), () => floorOf([open({ billRequestedAt: ago(1), lastOrderAt: null })], { colorBase: 'OPENED' })));
    const card = await screen.findByRole('button', { name: /^Masa 2, Hesap istedi/ });
    expect(card).not.toHaveAttribute('data-timer');
  });

  it('fiş basımından beş dakika sonra renk eşiğini bölümün son sipariş ayarıyla uygular', async () => {
    const printed = (id: number, minutes: number, last: number) => table({
      id: `tb-${id}`, name: `Masa ${id}`, x: id - 1,
      tickets: [fticket({ id: `tk-${id}`, tableId: `tb-${id}`, lastOrderAt: ago(last), billRequestedAt: ago(minutes), billPrintedAt: ago(minutes) })],
    });
    renderPos(baseRoutes(cfgOf({}), () => floorOf([
      printed(1, 4, 40), printed(2, 5, 40), printed(3, 5, 10),
    ], { colorBase: 'LAST_ORDER' })));
    const first = await screen.findByRole('button', { name: /^Masa 1, Hesap istedi/ });
    expect(first).not.toHaveAttribute('data-timer');
    expect(first).toHaveAccessibleName(/Hesap basıldı/);
    // Basılmış hesap artık istek değildir: safran dolgu yazıya döner.
    expect(first).toHaveAttribute('data-fill', 'busy');
    expect(within(first).getByText('Hesap basıldı')).toBeVisible();
    const second = screen.getByRole('button', { name: /^Masa 2, Hesap istedi/ });
    expect(second).not.toHaveAccessibleName(/Hesap basıldı/);
    expect(second).toHaveAttribute('data-fill', 'bill');
    expect(second).toHaveAttribute('data-table-id', 'tb-2');
    expect(second).toHaveAttribute('data-timer', '#E6A700');
    expect(screen.getByRole('button', { name: /^Masa 3, Hesap istedi/ })).not.toHaveAttribute('data-timer');
  });

  it('daire aksesuar krokide daire çizilir', async () => {
    localStorage.setItem('ik.pos.floorView', 'plan');
    renderPos(baseRoutes(cfgOf({}), () => floorOf([table({})])));
    await screen.findByRole('button', { name: /^Masa 1, Boş/ });
    const pool = screen.getByText('Havuz');
    expect(pool).toHaveAttribute('data-shape', 'ROUND');
    expect(pool).toHaveStyle({ borderRadius: '50%' });
  });
});

describe('masa açılışı ve cihaz ayarları (D3-4, D3-7, C·P3-18)', () => {
  it('dokununca yalnız terminal klavyesi açılır, seçili harfi değiştirir ve Tamam ile masayı açar', async () => {
    window.matchMedia = (query: string) => ({
      matches: query.includes('pointer: coarse'), media: query, onchange: null,
      addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => false,
    });
    const cfg = cfgOf({ askGuestCount: false, askCustomerName: true, onScreenKeyboard: true });
    const api = renderPos(baseRoutes(cfg, () => floorOf([table({})]), ticketRoutes().routes));
    await userEvent.click(await screen.findByRole('button', { name: /^Masa 1, Boş/ }));
    const field = await screen.findByRole('textbox', { name: /Müşteri adı/ }) as HTMLInputElement;
    await userEvent.type(field, 'A1A');
    const pad = within(await screen.findByRole('group', { name: 'Ekran klavyesi: Müşteri adı' }));
    expect(screen.queryByRole('group', { name: 'Ad klavyesi' })).not.toBeInTheDocument();
    field.setSelectionRange(1, 2);
    await userEvent.click(pad.getByRole('button', { name: 'ş' }));
    expect(field).toHaveValue('AşA');
    await userEvent.click(pad.getByRole('button', { name: 'Tamam' }));
    await waitFor(() => expect(api.find('POST', '/pos/tickets')[0]?.body).toMatchObject({ customerName: 'AşA' }));
  });

  it('dokunmatik ad klavyesi Türkçe harf, boşluk, rakam ve silme ile masa açar', async () => {
    window.matchMedia = (query: string) => ({
      matches: query.includes('pointer: coarse'), media: query, onchange: null,
      addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => false,
    });
    const api = renderPos(baseRoutes(cfgOf({ askGuestCount: true, guestCountRequired: true, askCustomerName: true }), () => floorOf([table({})]), ticketRoutes().routes));
    await userEvent.click(await screen.findByRole('button', { name: /^Masa 1, Boş/ }));
    const dlg = within(await screen.findByRole('dialog', { name: 'Salon · Masa 1' }));
    const field = dlg.getByRole('textbox', { name: /Müşteri adı/ });
    await userEvent.click(field);
    const pad = within(dlg.getByRole('group', { name: 'Ad klavyesi' }));
    for (const name of ['İ', 'ç', 'Boşluk', '123', '3', 'Son karakteri sil', '2']) {
      await userEvent.click(pad.getByRole('button', { name }));
    }
    expect(field).toHaveValue('İç 2');
    expect(dlg.getByRole('button', { name: 'Kişi sayısını seçin' })).toBeDisabled();
    await userEvent.click(dlg.getByRole('radio', { name: '4' }));
    await userEvent.click(dlg.getByRole('button', { name: 'Masayı aç' }));
    await waitFor(() => expect(api.find('POST', '/pos/tickets')[0]?.body).toMatchObject({ guestCount: 4, customerName: 'İç 2' }));
  });

  it('sistem klavyesi kapalıyken Ad ver alanında klavye elle açılır, seçim değişir ve 60 karakter sınırı korunur', async () => {
    const t = ticketRoutes();
    renderPos(baseRoutes(cfgOf({ hideSoftKeyboard: true, askGuestCount: false }), () => floorOf([table({})]), t.routes));
    await userEvent.click(await screen.findByRole('button', { name: /^Masa 1, Boş/ }));
    await openBasketTools();
    await userEvent.click(await screen.findByRole('button', { name: 'Adisyona ad ver' }));
    const field = screen.getByRole('textbox', { name: /Müşteri adı/ }) as HTMLInputElement;
    expect(field).toHaveAttribute('inputmode', 'none');
    await userEvent.type(field, 'a'.repeat(60));
    await userEvent.click(screen.getByRole('button', { name: 'Ekran klavyesi' }));
    const pad = within(screen.getByRole('group', { name: 'Ad klavyesi' }));
    await userEvent.click(pad.getByRole('button', { name: 'Ş' }));
    expect(field).toHaveValue('a'.repeat(60));
    field.setSelectionRange(0, 2);
    await userEvent.click(pad.getByRole('button', { name: 'Ş' }));
    await userEvent.click(pad.getByRole('button', { name: 'ı' }));
    await userEvent.click(screen.getByRole('button', { name: 'Klavyeyi kapat' }));
    expect(field).toHaveValue('Şı' + 'a'.repeat(58));
  });

  it('masa açılırken soru penceresi yoksa sunucu hatası planda görünür', async () => {
    renderPos(baseRoutes(cfgOf({ askGuestCount: false }), () => floorOf([table({})]), {
      'POST /pos/tickets': () => reply(400, { message: 'Masa arşivde.', code: 'POS_TABLE_NOT_FOUND' }),
    }));
    await userEvent.click(await screen.findByRole('button', { name: /^Masa 1, Boş/ }));
    expect(await screen.findByText('Masa arşivde.')).toBeInTheDocument();
  });

  it.each([true, false])('masa satışında ürün fotoğrafı terminal ayarına uyar (showImages=%s)', async showImages => {
    const menu = { ...pkg, items: [{ ...pkg.items[0], imageUrl: '/deneme.png' }] };
    renderPos(baseRoutes(cfgOf({ showImages, askGuestCount: false }), () => floorOf([table({})]), {
      ...ticketRoutes().routes, 'GET /pos/menu/terminal': menu,
    }));
    await userEvent.click(await screen.findByRole('button', { name: /^Masa 1, Boş/ }));
    const tile = await screen.findByRole('button', { name: /^Çay, ₺15,00/ });
    expect(!!within(tile).queryByAltText('Çay')).toBe(showImages);
  });

  it('telefon düzeni geniş ekranda da tek çekmece ve İngilizce boş durum gösterir', async () => {
    localStorage.setItem('ik.pos.language', 'en');
    renderPos(baseRoutes(cfgOf({ layout: 'PHONE' }), () => floorOf([table({})])));
    await userEvent.click(await screen.findByRole('button', { name: /Open tickets ·/ }));
    const drawer = within(await screen.findByRole('dialog', { name: 'Open tickets' }));
    expect(drawer.getByText('No open tickets.')).toBeInTheDocument();
    await userEvent.click(drawer.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });
});

it('ürüne özel boy kopyaları tek sayılır, ikinci ürünün adıyla da bulunur', async () => {
  const toggle = vi.fn().mockResolvedValue(undefined);
  const menu: SalePackage = {
    ...pkg,
    items: pkg.items.slice(0, 2).map((i, index) => ({ ...i, soldOut: false, groupIds: ['boy-' + index] })),
    optionGroups: [0, 1].map(index => ({
      id: 'boy-' + index, baseGroupId: 'boy', name: 'Boy', kind: 'PORTION', prompt: null,
      minSelect: 1, maxSelect: 1, allowRepeat: false,
      options: [{ id: 'buyuk', name: 'Büyük', priceDelta: 500 + index, isDefault: false, soldOut: true }],
    })),
  };
  render(<CacheProvider value={freshEmotionCache()}><ThemeProvider theme={makeTheme('light')}>
    <StockOutDialog open pkg={menu} onClose={() => undefined} onToggle={toggle} />
  </ThemeProvider></CacheProvider>);
  const dlg = within(await screen.findByRole('dialog', { name: 'Tükenen ürünler' }));
  const switches = () => dlg.getAllByRole('switch', { name: 'Boy: Büyük tükendi' });
  expect.soft(switches()).toHaveLength(1);
  await userEvent.click(dlg.getByRole('tab', { name: 'Tükenenler (1)' }));
  expect(switches()).toHaveLength(1);
  await userEvent.type(dlg.getByLabelText('Ürün ya da seçenek ara'), menu.items[1].name);
  await userEvent.click(dlg.getByRole('switch', { name: 'Boy: Büyük tükendi' }));
  expect(toggle).toHaveBeenCalledTimes(1);
  expect(toggle).toHaveBeenCalledWith({ optionId: 'buyuk' }, false, undefined);
});

it('D3-8: ürün adıyla arama bağlı seçeneği de bulur, bir değişiklik sürerken diğer anahtarlar kilitlenir', async () => {
  const menu: SalePackage = {
    ...pkg,
    items: [{ ...pkg.items[0], groupIds: ['g'] }, pkg.items[1]],
    optionGroups: [{ id: 'g', name: 'Boy', kind: 'PORTION', prompt: null, minSelect: 1, maxSelect: 1, allowRepeat: false,
      options: [{ id: 'o', name: 'Büyük', priceDelta: 0, isDefault: true }] }],
  };
  let finish!: () => void;
  const pending = new Promise<void>(resolve => { finish = resolve; });
  render(
    <CacheProvider value={freshEmotionCache()}>
      <ThemeProvider theme={makeTheme('light')}>
        <StockOutDialog open pkg={menu} onClose={() => undefined} onToggle={() => pending} />
      </ThemeProvider>
    </CacheProvider>,
  );
  const dlg = within(await screen.findByRole('dialog', { name: 'Tükenen ürünler' }));
  await userEvent.type(dlg.getByLabelText('Ürün ya da seçenek ara'), 'ÇAY');
  expect(dlg.queryByRole('switch', { name: 'Tost tükendi' })).not.toBeInTheDocument();
  await userEvent.click(dlg.getByRole('switch', { name: 'Boy: Büyük tükendi' }));
  expect(dlg.getByRole('switch', { name: 'Çay tükendi' })).toBeDisabled();
  finish();
  await waitFor(() => expect(dlg.getByRole('switch', { name: 'Çay tükendi' })).toBeEnabled());
});

it('POS-7 garson çağrısı masa kartında ve bildirimde aynı anda görünür', async () => {
  renderPos(baseRoutes(cfgOf({ waiterCalls: true }), () => floorOf([table({})]), {
    'GET /pos/terminal/delivery/inbox': { calls: [{ id: 'call', tableId: 'tb-1', table: 'Masa 1', kind: 'WATER' }], requests: [], tables: [] },
  }));
  const card = await screen.findByRole('button', { name: /^Masa 1, Boş/ });
  expect(await within(card).findByText('Su')).toBeInTheDocument();
  expect(screen.getByText(/Yanıtla/)).toBeInTheDocument();
});

it('onay rozeti yalnız bekleyen talebin masasında görünür ve kararla kalkar', async () => {
  let decision = 'PENDING';
  renderPos(baseRoutes(cfgOf({}), () => floorOf([
    table({ tickets: [fticket({ id: 'tk-1', tableId: 'tb-1' })] }),
    table({ id: 'tb-2', name: 'Masa 2', x: 1, tickets: [fticket()] }),
  ]), {
    'GET /pos/terminal/approvals': () => ({ rows: [
      { ticketId: 'tk-1', decision: 'APPROVED' }, { ticketId: 'tk-2', decision },
    ] }),
  }));
  const card = await screen.findByRole('button', { name: /^Masa 2, .*Onay bekliyor/ });
  expect(within(card).getByText('Onay bekliyor')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /^Masa 1, / })).not.toHaveAccessibleName(/Onay bekliyor/);
  decision = 'REJECTED';
  act(() => { window.dispatchEvent(new Event('pos-approval')); });
  await waitFor(() => expect(screen.getByRole('button', { name: /^Masa 2, / })).not.toHaveAccessibleName(/Onay bekliyor/));
});

it('kg sayacında virgüllü gram kabul eder, fazla ondalığı yuvarlamaz', async () => {
  const toggle = vi.fn().mockResolvedValue(undefined);
  const menu: SalePackage = { ...pkg, items: [{ ...pkg.items[0], name: 'Peynir', saleUnit: 'KG' }] };
  render(<CacheProvider value={freshEmotionCache()}><ThemeProvider theme={makeTheme('light')}>
    <StockOutDialog open pkg={menu} onClose={() => undefined} onToggle={toggle} />
  </ThemeProvider></CacheProvider>);
  const input = await screen.findByRole('textbox', { name: 'Peynir kalan kg' });
  await userEvent.type(input, '0,1234{Enter}');
  expect(toggle).not.toHaveBeenCalled();
  await userEvent.type(input, '{Backspace}{Enter}');
  expect(toggle).toHaveBeenCalledWith({ menuItemId: menu.items[0].id }, true, 0.123);
});

describe('Kişiye kapalı masa', () => {
  it('masa plandan çıkınca açık adisyon seçicisi eski hesabı göstermez', async () => {
    vi.useRealTimers();
    vi.useFakeTimers({ now: new Date(now), toFake: ['Date', 'setInterval', 'clearInterval'] });
    let tables = [table({ id: 'tb-2', name: 'Masa 2', tickets: [fticket({ id: 'mine', number: 41 })] })];
    const api = renderPos(baseRoutes(cfgOf({ multiTicket: true }), () => floorOf(tables)));
    await userEvent.click(await screen.findByRole('button', { name: /^Masa 2,/ }));
    const dialog = await screen.findByRole('dialog', { name: /adisyon seçin/ });
    expect(within(dialog).getByRole('button', { name: /^Adisyon #41/ })).toBeEnabled();
    tables = [];
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(api.find('GET', '/pos/floor').length).toBeGreaterThan(1);
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    expect(api.find('GET', '/pos/tickets/mine')).toHaveLength(0);
  });
  const restricted = () => fticket({ hidden: true, itemCount: 0, total: 0 });
  it.each([false, true])('dolu masada sıfır bakiye göstermez, adisyonu açmayı denemez (çoklu %s)', async multiTicket => {
    const api = renderPos(baseRoutes(cfgOf({ multiTicket, askGuestCount: true }), () => floorOf([
      table({ id: 'tb-2', name: 'Masa 2', tickets: [restricted()] }),
    ])));
    const card = await screen.findByRole('button', { name: /^Masa 2,/ });
    expect(card).toHaveTextContent('Tutar gizli');
    expect(card).not.toHaveTextContent('₺0,00');
    expect(screen.queryByRole('button', { name: /^Adisyon #40,/ })).toBeNull();
    await userEvent.click(card);
    if (multiTicket) {
      const dialog = await screen.findByRole('dialog', { name: /adisyon seçin/ });
      expect(within(dialog).queryByRole('button', { name: /^Adisyon #40/ })).toBeNull();
      await userEvent.click(within(dialog).getByRole('button', { name: 'Yeni adisyon' }));
      expect(await screen.findByRole('dialog', { name: /Salon · Masa 2/ })).toBeVisible();
    } else {
      expect(await screen.findByText('Bu adisyonu görüntüleme yetkiniz yok.')).toBeVisible();
    }
    expect(api.find('GET', '/pos/tickets/tk-2')).toHaveLength(0);
  });
  it('aynı masada yalnız erişilebilen adisyonu seçtirir ve kısmi toplamı masa toplamı diye göstermez', async () => {
    renderPos(baseRoutes(cfgOf({ multiTicket: true }), () => floorOf([
      table({ id: 'tb-2', name: 'Masa 2', tickets: [restricted(), fticket({ id: 'mine', number: 41, waiterMembershipId: 'm-ayse' })] }),
    ])));
    const card = await screen.findByRole('button', { name: /^Masa 2,/ });
    expect(card).toHaveTextContent('Tutar gizli');
    expect(card).not.toHaveTextContent('₺45,00');
    await userEvent.click(card);
    const dialog = await screen.findByRole('dialog', { name: /adisyon seçin/ });
    expect(within(dialog).queryByRole('button', { name: /^Adisyon #40/ })).toBeNull();
    expect(within(dialog).getByRole('button', { name: /^Adisyon #41/ })).toBeEnabled();
  });
});

it.each(['MOVE_LINES', 'MOVE_TABLE', 'MERGE'] as const)('gizli adisyonu hedef olarak sunmaz (%s)', async mode => {
  const onPick = vi.fn();
  const floor = floorOf([table({ id: 'tb-2', name: 'Masa 2', state: 'OPEN', tickets: [fticket({ hidden: true, total: 0, itemCount: 0 })] })]);
  render(<ThemeProvider theme={makeTheme('light')}>
    <TablePickerDialog mode={mode} floor={floor} current={ticketOf()} loading={false} error={null} now={Date.now()}
      membershipId="m-ayse" onClose={vi.fn()} onRetry={vi.fn()} onPick={onPick} />
  </ThemeProvider>);
  const target = await screen.findByRole('button', { name: /^Masa 2,/ });
  expect(target).toBeDisabled();
  expect(target).toHaveTextContent('Tutar gizli');
  expect(target).not.toHaveAccessibleName(/₺0,00/);
  target.click();
  expect(onPick).not.toHaveBeenCalled();
});

it('eksik kayıtta adisyon seçici bilinmeyen tutarı sıfır diye okumaz', () => {
  const floor = floorOf([table({ tickets: [fticket({ hidden: true, total: 0 })] })]);
  const tickets = cachedFloor(floor, 'ali', 'all', true).areas[0].tables[0].tickets;
  render(<TicketChooser open tableName="Masa 2" tickets={tickets} now={Date.now()} membershipId="ali"
    canAdd={false} onClose={vi.fn()} onPick={vi.fn()} onNew={vi.fn()} />);
  const button = screen.getByRole('button', { name: /Adisyon #40/ });
  expect(button).toHaveAccessibleName(/Tutar bilinmiyor/);
  expect(button).toHaveTextContent('Tutar bilinmiyor');
  expect(button).not.toHaveTextContent('₺0,00');
});

it('kayıtlı izin reddedilmişse ana kasa ve yerel kayıttan müşteri ve tutar göstermez', () => {
  const mine = fticket({ ownerMembershipId: 'ali', customerName: 'Deneme', customerLabel: 'Etiket' });
  const floor = { ...floorOf([table({ tickets: [mine] })]), quickTickets: [mine] };
  const result = cachedFloor(floor, 'ali', 'denied', true);
  expect(result.quickTickets).toEqual([]);
  expect(result.areas[0].tables[0].tickets[0]).toMatchObject({
    hidden: true, amountUnknown: false, total: 0, itemCount: 0, customerName: null, customerLabel: null,
  });
});
