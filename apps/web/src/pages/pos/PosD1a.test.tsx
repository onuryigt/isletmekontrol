import { openBasketTools } from './ticketPanelTestTools';
/**
 * D1a: satış ekranı geriye dönük düzeltmeleri — PIN'le doğrudan giriş ve
 * yardım (D1-11), ⋮ menü ve sürüm (D1-3), önceki adisyonlar (D1-2),
 * oturumu sunucuda bitirme (D1-13), hızlı ödeme ve kısayollar (D1-10),
 * ayrıntıyla ekleme ve adisyon başlığı (D1-8), hareketsizlik kilidinin
 * açık işlemde beklemesi (D1-14), ekran klavyesi (D1-12), durum göstergesi (D1-15).
 */
import { CacheProvider } from '@emotion/react';
import { ThemeProvider } from '@mui/material/styles';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { SalePackage, StaffSession, TerminalHome, Ticket } from '../../lib/pos';
import { lineTotal } from '../../lib/pos';
import type { ReceiptDetail, ReceiptRow } from '../../lib/posD1a';
import type { TerminalOps } from '../../lib/posTicketOps';
import { DEFAULT_SETTINGS, type TerminalSettings } from '../../lib/posFloor';
import { POS_SESSION_KEY, POS_TERMINAL_KEY } from '../../lib/posTerminal';
import { freshEmotionCache } from '../../test/emotion';
import { type FakeRequest, fakeApi, reply, type Route } from '../../test/fakeApi';
import { makeTheme } from '../../theme';
import { PosScreen } from './PosScreenPage';
import { shellNav, StatusIndicator } from './PosShell';
import { ServiceNotices } from './delivery/DeliveryScreen';
import type { PosApi } from './posApi';

const terminal = { id: 'term-1', name: 'Kasa 1', branchName: 'Kadıköy', businessName: 'Deneme İşletmesi', timezone: 'Europe/Istanbul', currency: 'TRY' };
const session: StaffSession = { sessionToken: 'pss_ayse', expiresAt: new Date(Date.now() + 8 * 3600_000).toISOString(), staff: { membershipId: 'm-ayse', name: 'Görevli Bir', initials: 'GB' } };
const ITEM_CAY = '0a000000-0000-4000-8000-000000000001';
const PM_CASH = '0b000000-0000-4000-8000-000000000001';
const PM_CARD = '0b000000-0000-4000-8000-000000000002';
const PM_MEAL = '0b000000-0000-4000-8000-000000000003';

const pkgOf = (methods: SalePackage['paymentMethods']): SalePackage => ({
  version: 'v1',
  terminal,
  categories: [{ id: 'c1', name: 'İçecekler', color: '#2F7DD1', sortOrder: 0 }],
  items: [{ id: ITEM_CAY, categoryId: 'c1', name: 'Çay', code: null, barcode: null, price: 1500, taxRateBp: 1000, color: null, sortOrder: 0, kind: 'ITEM', groupIds: [], slots: [] }],
  optionGroups: [],
  notePresets: [{ id: 'n1', text: 'Demli' }],
  paymentMethods: methods,
});
const METHODS: SalePackage['paymentMethods'] = [
  { id: PM_MEAL, kind: 'MEAL_CARD', name: 'Örnek kart', fastPayment: true, shortcut: 'F3' } as SalePackage['paymentMethods'][number],
  { id: PM_CASH, kind: 'CASH', name: 'Nakit' },
  { id: PM_CARD, kind: 'CARD', name: 'Kredi kartı' },
];

function cfgOf(over: Partial<typeof DEFAULT_SETTINGS> = {}, can: TerminalSettings['can'] = { takeover: false, stockOut: false, assignWaiter: false, manage: false }): TerminalSettings {
  return { role: 'CASHIER', roleLabel: 'Kasa', profile: null, bridge: null, settings: { ...DEFAULT_SETTINGS, tableSales: false, startPage: 'QUICK', ...over }, source: {} as TerminalSettings['source'], version: JSON.stringify(over), can };
}

/** Basit sahte sunucu: tek adisyon, ekle ve öde. */
function server(opts: { cfg?: TerminalSettings; methods?: SalePackage['paymentMethods']; staff?: TerminalHome['staff'] } = {}) {
  const cfg = opts.cfg ?? cfgOf();
  const staff = opts.staff ?? [
    { membershipId: 'm-ayse', name: 'Görevli Bir', initials: 'GB', locked: false, pinLength: 4 },
    { membershipId: 'm-ali', name: 'Görevli İki', initials: 'Gİ', locked: false, pinLength: 4 },
  ];
  let ticket: Ticket | null = null;
  const commands: FakeRequest[] = [];
  const routes: Record<string, Route> = {
    'GET /pos/drawers/status': { open: true },
    'GET /pos/terminal': { terminal, staff, settings: cfg } satisfies TerminalHome,
    'GET /pos/session': { staff: session.staff, terminal },
    'GET /pos/terminal/settings': cfg,
    'GET /pos/menu/terminal': pkgOf(opts.methods ?? METHODS),
    'GET /pos/tickets': [],
    'DELETE /pos/session': { ok: true, ended: true },
    'GET /pos/tickets/t1': () => ticket,
    'POST /pos/tickets': () => {
      ticket = { id: 't1', number: 12, status: 'OPEN', version: 1, orderType: 'TAKEAWAY', openedAt: '2026-12-13T11:05:00.000Z', openedByName: 'Görevli Bir', closedAt: null, closedByName: null, terminalName: 'Kasa 1', businessDate: '2026-12-13', total: 0, taxTotal: 0, paidTotal: 0, changeGiven: 0, itemCount: 0, customerLabel: null, hasSale: false, lines: [], payments: [] };
      return { ticket, duplicate: false };
    },
    'POST /pos/tickets/t1/commands': (req: FakeRequest) => {
      commands.push(req);
      const t = ticket!;
      if (req.body.type === 'ADD_ITEM') {
        const q = req.body.quantity ?? 1;
        const qty = (t.lines[0]?.quantity ?? 0) + q;
        ticket = { ...t, version: t.version + 1, total: lineTotal(1500, qty), itemCount: qty, lines: [{ id: 'l1', menuItemId: ITEM_CAY, kind: 'ITEM', name: 'Çay', code: null, categoryName: null, unitPrice: 1500, quantity: qty, total: lineTotal(1500, qty), taxRateBp: 1000, addedByName: 'Görevli Bir', note: req.body.note ?? null, configKey: null, children: [], displayUnitPrice: 1500, displayTotal: lineTotal(1500, qty) }] };
      } else if (req.body.type === 'PAY') {
        ticket = { ...t, version: t.version + 1, status: 'PAID', paidTotal: t.total, closedAt: new Date().toISOString(), payments: [{ id: 'p1', kind: 'CARD', name: 'Kart', amount: t.total, tendered: null, change: 0, takenByName: 'Görevli Bir', createdAt: new Date().toISOString() }] };
      }
      return { ticket, duplicate: false };
    },
  };
  return {
    routes,
    commands,
    get ticket() {
      return ticket;
    },
  };
}

function renderPos(routes: Record<string, Route>, opts: { signedIn?: boolean; idleMs?: number; gate?: () => Promise<void>; stream?: () => Response } = { signedIn: true }) {
  localStorage.setItem(POS_TERMINAL_KEY, 'ipt_device');
  if (opts.signedIn !== false) sessionStorage.setItem(POS_SESSION_KEY, JSON.stringify(session));
  const api = fakeApi(routes);
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).endsWith('/pos/stream')) return opts.stream?.() ?? new Response('{}', { status: 404 });
    if (opts.gate && String(input).includes('/commands')) await opts.gate();
    return api.fetchImpl(input, init);
  }) as typeof fetch;
  const utils = render(
    <CacheProvider value={freshEmotionCache()}>
      <ThemeProvider theme={makeTheme('light')}>
        <PosScreen fetchImpl={fetchImpl} retryDelays={[5]} liveBackoffMs={[5, 5, 5]} idleMs={opts.idleMs} />
      </ThemeProvider>
    </CacheProvider>,
  );
  return Object.assign(api, { unmount: utils.unmount });
}

const go = vi.fn();
beforeEach(() => {
  go.mockReset();
  shellNav.go = go;
  window.history.replaceState(null, '', '/satis');
});
afterEach(() => {
  vi.useRealTimers();
  sessionStorage.clear();
  localStorage.clear();
});

async function addTea() {
  await userEvent.click(await screen.findByRole('button', { name: /^Çay, ₺15,00/ }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Nakit ile öde' })).toBeEnabled());
}

describe('PIN ekranı (D1-11)', () => {
  it('dil değişince PIN yardımı da değişir', async () => {
    renderPos(server().routes, { signedIn: false });
    await userEvent.click(await screen.findByRole('button', { name: 'English' }));
    expect(screen.getByText('Help and support')).toBeInTheDocument();
    expect(screen.getByText(/Forgot your PIN/)).toBeInTheDocument();
  });
  it('ad seçmeden PIN: ortak hane sayısında kendiliğinden girer; yardım bağlantısı ve ⋮ menü', async () => {
    const s = server();
    s.routes['POST /pos/session/pin'] = (req: FakeRequest) => (req.body.pin === '2580' ? session : reply(409, { statusCode: 409, code: 'POS_PIN_AMBIGUOUS', message: 'Bu PIN birden çok kişide tanımlı. Adınızı seçerek girin.' }));
    const api = renderPos(s.routes, { signedIn: false });
    const pad = await screen.findByRole('region', { name: 'PIN ile doğrudan giriş' });
    expect(screen.getByRole('heading', { name: 'Kim satış yapıyor?' })).toBeInTheDocument();
    await userEvent.keyboard('1357');
    expect(await within(pad).findByText('Bu PIN birden çok kişide tanımlı. Adınızı seçerek girin.')).toBeInTheDocument();
    await userEvent.keyboard('2580');
    await waitFor(() => expect(api.find('POST', '/pos/session/pin').map((c) => c.body.pin)).toEqual(['1357', '2580']));
    expect(await screen.findByRole('button', { name: /^Çay, ₺15,00/ })).toBeInTheDocument();
  });

  it('PIN öncesi menü: terminal ayarları, panel, yardım ve sürüm; yardım bağlantısı panele gider', async () => {
    renderPos(server().routes, { signedIn: false });
    await userEvent.click(await screen.findByRole('button', { name: 'Yardım ve destek' }));
    expect(go).toHaveBeenCalledWith('/panel/yardim');
    const more = screen.getByRole('button', { name: 'Diğer işlemler' });
    await userEvent.click(more);
    const menu = await screen.findByRole('menu');
    expect(within(menu).getAllByRole('menuitem').map((m) => m.textContent)).toEqual(expect.arrayContaining([expect.stringContaining('Terminal ayarları'), 'Panele dön', 'Yardım ve destek']));
    expect(within(menu).queryByText('Önceki adisyonlar')).not.toBeInTheDocument();
    expect(within(menu).getByText(/^Sürüm /)).toBeInTheDocument();
  });

  it('PIN\'li personel yoksa doğru sayfa adı yazılır', async () => {
    renderPos(server({ staff: [] }).routes, { signedIn: false });
    expect(await screen.findByText("Panel › Satış ekranı › Terminaller ve PIN'ler")).toBeInTheDocument();
  });
});

describe('⋮ menü ve durum (D1-3, D1-15)', () => {
  it.each([[false, true], [true, false], [true, true]])('fişsiz iade ayarı %s ve ödeme yetkisi %s iken görünürlüğü ve kaydı doğrular', async (enabled, authorized) => {
    const s = server({ cfg: cfgOf({ looseRefund: enabled }) });
    const post = vi.fn((_request: FakeRequest) => ({ ticketId: 't', number: 44, refundId: 'r', amount: 1000, restock: false,
      payments: [{ methodId: PM_CASH, amount: 1000, status: 'SUCCESS' }], duplicate: false }));
    renderPos({ ...s.routes, 'GET /pos/terminal/ops': opsOf({ takePayment: authorized }), 'POST /pos/loose-refunds': post });
    await userEvent.click(await screen.findByRole('button', { name: 'Diğer işlemler' }));
    await screen.findByText('Zayi kaydı');
    if (!enabled || !authorized) {
      expect(screen.queryByText('Fişsiz iade')).toBeNull();
      return;
    }
    await userEvent.click(screen.getByText('Fişsiz iade'));
    const dialog = within(await screen.findByRole('dialog', { name: 'Fişsiz iade' }));
    await userEvent.click(await dialog.findByText('Çay'));
    await userEvent.click(await screen.findByRole('button', { name: /^Ekle/ }));
    await userEvent.click(await dialog.findByText('Nakit'));
    fireEvent.change(dialog.getByLabelText('İade tutarı (TL)'), { target: { value: '10' } });
    await userEvent.click(dialog.getByText('Sebep seç (1)'));
    await userEvent.click(await screen.findByText('Müşteri iade etti'));
    await userEvent.click(screen.getByText('İadeyi kaydet'));
    await dialog.findByText(/İade kaydedildi/);
    expect(post).toHaveBeenCalledTimes(1);
    expect(post.mock.calls[0][0].body).toMatchObject({ amount: 1000, methodId: PM_CASH, items: [{ menuItemId: ITEM_CAY, quantity: 1 }] });
    expect(s.commands).toHaveLength(0);
  });

  it('fişsiz iadede bulunan adisyon açılır, aranan kalem seçili gelir; dönünce girilenler durur', async () => {
    const s = server({ cfg: cfgOf({ looseRefund: true }) });
    const kebap = { id: 'l2', menuItemId: 'kebap', name: 'Kebap', quantity: 1, total: 20000, displayTotal: 20000, netTotal: 20000, children: [] };
    const cay = { id: 'l1', menuItemId: ITEM_CAY, name: 'Çay', quantity: 2, total: 2000, displayTotal: 2000, netTotal: 2000, children: [] };
    const sold = { id: 'r7', number: 7, version: 3, status: 'PAID', orderType: 'TAKEAWAY', currency: 'TRY', total: 22000, taxTotal: 0, paidTotal: 22000, refundedTotal: 0, refundableTotal: 22000, hasSale: true, lines: [cay, kebap], payments: [{ id: 'p7', kind: 'CASH', name: 'Nakit', amount: 22000, status: 'SUCCESS', refundedAmount: 0 }], refunds: [] };
    s.routes['GET /pos/receipts/match'] = { days: 30, blocked: [], rows: [{ id: 'r7', number: 7, tableName: null, customerLabel: null, total: 22000, amount: 1000, closedAt: '2027-01-02T09:05:00.000Z', paymentNames: ['Nakit'], currency: 'TRY', lines: [{ lineId: 'l1', quantity: 1 }] }] };
    s.routes['GET /pos/receipts'] = { page: 1, pages: 1, total: 0, summary: { paidCount: 0, total: 0, paidTotal: 0 }, rows: [] };
    s.routes['GET /pos/receipts/r7'] = { id: 'r7', number: 7, status: 'PAID', tableName: null, items: [], itemCount: 3, productTotal: 22000, total: 22000, paymentTotal: 22000, paymentNames: [], currency: 'TRY', openedAt: '2027-01-02T09:00:00.000Z', openedByName: 'Ayşe', closedAt: '2027-01-02T09:05:00.000Z', closedByName: 'Ayşe',
      ticket: sold, events: [], removedLines: [], priceChanges: [], can: { refund: false, refundByApproval: true } };
    s.routes['POST /pos/tickets/r7/refund-preview'] = { version: 3, kind: 'PARTIAL', amount: 1000, service: 0, lines: [{ lineId: 'l1', quantity: 1, amount: 1000, service: 0 }], payments: [{ paymentId: 'p7', kind: 'CASH', amount: 1000 }] };
    s.routes['GET /pos/tickets/r7'] = sold;
    s.routes['POST /pos/tickets/r7/commands'] = () => reply(403, { code: 'POS_APPROVAL_REQUIRED', action: 'REFUND', actionLabel: 'İade', amount: 1000, reasons: ['PERMISSION'], approvers: [{ membershipId: 'y', name: 'Yönetici', hasPin: false }], details: [], requestedAt: '2027-01-02T09:10:00.000Z' });
    s.routes['POST /pos/terminal/approvals/ticket/r7'] = { id: 'onay' };
    const api = renderPos({ ...s.routes, 'GET /pos/terminal/ops': opsOf({ takePayment: true, viewClosedTickets: true, viewPastTickets: true }) });
    const open = async () => {
      await userEvent.click(await screen.findByRole('button', { name: 'Diğer işlemler' }));
      await userEvent.click(await screen.findByText('Fişsiz iade'));
      return within(await screen.findByRole('dialog', { name: 'Fişsiz iade' }));
    };
    await userEvent.click(await (await open()).findByText('Çay'));
    await userEvent.click(await screen.findByRole('button', { name: /^Ekle/ }));
    await userEvent.click(await screen.findByRole('button', { name: /#7/ }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Fişsiz iade' })).toBeNull());
    expect(api.find('GET', '/pos/receipts/match')[0].query.get('items')).toBe(`${ITEM_CAY}:1`);
    // İade yetkisi yoksa düğme kaybolmaz; yönetici onayı istenir.
    await userEvent.click(await screen.findByRole('button', { name: 'İade al' }));
    const refund = within(await screen.findByRole('dialog', { name: /#7/ }));
    expect(refund.getByRole('button', { name: 'Kalem seç' })).toHaveAttribute('aria-pressed', 'true');
    expect(refund.getByText('Yetkiniz yok: yönetici onayı gerekir.')).toBeInTheDocument();
    await waitFor(() => expect(api.find('POST', '/pos/tickets/r7/refund-preview').at(-1)!.body).toMatchObject({ lines: [{ lineId: 'l1', quantity: 1 }] }));
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Kalem seç' })).toBeNull());
    await userEvent.keyboard('{Escape}{Escape}');
    await waitFor(() => expect(screen.queryByRole('button', { name: 'İade al' })).toBeNull());
    const back = screen.queryByRole('button', { name: /Satışa dön|Kapat|Geri/ });
    if (back) await userEvent.click(back);
    expect((await open()).getByText('Sebep seç (1)')).toBeInTheDocument();
    // Uzaktan onaya giden iade bu kasada biter: girilenler sonraki müşteriye kalmaz.
    await userEvent.click(await screen.findByRole('button', { name: /#7/ }));
    await userEvent.click(await screen.findByRole('button', { name: 'İade al' }));
    const again = within(await screen.findByRole('dialog', { name: /#7/ }));
    await userEvent.click(await again.findByText('Müşteri iade etti'));
    await waitFor(() => expect(again.getByRole('button', { name: /İade et/ })).toBeEnabled());
    await userEvent.click(again.getByRole('button', { name: /İade et/ }));
    await userEvent.click(await screen.findByRole('button', { name: 'Uzaktan onay iste' }));
    await screen.findByText(/#7 için onay istendi/);
    await userEvent.keyboard('{Escape}{Escape}');
    await waitFor(() => expect(screen.queryByRole('button', { name: 'İade al' })).toBeNull());
    const close = screen.queryByRole('button', { name: /Satışa dön|Kapat|Geri/ });
    if (close) await userEvent.click(close);
    const fresh = await open();
    await fresh.findByText('Çay');
    expect(fresh.queryByText('Çıkar')).toBeNull();
  }, 30_000);

  it.each(['allowed', 'restricted', 'noPermission'])('hediye kartı menüsü yönteme ve yetkiye bağlı (%s)', async role => {
    const s = server({ methods: [{ ...METHODS[0], kind: 'ACCOUNT', name: 'Kartım', provider: 'GIFT_CARD' }] });
    const ops = opsOf();
    Object.assign(ops.can, { takePayment: role !== 'noPermission' });
    if (role === 'restricted') ops.restrictedPaymentMethodIds = [METHODS[0].id];
    renderPos({ ...s.routes, 'GET /pos/terminal/ops': ops });
    await userEvent.click(await screen.findByRole('button', { name: 'Diğer işlemler' }));
    const menu = within(await screen.findByRole('menu'));
    if (role !== 'allowed') {
      expect(menu.queryByText('Hediye kartı işlemleri')).toBeNull();
      return;
    }
    await userEvent.click(await menu.findByText('Hediye kartı işlemleri'));
    expect(await screen.findByRole('dialog', { name: 'Hediye kartı işlemleri' })).toBeVisible();
  });

  it.each([false, true])('kasa menüsünden zayi kaydı açar, satış adisyonu oluşturmaz (oturum kesildi: %s)', async expired => {
    const s = server();
    const ops = opsOf({ waste: true });
    ops.reasons.WASTE = [{ name: 'Döküldü', needsNote: false }];
    const post = vi.fn((_request: FakeRequest) => expired
      ? reply(401, { statusCode: 401, code: 'POS_SESSION_REQUIRED', message: 'Oturum sona erdi' })
      : ({ ticketId: 't', number: 42, amount: 1500, count: 1, duplicate: false,
      undoUntil: new Date(Date.now() + 1800000).toISOString() }));
    renderPos({ ...s.routes, 'GET /pos/terminal/ops': ops, 'POST /pos/waste': post });
    await userEvent.click(await screen.findByRole('button', { name: 'Diğer işlemler' }));
    await userEvent.click(await screen.findByText('Zayi kaydı'));
    const dialog = within(await screen.findByRole('dialog', { name: 'Zayi kaydı' }));
    await userEvent.click(await dialog.findByText('Çay'));
    await userEvent.click(await screen.findByRole('button', { name: /^Ekle/ }));
    await userEvent.click(await dialog.findByText('Sebep seç (1)'));
    await userEvent.click(await screen.findByText('Döküldü'));
    await userEvent.click(screen.getByText('Zayi kaydet'));
    if (expired) {
      await screen.findByRole('heading', { name: 'Kim satış yapıyor?' });
      expect(sessionStorage.getItem(POS_SESSION_KEY)).toBeNull();
      const saved = JSON.parse(sessionStorage.getItem('pos:waste:' + terminal.id + ':' + session.staff.membershipId) ?? '{}');
      expect(saved.pending.clientOpId).toEqual(expect.any(String));
      expect(saved.pending.clientOpId).toBe(post.mock.calls[0][0].body.clientOpId);
    } else await dialog.findByText(/Zayi kaydedildi/);
    expect(post).toHaveBeenCalledTimes(1);
    expect(post.mock.calls[0][0].body).toMatchObject({ items: [{ menuItemId: ITEM_CAY, quantity: 1 }], reason: 'Döküldü' });
    expect(s.commands).toHaveLength(0);
  });

  it('yetkiyle süzülür; Esc kapatır ve odak düğmeye döner; Panele dön', async () => {
    renderPos({ ...server().routes, 'GET /pos/terminal/ops': opsOf({ viewClosedTickets: true, viewPastTickets: true }) });
    const more = await screen.findByRole('button', { name: 'Diğer işlemler' });
    await userEvent.click(more);
    let menu = await screen.findByRole('menu');
    expect(within(menu).getByText('Önceki adisyonlar')).toBeInTheDocument();
    expect(within(menu).queryByText('Terminal ayarları')).not.toBeInTheDocument();
    expect(within(menu).queryByText('İşlem günlüğü')).not.toBeInTheDocument();
    expect(within(menu).queryByText('Günlük satış sınırı')).not.toBeInTheDocument();
    expect(within(menu).getByRole('list', { name: 'Bağlantı durumu' })).toHaveTextContent('İnternet');
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument());
    await waitFor(() => expect(more).toHaveFocus());
    await userEvent.click(more);
    menu = await screen.findByRole('menu');
    await userEvent.click(within(menu).getByText('Panele dön'));
    expect(go).toHaveBeenCalledWith('/panel');
  });

  it('yönetici terminal ayarlarını görür; çevrimdışıyken tek öncelikli uyarı', async () => {
    renderPos(server({ cfg: cfgOf({}, { takeover: false, stockOut: true, assignWaiter: false, manage: true }) }).routes);
    await userEvent.click(await screen.findByRole('button', { name: 'Diğer işlemler' }));
    const menu = await screen.findByRole('menu');
    await waitFor(() => expect(within(menu).getByText('Terminal ayarları')).toBeInTheDocument());
    expect(within(menu).getByText('Ürün satış durumu (tükendi)')).toBeInTheDocument();
    expect(within(menu).getByText('İşlem günlüğü')).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    act(() => {
      window.dispatchEvent(new Event('offline'));
    });
    expect(await screen.findByText('Çevrimdışı')).toBeInTheDocument();
    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    await waitFor(() => expect(screen.queryByText('Çevrimdışı')).not.toBeInTheDocument());
  });
});

const row = (n: number, over: Partial<ReceiptRow> = {}): ReceiptRow => ({
  id: `r${n}`, number: n, status: 'PAID', currency: 'TRY', tableName: null, areaName: null, customerLabel: null, customerName: null, guestCount: null, items: [{ name: 'Çay', quantity: 2 }], itemCount: 2, productTotal: 3000, total: 3000, paymentTotal: 3000, changeGiven: 0, paymentDiff: 0, paymentNames: ['Nakit'],
  openedAt: '2026-12-13T09:00:00.000Z', openedByName: 'Görevli Bir', closedAt: '2026-12-13T09:10:00.000Z', closedByName: 'Görevli Bir', waiterName: null, terminalName: 'Kasa 1', ...over,
});

describe('önceki adisyonlar (D1-2)', () => {
  it.each([false, true])('iadeden sonra geçmiş listesini ve net tutarı günceller (ilk yenileme hatalı: %s)', async fail => {
    window.history.replaceState(null, '', '/satis?ekran=onceki&adisyon=r7');
    const s = server();
    s.routes['GET /pos/terminal/ops'] = opsOf({ viewClosedTickets: true, viewPastTickets: true });
    const receipt = row(7, { currency: 'EUR' });
    const ticket = {
      ...receipt, version: 3, orderType: 'TAKEAWAY', taxTotal: 273, paidTotal: 3000, hasSale: true, refundableTotal: 3000,
      lines: [{ id: 'l7', name: 'Çay', quantity: 2, total: 3000, unitPrice: 1500, displayTotal: 3000, children: [], refundable: { quantity: 2, amount: 3000, service: 0 } }],
      payments: [{ id: 'p6', kind: 'CASH', name: 'Nakit', amount: 3000, status: 'SUCCESS', createdAt: receipt.closedAt }],
    };
    let refundedTotal = 0;
    const amounts = () => ({ refundedTotal, netTotal: 3000 - refundedTotal });
    s.routes['GET /pos/receipts'] = () => {
      if (refundedTotal && fail) return reply(500, { message: 'Liste alınamadı' });
      return { page: 1, pages: 1, total: 1, summary: { paidCount: 1, total: 3000, currency: 'EUR', ...amounts() }, rows: [{ ...receipt, ...amounts() }] };
    };
    s.routes['GET /pos/receipts/r7'] = () => ({ ...receipt, ...amounts(), ticket: { ...ticket, ...amounts() }, events: [], removedLines: [], priceChanges: [], can: { refund: true } });
    s.routes['GET /pos/tickets/r7'] = ticket;
    s.routes['POST /pos/tickets/r7/refund-preview'] = { version: 3, kind: 'FULL', amount: 3000, service: 0,
      lines: [{ lineId: 'l7', amount: 3000, service: 0, quantity: 2 }], payments: [{ paymentId: 'p6', kind: 'CASH', amount: 3000 }] };
    s.routes['POST /pos/tickets/r7/commands'] = () => {
      refundedTotal = 3000;
      return { ticket: { ...ticket, version: 4, refundedTotal, refundableTotal: 0 } };
    };
    const api = renderPos(s.routes);
    await userEvent.click(await screen.findByRole('button', { name: 'İade al' }));
    const refund = await screen.findByRole('dialog', { name: 'Adisyon #7: iade' });
    await userEvent.click(within(refund).getAllByRole('radio')[0]);
    await userEvent.click(await within(refund).findByRole('button', { name: 'İade et · €30,00' }));
    await waitFor(() => expect(refundedTotal).toBe(3000));
    expect(api.find('POST', '/pos/tickets/r7/commands')).toHaveLength(1);
    await userEvent.click(await screen.findByRole('button', { name: 'Ayrıntıyı kapat' }));
    if (fail) {
      await screen.findByText(/Adisyonlar yüklenemedi/);
      expect(screen.queryByText(/ödenen 1 adisyon/)).toBeNull();
      fail = false;
      await userEvent.click(await screen.findByRole('button', { name: 'Yeniden dene' }));
    }
    expect(await screen.findByText(/ödenen 1 adisyon/)).toHaveTextContent('net €0,00');
    expect(await screen.findByRole('table', { name: 'Önceki adisyonlar' })).toHaveTextContent('İade €30,00 · net €0,00');
    expect(api.find('POST', '/pos/tickets/r7/commands')).toHaveLength(1);
  });

  it('tam iade edilen adisyonda brüt ödemeyi korur, iadeyi ve net tutarı belirtir', async () => {
    const s = server();
    s.routes['GET /pos/terminal/ops'] = opsOf({ viewClosedTickets: true, viewPastTickets: true });
    s.routes['GET /pos/receipts'] = { total: 1, pages: 1, page: 1, summary: { paidCount: 1, total: 3000, refundedTotal: 3000, netTotal: 0 },
      rows: [{ ...row(8), refundedTotal: 3000, netTotal: 0 }] };
    renderPos(s.routes);
    await userEvent.click(await screen.findByRole('button', { name: 'Diğer işlemler' }));
    await userEvent.click(await screen.findByText('Önceki adisyonlar'));
    const table = await screen.findByRole('table', { name: 'Önceki adisyonlar' });
    expect(table).toHaveTextContent('İade ₺30,00 · net ₺0,00');
    expect(screen.getByText(/ödenen 1 adisyon/)).toHaveTextContent('net ₺0,00');
  });

  it('sayfalı; süzgeçler adreste; detayda fiş, ödemeler, işlemler; fazla ödeme rozeti', async () => {
    const s = server();
    s.routes['GET /pos/terminal/ops'] = opsOf({ viewClosedTickets: true, viewPastTickets: true });
    let fail = false;
    s.routes['GET /pos/receipts'] = (req: FakeRequest) => {
      if (fail) return reply(500, { message: 'Sunucu hatası' });
      const page = Number(req.query.get('page'));
      if (req.query.get('status') === 'CANCELLED') return { from: req.query.get('from'), to: req.query.get('to'), page: 1, pageSize: 20, total: 0, pages: 1, summary: { paidCount: 0, total: 0, paidTotal: 0 }, rows: [] };
      const rows = page === 3 ? [row(41)] : Array.from({ length: 20 }, (_, i) => row(page * 100 + i, i === 0 ? { paymentDiff: 500, paymentTotal: 3500 } : {}));
      return { from: req.query.get('from'), to: req.query.get('to'), page, pageSize: 20, total: 41, pages: 3, summary: { paidCount: 41, total: 123_000, paidTotal: 123_000 }, rows };
    };
    const detail: ReceiptDetail = {
      ...row(100, { paymentDiff: 500, paymentTotal: 3500 }),
      ticket: { id: 'r100', number: 100, status: 'PAID', version: 3, orderType: 'TAKEAWAY', openedAt: '2026-12-13T09:00:00.000Z', openedByName: 'Görevli Bir', closedAt: '2026-12-13T09:10:00.000Z', closedByName: 'Görevli Bir', terminalName: 'Kasa 1', businessDate: '2026-12-13', total: 3000, taxTotal: 273, paidTotal: 3500, changeGiven: 0, itemCount: 2, customerLabel: null, hasSale: true,
        lines: [{ id: 'l1', menuItemId: ITEM_CAY, kind: 'ITEM', name: 'Çay', code: null, categoryName: null, unitPrice: 1500, quantity: 2, total: 3000, taxRateBp: 1000, addedByName: 'Görevli Bir', note: 'Demli', configKey: null, children: [], displayUnitPrice: 1500, displayTotal: 3000 }],
        payments: [{ id: 'p1', kind: 'CASH', name: 'Nakit', amount: 3500, tendered: 4000, change: 500, foreign: { code: 'EUR', amount: 100, rate: 40 }, takenByName: 'Görevli İki', createdAt: '2026-12-13T09:10:00.000Z' }] },
      removedLines: [],
      events: [{ id: 'e1', type: 'ADD_ITEM', label: 'Ürün eklendi', actorName: 'Görevli Bir', createdAt: '2026-12-13T09:01:00.000Z', payload: null }],
      priceChanges: [],
      can: { reprint: true, reopen: false },
    };
    s.routes['GET /pos/receipts/r100'] = detail;
    const api = renderPos(s.routes);
    await userEvent.click(await screen.findByRole('button', { name: 'Diğer işlemler' }));
    await userEvent.click(await screen.findByText('Önceki adisyonlar'));
    const dlg = await screen.findByRole('dialog', { name: 'Önceki adisyonlar' });
    const table = await within(dlg).findByRole('table', { name: 'Önceki adisyonlar' });
    expect(within(table).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Adisyon No', 'Masa', 'Ürünler', 'Ürün toplamı', 'Tutar', 'Ödeme toplamı', 'Kapanma', 'İşlemler']);
    expect(within(table).getAllByRole('row')).toHaveLength(21);
    expect(within(table).getByText('Fazla ödeme ₺5,00')).toBeInTheDocument();
    expect(window.location.search).toContain('ekran=onceki');
    const first = api.find('GET', '/pos/receipts')[0].query;
    expect(first.get('page')).toBe('1');
    expect(first.get('from')).toBe(first.get('to'));

    // Sayfa 2 ve 3; adres sayfayı tutar.
    await userEvent.click(within(within(dlg).getByRole('navigation')).getByRole('button', { name: '2. sayfa' }));
    await waitFor(() => expect(api.find('GET', '/pos/receipts').at(-1)!.query.get('page')).toBe('2'));
    expect(window.location.search).toContain('sayfa=2');
    await userEvent.click(within(within(dlg).getByRole('navigation')).getByRole('button', { name: '3. sayfa' }));
    await waitFor(() => expect(within(dlg).getAllByRole('row')).toHaveLength(2));
    expect(within(dlg).getByText(/41 adisyon/)).toBeInTheDocument();

    // Süzgeç (durum) adrese yazılır ve sayfayı başa alır; boş durum.
    fireEvent.mouseDown(within(dlg).getByRole('combobox', { name: 'Durum' }));
    await userEvent.click(await screen.findByRole('option', { name: 'İptal' }));
    expect(await within(dlg).findByText('Bu süzgeçle kapanmış adisyon yok.')).toBeInTheDocument();
    expect(window.location.search).toContain('durum=CANCELLED');
    expect(window.location.search).not.toContain('sayfa=');
    // Hata ve yeniden deneme; Yenile.
    fail = true;
    await userEvent.click(within(dlg).getByRole('button', { name: 'Yenile' }));
    expect(await within(dlg).findByText(/Adisyonlar yüklenemedi/)).toBeInTheDocument();
    fail = false;
    await userEvent.click(within(dlg).getByRole('button', { name: 'Yeniden dene' }));
    expect(await within(dlg).findByText('Bu süzgeçle kapanmış adisyon yok.')).toBeInTheDocument();
    await userEvent.click(within(dlg).getByRole('button', { name: 'Temizle' }));
    await within(dlg).findByRole('table', { name: 'Önceki adisyonlar' });
    expect(window.location.search).not.toContain('durum=');

    // Detay.
    await userEvent.click(within(dlg).getAllByRole('button', { name: 'Adisyon #100 ayrıntısı' })[0]);
    const drawer = await screen.findByRole('dialog', { name: 'Adisyon #100' });
    // Aynı katmanda açılış sırası geçerli olmalı. Aksi halde panel iade penceresini örter.
    const layer = (el: HTMLElement) => Number(getComputedStyle(el.closest('.MuiModal-root')!).zIndex);
    expect(layer(drawer)).toBeGreaterThan(0);
    expect(layer(drawer)).toBe(layer(dlg));
    expect(window.location.search).toContain('adisyon=r100');
    expect(within(drawer).getByText('2 × Çay')).toBeInTheDocument();
    expect(within(drawer).getByText('Not: Demli')).toBeInTheDocument();
    expect(within(drawer).getByText(/Nakit · Görevli İki/)).toBeInTheDocument();
    expect(drawer).toHaveTextContent('€1,00 × 40');
    expect(drawer).toHaveTextContent('₺40,00 / ₺5,00');
    expect(within(drawer).getByText(/Fazla ödeme: ₺5,00/)).toBeInTheDocument();
    expect(within(drawer).getByRole('button', { name: 'Tekrar yazdır' })).toBeDisabled();
    expect(within(drawer).queryByRole('button', { name: 'Yeniden aç' })).not.toBeInTheDocument();
    expect(within(drawer).getByRole('region', { name: 'Fiyat değişiklikleri' })).toHaveTextContent('Fiyat değişikliği yok');
    expect(within(drawer).getByText(/13.12 12:10/)).toBeInTheDocument();
    await userEvent.click(within(drawer).getByRole('button', { name: 'Ayrıntıyı kapat' }));
    // Çekmece kapanana kadar alttaki liste erişilebilirlik ağacından çıkar.
    await waitFor(() => expect(drawer).not.toBeInTheDocument());
    detail.priceChanges = [{ id: 'e2', type: 'PRICE_OVERRIDE', label: 'Fiyat değiştirildi', actorName: 'Görevli', createdAt: '2026-12-13T09:02:00Z', payload: { name: 'Çay', from: 1250, to: 1500, reason: 'Fiyat hatalı' } }];
    await userEvent.click((await within(dlg).findAllByRole('button', { name: 'Adisyon #100 ayrıntısı' }))[0]);
    const changes = await screen.findByRole('region', { name: 'Fiyat değişiklikleri' });
    await waitFor(() => expect(changes).toHaveTextContent('₺12,50 → ₺15,00'));
    expect(changes).toHaveTextContent('Fiyat hatalı');
    expect(changes).toHaveTextContent('12:02');
    await userEvent.click(screen.getByRole('button', { name: 'Ayrıntıyı kapat' }));
    await userEvent.click(await within(dlg).findByRole('button', { name: 'Kapat' }));
    await waitFor(() => expect(window.location.search).toBe(''));
  }, 30_000);

  it('geçmişte yazıcıya kopya gönderir, iadeyi açar ve gerekçeyle güncel sürümü yeniden açar', async () => {
    window.history.replaceState(null, '', '/satis?ekran=onceki&adisyon=r7');
    const link = { name: 'E-fatura sitesi', url: 'https://fatura.example/{adisyon}', screens: ['CLOSED' as const] };
    const s = server({ cfg: cfgOf({ tillLinks: [link, { ...link, name: 'İade formu', screens: ['REFUND'] }] }) });
    s.routes['GET /pos/terminal/ops'] = opsOf({ viewClosedTickets: true, viewPastTickets: true });
    const receipt = row(7);
    const ticket = {
      ...receipt, version: 3, orderType: 'TAKEAWAY', taxTotal: 273, paidTotal: 3000, hasSale: true, tipTotal: 250,
      lines: [{ id: 'l7', name: 'Çay', quantity: 2, total: 3000, unitPrice: 1500, displayTotal: 3000, children: [] }],
      payments: [{ id: 'p6', kind: 'CASH', name: 'Nakit', amount: 3000, status: 'SUCCESS', tip: 250, takenByName: 'Görevli', createdAt: receipt.closedAt },
        { id: 'p7', kind: 'CARD', name: 'Kart', amount: 3000, status: 'FAILED', takenByName: 'Görevli', createdAt: receipt.closedAt }],
    };
    s.routes['GET /pos/receipts'] = { page: 1, pages: 1, total: 1, summary: { paidCount: 1, total: 3000, paidTotal: 3000 }, rows: [receipt] };
    s.routes['GET /pos/receipts/r7'] = { ...receipt, ticket, events: [], removedLines: [], priceChanges: [], can: { reprint: true, reopen: true, refund: true } };
    s.routes['GET /pos/tickets/r7'] = { ...ticket, version: 4 };
    s.routes['POST /pos/tickets/r7/commands'] = { ticket: { ...ticket, status: 'OPEN', version: 5, closedAt: null, remaining: 0 } };
    s.routes['GET /pos/print/status'] = { printers: [{ id: 'y1', kind: 'PRINTER', deviceType: 'RECEIPT' }], warnings: [], indicator: {} };
    s.routes['POST /pos/print/requests'] = { noBridge: false, error: null };
    const api = renderPos(s.routes);
    const drawer = await screen.findByRole('dialog', { name: 'Adisyon #7' });
    expect(within(drawer).getByText(/Kart .*Başarısız/)).toBeInTheDocument();
    expect(within(drawer).getAllByText('Bahşiş')).toHaveLength(2);
    await userEvent.click(within(drawer).getByRole('button', { name: 'Tekrar yazdır' }));
    expect(await within(drawer).findByText('Fiş yazdırma kuyruğuna eklendi.')).toBeInTheDocument();
    expect(api.find('POST', '/pos/print/requests')[0].body).toMatchObject({ kind: 'REPRINT_BILL', ticketId: 'r7', clientRequestId: expect.any(String) });
    expect(within(drawer).getByRole('link', { name: 'E-fatura sitesi' })).toHaveAttribute('href', 'https://fatura.example/7');
    expect(within(drawer).queryByRole('link', { name: 'İade formu' })).toBeNull();
    await userEvent.click(within(drawer).getByRole('button', { name: 'İade al' }));
    const refund = await screen.findByRole('dialog', { name: 'Adisyon #7: iade' });
    expect(within(refund).getByRole('link', { name: 'İade formu' })).toBeVisible();
    await userEvent.click(within(refund).getByRole('button', { name: /Vazgeç/ }));
    await userEvent.click(await screen.findByRole('button', { name: 'Yeniden aç' }));
    const prompt = await screen.findByRole('dialog', { name: 'Adisyon #7: yeniden aç' });
    expect(api.find('POST', '/pos/tickets/r7/commands')).toHaveLength(0);
    await userEvent.click(within(prompt).getByRole('radio', { name: 'Ürün eklenecek' }));
    await userEvent.click(within(prompt).getByRole('button', { name: /Yeniden aç/ }));
    await waitFor(() => expect(api.find('POST', '/pos/tickets/r7/commands')).toHaveLength(1));
    expect(api.find('POST', '/pos/tickets/r7/commands')[0].body).toMatchObject({ type: 'REOPEN', version: 4, reason: 'Ürün eklenecek' });
    await waitFor(() => expect(window.location.search).toBe(''));
  });

  it('son satışlardan tek dokunuşla geçmişe; tutar ve işaretlerle arar; ayrıntıda kim, ne zaman, kaçıncı sipariş', async () => {
    const s = server();
    s.routes['GET /pos/terminal/ops'] = opsOf({ viewClosedTickets: true, viewPastTickets: true });
    const receipt = row(7, { offline: true });
    const line = { name: 'Çay', quantity: 1, total: 1500, unitPrice: 1500, displayTotal: 1500, children: [] };
    s.routes['GET /pos/receipts'] = { page: 1, pages: 1, total: 1, summary: { paidCount: 1, total: 3000, paidTotal: 3000 }, rows: [receipt] };
    s.routes['GET /pos/receipts/r7'] = { ...receipt, ticket: { ...receipt, version: 3, orderType: 'TAKEAWAY', taxTotal: 0, paidTotal: 3000, hasSale: true, lines: [{ ...line, id: 'l1' }, { ...line, id: 'l2' }], payments: [] },
      events: [], priceChanges: [], can: { reprint: false, reopen: false },
      removedLines: [{ id: 'l3', name: 'Simit', quantity: 1, total: 500, removedAt: '2026-12-13T09:08:00.000Z', removedByName: 'Görevli Üç', addedByName: 'Görevli Bir' }],
      entries: [{ lineId: 'l1', byName: 'Görevli Bir', at: '2026-12-13T09:01:00.000Z', round: 1, deviceTime: false }, { lineId: 'l2', byName: 'Görevli İki', at: '2026-12-13T09:06:00.000Z', round: 2, deviceTime: true },
        { lineId: 'l3', byName: 'Görevli Bir', at: '2026-12-13T09:02:00.000Z', round: 1, deviceTime: false }] };
    const api = renderPos(s.routes);
    await userEvent.click(await screen.findByRole('button', { name: /Son satışlar/ }));
    const recent = await screen.findByRole('dialog', { name: 'Son satışlar' });
    await userEvent.click(within(recent).getByRole('button', { name: 'Geçmişte ara' }));
    const dlg = await screen.findByRole('dialog', { name: 'Önceki adisyonlar' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Son satışlar' })).not.toBeInTheDocument());
    const last = () => api.find('GET', '/pos/receipts').at(-1)!.query;
    // Aranan satış eski olabilir: geçmiş yalnız bugünle açılmaz.
    await waitFor(() => expect(Date.parse(last().get('to')!) - Date.parse(last().get('from')!)).toBe(29 * 86_400_000));

    fireEvent.change(within(dlg).getByLabelText('Tutar'), { target: { value: '250,00' } });
    await waitFor(() => expect([last().get('amountMin'), last().get('amountMax')]).toEqual(['25000', '25000']));
    fireEvent.change(within(dlg).getByLabelText('Üst tutar'), { target: { value: '300' } });
    await waitFor(() => expect([last().get('amountMin'), last().get('amountMax')]).toEqual(['25000', '30000']));
    for (const name of ['Bölünmüş', 'Birleştirilmiş', 'Servis ücretli', 'İndirimli', 'İadeli']) {
      await userEvent.click(within(dlg).getByRole('button', { name }));
      expect(within(dlg).getByRole('button', { name })).toHaveAttribute('aria-pressed', 'true');
    }
    await waitFor(() => expect(['split', 'merged', 'service', 'discount', 'refunded'].map(x => last().get(x))).toEqual(Array(5).fill('yes')));
    await userEvent.click(within(dlg).getByRole('button', { name: 'İadeli' }));
    await waitFor(() => expect(last().get('refunded')).toBeNull());
    fireEvent.change(within(dlg).getByLabelText('Tutar'), { target: { value: '2x' } });
    expect(within(dlg).getByLabelText('Tutar')).toBeInvalid();
    await userEvent.click(within(dlg).getByRole('button', { name: 'Temizle' }));
    await waitFor(() => expect(last().get('split')).toBeNull());
    expect(within(dlg).getByLabelText('Tutar')).toHaveValue('');

    await userEvent.click(await within(dlg).findByRole('button', { name: 'Adisyon #7 ayrıntısı' }));
    const drawer = await screen.findByRole('dialog', { name: 'Adisyon #7' });
    const lines = within(await within(drawer).findByRole('list', { name: 'Kalemler' })).getAllByRole('listitem');
    expect(lines[0]).toHaveTextContent(/Görevli Bir · 13.12 12:01 · 1\. sipariş/);
    expect(lines[0]).not.toHaveTextContent('cihaz saati');
    expect(lines[1]).toHaveTextContent(/Görevli İki · 13.12 12:06 \(cihaz saati\) · 2\. sipariş/);
    expect(within(drawer).getByRole('region', { name: 'Çıkarılan kalemler' })).toHaveTextContent(/Görevli Bir · 13.12 12:02 · 1\. sipariş/);
  });

  it('adresle açılır (yenilemede süzgeç korunur)', async () => {
    window.history.replaceState(null, '', '/satis?ekran=onceki&bas=2026-12-01&bit=2026-12-05&yontem=' + PM_MEAL + '&sayfa=2');
    const s = server();
    s.routes['GET /pos/terminal/ops'] = opsOf({ viewClosedTickets: true, viewPastTickets: true });
    s.routes['GET /pos/receipts'] = (req: FakeRequest) => ({ from: req.query.get('from'), to: req.query.get('to'), page: 2, pageSize: 20, total: 0, pages: 1, summary: { paidCount: 0, total: 0, paidTotal: 0 }, rows: [] });
    const api = renderPos(s.routes);
    expect(await screen.findByRole('dialog', { name: 'Önceki adisyonlar' })).toBeInTheDocument();
    await waitFor(() => expect(api.find('GET', '/pos/receipts')).toHaveLength(1));
    const q = api.find('GET', '/pos/receipts')[0].query;
    expect([q.get('from'), q.get('to'), q.get('method'), q.get('page')]).toEqual(['2026-12-01', '2026-12-05', PM_MEAL, '2']);
    const dialog = within(screen.getByRole('dialog', { name: 'Önceki adisyonlar' }));
    await waitFor(() => expect(dialog.getByRole('combobox', { name: /Ödeme yöntemi/ })).toHaveTextContent(METHODS[0].name));
  });
});

describe('kilit ve oturum (D1-13, D1-14)', () => {
  it('kilitliyken değişen fiş ayarını PIN ile dönünce beklemeden alır', async () => {
    const { loadKit } = await import('./offline/localPrint');
    const s = server();
    let printer = 'A';
    s.routes['GET /pos/print/kit'] = () => ({ version: 1, printers: [], billPrinterId: printer });
    s.routes['POST /pos/session/pin'] = { ...session, sessionToken: 'pss_yeni' };
    renderPos(s.routes);
    await waitFor(() => expect(loadKit()?.billPrinterId).toBe('A'));
    await userEvent.click(await screen.findByRole('button', { name: 'Ekranı kilitle' }));
    await screen.findByRole('region', { name: 'PIN ile doğrudan giriş' });
    printer = 'B';
    await userEvent.keyboard('2580');
    await screen.findByRole('button', { name: 'Ekranı kilitle' });
    await waitFor(() => expect(loadKit()?.billPrinterId).toBe('B'));
  });

  it('Kilitle oturumu sunucuda bitirir; çevrimdışıyken kuyruğa yazar, bağlanınca gönderir', async () => {
    const s = server();
    const api = renderPos(s.routes);
    await userEvent.click(await screen.findByRole('button', { name: 'Ekranı kilitle' }));
    await waitFor(() => expect(api.find('DELETE', '/pos/session')).toHaveLength(1));
    expect(api.find('DELETE', '/pos/session')[0].headers['X-Pos-Session']).toBe('pss_ayse');
    expect(await screen.findByRole('heading', { name: 'Kim satış yapıyor?' })).toBeInTheDocument();
  });

  it('ağ yokken kilit yerelde olur; ilk bağlantıda iptal gönderilir', async () => {
    const s = server();
    let down = true;
    s.routes['DELETE /pos/session'] = () => {
      if (down) throw new TypeError('Failed to fetch');
      return { ok: true, ended: true };
    };
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const api = renderPos(s.routes);
    await userEvent.click(await screen.findByRole('button', { name: 'Ekranı kilitle' }));
    expect(await screen.findByRole('heading', { name: 'Kim satış yapıyor?' })).toBeInTheDocument();
    expect(api.find('DELETE', '/pos/session')).toHaveLength(0);
    expect(JSON.parse(localStorage.getItem('pos.sessionEnds') ?? '[]')).toEqual(['pss_ayse']);
    online.mockReturnValue(true);
    down = false;
    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    await waitFor(() => expect(api.find('DELETE', '/pos/session')).toHaveLength(1));
    await waitFor(() => expect(localStorage.getItem('pos.sessionEnds')).toBeNull());
    online.mockRestore();
  });

  it('ödeme penceresi açıkken hareketsizlik kilidi beklemez; pencere kapanınca süre yeniden başlar', async () => {
    const s = server();
    const api = renderPos(s.routes, { signedIn: true, idleMs: 1500 });
    await addTea();
    await userEvent.click(screen.getByRole('button', { name: 'Nakit ile öde' }));
    const dlg = await screen.findByRole('dialog', { name: 'Nakit ile ödeme' });
    vi.useFakeTimers();
    await act(async () => { await vi.advanceTimersByTimeAsync(2500); });
    expect(screen.getByRole('dialog', { name: 'Nakit ile ödeme' })).toBeInTheDocument();
    expect(api.find('DELETE', '/pos/session')).toHaveLength(0);
    fireEvent.click(within(dlg).getByRole('button', { name: /Vazgeç/ }));
    await act(async () => { await vi.advanceTimersByTimeAsync(1499); });
    expect(api.find('DELETE', '/pos/session')).toHaveLength(0);
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    vi.useRealTimers();
    expect(await screen.findByRole('heading', { name: 'Kim satış yapıyor?' })).toBeInTheDocument();
    await waitFor(() => expect(api.find('DELETE', '/pos/session')).toHaveLength(1));
  });
});

describe('hızlı ödeme ve kısayollar (D1-10)', () => {
  it('bekleyen marş varken hızlı ödeme düğmesi ve F3 ödeme komutu göndermez', async () => {
    const s = server();
    s.routes['GET /pos/kitchen/tickets/t1'] = {
      ticketId: 't1', coursesEnabled: true, courseNames: ['Başlangıç', 'Ana yemek'], callNumberMode: 'AUTO',
      courses: [{ number: 2, name: 'Ana yemek', status: 'HELD', pending: 1, ready: false }],
      lines: [{ lineId: 'l1', name: 'Çay', quantity: 1, course: 2, status: 'HELD', sent: false }],
      print: { pending: 0, printed: 0, failed: 0, noBridge: false, failures: [] },
    };
    renderPos(s.routes);
    await addTea();
    await screen.findByText(/Bekliyor 0 · Basıldı 0/);
    await openBasketTools();
    await userEvent.click(screen.getByRole('button', { name: /Örnek kart ile öde/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Bekleyen marş var' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Vazgeç' }));
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    await userEvent.keyboard('{F3}');
    expect(await screen.findByRole('dialog', { name: 'Bekleyen marş var' })).toHaveTextContent('Ana yemek');
    expect(s.commands.map(req => req.body.type)).toEqual(['ADD_ITEM']);
  });

  it('araçlardaki hızlı yemek kartı yalnız cihaz onayından sonra tam tutarı kapatır', async () => {
    const s = server();
    renderPos(s.routes);
    await addTea();
    const panel = within(screen.getByRole('complementary', { name: 'Adisyon' }));
    expect(panel.getAllByRole('button', { name: / ile öde/ }).map(b => b.getAttribute('aria-label'))).toEqual(['Nakit ile öde', 'Kredi kartı ile öde']);
    await openBasketTools();
    const buttons = panel.getAllByRole('button', { name: / ile öde/ });
    expect(buttons.map((b) => b.getAttribute('aria-label'))).toEqual(['Örnek kart ile öde (tek dokunuşla tam tutar)', 'Nakit ile öde', 'Kredi kartı ile öde']);
    expect(buttons[0]).toHaveAttribute('aria-keyshortcuts', 'F3');
    expect(buttons[1]).toHaveAttribute('aria-keyshortcuts', 'F8');
    await userEvent.click(buttons[0]);
    const confirmation = await screen.findByRole('dialog', { name: 'Örnek kart ile ödeme' });
    expect(s.commands).toHaveLength(1);
    await userEvent.click(within(confirmation).getByRole('button', { name: /Cihazda onaylandı, kaydet/ }));
    await waitFor(() => expect(s.commands.at(-1)!.body).toMatchObject({ type: 'PAY', paymentMethodId: PM_MEAL, mode: 'FULL', amount: 1500, externalCardConfirmed: true }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /ile ödeme/ })).not.toBeInTheDocument());
    expect(await screen.findByRole('dialog', { name: 'Ödeme alındı' })).toBeInTheDocument();
  });

  it('genel onay kapalı olsa da F9 harici kart işlemini onaysız kaydetmez', async () => {
    const off = server({ cfg: cfgOf({ confirmPayment: false }), methods: [{ id: PM_CASH, kind: 'CASH', name: 'Nakit' }, { id: PM_CARD, kind: 'CARD', name: 'Kredi kartı' }] });
    renderPos(off.routes);
    await addTea();
    await userEvent.keyboard('{F9}');
    const confirmation = await screen.findByRole('dialog', { name: 'Kredi kartı ile ödeme' });
    expect(off.commands).toHaveLength(1);
    await userEvent.click(within(confirmation).getByRole('button', { name: /Cihazda onaylandı, kaydet/ }));
    await waitFor(() => expect(off.commands.at(-1)!.body).toMatchObject({ type: 'PAY', paymentMethodId: PM_CARD, mode: 'FULL', amount: 1500, externalCardConfirmed: true }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Kredi kartı ile ödeme' })).not.toBeInTheDocument());
  });

  it('onay açıkken kartta pencere açılır; nakitte ekran tuş takımı tutarı yazar', async () => {
    const on = server({ cfg: cfgOf({ confirmPayment: true }), methods: [{ id: PM_CASH, kind: 'CASH', name: 'Nakit' }, { id: PM_CARD, kind: 'CARD', name: 'Kredi kartı' }] });
    renderPos(on.routes);
    await addTea();
    await userEvent.keyboard('{F9}');
    expect(await screen.findByRole('dialog', { name: 'Kredi kartı ile ödeme' })).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Kredi kartı ile ödeme' })).not.toBeInTheDocument());
    await userEvent.click(await screen.findByRole('button', { name: 'Nakit ile öde' }));
    const dlg = await screen.findByRole('dialog', { name: 'Nakit ile ödeme' });
    const pad = within(dlg).getByRole('group', { name: 'Alınan nakit tuş takımı' });
    await userEvent.click(within(pad).getByRole('button', { name: '2' }));
    await userEvent.click(within(pad).getByRole('button', { name: '0' }));
    expect(within(dlg).getByLabelText('Alınan nakit')).toHaveValue('20');
    expect(within(dlg).getByLabelText('Para üstü')).toHaveTextContent('₺5,00');
  });
});

describe('ayrıntıyla ekleme ve başlık (D1-8)', () => {
  it('köşe simgesi ve uzun basma pencereyi açar; Enter not ve adetle ekler; başlıkta açılış ve ürün adedi', async () => {
    const s = server();
    renderPos(s.routes);
    await userEvent.click(await screen.findByRole('button', { name: 'Çay: ayrıntıyla ekle (not, adet)' }));
    let dlg = await screen.findByRole('dialog', { name: 'Çay' });
    await userEvent.click(within(dlg).getByRole('button', { name: 'Demli' }));
    await userEvent.click(within(dlg).getByRole('button', { name: 'Adet artır' }));
    await userEvent.click(within(dlg).getByRole('textbox', { name: 'Kalem notu' }));
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(s.commands[0].body).toMatchObject({ type: 'ADD_ITEM', menuItemId: ITEM_CAY, quantity: 2, note: 'Demli' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Çay' })).not.toBeInTheDocument());
    const panel = within(screen.getByRole('complementary', { name: 'Adisyon' }));
    await openBasketTools();
    expect(await panel.findByText('2 ürün')).toBeVisible();
    expect(panel.getByText('Açılış saati').parentElement).toHaveTextContent('14:05');

    // Uzun basma: ekleme yapılmaz, pencere açılır.
    const tile = screen.getByRole('button', { name: /^Çay, ₺15,00/ });
    fireEvent.pointerDown(tile, { button: 0 });
    await act(async () => { await new Promise((r) => setTimeout(r, 650)); });
    fireEvent.pointerUp(tile);
    fireEvent.click(tile);
    dlg = await screen.findByRole('dialog', { name: 'Çay' });
    expect(s.commands).toHaveLength(1);
    await userEvent.keyboard('{Escape}');
  });
});

describe('ekran klavyesi (D1-12)', () => {
  it('ayar açıkken arama alanına dokununca açılır, F2 ile odak açmaz; tuşlar alanı doldurur', async () => {
    renderPos(server({ cfg: cfgOf({ onScreenKeyboard: true }) }).routes);
    const search = await screen.findByRole('textbox', { name: 'Ürün ara' });
    await waitFor(() => expect(search).toHaveAttribute('inputmode', 'none'));
    await userEvent.keyboard('{F2}');
    expect(search).toHaveFocus();
    expect(screen.queryByRole('group', { name: /Ekran klavyesi/ })).not.toBeInTheDocument();
    fireEvent.pointerDown(search);
    const kb = await screen.findByRole('group', { name: 'Ekran klavyesi: Ürün ara' });
    await userEvent.click(within(kb).getByRole('button', { name: 'ç' }));
    await userEvent.click(within(kb).getByRole('button', { name: 'a' }));
    await userEvent.click(within(kb).getByRole('button', { name: 'y' }));
    expect(search).toHaveValue('çay');
    await userEvent.click(within(kb).getByRole('button', { name: 'Klavyeyi kapat' }));
    await waitFor(() => expect(screen.queryByRole('group', { name: /Ekran klavyesi/ })).not.toBeInTheDocument());
  });

  it('müşteri penceresinde de çalışır; ayar kapalıyken sistem klavyesi değişmez', async () => {
    renderPos(server({ cfg: cfgOf({ onScreenKeyboard: true }) }).routes);
    await openBasketTools();
    await userEvent.click(await screen.findByRole('button', { name: 'Müşteri ekle' }));
    const field = await screen.findByLabelText('Telefon ya da sadakat kart kodu');
    fireEvent.pointerDown(field);
    const kb = await screen.findByRole('group', { name: 'Ekran klavyesi: Müşteri' });
    await userEvent.click(within(kb).getByRole('button', { name: '0' }));
    await userEvent.click(within(kb).getByRole('button', { name: '5' }));
    expect(field).toHaveValue('05');
  });
});

describe('üçüncü tur ekleri (D1-15, Y-16)', () => {
  it('bekleyen masaya geçince eski kalem 15 TL kalır, yeni kalem 25 TL, ödeme yalnız masaya 40 TL', async () => {
    const s = server();
    const first = renderPos(s.routes);
    await addTea();
    first.unmount();
    let other = { ...s.ticket!, id: 'other', number: 98, tableId: 'table', tableName: 'Masa 5', orderType: 'DINE_IN' };
    s.routes['GET /pos/tickets'] = [other];
    s.routes['GET /pos/tickets/other'] = () => other;
    const commands: FakeRequest[] = [];
    s.routes['POST /pos/tickets/other/commands'] = (req: FakeRequest) => {
      commands.push(req);
      if (req.body.type === 'ADD_ITEM') {
        const current = { ...other.lines[0], id: 'l2', unitPrice: 2500, total: 2500, displayUnitPrice: 2500, displayTotal: 2500 };
        other = { ...other, version: other.version + 1, itemCount: 2, total: 4000, lines: [...other.lines, current] };
      } else if (req.body.type === 'PAY') {
        other = { ...other, version: other.version + 1, status: 'PAID', paidTotal: 4000, closedAt: new Date().toISOString() };
      }
      return { ticket: other, duplicate: false };
    };
    s.routes['GET /pos/menu/terminal'] = (req: FakeRequest) => {
      const pkg = pkgOf(METHODS);
      return req.query.get('channel') === 'DINE_IN'
        ? { ...pkg, items: pkg.items.map(i => ({ ...i, price: 2500 })) } : pkg;
    };
    renderPos(s.routes);
    expect(await screen.findByRole('button', { name: /^Çay, ₺15,00/ })).toBeVisible();
    await userEvent.click(await screen.findByRole('button', { name: 'Bekleyenler (1)' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Adisyon #98 devam et' }));
    expect(await screen.findByRole('button', { name: /^Çay, ₺25,00/ })).toBeVisible();
    expect(screen.queryByRole('button', { name: /^Çay, ₺15,00/ })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: /^Çay, ₺25,00/ }));
    await waitFor(() => expect(commands[0]?.body).toMatchObject({ type: 'ADD_ITEM', menuItemId: ITEM_CAY }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Kredi kartı ile öde' })).toBeEnabled());
    await userEvent.click(screen.getByRole('button', { name: 'Kredi kartı ile öde' }));
    const confirm = await screen.findByRole('dialog', { name: 'Kredi kartı ile ödeme' });
    expect(confirm).toHaveTextContent('₺40,00');
    expect(commands).toHaveLength(1);
    await userEvent.click(within(confirm).getByRole('button', { name: /Cihazda onaylandı, kaydet/ }));
    await waitFor(() => expect(commands[1]?.body).toMatchObject({ type: 'PAY', amount: 4000, paymentMethodId: PM_CARD, externalCardConfirmed: true }));
    expect(commands).toHaveLength(2);
    expect(s.commands.filter(r => r.body.type === 'PAY')).toHaveLength(0);
  });

  it('çevrimdışıyken göstergede kuyruktaki işlem sayısı (POS-10a göstergesi); köprü yeteneği yoksa "köprü yok"; kesikte kilit düşer, oturum iptali kuyruk gidince', async () => {
    const api = renderPos(server().routes, { signedIn: true, idleMs: 30_000 });
    const tea = await screen.findByRole('button', { name: /^Çay, ₺15,00/ });
    await userEvent.click(screen.getByRole('button', { name: 'Diğer işlemler' }));
    expect(within(await screen.findByRole('list', { name: 'Bağlantı durumu' })).getByText(/köprü yok/)).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    act(() => {
      window.dispatchEvent(new Event('offline'));
    });
    await userEvent.click(tea);
    // D1-15 + POS-10a: tek gösterge; internet parçası bağlantı göstergesi (açılış + ekleme = 2 işlem).
    expect(await screen.findByRole('button', { name: /^Bağlantı: Çevrimdışı, kuyrukta 2 işlem/ })).toBeInTheDocument();
    // D1-14 ile §6: kesikte kuyruk boşalamaz, hareketsizlik kilidi yine düşer; oturum iptali ertelenir (kuyruk o jetonla gidecek).
    vi.useFakeTimers();
    // Gerçek zamanlayıcıyı son etkileşimle sahte saate taşı.
    fireEvent.pointerDown(window);
    await act(async () => { await vi.advanceTimersByTimeAsync(30_001); });
    vi.useRealTimers();
    expect(await screen.findByRole('heading', { name: 'Kim satış yapıyor?' })).toBeInTheDocument();
    expect(api.find('DELETE', '/pos/session')).toHaveLength(0);
    online.mockReturnValue(true);
    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    // Bağlantı gelince kuyruk gider, ardından oturum sunucuda biter.
    await waitFor(() => expect(api.find('POST', '/pos/tickets').length).toBeGreaterThan(0));
    await waitFor(() => expect(api.find('DELETE', '/pos/session')).toHaveLength(1));
    online.mockRestore();
  });

  it.each(['kayıt', 'hata'])('geç gelen son satış yanıtı bekleyen adisyonları değiştirmez (%s)', async kind => {
    const s = server();
    s.routes['GET /pos/terminal/ops'] = opsOf({ viewClosedTickets: true, viewPastTickets: true });
    const first = renderPos(s.routes);
    await addTea();
    await openBasketTools();
    await userEvent.click(await screen.findByRole('button', { name: 'Beklet' }));
    await screen.findByText(/Adisyon #12 bekletildi/);
    first.unmount();
    const open = s.ticket!;
    let finish!: (rows: Ticket[] | ReturnType<typeof reply>) => void;
    const recent = new Promise<Ticket[] | ReturnType<typeof reply>>(resolve => { finish = resolve; });
    s.routes['GET /pos/tickets'] = (req: FakeRequest) => req.query.get('view') === 'RECENT' ? recent : [open];
    const api = renderPos(s.routes);
    await screen.findByRole('button', { name: 'Bekleyenler (1)' });
    await userEvent.click(screen.getByRole('button', { name: 'Son satışlar' }));
    await waitFor(() => expect(api.find('GET', '/pos/tickets').some(r => r.query.get('view') === 'RECENT')).toBe(true));
    await userEvent.click(screen.getByRole('button', { name: 'Kapat' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Bekleyenler (1)' }));
    await screen.findByRole('button', { name: 'Adisyon #12 devam et' });
    await act(async () => { finish(kind === 'hata' ? reply(400, { message: 'Geç hata' }) : [{ ...open, id: 'closed', number: 99, status: 'PAID' }]); });
    expect(screen.queryByRole('button', { name: 'Adisyon #99 devam et' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Adisyon #12 devam et' })).toBeVisible();
  });

  it.each(['adisyon', 'ödeme'])('açmaktan vazgeçilen hesabın geç yanıtı yeni satışı devralmaz (%s)', async source => {
    const s = server();
    const first = renderPos(s.routes);
    await addTea();
    first.unmount();
    const old = { ...s.ticket!, id: 'old', number: 98 };
    let finish!: (ticket: Ticket) => void;
    const pending = new Promise<Ticket>(resolve => { finish = resolve; });
    s.routes['GET /pos/tickets'] = [old];
    s.routes['GET /pos/tickets/old'] = () => pending;
    s.routes['GET /pos/payments/pending'] = { payments: [{ id: 'p1', ticketId: old.id, ticketNumber: 98, amount: 1500 }] };
    const api = renderPos(s.routes);
    if (source === 'ödeme') {
      await userEvent.click(await screen.findByRole('button', { name: 'Diğer işlemler' }));
      await userEvent.click(await screen.findByRole('menuitem', { name: /Bekleyen ödemeler/ }));
      await userEvent.click(await screen.findByRole('button', { name: 'Adisyonu aç' }));
    } else {
      await userEvent.click(await screen.findByRole('button', { name: 'Bekleyenler (1)' }));
      await userEvent.click(await screen.findByRole('button', { name: 'Adisyon #98 devam et' }));
    }
    await waitFor(() => expect(api.find('GET', '/pos/tickets/old')).toHaveLength(1));
    expect(await screen.findByRole('dialog', { name: source === 'ödeme' ? 'Adisyon açılıyor' : 'Adisyon açılıyor #98' })).toBeVisible();
    expect(screen.queryByRole('button', { name: /^Çay, ₺15,00/ })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Vazgeç' }));
    await addTea();
    await act(async () => { finish(old); });
    expect(screen.getByRole('heading', { name: 'Adisyon #12' })).toBeVisible();
    expect(screen.queryByRole('heading', { name: 'Adisyon #98' })).toBeNull();
  });

  it('bekleyen ödemeden aynı hesaba dönerken kilit yenilenir ve yeni ödeme başlatılmaz', async () => {
    const s = server();
    s.routes['GET /pos/payments/pending'] = { payments: [{ id: 'p1', ticketId: 't1', ticketNumber: 12, amount: 1500 }] };
    s.routes['POST /pos/tickets/t1/lock'] = () => ({ ticket: s.ticket });
    s.routes['POST /pos/tickets/t1/unlock'] = () => ({ ticket: s.ticket, released: true });
    const api = renderPos(s.routes);
    await addTea();
    await waitFor(() => expect(api.find('POST', '/pos/tickets/t1/lock')).toHaveLength(1));
    await userEvent.click(await screen.findByRole('button', { name: 'Diğer işlemler' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: /Bekleyen ödemeler/ }));
    await userEvent.click(await screen.findByRole('button', { name: 'Adisyonu aç' }));
    await waitFor(() => expect(api.find('POST', '/pos/tickets/t1/lock')).toHaveLength(2));
    expect(api.find('POST', '/pos/tickets/t1/unlock')).toHaveLength(1);
    expect(await screen.findByRole('heading', { name: 'Adisyon #12' })).toBeVisible();
    expect(s.commands.map(c => c.body.type)).toEqual(['ADD_ITEM']);
  });

  it.each([['TRY', '₺'], ['EUR', '€']] as const)('bekleyen iadeden kapanmış hesaba bakınca açık satış değişmez (%s)', async (currency, symbol) => {
    const s = server();
    s.routes['GET /pos/payments/pending'] = { payments: [], refunds: [{
      id: 'r1', ticketId: 'closed', ticketNumber: 78, amount: 1500, createdAt: '2026-12-12T10:00:00Z', byName: 'Kasiyer', payments: [],
    }] };
    s.routes['GET /pos/tickets/closed'] = () => ({ ...s.ticket!, id: 'closed', number: 78, status: 'PAID', currency });
    renderPos(s.routes);
    await addTea();
    await userEvent.click(await screen.findByRole('button', { name: 'Diğer işlemler' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: /Bekleyen ödemeler/ }));
    await userEvent.click(await screen.findByRole('button', { name: 'Adisyonu aç' }));
    const preview = await screen.findByRole('dialog', { name: 'Adisyon #78 artık açık değil.' });
    expect(preview).toHaveTextContent('Çay');
    expect(preview).toHaveTextContent(symbol + '15,00');
    expect(preview).toHaveTextContent('Toplam · ' + symbol + '15,00');
    expect(within(preview).getAllByRole('button')).toHaveLength(1);
    await userEvent.click(within(preview).getByRole('button', { name: 'Kapat' }));
    expect(await screen.findByRole('heading', { name: 'Adisyon #12' })).toBeVisible();
    expect(s.commands.map(c => c.body.type)).toEqual(['ADD_ITEM']);
  });

  it('ana kasa ve sunucu aynı adisyonu gösterdiğinde tek devam düğmesi sunar, aynı numaralı farklı hesapları korur', async () => {
    const s = server();
    const first = renderPos(s.routes);
    await addTea();
    first.unmount();
    const other = { ...s.ticket!, id: 'other', number: 98 };
    s.routes['GET /pos/tickets'] = [other, { ...other, id: 'third' }];
    const { OfflineRuntime } = await import('./offline/runtime');
    const local = vi.spyOn(OfflineRuntime.prototype, 'localTickets').mockReturnValue([{ ...other, localOnly: true }]);
    try {
      renderPos(s.routes);
      await userEvent.click(await screen.findByRole('button', { name: 'Bekleyenler (2)' }));
      expect(await screen.findAllByRole('button', { name: 'Adisyon #98 devam et' })).toHaveLength(2);
    } finally { local.mockRestore(); }
  });

  it.each([false, true])('başka adisyon kapanmışsa eski hesabın kilidini devralmadan yeniden ister (diğer kasa %s)', async occupied => {
    const s = server();
    const first = renderPos(s.routes);
    await addTea();
    first.unmount();
    const other = { ...s.ticket!, id: 'other', number: 98 };
    s.routes['GET /pos/tickets'] = [other];
    s.routes['GET /pos/tickets/other'] = { ...other, status: 'PAID' };
    let released = false;
    let beforeRelease = 0;
    s.routes['POST /pos/tickets/t1/lock'] = () => released && occupied
      ? reply(409, { statusCode: 409, code: 'TICKET_LOCKED', message: 'Adisyon başka kasada.', lock: { name: 'Ali Demir', terminalName: 'El 2' }, ticket: s.ticket })
      : { ticket: s.ticket };
    s.routes['POST /pos/tickets/t1/unlock'] = () => {
      beforeRelease = api.find('POST', '/pos/tickets/t1/lock').length;
      released = true;
      return { ticket: s.ticket, released: true };
    };
    const api = renderPos(s.routes);
    await addTea();
    await waitFor(() => expect(api.find('POST', '/pos/tickets/t1/lock')).toHaveLength(1));
    await userEvent.click(await screen.findByRole('button', { name: 'Bekleyenler (1)' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Adisyon #98 devam et' }));
    expect(await screen.findByText('Adisyon #98 artık açık değil.')).toBeVisible();
    expect(await screen.findByRole('heading', { name: 'Adisyon #12' })).toBeVisible();
    expect(api.find('POST', '/pos/tickets/t1/unlock')).toHaveLength(1);
    // Menü açıkken çalışan dört saniyelik yenileme, kilidi bıraktıktan
    // sonra gereken yeni isteğin yerine geçemez.
    expect(beforeRelease).toBeGreaterThanOrEqual(1);
    await waitFor(() => expect(api.find('POST', '/pos/tickets/t1/lock')).toHaveLength(beforeRelease + 1));
    for (const request of api.find('POST', '/pos/tickets/t1/lock')) expect(request.body.takeover).toBeFalsy();
    if (occupied) {
      expect(await screen.findByText(/Ali Demir .*Salt okunur/)).toBeVisible();
      expect(screen.getByRole('button', { name: 'Nakit ile öde' })).toBeDisabled();
    } else {
      expect(screen.getByRole('button', { name: 'Nakit ile öde' })).toBeEnabled();
    }
  });

  it('yenilenen satış sepete döner, bekletilirse listeden devam edilir', async () => {
    const s = server();
    s.routes['GET /pos/tickets'] = () => (s.ticket && s.ticket.status === 'OPEN' ? [s.ticket] : []);
    const first = renderPos(s.routes);
    await addTea();
    expect(s.ticket?.status).toBe('OPEN');
    first.unmount();
    // Yenileme: aynı cihaz anahtarı ve personel oturumu, ekran baştan kurulur.
    renderPos(s.routes);
    expect(await screen.findByRole('heading', { name: 'Adisyon #12' })).toBeVisible();
    expect(screen.getByLabelText('Toplam')).toHaveTextContent('₺15,00');
    await openBasketTools();
    await userEvent.click(await screen.findByRole('button', { name: 'Beklet' }));
    await screen.findByText(/Adisyon #12 bekletildi/);
    const waiting = await screen.findByRole('button', { name: /Bekleyenler \(1\)/ });
    await userEvent.click(waiting);
    const drawer = await screen.findByRole('list', { name: 'Bekleyen adisyonlar' });
    expect(within(drawer).getByText('#12')).toBeInTheDocument();
    await userEvent.click(within(drawer).getByRole('button', { name: 'Adisyon #12 devam et' }));
    expect(await screen.findByRole('heading', { name: 'Adisyon #12' })).toBeInTheDocument();
  });
});

const opsOf = (can: Partial<TerminalOps['can']> = {}): TerminalOps => ({
  reasons: { CANCEL: [{ name: 'Müşteri ayrıldı', needsNote: false }], DISCOUNT: [{ name: 'Sadık müşteri', needsNote: false }] },
  discounts: [],
  policy: { serviceChargeType: 'PERCENT', serviceChargeValue: 1000, serviceChargeAuto: false, serviceChargeOrderTypes: ['DINE_IN'], allowedDiscountRates: [], onlyDefinedDiscounts: false },
  rules: [],
  limit: null,
  can: { treat: false, void: false, waste: false, discount: false, priceOverride: false, moveTable: false, mergeTable: false, moveLines: false, approve: false, ...can },
  mergeUndoMinutes: 30,
});

describe('⋮ menüde POS-4 adisyon işlemleri', () => {
  it('işlem yetkisi varken açık adisyonda görünür ve F6 ile aynı pencereyi açar', async () => {
    const s = server();
    s.routes['GET /pos/terminal/ops'] = opsOf({ treat: true, discount: true, moveTable: true });
    const api = renderPos(s.routes);
    await waitFor(() => expect(api.find('GET', '/pos/terminal/ops').length).toBeGreaterThan(0));
    await addTea();
    const more = screen.getByRole('button', { name: 'Diğer işlemler' });
    await userEvent.click(more);
    await userEvent.click(within(await screen.findByRole('menu')).getByText('Adisyon işlemleri'));
    const fromMenu = await screen.findByRole('dialog', { name: 'Adisyon işlemleri' });
    expect(within(fromMenu).getByRole('menu', { name: 'Adisyon işlemleri' })).toBeInTheDocument();
    const items = within(fromMenu).getAllByRole('menuitem').map((m) => m.getAttribute('aria-label'));
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Adisyon işlemleri' })).not.toBeInTheDocument());
    await userEvent.keyboard('{F6}');
    const fromKey = await screen.findByRole('dialog', { name: 'Adisyon işlemleri' });
    expect(within(fromKey).getAllByRole('menuitem').map((m) => m.getAttribute('aria-label'))).toEqual(items);
  });

  it('işlem yetkisi yokken ya da adisyon yokken görünmez', async () => {
    const s = server();
    s.routes['GET /pos/terminal/ops'] = opsOf({ viewClosedTickets: true });
    const api = renderPos(s.routes);
    await waitFor(() => expect(api.find('GET', '/pos/terminal/ops').length).toBeGreaterThan(0));
    await userEvent.click(await screen.findByRole('button', { name: 'Diğer işlemler' }));
    expect(within(await screen.findByRole('menu')).queryByText('Adisyon işlemleri')).not.toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    await addTea();
    await userEvent.click(screen.getByRole('button', { name: 'Diğer işlemler' }));
    const menu = await screen.findByRole('menu');
    expect(within(menu).getByText('Önceki adisyonlar')).toBeInTheDocument();
    expect(within(menu).queryByText('Adisyon işlemleri')).not.toBeInTheDocument();
  });
});

describe('D1a ve ana dal birlikte', () => {
  it('A·S-04: görsel kapalıysa ürün adı görünür, resim istenmez', async () => {
    const s = server({ cfg: cfgOf({ showImages: false }) });
    const pkg = pkgOf(METHODS);
    pkg.items[0].imageUrl = '/pos/images/ornek/cay.webp';
    s.routes['GET /pos/menu/terminal'] = pkg;
    renderPos(s.routes);
    const tea = await screen.findByRole('button', { name: /^Çay, ₺15,00/ });
    expect(tea.querySelector('img')).toBeNull();
  });

  it('A·S-04: ilk listedeki ve yinelenen sipariş sessiz kalır, yeni siparişlerde bir kez zil çalar', async () => {
    vi.useFakeTimers();
    const ring = vi.fn();
    let ids = ['eski'];
    const api = { delivery: {
      post: async () => ({}),
      get: async () => ({ calls: [], requests: [], orderBellIds: ids }),
    } } as unknown as PosApi;
    render(<ServiceNotices api={api} onFatal={() => false} onOrderBell={ring} />);
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(ring).not.toHaveBeenCalled();
    ids = ['eski', 'paket', 'qr'];
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(ring).toHaveBeenCalledTimes(1);
  });

  it('A·S-06: günlük sınır yedi günle kaydedilir, dolunca kutucuk kapanır', async () => {
    const s = server({ cfg: cfgOf({}, { takeover: false, stockOut: true, assignWaiter: false, manage: false }) });
    const pkg = pkgOf(METHODS);
    pkg.items[0].dailyRemaining = 2;
    s.routes['GET /pos/menu/terminal'] = () => pkg;
    const path = '/pos/daily-limits/' + ITEM_CAY;
    s.routes['PUT ' + path] = () => {
      pkg.version = 'v2';
      Object.assign(pkg.items[0], { soldOut: true, dailyRemaining: 0 });
      return { ok: true };
    };
    const api = renderPos(s.routes);
    expect(await screen.findByText('Bugün 2 adet kaldı')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Diğer işlemler' }));
    await userEvent.click(await screen.findByText('Günlük satış sınırı'));
    const dialog = within(await screen.findByRole('dialog', { name: 'Günlük satış sınırı' }));
    await userEvent.type(dialog.getByLabelText('Pazartesi'), '5');
    await userEvent.type(dialog.getByLabelText('Pazar'), '8');
    await userEvent.click(dialog.getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PUT', path)[0]?.body).toEqual({ limits: [5, 0, 0, 0, 0, 0, 8] }));
    expect(await screen.findByRole('button', { name: /Çay, .*Günlük sınır doldu/ })).toBeDisabled();
  });

  it('D1-8: ayrıntıda açık fiyatı sorar, not ve toplu adedi aynı komutla gönderir', async () => {
    const s = server();
    const pkg = pkgOf(METHODS);
    pkg.items[0].openPrice = true;
    s.routes['GET /pos/menu/terminal'] = pkg;
    s.routes['GET /pos/terminal/ops'] = opsOf();
    renderPos(s.routes);
    const tile = await screen.findByRole('button', { name: 'Çay: ayrıntıyla ekle (not, adet)' });
    await userEvent.keyboard('3*');
    await userEvent.click(tile);
    const price = within(await screen.findByRole('dialog', { name: 'Çay: fiyat' }));
    const input = price.getByLabelText('Birim fiyat');
    await userEvent.clear(input);
    await userEvent.type(input, '18,50');
    await userEvent.click(price.getByRole('button', { name: 'Adisyona ekle' }));
    const detail = within(await screen.findByRole('dialog', { name: 'Çay' }));
    await userEvent.click(detail.getByRole('button', { name: 'Demli' }));
    await userEvent.click(detail.getByRole('button', { name: /Adisyona ekle/ }));
    await waitFor(() => expect(s.commands[0]?.body).toMatchObject({ type: 'ADD_ITEM', unitPrice: 1850, quantity: 3, note: 'Demli' }));
  });

  it('D1-10/14: geçmiş açıkken barkod ve kısayol işlemez, kapanınca F3 onayla tam öder ve yeni satış PIN ister', async () => {
    const s = server({ cfg: cfgOf({ afterPayment: 'PIN' }) });
    s.routes['GET /pos/terminal/ops'] = opsOf({ viewClosedTickets: true });
    s.routes['GET /pos/receipts'] = { total: 0, pages: 1, rows: [], summary: { paidCount: 0, paidTotal: 0 } };
    const api = renderPos(s.routes);
    await addTea();
    await userEvent.click(screen.getByRole('button', { name: 'Diğer işlemler' }));
    await userEvent.click(await screen.findByText('Önceki adisyonlar'));
    await screen.findByRole('dialog', { name: 'Önceki adisyonlar' });
    for (const key of ['1', '2', '3', '4', 'Enter']) fireEvent.keyDown(window, { key });
    fireEvent(window, new CustomEvent('pos-barkod', { detail: '1234' }));
    await userEvent.keyboard('{F3}');
    expect(s.commands).toHaveLength(1);
    await userEvent.click(screen.getByRole('button', { name: 'Kapat' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await userEvent.keyboard('{F3}');
    const confirmation = await screen.findByRole('dialog', { name: 'Örnek kart ile ödeme' });
    expect(s.commands).toHaveLength(1);
    await userEvent.click(within(confirmation).getByRole('button', { name: /Cihazda onaylandı, kaydet/ }));
    await userEvent.click(await screen.findByRole('button', { name: /Yeni satış/ }));
    const pays = s.commands.filter(req => req.body.type === 'PAY');
    expect(pays).toHaveLength(1);
    expect(pays[0].body).toMatchObject({ paymentMethodId: PM_MEAL, mode: 'FULL', amount: 1500, externalCardConfirmed: true });
    expect(pays[0].body).not.toHaveProperty('lines');
    expect(await screen.findByRole('heading', { name: 'Kim satış yapıyor?' })).toBeInTheDocument();
    expect(api.find('DELETE', '/pos/session')).toHaveLength(1);
  });

  it('D1-11: doğrudan PIN, son kullanıcı, dil ve telefon QR kodu aynı ekranda çalışır', async () => {
    const s = server();
    s.routes['POST /pos/terminal/qr'] = { svg: '<svg/>', token: 'örnek', expiresAt: session.expiresAt };
    localStorage.setItem('ik.pos.recent.' + terminal.id, JSON.stringify([session.staff.membershipId]));
    renderPos(s.routes, { signedIn: false });
    const phone = await screen.findByRole('button', { name: 'Telefonla giriş' });
    expect(screen.queryByRole('img', { name: 'Terminal QR' })).toBeNull();
    await userEvent.click(phone);
    expect(await screen.findByRole('img', { name: 'Terminal QR' })).toBeVisible();
    expect(screen.getByRole('dialog')).toHaveAccessibleName('Telefonla giriş');
    await userEvent.click(screen.getByRole('button', { name: 'Vazgeç' }));
    expect(screen.getByRole('region', { name: 'PIN ile doğrudan giriş' })).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'English' }));
    expect(screen.getByRole('region', { name: 'Direct PIN sign-in' })).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: /Switch to / }));
    expect(screen.getByText(/4-digit PIN/)).toBeVisible();
  });

  it('D1-15: tek uyarının önceliği internet, köprü, cihaz sırasını izler', () => {
    const indicator = (internet: 'ok' | 'offline', bridge: 'ok' | 'down') => (
      <ThemeProvider theme={makeTheme('light')}><StatusIndicator status={{ internet, bridge, device: 'down' }} /></ThemeProvider>
    );
    const view = render(indicator('offline', 'down'));
    expect(screen.getByRole('status')).toHaveTextContent('Çevrimdışı');
    view.rerender(indicator('ok', 'down'));
    expect(screen.getByRole('status')).toHaveTextContent('Yazıcı köprüsü yok');
    view.rerender(indicator('ok', 'ok'));
    expect(screen.getByRole('status')).toHaveTextContent('Ödeme cihazı yok');
  });
});

it.each(['açık liste', 'geç liste', 'geç detay'])('devirden sonra bekleyenler listesi eski adisyonu geri getirmez (%s)', async mode => {
  const delayed = mode === 'geç liste';
  const s = server();
  const first = renderPos(s.routes);
  await addTea();
  first.unmount();
  const open = s.ticket!;
  let finish!: (rows: Ticket[]) => void;
  const pending = new Promise<Ticket[]>(resolve => { finish = resolve; });
  let release!: (ticket: Ticket) => void;
  const detail = new Promise<Ticket>(resolve => { release = resolve; });
  s.routes['GET /pos/tickets/t1'] = () => detail;
  let wait = false;
  s.routes['GET /pos/tickets'] = () => wait && delayed ? pending : [open];
  s.routes['GET /pos/ops/op-devir'] = {
    clientOpId: 'op-devir', type: 'PAY', applied: true, ticketId: open.id, ticket: null, hidden: true,
    payment: { id: 'pay', status: 'SUCCESS', amount: open.total, paymentMethodId: 'card', tip: 0 },
  };
  const { OfflineRuntime } = await import('./offline/runtime');
  const watched = vi.spyOn(OfflineRuntime.prototype, 'onUi');
  try {
    const api = renderPos(s.routes);
    await waitFor(() => expect(api.find('GET', '/pos/tickets/t1')).toHaveLength(1));
    const openingRequests = api.find('GET', '/pos/tickets/t1').length;
    const button = await screen.findByRole('button', { name: 'Bekleyenler (1)' });
    const count = api.find('GET', '/pos/tickets').length;
    wait = true;
    await userEvent.click(button);
    await waitFor(() => expect(api.find('GET', '/pos/tickets').length).toBeGreaterThan(count));
    if (!delayed) await screen.findByRole('button', { name: 'Adisyon #12 devam et' });
    if (mode === 'geç detay') {
      await userEvent.click(screen.getByRole('button', { name: 'Adisyon #12 devam et' }));
      await waitFor(() => expect(api.find('GET', '/pos/tickets/t1')).toHaveLength(openingRequests + 1));
    }
    const rt = watched.mock.contexts.at(-1);
    if (!(rt instanceof OfflineRuntime)) throw new Error('Kasa başlatılamadı');
    await act(async () => {
      const result = await rt.inspectPaymentReview({
        terminalId: terminal.id, membershipId: session.staff.membershipId, opId: 'op-devir', ticketId: open.id,
        ticket: '#12', amount: open.total, methodId: 'card', card: true, at: new Date().toISOString(),
      }, session.staff.membershipId);
      expect(result).toBe('recorded');
    });
    await act(async () => { finish([open]); release(open); });
    expect(screen.queryByRole('button', { name: 'Adisyon #12 devam et' })).toBeNull();
    expect(sessionStorage.getItem(`ik.pos.active.${terminal.id}`)).toBeNull();
    if (mode === 'açık liste') await userEvent.click(screen.getByRole('button', { name: 'Kapat' }));
    expect(screen.getByRole('heading', { name: 'Yeni satış' })).toBeVisible();
    expect(screen.getByLabelText('Toplam')).toHaveTextContent('₺0,00');
    expect(screen.getByRole('button', { name: 'Nakit ile öde' })).toBeDisabled();
    expect(await rt.snapshots.ticket(open.id)).toBeNull();
  } finally {
    watched.mockRestore();
  }
});

it.each([false, true, undefined])('kayıtlı izinle diğer görevlinin yerel adisyonu süzülür (%s)', async viewAllTickets => {
  const s = server();
  const first = renderPos(s.routes);
  await addTea();
  first.unmount();
  const mine = { ...s.ticket!, id: 'mine', number: 97, waiterMembershipId: session.staff.membershipId, localOnly: true as const };
  const other = { ...mine, id: 'other', number: 98, waiterMembershipId: 'm-ali' };
  const unknown = { ...mine, id: 'unverified', number: 99, waiterMembershipId: null };
  const { OfflineRuntime } = await import('./offline/runtime');
  const local = vi.spyOn(OfflineRuntime.prototype, 'localTickets').mockImplementation(function (this: InstanceType<typeof OfflineRuntime>) {
    void this.snapshots.saveOps(terminal.id, session.staff.membershipId, opsOf({ viewAllTickets }));
    return [mine, other, unknown];
  });
  try {
    renderPos(s.routes);
    await userEvent.click(await screen.findByRole('button', { name: viewAllTickets === false ? 'Bekleyenler (1)' : 'Bekleyenler (3)' }));
    await screen.findByRole('button', { name: 'Adisyon #97 devam et' });
    for (const number of [98, 99]) {
      const button = screen.queryByRole('button', { name: 'Adisyon #' + number + ' devam et' });
      if (viewAllTickets === false) expect(button).toBeNull();
      else expect(button).toBeVisible();
    }
  } finally {
    local.mockRestore();
  }
});
it('yalnız QR ile giren görevliye PIN tuşları sunmaz', async () => {
  const s = server({ staff: [{ ...session.staff, locked: false, qrOnly: true }] });
  s.routes['POST /pos/terminal/qr'] = { svg: '<svg/>', token: 'örnek', expiresAt: session.expiresAt };
  renderPos(s.routes, { signedIn: false });
  const openCode = await screen.findByRole('button', { name: 'QR kodu göster' });
  expect(screen.queryByRole('img', { name: 'Terminal QR' })).toBeNull();
  fireEvent.click(openCode);
  await screen.findByRole('img', { name: 'Terminal QR' });
  expect(screen.queryByRole('region', { name: /PIN/ })).toBeNull();
  expect(screen.getByText('Bu hesap için telefonunuzla QR kodu okutun.')).toBeVisible();
});
it('PIN ekranı açıkken QR zorunlu yapılırsa 403 sonrası PIN ekranına geri dönmez', async () => {
  const s = server({ staff: [{ ...session.staff, locked: false, pinLength: 4 }] });
  s.routes['POST /pos/session'] = reply(403, { code: 'POS_QR_ONLY', message: 'QR gerekli' });
  s.routes['POST /pos/terminal/qr'] = { svg: '<svg/>', token: 'örnek', expiresAt: session.expiresAt };
  const api = renderPos(s.routes, { signedIn: false });
  await screen.findByRole('region', { name: /PIN/ });
  await userEvent.keyboard('2580');
  expect(await screen.findByText('Bu hesap için telefonunuzla QR kodu okutun.')).toBeVisible();
  expect(screen.queryByRole('region', { name: /PIN/ })).toBeNull();
  await userEvent.keyboard('2580');
  expect(api.find('POST', '/pos/session')).toHaveLength(1);
});

it('QR zorunluluğu kaldırılınca açık giriş ekranı odakta yeni PIN seçeneğini getirir', async () => {
  const staff = { ...session.staff, locked: false, pinLength: 4 };
  const s = server();
  let qrOnly = true;
  s.routes['GET /pos/terminal'] = () => ({ terminal, settings: cfgOf(), staff: [{ ...staff, qrOnly }] });
  s.routes['POST /pos/terminal/qr'] = { svg: '<svg/>', token: 'örnek', expiresAt: session.expiresAt };
  renderPos(s.routes, { signedIn: false });
  await screen.findByText('Bu hesap için telefonunuzla QR kodu okutun.');
  // Metin, pencerenin odak dinleyicisini kuran etkiden önce görünebilir.
  await act(async () => {});
  qrOnly = false;
  fireEvent.focus(window);
  expect(await screen.findByRole('region', { name: /PIN/ })).toBeVisible();
});

it('açık pencereye girilen rakamlar arka plandaki PIN ile giriş yapmaz', async () => {
  const s = server({ staff: [{ ...session.staff, locked: false, pinLength: 4 }] });
  const api = renderPos(s.routes, { signedIn: false });
  await screen.findByRole('region', { name: /PIN/ });
  const dialog = document.createElement('div');
  dialog.setAttribute('role', 'dialog');
  document.body.append(dialog);
  try {
    await userEvent.keyboard('2580');
    expect(api.find('POST', '/pos/session')).toHaveLength(0);
  } finally { dialog.remove(); }
});

it.each(['güncel', 'devredildi', 'kapandı', 'ad değişti'])('arama ikinci sayfanın eski bilgisini geri getirmez (%s)', async durum => {
  const s = server();
  const first = renderPos(s.routes);
  await addTea();
  first.unmount();
  const rows = Array.from({ length: 100 }, (_, i) => ({ ...s.ticket!, id: 'al' + i, number: i + 1 }));
  const old = { ...s.ticket!, id: 'son', number: 101, version: 3, customerName: 'Deniz Eski' };
  const marker = { ...old, id: 'kontrol', number: 102, customerName: 'Deniz Kontrol' };
  const { OfflineRuntime } = await import('./offline/runtime');
  const watched = vi.spyOn(OfflineRuntime.prototype, 'onUi');
  try {
    s.routes['GET /pos/tickets'] = async (req: FakeRequest) => {
      if (!req.query.get('q')) return req.query.get('skip') ? rows.slice(99) : rows;
      const rt = watched.mock.contexts.at(-1);
      if (!(rt instanceof OfflineRuntime)) throw new Error('Kasa başlatılamadı');
      await rt.snapshots.saveTicket({ ...old, version: 5, customerName: durum === 'ad değişti' ? 'Ege' : 'Deniz Güncel',
        status: durum === 'kapandı' ? 'PAID' : 'OPEN',
        ownerMembershipId: durum === 'devredildi' ? 'm-ali' : session.staff.membershipId });
      return [old, marker];
    };
    renderPos(s.routes);
    fireEvent.click(await screen.findByLabelText(/^Bekleyenler \(100\+?\)$/));
    fireEvent.change(await screen.findByLabelText('Adisyon, masa, müşteri veya görevli'), { target: { value: 'Deniz' } });
    expect(await screen.findByText(/Deniz Kontrol/, {}, { timeout: 5000 })).toBeVisible();
    expect(screen.queryByText(/Deniz Eski/)).toBeNull();
    expect(screen.queryByText('Ege')).toBeNull();
    expect(!!screen.queryByText(/Deniz Güncel/)).toBe(durum === 'güncel');
  } finally {
    watched.mockRestore();
  }
}, 20000);

it.each(['devredildi', 'kapandı', 'ad değişti', 'ikinci sayfa', 'yanıtta yok'])('arama sürerken başka sekmede değişen hesabı eski adıyla göstermez (%s)', async durum => {
  const s = server();
  const first = renderPos(s.routes);
  await addTea();
  first.unmount();
  const rows = Array.from({ length: 100 }, (_, i) => ({ ...s.ticket!, id: 'ara' + i, number: i + 1 }));
  const old = { ...rows[0], customerName: 'Deniz Eski', ownerMembershipId: session.staff.membershipId };
  if (durum !== 'ikinci sayfa') rows[0] = old;
  else rows[0] = { ...rows[0], id: 'farklı' };
  const marker = { ...old, id: 'kontrol', number: 102, customerName: 'Deniz Kontrol' };
  const { OfflineRuntime } = await import('./offline/runtime');
  const { Snapshots } = await import('./offline/snapshots');
  const watched = vi.spyOn(OfflineRuntime.prototype, 'onUi');
  try {
    s.routes['GET /pos/tickets'] = async (req: FakeRequest) => {
      if (!req.query.get('q')) return req.query.get('skip') ? rows.slice(99) : rows;
      const rt = watched.mock.contexts.at(-1);
      if (!(rt instanceof OfflineRuntime)) throw new Error('Kasa başlatılamadı');
      const other = new Snapshots(rt.db);
      if (durum === 'kapandı' || durum === 'ad değişti') {
        await other.saveTicket({ ...old, version: old.version + 1, customerName: 'Ege', status: durum === 'kapandı' ? 'PAID' : 'OPEN' });
      } else await other.removeTicket(old.id);
      return durum === 'yanıtta yok' ? [marker] : [old, marker];
    };
    renderPos(s.routes);
    fireEvent.click(await screen.findByLabelText(/^Bekleyenler \(100\+?\)$/));
    const search = await screen.findByLabelText('Adisyon, masa, müşteri veya görevli');
    const rt = watched.mock.contexts.at(-1);
    if (!(rt instanceof OfflineRuntime)) throw new Error('Kasa başlatılamadı');
    if (durum === 'ikinci sayfa') await rt.snapshots.saveTicket(old);
    await waitFor(async () => expect(await rt.snapshots.ticket(old.id)).not.toBeNull());
    fireEvent.change(search, { target: { value: 'Deniz' } });
    expect(await screen.findByText(/Deniz Kontrol/, {}, { timeout: 5000 })).toBeVisible();
    expect(screen.queryByText(/Deniz Eski/)).toBeNull();
    expect(screen.queryByText('Ege')).toBeNull();
    fireEvent.change(search, { target: { value: '' } });
    expect(screen.queryByText(/Deniz Eski/)).toBeNull();
    expect(!!screen.queryByText('Ege')).toBe(durum === 'ad değişti');
  } finally { watched.mockRestore(); }
}, 20000);

it.each(['üç hesap kapandı', 'sayfa kaydı', 'devredildi', 'kapandı', 'ad değişti', 'yeni ad eşleşiyor'])('arama sayfası ilerlerken önceki sonuçtaki eski bilgiyi bırakmaz (%s)', async durum => {
  const s = server();
  const first = renderPos(s.routes);
  await addTea();
  first.unmount();
  const list = Array.from({ length: 100 }, (_, i) => ({ ...s.ticket!, id: 'ana' + i, number: i + 1 }));
  const results = list.map((t, i) => ({
    ...t, id: 'sonuc' + i, number: i + 101, customerName: 'Deniz ' + i, ownerMembershipId: session.staff.membershipId,
  }));
  const old = results[0];
  const { OfflineRuntime } = await import('./offline/runtime');
  const { Snapshots } = await import('./offline/snapshots');
  const watched = vi.spyOn(OfflineRuntime.prototype, 'onUi');
  try {
    s.routes['GET /pos/tickets'] = async (req: FakeRequest) => {
      if (!req.query.get('q')) return req.query.get('skip') ? list.slice(99) : list;
      const rt = watched.mock.contexts.at(-1);
      if (!(rt instanceof OfflineRuntime)) throw new Error('Kasa başlatılamadı');
      const other = new Snapshots(rt.db);
      if (req.query.get('skip') === '0') {
        await other.saveTicket(old);
        return results;
      }
      if (durum === 'sayfa kaydı' || durum === 'üç hesap kapandı') {
        // İlk sayfadaki hesaplar ikinci sorgudan hemen önce kapandı. 101. hesap atlanmamalı.
        const gone = durum === 'sayfa kaydı' ? 1 : 3;
        for (const t of results.slice(0, gone)) await other.saveTicket({ ...t, version: t.version + 1, status: 'PAID' });
        const shifted = [...results.slice(gone), { ...old, id: 'son', number: 201, customerName: 'Deniz Son' }];
        return shifted.slice(Number(req.query.get('skip')));
      }
      if (durum === 'devredildi') await other.removeTicket(old.id);
      else await other.saveTicket({ ...old, version: old.version + 1, customerName: durum === 'yeni ad eşleşiyor' ? 'Deniz Güncel' : 'Ege', status: durum === 'kapandı' ? 'PAID' : 'OPEN' });
      return [{ ...old, id: 'son', number: 201, customerName: 'Deniz Son' }];
    };
    renderPos(s.routes);
    fireEvent.click(await screen.findByLabelText(/^Bekleyenler \(100\+?\)$/));
    fireEvent.change(await screen.findByLabelText('Adisyon, masa, müşteri veya görevli'), { target: { value: 'Deniz' } });
    expect(await screen.findByText('Deniz 0', {}, { timeout: 5000 })).toBeVisible();
    fireEvent.click(screen.getByText('Daha fazla göster'));
    expect(await screen.findByText('Deniz Son', {}, { timeout: 5000 })).toBeVisible();
    expect(screen.queryByText('Deniz 0')).toBeNull();
    expect(screen.queryByText('Ege')).toBeNull();
    expect(!!screen.queryByText('Deniz Güncel')).toBe(durum === 'yeni ad eşleşiyor');
    expect(screen.getByText('Deniz 99')).toBeVisible();
  } finally { watched.mockRestore(); }
}, 30000);

it.each([
  ['etkin ilk sayfada', 121, '120'],
  ['eksik yanıt', 97, '99+'],
  ['etkin görünmüyor', 121, '100+'],
  ['tam yüz', 100, '99'],
] as const)('bekleyen sayısı etkin hesabı ikinci kez saymaz (%s)', async (durum, count, expected) => {
  const s = server();
  const query = vi.fn((req: FakeRequest) => ({ count: req.query.get('view') === 'OPEN' ? count : 0 }));
  s.routes['GET /pos/tickets/count'] = query;
  s.routes['GET /pos/tickets'] = (req: FakeRequest) => {
    if (!s.ticket || req.query.has('skip')) return [];
    const rows = Array.from({length: 100}, (_,i) => ({ ...s.ticket!, id: 'other'+i, number: i+100 }));
    if (durum !== 'etkin görünmüyor') rows[0] = s.ticket;
    return rows;
  };
  renderPos(s.routes);
  await addTea();
  fireEvent.keyDown(window, { code:'KeyB', altKey:true });
  expect(await screen.findByText('Daha fazla göster')).toBeVisible();
  expect(await screen.findByLabelText('Bekleyenler (' + expected + ')', {}, { timeout: 2500 })).toBeInTheDocument();
  if (durum !== 'etkin görünmüyor') expect(query).toHaveBeenCalled();
}, 20000);

it.each(['sayı geldi', 'eski sunucu', 'geç yanıt'])('bekleyen sayısı tam listenin üzerine yazılmaz (%s)', async durum => {
  const s = server();
  // Hesabı başka cihazda oluştur. Bu terminalin geri yükleyeceği etkin hesap yok.
  await fakeApi(s.routes).fetchImpl('/api/pos/tickets', { method: 'POST', body: '{}' });
  const rows = Array.from({ length: 100 }, (_, i) => ({ ...s.ticket!, id: 'sayi' + i, number: i + 1 }));
  let finish!: (answer: { count: number }) => void;
  const pending = new Promise<{ count: number }>(resolve => { finish = resolve; });
  const count = vi.fn(() => durum === 'eski sunucu' ? reply(404, {}) : durum === 'geç yanıt' ? pending : { count: 127 });
  s.routes['GET /pos/tickets/count'] = count;
  const all = [...rows, { ...rows[0], id: 'son', number: 101, customerName: 'Son Hesap' }];
  s.routes['GET /pos/tickets'] = (req: FakeRequest) => {
    const skip = Number(req.query.get('skip'));
    return all.slice(skip, skip + 100);
  };
  renderPos(s.routes);
  await screen.findByLabelText(/^Bekleyenler \((100|101|127)\+?\)$/);
  fireEvent.keyDown(window, { code: 'KeyB', altKey: true });
  const label = durum === 'sayı geldi' ? 'Bekleyenler (127)' : 'Bekleyenler (100+)';
  expect(await screen.findByLabelText(label)).toBeInTheDocument();
  fireEvent.click(await screen.findByText('Daha fazla göster'));
  expect(await screen.findByText('Son Hesap')).toBeVisible();
  expect(await screen.findByLabelText('Bekleyenler (101)')).toBeInTheDocument();
  await act(async () => { finish({ count: 500 }); });
  expect(screen.getByLabelText('Bekleyenler (101)')).toBeInTheDocument();
  expect(count).toHaveBeenCalled();
}, 20000);

it('başka adisyonun devri açılışta bekleyen hızlı satışı silmez', async () => {
  const s = server();
  const first = renderPos(s.routes);
  await addTea();
  first.unmount();
  const open = s.ticket!;
  let release!: (ticket: Ticket) => void;
  const detail = new Promise<Ticket>(resolve => { release = resolve; });
  s.routes['GET /pos/tickets/t1'] = () => detail;
  s.routes['GET /pos/ops/op-other'] = {
    clientOpId: 'op-other', type: 'PAY', applied: true, ticketId: 'other', ticket: null, hidden: true,
    payment: { id: 'pay-other', status: 'SUCCESS', amount: 1500, paymentMethodId: 'card', tip: 0 },
  };
  const { OfflineRuntime } = await import('./offline/runtime');
  const watched = vi.spyOn(OfflineRuntime.prototype, 'onUi');
  try {
    const api = renderPos(s.routes);
    await waitFor(() => expect(api.find('GET', '/pos/tickets/t1')).toHaveLength(1));
    const rt = watched.mock.contexts.at(-1);
    if (!(rt instanceof OfflineRuntime)) throw new Error('Kasa başlatılamadı');
    await act(async () => {
      expect(await rt.inspectPaymentReview({
        terminalId: terminal.id, membershipId: session.staff.membershipId, opId: 'op-other', ticketId: 'other',
        ticket: '#99', amount: 1500, methodId: 'card', card: true, at: new Date().toISOString(),
      }, session.staff.membershipId)).toBe('recorded');
      release(open);
    });
    expect(await screen.findByRole('heading', { name: 'Adisyon #12' })).toBeVisible();
    expect(screen.getByLabelText('Toplam')).toHaveTextContent('₺15,00');
    expect(sessionStorage.getItem(`ik.pos.active.${terminal.id}`)).toBe(open.id);
  } finally { watched.mockRestore(); }
});

it.each(['liste', 'kesinti'])('başka sekmede devredilen hesap geri gelmez (%s)', async phase => {
  const s = server();
  const first = renderPos(s.routes);
  await addTea();
  first.unmount();
  sessionStorage.removeItem(`ik.pos.active.${terminal.id}`);
  const open = { ...s.ticket!, ownerMembershipId: session.staff.membershipId };
  const other = { ...open, id: 'other', number: 13 };
  let delayed = false;
  let finish!: (rows: Ticket[]) => void;
  const pending = new Promise<Ticket[]>(resolve => { finish = resolve; });
  s.routes['GET /pos/tickets'] = () => delayed ? pending : [open, other];
  const { OfflineRuntime } = await import('./offline/runtime');
  const { Snapshots } = await import('./offline/snapshots');
  const watched = vi.spyOn(OfflineRuntime.prototype, 'onUi');
  try {
    const api = renderPos(s.routes);
    const button = await screen.findByRole('button', { name: 'Bekleyenler (2)' });
    const rt = watched.mock.contexts.at(-1);
    if (!(rt instanceof OfflineRuntime)) throw new Error('Kasa başlatılamadı');
    await waitFor(async () => expect(await rt.snapshots.ticket(open.id)).not.toBeNull());
    const count = api.find('GET', '/pos/tickets').length;
    delayed = true;
    await userEvent.click(button);
    await waitFor(() => expect(api.find('GET', '/pos/tickets').length).toBeGreaterThan(count));
    if (phase === 'kesinti') {
      await act(async () => { finish([open, other]); });
      const resume = await screen.findByRole('button', { name: 'Adisyon #12 devam et' });
      await new Snapshots(rt.db).removeTicket(open.id);
      s.routes['GET /pos/tickets'] = s.routes['GET /pos/tickets/t1'] = () => { throw new TypeError('Çevrimdışı'); };
      await userEvent.click(resume);
      await waitFor(() => expect(api.find('GET', '/pos/tickets/t1').length).toBeGreaterThan(0));
      await screen.findByText(/Hesap tutarı doğrulanamadı/);
      expect(screen.getByRole('heading', { name: 'Yeni satış' })).toBeVisible();
      expect(screen.getByRole('button', { name: 'Nakit ile öde' })).toBeDisabled();
      expect(await rt.snapshots.ticket(open.id)).toBeNull();
      return;
    }
    await new Snapshots(rt.db).removeTicket(open.id);
    await act(async () => { finish([open, other]); });
    expect(await screen.findByRole('button', { name: 'Adisyon #13 devam et' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Adisyon #12 devam et' })).toBeNull();
    expect(await rt.snapshots.ticket(open.id)).toBeNull();
  } finally { watched.mockRestore(); }
});

it.each([true, false])('açılışta bağlantı koparsa yalnız hâlâ kayıtlı satış geri gelir (devredildi: %s)', async removed => {
  const s = server();
  const first = renderPos(s.routes);
  await addTea();
  first.unmount();
  const open = { ...s.ticket!, ownerMembershipId: session.staff.membershipId };
  const { IDBFactory } = await import('fake-indexeddb');
  const { createPosDb } = await import('./offline/idb');
  const { Snapshots } = await import('./offline/snapshots');
  const factory = new IDBFactory();
  const db = createPosDb(factory);
  const other = new Snapshots(db);
  await other.saveTicket(open);
  const key = `ik.pos.active.${terminal.id}`;
  expect(sessionStorage.getItem(key)).toBe(open.id);
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  s.routes['GET /pos/tickets/t1'] = async () => { await pending; throw new TypeError('Çevrimdışı'); };
  s.routes['GET /pos/tickets'] = async () => { await pending; throw new TypeError('Çevrimdışı'); };
  vi.stubGlobal('indexedDB', factory);
  try {
    const api = renderPos(s.routes);
    await waitFor(() => expect(api.find('GET', '/pos/tickets/t1').length).toBeGreaterThan(0));
    if (removed) await act(async () => { await other.removeTicket(open.id); });
    await act(async () => { release(); });
    if (removed) {
      await waitFor(() => expect(sessionStorage.getItem(key)).toBeNull(), { timeout: 2500 });
      expect(screen.getByRole('heading', { name: 'Yeni satış' })).toBeVisible();
      expect(screen.getByRole('button', { name: 'Nakit ile öde' })).toBeDisabled();
      expect(await other.ticket(open.id)).toBeNull();
    } else {
      expect(await screen.findByRole('heading', { name: 'Adisyon #12' })).toBeVisible();
      expect(screen.getByLabelText('Toplam')).toHaveTextContent('₺15,00');
    }
  } finally { release(); vi.unstubAllGlobals(); db.close(); }
});

describe('adisyon geçmişi kapsamı', () => {
  it('izin henüz gelmeden geçmiş istemez, kapsam daralınca eski pencereyi kapatır', async () => {
    window.history.replaceState(null, '', '/satis?ekran=onceki&bas=2026-12-01&bit=2026-12-05');
    const s = server();
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    let past = true;
    s.routes['GET /pos/terminal/ops'] = async () => {
      await pending;
      return opsOf({ viewClosedTickets: true, viewPastTickets: past });
    };
    s.routes['GET /pos/receipts'] = { page: 1, pages: 1, total: 0, summary: { paidCount: 0, total: 0, paidTotal: 0 }, rows: [] };
    let events!: ReadableStreamDefaultController<Uint8Array>;
    const api = renderPos(s.routes, {
      stream: () => new Response(new ReadableStream<Uint8Array>({ start: c => { events = c; } }), { headers: { 'Content-Type': 'text/event-stream' } }),
    });
    await waitFor(() => expect(api.find('GET', '/pos/terminal/ops')).toHaveLength(1));
    expect(api.find('GET', '/pos/receipts')).toHaveLength(0);
    expect(screen.queryByRole('button', { name: 'Son satışlar' })).toBeNull();
    await act(async () => { release(); });
    await screen.findByRole('dialog', { name: 'Önceki adisyonlar' });
    await waitFor(() => expect(api.find('GET', '/pos/receipts')[0]?.query.get('from')).toBe('2026-12-01'));
    past = false;
    act(() => events.enqueue(new TextEncoder().encode('event: settings\ndata: {"type":"settings"}\n\n')));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Önceki adisyonlar' })).toBeNull());
    expect(window.location.search).not.toMatch(/onceki|bas=|bit=/);
    expect(api.find('GET', '/pos/receipts')).toHaveLength(1);
  });

  it.each([false, undefined])('kapalı adisyon izni %s iken adresle bile liste ve ayrıntı okumaz', async viewClosedTickets => {
    window.history.replaceState(null, '', '/satis?ekran=onceki&adisyon=r100&bas=2026-12-01');
    const s = server();
    s.routes['GET /pos/terminal/ops'] = opsOf({ viewClosedTickets, viewPastTickets: true });
    const api = renderPos(s.routes);
    await screen.findByRole('button', { name: /^Çay, ₺15,00/ });
    expect(api.find('GET', '/pos/receipts')).toHaveLength(0);
    expect(api.find('GET', '/pos/receipts/r100')).toHaveLength(0);
    expect(window.location.search).not.toMatch(/onceki|r100|bas=/);
    expect(screen.queryByText('Son satışlar')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Diğer işlemler' }));
    expect(screen.queryByText('Önceki adisyonlar')).toBeNull();
  });

  it('yalnız bu kasanın geçmişinde adresle tarih seçilmez, diğer süzgeçler korunur', async () => {
    window.history.replaceState(null, '', '/satis?ekran=onceki&bas=2026-12-01&bit=2026-12-05&yontem=' + PM_MEAL);
    const s = server();
    s.routes['GET /pos/terminal/ops'] = opsOf({ viewClosedTickets: true, viewPastTickets: false });
    s.routes['GET /pos/receipts'] = { page: 1, pages: 1, total: 0, summary: { paidCount: 0, total: 0, paidTotal: 0 }, rows: [] };
    const api = renderPos(s.routes);
    const dlg = await screen.findByRole('dialog', { name: 'Önceki adisyonlar' });
    await waitFor(() => expect(api.find('GET', '/pos/receipts')).toHaveLength(1));
    const q = api.find('GET', '/pos/receipts')[0].query;
    expect([q.has('from'), q.has('to'), q.get('method')]).toEqual([false, false, PM_MEAL]);
    expect(dlg.querySelector('input[type=date]')).toBeNull();
    expect(window.location.search).not.toMatch(/bas=|bit=/);
  });
});

describe('Menü dışı satış', () => {
  it('ilk satırda reddedilen KDV düzeltilirken bilgi kaybolmaz, ikinci gönderim tek kez yapılır', async () => {
    const s = server({ cfg: cfgOf({ customItems: true }) });
    const path = 'POST /pos/tickets/t1/commands';
    const accepted = s.routes[path];
    s.routes[path] = () => {
      s.routes[path] = accepted;
      return reply(400, { statusCode: 400, code: 'POS_TAX_RATE_INVALID', message: 'Geçersiz KDV oranı' });
    };
    renderPos(s.routes);
    await screen.findByRole('button', { name: /^Çay,/ });
    await userEvent.click(screen.getByRole('button', { name: 'Diğer işlemler' }));
    await userEvent.click(await screen.findByText('Menü dışı ürün'));
    const dialog = await screen.findByRole('dialog', { name: 'Menü dışı ürün' });
    const box = within(dialog);
    const fields = { 'Ürün adı': 'Özel pasta', 'KDV dahil fiyat': '50,25', 'Adet': '2', 'Not': 'Mumlu' };
    for (const [label, value] of Object.entries(fields)) fireEvent.change(box.getByLabelText(label), { target: { value } });
    fireEvent.click(box.getByRole('button', { name: '%10' }));
    fireEvent.click(box.getByRole('button', { name: /^Ekle/ }));
    expect(await box.findByText('Geçersiz KDV oranı')).toBeVisible();
    for (const [label, value] of Object.entries(fields)) expect(box.getByLabelText(label)).toHaveValue(value);
    fireEvent.click(box.getByRole('button', { name: '%20' }));
    fireEvent.click(box.getByRole('button', { name: /^Ekle/ }));
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    expect(s.commands).toHaveLength(1);
    expect(s.commands[0].body.customItem.taxRateBp).toBe(2000);
  });

  it('menü dışı ürün varsayılan olarak kapalı', async () => {
    renderPos(server().routes);
    await screen.findByRole('button', { name: /^Çay,/ });
    await userEvent.click(screen.getByRole('button', { name: 'Diğer işlemler' }));
    expect(within(await screen.findByRole('menu')).queryByText('Menü dışı ürün')).toBeNull();
  });

  it('menü dışı ürün KDV ve satır sınırıyla bir kez gönderilir', async () => {
    const s = server({ cfg: cfgOf({ customItems: true }) });
    renderPos(s.routes);
    await screen.findByRole('button', { name: /^Çay,/ });
    await userEvent.click(screen.getByRole('button', { name: 'Diğer işlemler' }));
    await userEvent.click(await screen.findByText('Menü dışı ürün'));
    const box = within(await screen.findByRole('dialog', { name: 'Menü dışı ürün' }));
    const change = (field: string, value: string) => fireEvent.change(box.getByLabelText(field), { target: { value } });
    const add = box.getByRole('button', { name: /^Ekle/ });
    change('Ürün adı', ' Özel Pasta ');
    change('KDV dahil fiyat', '50,25');
    change('Adet', '2');
    expect(add).toBeDisabled();
    fireEvent.click(box.getByRole('button', { name: '%10' }));
    expect(add).toHaveTextContent('100,50');
    change('KDV dahil fiyat', '500000,01');
    expect(add).toBeDisabled();
    change('KDV dahil fiyat', '50,25');
    change('Not', 'Mumlu');
    await act(async () => { fireEvent.click(add); fireEvent.click(add); });
    await waitFor(() => expect(s.commands).toHaveLength(1));
    expect(s.commands[0].body).toMatchObject({ type: 'ADD_ITEM', customItem: { name: 'Özel Pasta', price: 5025, taxRateBp: 1000 }, quantity: 2, note: 'Mumlu' });
    expect(s.commands[0].body).not.toHaveProperty('menuItemId');
  });
});

it.each([
  ['karma', ['EUR', 'USD'], 2],
  ['bilinmeyen', ['EUR', undefined], 2],
  ['sayfalı', ['EUR', 'EUR'], 3],
] as const)('geçmiş fişlerde birimi doğrulanamayan toplam gösterilmez (%s)', async (_, codes, total) => {
  const s = server();
  s.routes['GET /pos/terminal/ops'] = opsOf({ viewClosedTickets: true, viewPastTickets: true });
  s.routes['GET /pos/receipts'] = { total, pages: total === 2 ? 1 : 2, page: 1, summary: { paidCount: total, total: total * 3000 },
    rows: codes.map((currency, i) => ({ ...row(i + 1), currency })) };
  renderPos(s.routes);
  await userEvent.click(await screen.findByRole('button', { name: 'Diğer işlemler' }));
  await userEvent.click(await screen.findByText('Önceki adisyonlar'));
  const table = await screen.findByRole('table', { name: 'Önceki adisyonlar' });
  expect(table).toHaveTextContent('€30,00');
  expect(table).not.toHaveTextContent('₺');
  if (codes[1] === 'USD') expect(table).toHaveTextContent('$30,00');
  expect(screen.getByText(/ödenen \d adisyon/)).not.toHaveTextContent(/60,00|90,00/);
});

it('sayfalı geçmişte bütün sonuçların ortak para birimi doğrulanmışsa net toplamı gösterir', async () => {
  const s = server();
  s.routes['GET /pos/terminal/ops'] = opsOf({ viewClosedTickets: true, viewPastTickets: true });
  s.routes['GET /pos/receipts'] = { total: 2, pages: 2, page: 1,
    summary: { paidCount: 2, total: 6000, refundedTotal: 500, netTotal: 5500, currency: 'EUR' },
    rows: [row(1, { currency: 'EUR' })] };
  renderPos(s.routes);
  await userEvent.click(await screen.findByRole('button', { name: 'Diğer işlemler' }));
  await userEvent.click(await screen.findByText('Önceki adisyonlar'));
  expect(await screen.findByText(/ödenen 2 adisyon/)).toHaveTextContent('€60,00 · net €55,00');
});

describe('müşterinin her zamankileri', () => {
  it('müşterisi olan adisyonda düğme çıkar, dokununca eklenir ve yerinde kalır', async () => {
    const s = server();
    const KAHVE = '99999999-9999-4999-8999-999999999991';
    const pkg = pkgOf(METHODS);
    s.routes['GET /pos/menu/terminal'] = { ...pkg, items: [...pkg.items, { ...pkg.items[0], id: KAHVE, name: 'Kahve', price: 3000 }] };
    const opened = s.routes['POST /pos/tickets'] as () => object;
    s.routes['POST /pos/tickets'] = () => { opened(); s.ticket!.customerLabel = 'Örnek Üye'; return { ticket: s.ticket, duplicate: false }; };
    const row = (menuItemId: string, quantity: number) => ({ menuItemId, name: 'x', kind: 'ITEM', unitPrice: 1, configKey: null, quantity, times: 3, children: [] });
    s.routes['GET /pos/tickets/t1/usual'] = { visits: 4, items: [row(ITEM_CAY, 1), row(KAHVE, 2)] };
    const api = renderPos(s.routes);
    await userEvent.click(await screen.findByRole('button', { name: /^Çay, ₺15,00/ }));
    const button = await screen.findByRole('button', { name: 'Her zamanki: 2 Kahve' });
    // Sepette olan da yerindedir: düğmeler kaymaz.
    expect(screen.getByRole('button', { name: 'Her zamanki: 1 Çay' })).toBeVisible();
    await userEvent.click(button);
    await waitFor(() => expect(s.commands.at(-1)?.body).toMatchObject({ type: 'ADD_ITEM', menuItemId: KAHVE, quantity: 2 }));
    expect(await screen.findByRole('button', { name: 'Her zamanki: 2 Kahve' })).toBeVisible();
    expect(api.find('GET', '/pos/tickets/t1/usual')).toHaveLength(1);
  });
});

describe('müşterinin sadakat hakkı', () => {
  it('ödemeden önce söylenir, dokununca sadakat penceresi açılır', async () => {
    const s = server();
    s.routes['GET /pos/menu/terminal'] = pkgOf([...METHODS, { id: 'pm-puan', kind: 'LOYALTY', name: 'Puan' }]);
    const opened = s.routes['POST /pos/tickets'] as () => object;
    s.routes['POST /pos/tickets'] = () => { opened(); s.ticket!.customerLabel = 'Örnek Üye'; return { ticket: s.ticket, duplicate: false }; };
    s.routes['GET /pos/tickets/t1/loyalty'] = { ticketId: 't1', canPay: true, suggestedAmount: 1200, remaining: 1500, program: { type: 'POINTS' }, member: { name: 'Örnek Üye', balance: 1200 } };
    const api = renderPos(s.routes);
    await userEvent.click(await screen.findByRole('button', { name: /^Çay, ₺15,00/ }));
    await userEvent.click(await screen.findByRole('button', { name: 'Sadakat: ₺12,00 kullanabilir' }, { timeout: 4000 }));
    expect(await screen.findByRole('dialog', { name: 'Sadakat puanıyla öde' })).toBeVisible();
    expect(api.find('POST', '/pos/tickets/t1/payments')).toHaveLength(0);
  });

  it('hakkı yokken ve Puan ödeme yöntemi kurulmamışken de bu alışverişin ne kazandıracağı yazar; ürün eklenince yenilenir', async () => {
    const s = server();
    s.routes['GET /pos/menu/terminal'] = pkgOf(METHODS);
    const opened = s.routes['POST /pos/tickets'] as () => object;
    s.routes['POST /pos/tickets'] = () => { opened(); s.ticket!.customerLabel = 'Örnek Üye'; return { ticket: s.ticket, duplicate: false }; };
    let earn: object = { type: 'STAMP', points: 0, missing: 1000 };
    s.routes['GET /pos/tickets/t1/loyalty'] = () => ({ ticketId: 't1', canPay: false, suggestedAmount: 0, remaining: 1500, member: { balance: 8 }, earn });
    renderPos(s.routes);
    const tea = await screen.findByRole('button', { name: /^Çay, ₺15,00/ });
    await userEvent.click(tea);
    expect(await screen.findByText('Damga için ₺10,00 eksik', {}, { timeout: 4000 })).toBeVisible();
    earn = { type: 'STAMP', points: 1, left: 1 };
    await userEvent.click(tea);
    expect(await screen.findByText('Hediyeye 1 damga kalacak', {}, { timeout: 4000 })).toBeVisible();
    expect(screen.queryByRole('button', { name: /^Sadakat:/ })).toBeNull();
  });
});
