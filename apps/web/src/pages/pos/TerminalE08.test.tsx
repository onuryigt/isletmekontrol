import { IDBFactory } from 'fake-indexeddb';
import { Outbox } from './offline/outbox';
import { createPosDb } from './offline/idb';
import { openBasketTools, openLineTools } from './ticketPanelTestTools';
import { CacheProvider } from '@emotion/react';
import { ThemeProvider } from '@mui/material/styles';
import { act, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Ticket } from '../../lib/pos';
import { DEFAULT_SETTINGS, POS_LANGUAGES } from '../../lib/posFloor';
import { POS_SESSION_KEY, POS_TERMINAL_KEY } from '../../lib/posTerminal';
import { freshEmotionCache } from '../../test/emotion';
import { fakeApi, type Route, type FakeRequest } from '../../test/fakeApi';
import { makeTheme } from '../../theme';
import { SettingsEditor } from '../panel/pos/SettingsEditor';
import { PosScreen } from './PosScreenPage';
import { OfflineProvider } from './offline/OfflineContext';
import { OfflineRuntime } from './offline/runtime';
import { shellNav } from './PosShell';
import { KgDialog, MultiplierDialog, scaleQuantity } from './QuantityDialogs';
import { languageNames, localize } from './terminalLanguage';
import { translate } from './terminalWords';
import { useLease } from './useLease';
import type { PosApi } from './posApi';

const now = '2026-03-05T09:00:00.000Z';
const terminal = { id: 'd', name: 'Kasa', branchName: 'Deneme Şube', businessName: 'Deneme', timezone: 'Europe/Istanbul', currency: 'TRY' };
const staff = { membershipId: 's', name: 'Görevli Bir', initials: 'GB', pinLength: 4 };
const session = { staff, sessionToken: 'pss_deneme', expiresAt: '2026-03-05T12:00:00Z' };
const cfg = { role: 'CASHIER', version: '1', settings: { ...DEFAULT_SETTINGS, askGuestCount: false, selfServiceTable: 'Salon / A' }, can: {} };
const table = { id: 'm', name: 'A', shape: 'RECT', seats: 2, x: 0, y: 0, w: 1, h: 1, tickets: [], state: 'EMPTY' };
const area = { id: 'a', name: 'Salon', gridCols: 4, gridRows: 3, fixtures: [], showPlan: false, colorRules: [], tables: [table] };
const line = { id: 'l', kind: 'ITEM', menuItemId: 'a', name: 'Ürün bir', unitPrice: 1500, total: 3000, quantity: 2,
  taxRateBp: 1000, sent: false, createdAt: now, addedByMembershipId: 's', children: [] };
const old = { ...line, id: 'old', name: 'Ürün iki', sent: true };
const ticket = { id: 'tk', number: 8, version: 2, orderType: 'DINE_IN', tableId: 'm', tableName: 'A', status: 'OPEN', openedAt: now,
  openedByName: staff.name, total: 6000, lines: [old, line], payments: [], itemCount: 4, taxTotal: 0, paidTotal: 0, changeGiven: 0,
  lock: { membershipId: 's', terminalId: 'd', since: now, expiresAt: '2026-03-05T09:01:00Z' } };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(now));
});
afterEach(() => {
  vi.useRealTimers();
  sessionStorage.clear();
  localStorage.clear();
});

function mount(extra: Record<string, Route> = {}, locked = false, factory?: IDBFactory) {
  localStorage.setItem(POS_TERMINAL_KEY, 'ipt_deneme');
  if (!locked) sessionStorage.setItem(POS_SESSION_KEY, JSON.stringify(session));
  const api = fakeApi({
    'GET /pos/terminal': { terminal, staff: [staff], settings: cfg },
    'POST /pos/session': session,
    'DELETE /pos/session': { ok: true },
    'GET /pos/terminal/settings': cfg,
    'GET /pos/terminal/approvals': { rows: [] },
    'GET /pos/terminal/ops': { can: { void: true }, reasons: { VOID: [] }, discounts: [], rules: [], limit: null, policy: {} },
    'POST /pos/terminal/attendance-qr': { shift: '<svg>1</svg>', pause: '<svg>2</svg>', refreshMs: 20000 },
    'GET /pos/terminal/work': { timezone: terminal.timezone, tasks: [], start: false, present: 1, onBreak: 1,
      completed: [{ id: 'done', title: 'Sayım', dueAt: '2026-03-05T08:00:00Z', at: now, by: 'Görevli İki' }],
      attendance: [{ name: 'Görevli İki', start: now, end: null, minutes: 60, pause: 5, resting: true }] },
    'GET /pos/menu/terminal': { version: 'v', terminal, items: [], categories: [], paymentMethods: [{ id: 'p', kind: 'CASH', name: 'Nakit' }] },
    'GET /pos/tickets': [],
    'GET /pos/floor': { serverNow: now, quickTickets: [], areas: [area] },
    'POST /pos/tickets': { ticket },
    'POST /pos/tickets/tk/lock': { ticket },
    'POST /pos/tickets/tk/unlock': { ticket, released: true },
    'POST /pos/tickets/tk/commands': (r: FakeRequest) => ({ ticket: { ...ticket, version: r.body.version + 1, lines: [old] } }),
    ...extra,
  });
  render(<CacheProvider value={freshEmotionCache()}><ThemeProvider theme={makeTheme('light')}>
    <PosScreen idbFactory={factory} fetchImpl={(url, init) => String(url).endsWith('/pos/stream') ? Promise.resolve(new Response('{}', { status: 404 })) : api.fetchImpl(url, init)} />
  </ThemeProvider></CacheProvider>);
  return api;
}

async function open() {
  await userEvent.click(await screen.findByRole('button', { name: 'Self Servis' }));
  return screen.findByRole('tab', { name: /Sepet · 1/ });
}

describe('E08 · terminal', () => {
  it('A·S-01/10,13–16, A·S-03/04–06 ve E·S-05/02–04 · kilitliyken yalnız mesai kodları, görev PIN sonrasında', async () => {
    const api = mount({}, true);
    const nav = within(await screen.findByRole('navigation', { name: 'Terminal' }));
    for (const name of ['Masalar', 'Görevler', 'QR mesai', 'Paket servis']) expect(nav.getByRole('button', { name })).toBeEnabled();
    await userEvent.click(nav.getByText('QR mesai'));
    const shift = await screen.findByAltText('Giriş / çıkış QR');
    const src = shift.getAttribute('src');
    await userEvent.click(screen.getByRole('button', { name: 'Mola' }));
    expect(screen.getByAltText('Mola QR').getAttribute('src')).not.toBe(src);
    await userEvent.click(screen.getByLabelText('Diğer işlemler'));
    const menu = within(await screen.findByRole('menu'));
    for (const name of ['Kasa ve vardiya', 'Giderler', 'Mutfak ekranı']) expect(menu.getByText(name)).toBeVisible();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    await userEvent.click(nav.getByText('Görevler'));
    expect(api.find('GET', '/pos/terminal/work')).toHaveLength(0);
    expect(screen.queryByText(/Görevli İki/)).toBeNull();
    await userEvent.keyboard('2846');
    expect(await screen.findByText(/Sayım · Görevli İki · 11:00 → 12:00/)).toBeVisible();
  });

  it('A·S-02/06,10–13, E·S-04/09–12, E·S-05/05–11 · şube saatinde görev, mola ve eksik çıkış', async () => {
    mount();
    const nav = within(await screen.findByRole('navigation', { name: 'Terminal' }));
    for (const name of [/Masalar/, /Görevler/, /Mesai/, /Paket servis/]) expect(nav.getByRole('button', { name })).toBeVisible();
    await userEvent.click(nav.getByRole('button', { name: /Mesai/ }));
    expect(await screen.findByText(/Görevli İki · Mesai 60 dk/)).toBeVisible();
    expect(screen.getByText('Giriş 12:00')).toBeVisible();
    expect(screen.getByText('Çıkış —')).toBeVisible();
    expect(screen.getByText('Molada 5 dk')).toBeVisible();
    expect(screen.getByTitle('Mola')).toBeInTheDocument();
  });

  it('C·P3-08/03,08 ve A·S-06/07–10 · masaya doğrudan geçer, yalnız taslağı çıkarır', async () => {
    const api = mount();
    const capacity = await screen.findByText('2 kişilik');
    expect(capacity).toBeVisible();
    expect(capacity.closest('button')).toHaveTextContent('Boş');
    const basket = await open();
    await waitFor(() => {
      const reload = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(reload);
      expect(reload.defaultPrevented).toBe(true);
    });
    expect(api.find('POST', '/pos/tickets')[0].body.tableId).toBe('m');
    await userEvent.click(basket);
    const list = () => within(screen.getByRole('list', { name: 'Kalemler' }));
    expect(list().getByText('Ürün bir')).toBeVisible();
    expect(list().queryByText('Ürün iki')).toBeNull();
    await userEvent.click(screen.getByRole('tab', { name: /Geçmiş · 1/ }));
    expect(list().getByText('Ürün iki')).toBeVisible();
    expect(list().queryByText('Ürün bir')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Masalar sekmesi' }));
    await userEvent.click(await screen.findByText('Vazgeç'));
    expect(api.find('POST', '/pos/tickets/tk/unlock')).toHaveLength(0);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await userEvent.keyboard('{Escape}');
    await userEvent.click(await screen.findByText('Sil ve çık'));
    await screen.findByRole('button', { name: 'Self Servis' });
    expect(api.find('POST', '/pos/tickets/tk/commands').map(c => c.body.lineId)).toEqual(['l']);
  });

  it('C·P3-08/03 · aynı adlı masaları bölümle ayırır, seçimden önce adisyon açmaz', async () => {
    const api = mount({
      'GET /pos/terminal/settings': { ...cfg, settings: { ...cfg.settings, selfServiceTable: 'A' } },
      'GET /pos/floor': { serverNow: now, quickTickets: [], areas: [area, { ...area, id: 'b', name: 'Üst', tables: [{ ...table, id: 'b1' }] }] },
    });
    const target = await screen.findByRole('button', { name: 'Self Servis · Üst' });
    expect(api.find('POST', '/pos/tickets')).toHaveLength(0);
    await userEvent.click(target);
    await waitFor(() => expect(api.find('POST', '/pos/tickets')[0].body.tableId).toBe('b1'));
  });

  it('A·S-06/08 · gönderme reddedilince taslak ekranda kalır', async () => {
    mount({ 'POST /pos/tickets/tk/unlock': { ticket, released: false } });
    await open();
    await userEvent.click(screen.getByRole('button', { name: 'Adisyona ekle' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull(), { timeout: 2000 });
    expect(screen.getByRole('tab', { name: /Sepet · 1/ })).toBeVisible();
  });

  it('A·S-06/08 · Adisyona ekle bir kere gönderir', async () => {
    const api = mount();
    await open();
    await userEvent.click(screen.getByRole('button', { name: 'Adisyona ekle' }));
    await screen.findByRole('button', { name: 'Self Servis' });
    expect(api.find('POST', '/pos/tickets/tk/unlock')).toHaveLength(1);
  });

  it('C·P3-11/05 · kullanıcı değişimi taslağı sorar, doğru oturumu kapatır', async () => {
    const api = mount();
    await open();
    await userEvent.click(screen.getByRole('button', { name: 'Kullanıcı değiştir' }));
    await userEvent.click(await screen.findByText('Onayla ve çık'));
    await screen.findByRole('group', { name: 'PIN tuş takımı' });
    expect(api.find('POST', '/pos/tickets/tk/unlock')).toHaveLength(1);
    expect(api.find('DELETE', '/pos/session')).toHaveLength(1);
    expect(sessionStorage.getItem(POS_SESSION_KEY)).toBeNull();
  });

  it('A·S-02, A·S-06 · üst ve alt paket kısayolları taslağı onaylamadan satıştan çıkmaz', async () => {
    const api = mount();
    await open();
    const go = vi.spyOn(shellNav, 'go').mockImplementation(() => undefined);
    try {
      await userEvent.click(screen.getByRole('link', { name: 'Paket servis' }));
      await userEvent.click(await screen.findByText('Vazgeç'));
      expect(go).not.toHaveBeenCalled();
      await userEvent.click(await screen.findByRole('button', { name: 'Paket servis' }));
      await userEvent.click(await screen.findByText('Onayla ve çık'));
      await waitFor(() => expect(go).toHaveBeenCalledWith('/satis/paket'));
      expect(api.find('POST', '/pos/tickets/tk/unlock')).toHaveLength(1);
    } finally {
      go.mockRestore();
    }
  });

  it('C·P3-11/04 · bağlantı yokken kira istemez, dönünce dört saniyeyi beklemeden alır', async () => {
    vi.useRealTimers();
    vi.useFakeTimers();
    const rt = new OfflineRuntime({ apiBase: '/api', idbFactory: null, fetchImpl: vi.fn(), getDeviceToken: () => null, getSessionToken: () => null });
    rt.conn.setBrowserOnline(false);
    const lock = vi.fn().mockResolvedValue({ ticket });
    const unlock = vi.fn().mockResolvedValue({ released: true });
    const api = { lock, unlock } as unknown as PosApi;
    const live = { status: 'live' as const, subscribe: () => () => undefined };
    const hook = renderHook(() => useLease(api, ticket as unknown as Ticket, live, { terminalId: 'd', onTicket: vi.fn(), onFatal: () => false }), {
      wrapper: ({ children }) => <OfflineProvider rt={rt}>{children}</OfflineProvider>,
    });
    await act(() => vi.advanceTimersByTimeAsync(8000));
    expect(lock).not.toHaveBeenCalled();
    await act(async () => rt.conn.setBrowserOnline(true));
    expect(lock).toHaveBeenCalledTimes(1);
    act(() => rt.conn.setBrowserOnline(false));
    await act(() => vi.advanceTimersByTimeAsync(4000));
    expect(lock).toHaveBeenCalledTimes(1);
    hook.unmount();
    expect(unlock).not.toHaveBeenCalled();
    rt.stop();
  });

  it('C·P3-11/04 · yavaş kira isteğini çoğaltmaz, ekran kapandıktan sonra gelen yanıtı atar', async () => {
    vi.useRealTimers();
    vi.useFakeTimers();
    let finish!: () => void;
    const lock = vi.fn(() => new Promise(resolve => { finish = () => resolve({ ticket }); }));
    const onTicket = vi.fn();
    const api = { lock } as unknown as PosApi;
    const live = { status: 'live' as const, subscribe: () => () => undefined };
    const hook = renderHook(() => useLease(api, ticket as unknown as Ticket, live, { terminalId: 'd', onTicket, onFatal: () => false }));
    await act(() => vi.advanceTimersByTimeAsync(8000));
    expect(lock).toHaveBeenCalledTimes(1);
    hook.unmount();
    await act(async () => { finish(); });
    expect(onTicket).not.toHaveBeenCalled();
  });

  it('gönderme yanıtı beklenirken ekran kapanırsa ikinci kilit bırakma gitmez', async () => {
    vi.useRealTimers();
    vi.useFakeTimers();
    let finish!: () => void;
    const unlock = vi.fn(() => new Promise(resolve => { finish = () => resolve({ ticket, released: true }); }));
    const api = { lock: vi.fn().mockResolvedValue({ ticket }), unlock } as unknown as PosApi;
    const live = { status: 'live' as const, subscribe: () => () => undefined };
    const hook = renderHook(() => useLease(api, ticket as unknown as Ticket, live, { terminalId: 'd', onTicket: vi.fn(), onFatal: () => false }));
    await act(() => vi.advanceTimersByTimeAsync(1));
    const leaving = hook.result.current.release();
    await vi.advanceTimersByTimeAsync(500);
    hook.unmount();
    expect(unlock).toHaveBeenCalledTimes(1);
    finish();
    await leaving;
  });

  it('başarısız bırakmadan sonra tekrar dener ve satışta kalınca kirayı yeniler', async () => {
    vi.useRealTimers();
    vi.useFakeTimers();
    const lock = vi.fn().mockResolvedValue({ ticket });
    const unlock = vi.fn().mockResolvedValueOnce({ released: false }).mockResolvedValue({ ticket, released: true });
    const api = { lock, unlock } as unknown as PosApi;
    const live = { status: 'live' as const, subscribe: () => () => undefined };
    const hook = renderHook(() => useLease(api, ticket as unknown as Ticket, live, { terminalId: 'd', onTicket: vi.fn(), onFatal: () => false }));
    await act(() => vi.advanceTimersByTimeAsync(1));
    const failed = expect(hook.result.current.release()).rejects.toThrow('Sipariş kayda geçmedi');
    await vi.advanceTimersByTimeAsync(500);
    await failed;
    const again = hook.result.current.release();
    await vi.advanceTimersByTimeAsync(500);
    await again;
    expect(unlock).toHaveBeenCalledTimes(2);
    await act(async () => { await hook.result.current.retry(); });
    await act(() => vi.advanceTimersByTimeAsync(4000));
    expect(lock).toHaveBeenCalledTimes(3);
    hook.unmount();
    expect(unlock).toHaveBeenCalledTimes(3);
  });

  it('C·P3-11/04,07 · dört saniyede yeniler, bırakmadan önce yarım saniye bekler', async () => {
    vi.useRealTimers();
    vi.useFakeTimers();
    const lock = vi.fn().mockResolvedValue({ ticket });
    const unlock = vi.fn().mockResolvedValue({ ticket, released: true });
    const api = { lock, unlock } as unknown as PosApi;
    const live = { status: 'live' as const, subscribe: () => () => undefined };
    const hook = renderHook(() => useLease(api, ticket as unknown as Ticket, live, { terminalId: 'd', onTicket: vi.fn(), onFatal: () => false }));
    await act(() => vi.advanceTimersByTimeAsync(4000));
    expect(lock).toHaveBeenCalledTimes(2);
    const leaving = hook.result.current.release();
    await vi.advanceTimersByTimeAsync(499);
    expect(unlock).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await leaving;
    // Masa listesi çizilmeden önce yenileme saati gelirse kilit geri alınmamalı.
    await act(() => vi.advanceTimersByTimeAsync(8000));
    expect(lock).toHaveBeenCalledTimes(2);
    hook.unmount();
    expect(unlock).toHaveBeenCalledTimes(1);
  });

  it('C·P3-11/04,07 · bırakılan kilidi ekran kapanana kadar yenilemez; yeniden istenince alır', async () => {
    vi.useRealTimers();
    vi.useFakeTimers();
    const lock = vi.fn().mockResolvedValue({ ticket });
    const unlock = vi.fn().mockResolvedValue({ ticket, released: true });
    const api = { lock, unlock } as unknown as PosApi;
    const live = { status: 'live' as const, subscribe: () => () => undefined };
    const mountLease = () => renderHook(() => useLease(api, ticket as unknown as Ticket, live, { terminalId: 'd', onTicket: vi.fn(), onFatal: () => false }));
    const send = async (hook: ReturnType<typeof mountLease>) => {
      const sending = hook.result.current.sendOrder('tk');
      await act(() => vi.advanceTimersByTimeAsync(500));
      await sending;
    };
    const leaving = mountLease();
    await act(() => vi.advanceTimersByTimeAsync(3600));
    await send(leaving);
    await act(() => vi.advanceTimersByTimeAsync(8000));
    expect(lock).toHaveBeenCalledTimes(1);
    leaving.unmount();
    expect(unlock).toHaveBeenCalledTimes(1);

    // Aynı masada kalınırsa ekran kilidi yeniden ister; yenileme sürer.
    const staying = mountLease();
    await act(() => vi.advanceTimersByTimeAsync(0));
    await send(staying);
    await act(async () => { await staying.result.current.retry(); });
    expect(lock).toHaveBeenCalledTimes(3);
    await act(() => vi.advanceTimersByTimeAsync(4000));
    expect(lock).toHaveBeenCalledTimes(4);
    staying.unmount();
    expect(unlock).toHaveBeenCalledTimes(3);
  });

  it('C·P3-11/04,07 · eski adisyonun geciken bırakma yanıtı yeni adisyonun yenilemesini durdurmaz', async () => {
    vi.useRealTimers();
    vi.useFakeTimers();
    const answers: (() => void)[] = [];
    const lock = vi.fn((id: string) => Promise.resolve({ ticket: { ...ticket, id } }));
    const unlock = vi.fn(() => new Promise(resolve => { answers.push(() => resolve({ ticket, released: true })); }));
    const api = { lock, unlock } as unknown as PosApi;
    const live = { status: 'live' as const, subscribe: () => () => undefined };
    const hook = renderHook(({ id }) => useLease(api, { ...ticket, id } as unknown as Ticket, live, { terminalId: 'd', onTicket: vi.fn(), onFatal: () => false }), { initialProps: { id: 'tk' } });
    await act(() => vi.advanceTimersByTimeAsync(0));
    const sending = hook.result.current.sendOrder('tk');
    await act(() => vi.advanceTimersByTimeAsync(500));
    hook.rerender({ id: 'yeni' });
    await act(async () => { answers.forEach((answer) => answer()); await sending; });
    await act(() => vi.advanceTimersByTimeAsync(8000));
    expect(lock.mock.calls.filter(([id]) => id === 'yeni')).toHaveLength(3);
    hook.unmount();
  });
});

describe('E08 · satış ekranı', () => {
  it('D·E2/08, D·E8 · ödül seçildikten sonra bağlantı koparsa yalnız nakit kuyruğa girer ve para üstü tam tutardan hesaplanır', async () => {
    const linked = { ...ticket, customerLabel: 'Deneme üyesi', payingAt: now };
    const api = mount({
      'GET /pos/menu/terminal': { version: 'v', terminal, items: [], categories: [], paymentMethods: [
        { id: 'p', kind: 'CASH', name: 'Nakit' }, { id: 'sadakat', kind: 'LOYALTY', name: 'Puan' },
      ] },
      'POST /pos/tickets': { ticket: linked },
      'POST /pos/tickets/tk/lock': { ticket: linked },
      'GET /pos/tickets/tk/loyalty': { ticketId: 'tk', remaining: 6000, canPay: true, member: { balance: 50 }, program: { type: 'POINTS' },
        rewards: [{ lineId: old.id, name: old.name, amount: 1500, cost: 10 }] },
    });
    await open();
    await openBasketTools();
    await userEvent.click(await screen.findByRole('button', { name: 'Sadakat kullan' }));
    const dialog = await screen.findByRole('dialog', { name: 'Sadakat puanıyla öde' });
    expect(await within(dialog).findByRole('button', { name: /10 puan/ })).toHaveAttribute('aria-pressed', 'true');
    // Pencere açılırken gelen dokunuş sayılmaz (0,75 sn).
    await act(() => new Promise((done) => setTimeout(done, 850)));
    act(() => { window.dispatchEvent(new Event('offline')); });
    await userEvent.click(within(dialog).getByRole('button', { name: /puanla öde$/ }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(/Bağlantı yok/);
    await userEvent.click(within(dialog).getByText('Vazgeç'));
    expect(await screen.findByRole('button', { name: 'Sadakat kullan' })).toBeDisabled();
    const cash = screen.getByRole('button', { name: 'Nakit ile öde' });
    expect(cash).toBeEnabled();
    await userEvent.click(cash);
    const payment = within(await screen.findByRole('dialog', { name: 'Nakit ile ödeme' }));
    await userEvent.click(payment.getByRole('button', { name: '₺100,00 alındı' }));
    expect(payment.getByLabelText('Para üstü')).toHaveTextContent('₺40,00');
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(true);
    try {
      await userEvent.click(payment.getByRole('button', { name: /Ödemeyi al \(kuyruğa\)/ }));
      expect(confirm).toHaveBeenCalledWith(expect.stringContaining('₺60,00'));
    } finally { confirm.mockRestore(); }
    const paid = within(await screen.findByRole('dialog', { name: 'Ödeme alındı' }));
    expect(paid.getByText(/yalnızca bellekte/)).toBeVisible();
    expect(paid.getByText(/Kapandı \(kuyrukta\)/)).toBeVisible();
    expect(paid.getByLabelText('Verilecek para üstü')).toHaveTextContent('₺40,00');
    expect(api.find('POST', '/pos/tickets/tk/commands')).toHaveLength(0);
  });

  it('A·S-07/06,09 ve D·E2/08 · yazdırma ve sadakat kısayolları açık onay olmadan işlem yapmaz', async () => {
    const api = mount({ 'GET /pos/menu/terminal': { version: 'v', terminal, items: [], categories: [],
      paymentMethods: [{ id: 'sadakat', kind: 'LOYALTY', name: 'Puan' }] } });
    await open();
    await openBasketTools();
    await userEvent.click(screen.getByRole('button', { name: 'Yazdır' }));
    expect(await screen.findByRole('dialog', { name: /Mutfak ve fiş/ })).toBeVisible();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await userEvent.click(screen.getByLabelText('Sadakat kullan'));
    expect(await screen.findByRole('dialog', { name: 'Müşteri ekle' })).toBeVisible();
    expect(api.find('POST', '/pos/tickets/tk/commands')).toHaveLength(0);
  });

  it('Adisyon işlemleri sadakat yöntemi varsa müşteri seçimini açar', async () => {
    const api = mount({ 'GET /pos/menu/terminal': { version: 'v', terminal, items: [], categories: [],
      paymentMethods: [{ id: 'sadakat', kind: 'LOYALTY', name: 'Puan' }] } });
    await open();
    await openBasketTools();
    await userEvent.click(await screen.findByRole('button', { name: 'Adisyon işlemleri' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Sadakat kullan' }));
    expect(await screen.findByRole('dialog', { name: 'Müşteri ekle' })).toBeVisible();
    expect(api.find('POST', '/pos/tickets/tk/commands')).toHaveLength(0);
  });

  it.each([
    ['Sadakat yöntemi yokken', {}],
    ['Yalnızca sipariş alan terminalde', {
      'GET /pos/terminal': { terminal, staff: [staff], settings: { ...cfg, role: 'ORDER' } },
      'GET /pos/terminal/settings': { ...cfg, role: 'ORDER' },
      'GET /pos/menu/terminal': { version: 'v', terminal, items: [], categories: [],
        paymentMethods: [{ id: 'sadakat', kind: 'LOYALTY', name: 'Puan' }] },
    }],
  ] as [string, Record<string, Route>][])('%s adisyon işlemleri erişilebilir kalır', async (_, routes) => {
    mount(routes);
    await open();
    await openBasketTools();
    expect(screen.queryByRole('button', { name: 'Sadakat kullan' })).toBeNull();
    await userEvent.click(await screen.findByRole('button', { name: 'Adisyon işlemleri' }));
    const menu = within(await screen.findByRole('menu', { name: 'Adisyon işlemleri' }));
    expect(menu.queryByRole('menuitem', { name: 'Sadakat kullan' })).toBeNull();
    expect(menu.getByRole('menuitem', { name: /Adisyon notu/ })).toBeEnabled();
  });

  it('A·S-03/07 · mutfak kısayolu satış oturumunu olduğu yerde bırakır', async () => {
    const show = vi.spyOn(window, 'open').mockReturnValue(null);
    try {
      mount();
      await open();
      await userEvent.click(screen.getByRole('button', { name: 'Diğer işlemler' }));
      await userEvent.click(await screen.findByText('Mutfak ekranı'));
      expect(show).toHaveBeenCalledWith('/mutfak', '_blank', 'noopener');
      expect(sessionStorage.getItem(POS_SESSION_KEY)).toBeTruthy();
    } finally { show.mockRestore(); }
  });

  it('A·S-15/01,02 ve C·P3-08/03 · profil düzenleyicisinde varsayılan dil etkin kalır, masa değiştirilebilir', async () => {
    const change = vi.fn();
    render(<ThemeProvider theme={makeTheme('light')}>
      <SettingsEditor parent="default" inherited={DEFAULT_SETTINGS} layer={{}} onChange={change} keys={['languages', 'selfServiceTable']} />
    </ThemeProvider>);
    expect(screen.getByRole('switch', { name: 'Türkçe' })).toBeDisabled();
    await userEvent.click(screen.getByLabelText('Русский'));
    expect(change.mock.lastCall?.[0].languages).not.toContain('ru');
    await userEvent.click(screen.getByRole('combobox'));
    await userEvent.click(screen.getByRole('option', { name: 'English' }));
    expect(change.mock.lastCall?.[0].languages[0]).toBe('en');
    fireEvent.change(screen.getByDisplayValue('Self Servis'), { target: { value: 'Salon / 1' } });
    expect(change.mock.lastCall?.[0].selfServiceTable).toBe('Salon / 1');
  });

  it('D·E7/25 · provizyon beklenirken ödeme tamamlandı uyarısı çıkmaz', async () => {
    const result = { ticket: { ...ticket, remaining: 0, paidTotal: 4000, pendingTotal: 2000 } };
    mount({ 'POST /pos/tickets': result, 'POST /pos/tickets/tk/lock': result });
    await open();
    expect(screen.queryByText(/Tekrar tahsilat yapmayın/)).toBeNull();
  });

  it('X-11/06 ve D·E1/10 · çift dokunma ve adet seçimi aynı iptal denetimine gider', async () => {
    const api = mount();
    await open();
    const row = screen.getByRole('button', { name: /^Ürün iki,/ });
    await userEvent.dblClick(row);
    const dialog = await screen.findByRole('dialog', { name: /Ürün iki: iptal/ });
    await userEvent.click(within(dialog).getByRole('button', { name: /^Vazgeç/ }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await openLineTools('Ürün iki');
    await userEvent.click(within(row.closest('li')!).getByText('Tek tek'));
    await userEvent.click(screen.getByText('2 · Ürün iki · Kalemi iptal et'));
    expect(await screen.findByLabelText('Adet: 1')).toBeVisible();
    expect(api.find('POST', '/pos/tickets/tk/commands')).toHaveLength(0);
  });

  it('A·S-15/04 · İngilizce profilde marş kararı ve iptal metni aynı dilde', async () => {
    const english = { ...cfg, settings: { ...cfg.settings, languages: ['en'] } };
    localStorage.setItem('ik.pos.language.d', 'ru');
    mount({
      'GET /pos/terminal': { terminal, staff: [staff], settings: english },
      'GET /pos/terminal/settings': english,
      'GET /pos/kitchen/tickets/tk': {
        ticketId: 'tk', coursesEnabled: true, courseNames: ['A'], courses: [{ number: 1, name: 'A', status: 'HELD', pending: 1 }],
        lines: [{ lineId: line.id, name: line.name, quantity: 2, course: 1, status: 'HELD' }],
        print: { pending: 0, printed: 0, failed: 0, failures: [] },
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Self service' }));
    await screen.findByText(/Waiting 0 · Printed 0/);
    await userEvent.keyboard('{F7}');
    const dialog = within(await screen.findByRole('dialog', { name: 'Course pending' }));
    for (const name of ['Send', 'Skip', 'Cancel', 'Void item · Ürün bir']) expect(dialog.getByText(name)).toBeVisible();
  });

  it('X-11/10 · bekleyen marştan ikinci kalem seçilir, ödeme yapılmaz', async () => {
    const api = mount({ 'GET /pos/kitchen/tickets/tk': {
      ticketId: 'tk', coursesEnabled: true, courseNames: ['Bir'], courses: [{ number: 1, name: 'Bir', status: 'HELD', pending: 2 }],
      lines: ticket.lines.map(l => ({ lineId: l.id, name: l.name, quantity: 2, course: 1, status: 'HELD' })),
      print: { pending: 0, printed: 0, failed: 0, failures: [] },
    } });
    await open();
    await screen.findByText(/Bekliyor 0 · Basıldı 0/);
    await userEvent.keyboard('{F7}');
    const dialog = within(await screen.findByRole('dialog', { name: 'Bekleyen marş var' }));
    for (const name of ['Gönder', 'Atla', 'Vazgeç', 'Kalemi iptal et · Ürün iki']) expect(dialog.getByText(name)).toBeVisible();
    await userEvent.click(dialog.getByText('Kalemi iptal et · Ürün bir'));
    expect(await screen.findByRole('dialog', { name: /Ürün bir: iptal/ })).toBeVisible();
    expect(api.find('POST', '/pos/tickets/tk/commands')).toHaveLength(0);
  });

  it('D·E7/25 · kesinleşmiş tahsilat açık kalırsa kapatma önerilir, ikinci tahsilat sunulmaz', async () => {
    const result = { ticket: { ...ticket, remaining: 0, paidTotal: 6000, pendingTotal: 0 } };
    mount({ 'POST /pos/tickets': result, 'POST /pos/tickets/tk/lock': result });
    await open();
    expect(screen.getByText(/Tekrar tahsilat yapmayın/)).toBeVisible();
    expect(screen.getByText('Adisyonu kapat')).toBeEnabled();
    expect(screen.queryByLabelText(/Nakit ile öde/)).toBeNull();
  });

  it('C·P3-16/03, C·P3-06/16 · beş dakika dolunca fiş rozeti kalkar', async () => {
    const tables = [299, 300].map(age => ({ ...table, id: String(age), name: String(age),
      tickets: [{ ...ticket, id: String(age), billPrintedAt: new Date(Date.parse(now) - age * 1000).toISOString() }] }));
    mount({ 'GET /pos/floor': { serverNow: now, quickTickets: [], areas: [{ ...area, tables }] } });
    expect(await screen.findAllByText('Hesap basıldı')).toHaveLength(1);
    expect(screen.getByText('Hesap basıldı').closest('button')).toHaveAttribute('data-table-id', '299');
  });

  it('X-10/01–03, A·S-10/04 · tartım beş hane, gram onaylı, tutardan dönüş yalnız miktar yollar', async () => {
    const submit = vi.fn();
    render(<KgDialog item={{ name: 'Tartım', price: 12000 }} mode="add" onSubmit={submit} onClose={vi.fn()}
      readScale={async () => ({ canAdd: true, weightKg: 0.35056 })} />);
    await userEvent.click(screen.getByText('Tartıdan oku'));
    expect(await screen.findByDisplayValue('0,35056')).toBeVisible();
    expect(screen.getByRole('button', { name: /Adisyona ekle/ })).toBeDisabled();
    await userEvent.click(screen.getByText('351 g · Onayla'));
    expect(screen.getByLabelText('Tutar')).toHaveTextContent('₺42,12');
    await userEvent.click(screen.getByText('Tutardan hesapla'));
    fireEvent.change(screen.getByLabelText(/Hedef tutar/), { target: { value: '42,00' } });
    expect(screen.getByText(/0,350 kg/)).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: /Adisyona ekle/ }));
    expect(submit).toHaveBeenCalledWith(0.35);
    expect(scaleQuantity('1,123456', 1500, false)).toBeNull();
    expect(scaleQuantity('10,00', 0, true)).toBeNull();
    expect(scaleQuantity('1,85', 1500, true)).toBe(0.123);
  });

  it('X-10/04 · üst sınırdan büyük çarpan düğmeyi kapatır', () => {
    render(<MultiplierDialog initial="10000" onClose={vi.fn()} onSubmit={vi.fn()} />);
    expect(screen.getByText(/9999/)).toBeVisible();
    expect(screen.getByRole('button', { name: /Çarpanı ayarla/ })).toBeDisabled();
  });

  it('A·S-01/06 ve X-01/01–06 · seçilen dil PIN ve gezinmede uygulanır', async () => {
    const all = { ...cfg, settings: { ...cfg.settings, languages: [...POS_LANGUAGES] } };
    mount({ 'GET /pos/terminal': { terminal, staff: [staff], settings: all }, 'GET /pos/terminal/settings': all }, true);
    await userEvent.click(await screen.findByRole('button', { name: 'Dil seç' }));
    for (const code of POS_LANGUAGES) expect(screen.getByRole('menuitem', { name: languageNames[code] })).toBeVisible();
    await userEvent.click(screen.getByText('Русский'));
    expect(await screen.findByText('Столы')).toBeVisible();
    expect(screen.getByText('Войти')).toBeVisible();
    expect(localize([{ name: 'Su', nameI18n: { ru: 'Вода' } }], 'ru')[0].name).toBe('Вода');
    for (const word of ['Tables', 'Course pending', 'Basket', 'Void item', 'Send and leave', 'Shift']) {
      const translations = POS_LANGUAGES.map(l => translate(l, 'Türkçe', word));
      // Fransızca "Tables" İngilizceyle aynı yazılır.
      expect(translations.filter((_, i) => i > 1 && !(word === 'Tables' && POS_LANGUAGES[i] === 'fr'))).not.toContain(word);
      expect(translations[1]).toBe(word);
    }
  });
});

it('yeniden başlayan kasada ödeme çakışmalı masaya dokununca tahsilat yerine çözüm açılır', async () => {
  const factory = new IDBFactory();
  const box = new Outbox(createPosDb(factory));
  const payment = await box.add({
    ticketId: 'tk', terminalId: 'd', opId: crypto.randomUUID(), kind: 'COMMAND',
    membershipId: 's', staffName: staff.name, offline: true, createdAt: now, closes: true,
    cmd: { type: 'PAY', amount: 2000, paymentMethodId: 'p' },
  });
  await box.update(payment.seq, { state: 'conflict', conflict: {
    kind: 'payment', status: 409, at: now, message: 'Kalan tutar değişti.', options: ['retry'],
  } });
  const occupied = { ...table, state: 'OPEN', tickets: [{ ...ticket, total: 8000, lock: null }] };
  const api = mount({
    'GET /pos/floor': { serverNow: now, quickTickets: [], areas: [{ ...area, tables: [occupied] }] },
  }, false, factory);
  await userEvent.click(await screen.findByRole('button', { name: /^A, Açık,.*Ödeme · Çakışma/ }));
  expect(await screen.findByRole('dialog', { name: /Çakışma: 1 işlem/ })).toBeVisible();
  expect(api.find('POST', '/pos/tickets/tk/lock')).toHaveLength(0);
  expect(api.find('POST', '/pos/tickets/tk/commands')).toHaveLength(0);
});

it('kasa isteği dil değişince yeniden giriş beklemeden yeni dili gönderir', async () => {
  const api = mount({}, true);
  await userEvent.click(await screen.findByRole('button', { name: 'Dil seç' }));
  await userEvent.click(screen.getByText('Русский'));
  await screen.findByText('Войти');
  await userEvent.keyboard('2846');
  await waitFor(() => expect(api.find('POST', '/pos/session')).toHaveLength(1));
  expect(api.find('POST', '/pos/session')[0].headers['Accept-Language']).toBe('ru');
});

it('kasa isteği pasif kayıtlı dil yerine terminal profilinin ilk açık dilini kullanır', async () => {
  const settings = { ...cfg, settings: { ...cfg.settings, languages: ['en'] } };
  localStorage.setItem('ik.pos.language.d', 'ru');
  const api = mount({
    'GET /pos/terminal': { terminal, staff: [staff], settings },
    'GET /pos/terminal/settings': settings,
  });
  await userEvent.click(await screen.findByRole('button', { name: 'Self service' }));
  await waitFor(() => expect(api.find('POST', '/pos/tickets')).toHaveLength(1));
  expect(api.find('POST', '/pos/tickets')[0].headers).toMatchObject({
    'Accept-Language': 'en', 'X-Pos-Session': session.sessionToken, Authorization: 'Bearer ipt_deneme',
  });
});
