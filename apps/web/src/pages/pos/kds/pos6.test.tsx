import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ApiError } from '../../../api/client';
import { contrastRatio, POS_BOARD_COLORS, POS_KDS_NIGHT } from '../../../design/tokens';
import { readTerminalToken, writeTerminalToken } from '../../../lib/posTerminal';
import { BoardPage } from '../board/BoardPage';
import { CustomerDisplayPage } from '../display/CustomerDisplayPage';
import { device } from '../deviceScreen';
import { KgDialog } from '../QuantityDialogs';
import { PinScreen } from '../PinScreen';
import type { PosSettingsValues } from '../../../lib/posFloor';
import { CallBadge, useStationEvents, useKitchenTicket, KitchenEvents, DrawerShortcut, KitchenTools, type Summary } from './TerminalKitchen';
import type { PosApi } from '../posApi';
import type { TerminalHome, Ticket } from '../../../lib/pos';
import { KdsPage } from './KdsPage';
import { LanguageScope } from '../terminalLanguage';

const item = { id: 'kalem', quantity: 2, name: 'Çorba', version: 3, status: 'SENT', detail: [{ name: 'Acısız' }] };
const order = { id: 'kart', number: '15', ageSec: 305, stationId: 's', items: [item] };
const state = {
  screens: [], stations: [{ id: 's', name: 'Sıcak', warnMinutes: 4, targetMinutes: 9 }],
  orders: [order], heldCourses: [], notifications: [], cursor: 20, counters: { active: 1, done: 0 },
};
let event: (type: string, data?: unknown) => void;
let silent: boolean;
let streamSignal: AbortSignal;
const tick = async (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-06-01T12:00:00Z'));
  writeTerminalToken('deneme');
  silent = false;
  vi.stubGlobal('fetch', vi.fn(async (_path: string, { signal }: { signal: AbortSignal }) => new Response(new ReadableStream({
    start(controller) {
      streamSignal = signal;
      signal.addEventListener('abort', () => controller.error(new Error('Akış kapandı.')));
      event = (type, data = {}) => controller.enqueue(new TextEncoder().encode('event: ' + type + '\ndata: ' + JSON.stringify(data) + '\n\n'));
      if (!silent) event('hello');
    },
  }))));
});
afterEach(() => {
  writeTerminalToken(null);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('numaratör temalarında ve mutfak gece kipinde metinler zeminde okunur', () => {
  for (const { bg, ink, ready } of Object.values(POS_BOARD_COLORS)) {
    expect(contrastRatio(ink, bg)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(ready, bg)).toBeGreaterThanOrEqual(4.5);
  }
  for (const bg of [POS_KDS_NIGHT.bg, POS_KDS_NIGHT.surface]) {
    expect(contrastRatio(POS_KDS_NIGHT.ink, bg)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(POS_KDS_NIGHT.accent, bg)).toBeGreaterThanOrEqual(4.5);
  }
});

it('8 saniye sessizlikte kopar, 6 saniyede tam sorgular ve yeniden bağlanınca kartları eşitler', async () => {
  const get = vi.spyOn(device, 'get').mockResolvedValue(state);
  render(<KdsPage />);
  await tick();
  expect(screen.getByText('5:05 / 9 dk')).toBeVisible();
  silent = true;
  await tick(7999);
  expect(screen.queryByText(/Bağlantı yok/)).toBeNull();
  await tick(1);
  expect(screen.getByText(/Bağlantı yok/)).toBeVisible();
  const count = get.mock.calls.length;
  await tick(6000);
  expect(get).toHaveBeenCalledTimes(count + 1);
  expect(get).toHaveBeenLastCalledWith('/pos/kds/state?view=active', { headers: { 'Accept-Language': 'tr' } });
  get.mockResolvedValue({ ...state, orders: [order, { ...order, id: 'ikinci', number: '16' }] });
  event('hello');
  await tick();
  expect(get).toHaveBeenLastCalledWith('/pos/kds/state?view=active', { headers: { 'Accept-Language': 'tr' } });
  expect(screen.queryByText(/Bağlantı yok/)).toBeNull();
  expect(screen.getByText('#15')).toBeVisible();
  expect(screen.getByText('#16')).toBeVisible();
  get.mockResolvedValue({ ...state, orders: [], removed: ['kart'] });
  event('kitchen');
  await tick();
  expect(screen.queryByText('#15')).toBeNull();
  expect(screen.getByText('#16')).toBeVisible();
});

it('canlı akış değişiklik bildirmese bile tam sorgu eski mutfak kartını kaldırır', async () => {
  const get = vi.spyOn(device, 'get').mockResolvedValue(state);
  render(<KdsPage />);
  await tick();
  expect(screen.getByText('#15')).toBeVisible();
  get.mockResolvedValue({ ...state, orders: [] });
  for (let i = 0; i < 5; i++) {
    event('ping');
    await tick(6000);
  }
  expect(get).toHaveBeenLastCalledWith('/pos/kds/state?view=active', { headers: { 'Accept-Language': 'tr' } });
  expect(screen.queryByText('#15')).toBeNull();
});

it('kalem ve seçenekleri gösterir, hazır ve beş saniyelik geri alma doğru sürümle gider', async () => {
  vi.spyOn(device, 'get').mockResolvedValue(state);
  const post = vi.spyOn(device, 'post').mockResolvedValue({ item: { ...item, version: 4, status: 'READY' } });
  render(<KdsPage />);
  await tick();
  expect(screen.getByText('Acısız')).toBeVisible();
  fireEvent.click(screen.getByText('Hazır'));
  await tick();
  expect(post).toHaveBeenCalledWith('/pos/kds/items/kalem/status', { status: 'READY', version: 3 }, { headers: { 'Accept-Language': 'tr' } });
  fireEvent.click(screen.getByText('Geri al'));
  await tick();
  expect(post).toHaveBeenLastCalledWith('/pos/kds/items/kalem/status', { status: 'SENT', version: 4 }, { headers: { 'Accept-Language': 'tr' } });
  fireEvent.click(screen.getByText('Hazır'));
  await tick(5000);
  expect(screen.queryByText('Geri al')).toBeNull();
});

it('numaratör hazır numarayı canlı taşır ve sunucu süresi dolunca kaldırır', async () => {
  render(<MemoryRouter><BoardPage /></MemoryRouter>);
  await tick();
  const row = { ticketId: 'a', number: 'A18', expiresAt: '2027-01-01T00:00:04Z' };
  const board = { board: { name: 'Tezgâh', theme: 'DARK' }, serverNow: '2027-01-01T00:00:00Z' };
  event('board', { ...board, columns: { queued: [row], preparing: [], ready: [] } });
  await tick();
  expect(screen.getByText('Sırada').parentElement).toHaveTextContent('A18');
  event('board', { ...board, columns: { queued: [], preparing: [], ready: [row] } });
  await tick();
  expect(screen.getByText('Hazır').parentElement).toHaveTextContent('A18');
  await tick(4000);
  expect(screen.queryByText('A18')).toBeNull();
  event('gone');
  await tick();
  expect(screen.getByText(/yeni TV bağlantısını/)).toBeVisible();
});

it('ödeme sırasında süreli karekodun süresi dolunca slayt kalır, karekod kalkar', async () => {
  vi.spyOn(device, 'get').mockResolvedValue({
    mode: 'PAYING', business: { name: 'Deneme' }, serverNow: '2026-01-01T00:00:00Z', wifi: [],
    qr: { image: 'data:image/png;base64,AA==', expiresAt: '2026-01-01T00:00:02Z' },
    slides: [{ id: 's', kind: 'PRODUCT', title: 'Günün ürünü', durationSec: 5, product: { name: 'Çorba', price: 1000 } }],
  });
  render(<CustomerDisplayPage />);
  await tick();
  expect(screen.getByAltText('Ödeme karekodu')).toBeVisible();
  await tick(2000);
  expect(screen.queryByAltText('Ödeme karekodu')).toBeNull();
  expect(screen.getByText('Günün ürünü')).toBeVisible();
});

it('dengesiz tartıda eklemeyi engeller ve yeni kararlı okumayı kilogram olarak verir', async () => {
  const readScale = vi.fn().mockResolvedValueOnce({ canAdd: false, weightKg: 0.35 }).mockResolvedValue({ canAdd: true, weightKg: 0.36 });
  const add = vi.fn();
  render(<KgDialog item={{ name: 'Örnek ürün', price: 1000 }} mode="add" onClose={() => { }} onSubmit={add} readScale={readScale} />);
  fireEvent.click(screen.getByText('Tartıdan oku'));
  await tick();
  expect(screen.getByText(/Adisyona ekle/)).toBeDisabled();
  fireEvent.click(screen.getByText('Tartıdan oku'));
  await tick();
  fireEvent.click(screen.getByText(/Adisyona ekle/));
  expect(add).toHaveBeenCalledWith(0.36);
});

it('terminal köprü uyarısını ve hata kodunu verir, marşı açık numarasıyla gönderir', async () => {
  const send = vi.fn().mockResolvedValue({});
  const retry = vi.fn().mockResolvedValue({});
  const summary = {
    ticketId: 't', lines: [], courseNames: [], coursesEnabled: true,
    courses: [{ number: 2, name: 'Ana yemek', status: 'HELD', pending: 2 }],
    print: { pending: 1, printed: 0, failed: 1, noBridge: true, failures: [{ id: 'x', revision: 'r1', errorCode: 'PAPER_OUT', printerName: 'Kasa' }] },
  } as unknown as Summary;
  const station = { kitchenGet: async () => ({ printers: [], indicator: {}, warnings: [], printerMessages: true }), streamHeaders: () => ({}), streamFetch: () => new Promise(() => {}) };
  render(<KitchenEvents api={station as never} settings={{} as never}><KitchenTools api={{ kitchenPost: retry } as unknown as PosApi} open toggle={() => { }} send={send}
    ticket={{ id: 't', tableId: 'm', number: 1 } as Ticket} summary={summary} disabled={false} /></KitchenEvents>);
  await tick();
  const message = screen.getByLabelText('Yazıcıya mesaj');
  fireEvent.change(message, { target: { value: 'a'.repeat(201) } });
  expect(message).toHaveValue('a'.repeat(200));
  expect(screen.getByText(/Mutfağa gitmedi/)).toHaveTextContent('Köprü yok');
  expect(screen.getAllByText(/PAPER_OUT/)).toHaveLength(2);
  fireEvent.click(screen.getByText('Marşı gönder'));
  await tick();
  expect(send).toHaveBeenCalledWith({ type: 'FIRE_COURSE', course: 2 });
  fireEvent.click(screen.getByText('Yeniden dene'));
  await tick();
  expect(retry).toHaveBeenCalledWith('print/jobs/x/retry', { expectedRevision: 'r1' });
});

it.each([true, false])('yazıcıya mesaj alanı ayara uyar: açık=%s', async printerMessages => {
  const station = { kitchenGet: async () => ({ printers: [], indicator: {}, warnings: [], printerMessages }), streamHeaders: () => ({}), streamFetch: () => new Promise(() => {}) };
  const summary = { ticketId: 't', lines: [], courseNames: [], coursesEnabled: false, courses: [], print: { pending: 0, printed: 0, failed: 0, noBridge: true, failures: [] } } as unknown as Summary;
  render(<KitchenEvents api={station as never} settings={{} as never}><KitchenTools api={{} as unknown as PosApi} open toggle={() => { }} send={vi.fn()}
    ticket={{ id: 't', number: 1 } as Ticket} summary={summary} disabled={false} /></KitchenEvents>);
  await tick();
  expect(screen.getByText(/Köprü yok/)).toBeInTheDocument();
  expect(!!screen.queryByLabelText('Yazıcıya mesaj')).toBe(printerMessages);
});

it('müşteri ekranında ikramla kapanan sıfır tutarlı fişte ödeme ve para üstü yazmaz', async () => {
  vi.spyOn(device, 'get').mockResolvedValue({
    mode: 'DONE', business: { name: 'Deneme' }, serverNow: '2026-01-01T00:00:00Z', wifi: [], slides: [],
    cart: { number: 1, lines: [], total: 0, remaining: 0, treatTotal: 5000 },
  });
  render(<CustomerDisplayPage />);
  await tick();
  expect(screen.queryByText(/Para üstü/)).toBeNull();
  expect(screen.getByText('İkramla kapatıldı')).toBeVisible();
});

it('zil kapalıyken de yeni siparişi ve iptali bildirir', async () => {
  const get = vi.spyOn(device, 'get').mockResolvedValue({ ...state, bell: false });
  render(<KdsPage />);
  await tick();
  get.mockResolvedValue({ ...state, bell: false, orders: [{ ...order, id: 'yeni', number: '22' }] });
  event('kitchen');
  await tick();
  expect(screen.getByText('Yeni sipariş · #22')).toBeVisible();
  get.mockResolvedValue({ ...state, notifications: [{ itemId: 'kalem', number: '15', at: '2026-06-01T12:00:01Z', kind: 'VOID', name: 'Çorba' }] });
  event('kitchen');
  await tick();
  expect(screen.getByText('#15 · Çorba iptal edildi')).toBeVisible();
});

it.each([
  ['Marşa ata', 'ASSIGN_COURSE'], ['Seçilenleri gönder', 'SEND'], ['Yeniden bas', 'RESEND'], ['Servis edildi', 'MARK_SERVED'],
])('bileşen seçiminde yalnız alt kalem kimliği gider · %s', async (label, type) => {
  const send = vi.fn().mockResolvedValue({});
  const summary = {
    lines: [{ lineId: 'm', name: 'Menü', quantity: 1 }, { lineId: 'a', name: 'Çay', quantity: 1, parentLineId: 'm' }],
    courses: [], courseNames: [], coursesEnabled: true, splitSetComponents: true,
  } as unknown as Summary;
  render(<KitchenTools api={{} as PosApi} open toggle={() => { }} send={send}
    ticket={{ id: 't', tableId: 'm' } as Ticket} summary={summary} disabled={false} />);
  expect(screen.getByText('Hesap iste')).toBeVisible();
  fireEvent.click(screen.getByLabelText(/Çay/));
  fireEvent.click(screen.getByText(label));
  await tick();
  expect(send).toHaveBeenCalledWith(expect.objectContaining({ type, lineIds: ['a'] }));
});

it('elle zil numarası ve hesap fişi doğrudan kasadan, belirsiz teslim uyarısı görünür', async () => {
  const send = vi.fn().mockResolvedValue({});
  const summary = { ticketId: 't', lines: [], courses: [], callNumberMode: 'MANUAL', print: {
    failures: [{ id: 'a', printerName: 'Kasa', errorCode: 'DELIVERY_UNKNOWN' }],
  } } as unknown as Summary;
  render(<KitchenTools api={{} as PosApi} open={false} toggle={() => { }} send={send}
    ticket={{ id: 't' } as Ticket} summary={summary} disabled={false} />);
  expect(screen.getByText('Teslim belirsiz · Kasa')).toBeVisible();
  fireEvent.change(screen.getByLabelText('Sipariş zil numarası'), { target: { value: 'A2' } });
  fireEvent.click(screen.getByText('Zili kaydet'));
  await tick();
  expect(send).toHaveBeenCalledWith({ type: 'SET_CALL_NUMBER', callNumber: 'A2' });
  fireEvent.click(screen.getByText('Hesap yazdır'));
  await tick();
  expect(send).toHaveBeenLastCalledWith({ type: 'PRINT_BILL' });
});

it('masa ve adisyon çekmece kısayolu yetkiyle açılır ve gerekçeyi gönderir', async () => {
  const post = vi.fn().mockResolvedValue({ ok: true });
  const get = vi.fn().mockResolvedValue({ printers: [], canOpenDrawer: true });
  const api = { kitchenGet: get, kitchenPost: async (...args: unknown[]) => post(...args), streamHeaders: () => ({}) } as unknown as PosApi;
  render(<KitchenEvents api={api} settings={{} as PosSettingsValues}><DrawerShortcut /></KitchenEvents>);
  expect(screen.queryByText('Çekmece aç')).toBeNull();
  await tick();
  fireEvent.click(screen.getByText('Çekmece aç'));
  fireEvent.click(screen.getByText('Çekmeceyi aç'));
  await tick();
  expect(post).toHaveBeenCalledWith('drawer/open', expect.objectContaining({ reason: 'NO_SALE', clientRequestId: expect.any(String) }));
  expect(screen.getByText('Çekmece açıldı.')).toBeVisible();
});

it('PIN öncesi mutfak kısayolunu yalnız KDS terminalinde gösterir', async () => {
  const home = { terminal: { id: 'd', name: 'Ekran' }, staff: [], settings: { role: 'KDS' } } as unknown as TerminalHome;
  const props = { login: vi.fn(), onSession: vi.fn(), onFatal: vi.fn() };
  const view = render(<MemoryRouter><PinScreen {...props} home={home} /></MemoryRouter>);
  expect(screen.getByText('Mutfak ekranını aç')).toHaveAttribute('href', '/mutfak');
  view.rerender(<MemoryRouter><PinScreen {...props} home={{ ...home, settings: undefined }} /></MemoryRouter>);
  expect(screen.queryByText('Mutfak ekranını aç')).toBeNull();
});

it('X-06/15 · bildirimin kartı son seçimden itibaren tam iki saniye vurgulanır', async () => {
  vi.spyOn(device, 'get').mockResolvedValue({ ...state, notifications: [{ itemId: item.id, orderId: order.id, name: item.name, number: '15', kind: 'CHANGE' }] });
  render(<KdsPage />);
  await tick();
  fireEvent.click(screen.getByText(/Bildirimler/));
  const focus = () => fireEvent.click(screen.getByText(/Değişti/));
  focus();
  await tick(900);
  focus();
  await tick(1999);
  expect(document.getElementById('kart')).toHaveAttribute('aria-current', 'true');
  await tick(1);
  expect(document.getElementById('kart')).not.toHaveAttribute('aria-current');
});

it('X-19/05 · kesintide kaçan bir değişikliği ve yeni kartı sayar, tekrarında çift bildirim üretmez', async () => {
  const get = vi.spyOn(device, 'get').mockResolvedValue(state);
  render(<KdsPage />);
  await tick();
  silent = true;
  const note = { itemId: item.id, orderId: order.id, at: '2026-06-01T12:00:05Z', name: item.name, number: '15', kind: 'CHANGE' };
  get.mockResolvedValue({ ...state, notifications: [note], orders: [order, { ...order, id: 'iki', number: '16' }] });
  await tick(8000);
  expect(screen.getByText(/Kesintide bulunan bildirim: 2/)).toHaveTextContent('Çorba değişti · Yeni sipariş · #16');
  fireEvent.click(screen.getByRole('button', { name: /close|kapat/i }));
  await tick(6000);
  event('hello');
  await tick();
  expect(screen.queryByText(/Kesintide bulunan/)).toBeNull();
});

it('B·S8/12 · masayı açınca yalnız o masanın hazır rozeti kalkar', async () => {
  const api = { kitchenGet: async () => ({}), kitchenPost: async () => ({}), streamHeaders: () => ({}) } as unknown as PosApi;
  function Table({ open }: { open: boolean }) {
    useKitchenTicket(api, open ? { id: 't', tableId: 'm', lines: [] } as unknown as Ticket : null, false, null);
    return <><CallBadge id="m" /><CallBadge id="n" /></>;
  }
  const page = (open: boolean) => <KitchenEvents api={api} settings={{} as PosSettingsValues}><Table open={open} /></KitchenEvents>;
  const view = render(page(false));
  await tick();
  event('course_ready', { data: { tableId: 'm', courseName: 'Çorba' } });
  event('course_ready', { data: { tableId: 'n', courseName: 'Tatlı' } });
  await tick();
  expect(screen.getByText('Çorba hazır')).toBeVisible();
  view.rerender(page(true));
  await tick();
  expect(screen.queryByText('Çorba hazır')).toBeNull();
  expect(screen.getByText('Tatlı hazır')).toBeVisible();
});

it('B·S8/11 ve E·S-02/08 · marşsız grup önce gelir, adisyon seçili ekrana gönderilir', async () => {
  const post = vi.fn().mockResolvedValue({});
  const api = { kitchenGet: async () => ({ displays: [{ id: 'ekran', name: 'Tezgâh' }] }), kitchenPost: async (...args: unknown[]) => post(...args), streamHeaders: () => ({}) } as unknown as PosApi;
  const ticket = { id: 't', tableId: 'm', lines: [] } as unknown as Ticket;
  function Table() {
    useKitchenTicket(api, ticket, false, null);
    return <KitchenTools api={api} ticket={ticket} send={vi.fn()} disabled={false} open toggle={vi.fn()} summary={{
      ticketId: 't', coursesEnabled: true, courses: [], courseNames: ['İlk'], callNumberMode: 'AUTO',
      print: { pending: 0, printed: 0, failed: 0, noBridge: false, failures: [] }, lines: [
        { lineId: 'a', quantity: 1, name: 'Su', course: null, status: 'SENT', sent: true },
        { lineId: 'b', quantity: 1, name: 'Çorba', course: 1, status: 'SENT', sent: true },
      ]
    }} />;
  }
  render(<KitchenEvents api={api} settings={{} as PosSettingsValues}><Table /></KitchenEvents>);
  await tick();
  expect(screen.getByText('Marşsız').compareDocumentPosition(screen.getByText('İlk'))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  fireEvent.mouseDown(screen.getByRole('combobox', { name: /Müşteri ekranı/ }));
  fireEvent.click(screen.getByRole('option', { name: 'Tezgâh' }));
  await tick(100);
  expect(post).toHaveBeenCalledWith('customer-display/push', { mode: 'CART', ticketId: 't', displayId: 'ekran' });
});

it.each([
  [{ status: 'PENDING', noBridge: true }, 'Yazıcı köprüsü yok. Fiş sırada bekliyor.'],
  [{ status: 'FAILED', error: 'internal error' }, 'Baskı başarısız. Yazıcıyı kontrol edin.'],
  [{ status: 'FAILED', errorCode: 'DELIVERY_UNKNOWN' }, 'Teslim belirsiz. Çıktıyı kontrol edin.'],
  [{ status: 'CANCELLED' }, 'Baskı iptal edildi.'],
  [{ status: 'PRINTED' }, 'Fiş basıldı.'],
  [{ status: 'PENDING', noBridge: false }, 'Son fiş kuyruğa alındı.'],
  [{ status: 'DISPATCHED' }, 'Yazıcıya gönderildi.'],
  [{}, 'Teslim belirsiz. Çıktıyı kontrol edin.'],
] as const)('son fiş isteğinde sunucu sonucunu gösterir %j', async (answer, text) => {
  const kitchenPost = vi.fn().mockResolvedValue(answer);
  const api = { listTickets: async () => [{ id: 'son' }], kitchenPost } as unknown as PosApi;
  render(<KitchenTools api={api} open toggle={() => {}} send={vi.fn()} disabled={false} />);
  const button = screen.getByRole('button', { name: 'Son fişi bas' });
  act(() => { button.click(); button.click(); });
  await tick();
  expect(kitchenPost).toHaveBeenCalledOnce();
  expect(kitchenPost).toHaveBeenCalledWith('print/requests', expect.objectContaining({ kind: 'REPRINT_BILL', ticketId: 'son' }));
  expect(screen.getByText(text)).toBeVisible();
  if (text !== 'Son fiş kuyruğa alındı.') expect(screen.queryByText('Son fiş kuyruğa alındı.')).toBeNull();
  expect(screen.queryByText('internal error')).toBeNull();
});

async function failedPrint(revision?: string, errorCode = 'PAPER_OUT', retrying = false) {
  const kitchenPost = vi.fn().mockResolvedValue({});
  const kitchenGet = vi.fn().mockResolvedValue({
    printers: [{ id: 'p2', name: 'Yedek', kind: 'PRINTER', deviceType: 'RECEIPT' }], indicator: {}, warnings: [],
  });
  const station = { kitchenGet, streamHeaders: () => ({}), streamFetch: () => new Promise(() => {}) };
  const node = (version?: string) => <KitchenEvents api={station as never} settings={{} as never}>
    <KitchenTools api={{ kitchenPost } as unknown as PosApi} open toggle={() => {}} send={vi.fn()}
      ticket={{ id: 't', number: 1 } as Ticket} disabled={false} summary={{
        ticketId: 't', lines: [], coursesEnabled: false, courses: [], callNumberMode: '', courseNames: [],
        print: { pending: 0, printed: 0, failed: 1, noBridge: false,
          failures: [{ id: 'job', revision: version, retrying, printerName: 'Kasa', error: '', errorCode }] },
      }} />
  </KitchenEvents>;
  const view = render(node(revision));
  await tick();
  const choose = async () => {
    fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Yazıcı' }));
    fireEvent.click(screen.getByRole('option', { name: 'Yedek' }));
    await tick(300);
  };
  return { kitchenPost, kitchenGet, choose, update: (v: string) => view.rerender(node(v)) };
}

it.each([undefined, '', ' ', 'r1 ', 'x'.repeat(151)])('baskı sürümü geçersizken göndermez, yenilemeye yönlendirir %#', async revision => {
  const { kitchenPost, kitchenGet, choose } = await failedPrint(revision);
  await choose();
  expect(screen.getByText('Yeniden dene')).toBeDisabled();
  expect(screen.getByText('Seçilen yazıcıya gönder')).toBeDisabled();
  expect(screen.getByText(/Baskı kaydının sürümü eksik/)).toBeVisible();
  kitchenGet.mockClear();
  fireEvent.click(screen.getByText('Fişleri yenile'));
  await tick();
  expect(kitchenGet).toHaveBeenCalledWith('print/status');
  expect(kitchenPost).not.toHaveBeenCalled();
});

it('yazıcı değişikliğinde sürümü gönderir, çift basışı ve yenileme gelmeden eski kaydı engeller', async () => {
  const { kitchenPost, choose, update } = await failedPrint('r1');
  await choose();
  let finish!: () => void;
  kitchenPost.mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
  const reroute = screen.getByText('Seçilen yazıcıya gönder');
  act(() => { fireEvent.click(reroute); fireEvent.click(reroute); });
  expect(kitchenPost.mock.calls).toEqual([['print/jobs/job/reroute', { expectedRevision: 'r1', printerId: 'p2' }]]);
  expect(screen.getByText('Yeniden dene')).toBeDisabled();
  await act(async () => finish());
  expect(reroute).toBeDisabled();
  expect(screen.getByText('Yeniden dene')).toBeDisabled();
  update('r2');
  fireEvent.click(screen.getByText('Yeniden dene'));
  await tick();
  expect(kitchenPost).toHaveBeenLastCalledWith('print/jobs/job/retry', { expectedRevision: 'r2' });
});

it('409 durumunda eski baskıyı tekrar göndermeden durumu yeniler ve çıktıyı kontrol ettirir', async () => {
  const { kitchenPost, kitchenGet, update } = await failedPrint('r1');
  kitchenGet.mockClear();
  kitchenPost.mockRejectedValueOnce(new ApiError(409, 'raw', 'POS_PRINT_CHANGED'));
  fireEvent.click(screen.getByText('Yeniden dene'));
  await tick();
  expect(screen.getByText(/Baskı durumu değişti/)).toHaveTextContent('yazıcı çıktısını kontrol edin');
  expect(kitchenGet).toHaveBeenCalledWith('print/status');
  expect(screen.getByText('Yeniden dene')).toBeDisabled();
  expect(kitchenPost).toHaveBeenCalledTimes(1);
  update('r2');
  expect(screen.getByText('Yeniden dene')).toBeEnabled();
});

it('teslim belirsizse sürüm olsa bile yeniden basma veya yönlendirme sunmaz', async () => {
  const { kitchenPost } = await failedPrint('r1', 'DELIVERY_UNKNOWN');
  expect(screen.getByText(/Tekrar basmadan önce/)).toBeVisible();
  expect(screen.queryByText('Yeniden dene')).toBeNull();
  expect(screen.queryByText('Seçilen yazıcıya gönder')).toBeNull();
  expect(kitchenPost).not.toHaveBeenCalled();
});

it('otomatik tekrar bekleyen işte el ile iki kez baskıyı engeller', async () => {
  const { kitchenPost } = await failedPrint('r1', 'PAPER_OUT', true);
  expect(screen.getByText(/Baskı otomatik olarak yeniden denenecek/)).toBeVisible();
  expect(screen.queryByText('Yeniden dene')).toBeNull();
  expect(screen.queryByText('Seçilen yazıcıya gönder')).toBeNull();
  expect(kitchenPost).not.toHaveBeenCalled();
});

it('köprü yoksa sürümlü tekrar ve yedek yazıcı seçeneklerini korur', async () => {
  const { kitchenPost, choose } = await failedPrint('r1', 'NO_BRIDGE');
  await choose();
  expect(screen.getByText('Seçilen yazıcıya gönder')).toBeEnabled();
  fireEvent.click(screen.getByText('Yeniden dene'));
  await tick();
  expect(kitchenPost).toHaveBeenCalledWith('print/jobs/job/retry', { expectedRevision: 'r1' });
});


it('ikinci pencere masalara dönünce sepeti temizler ve slaytları bağlı tutar', async () => {
  const sent = vi.fn();
  vi.stubGlobal('BroadcastChannel', class { postMessage = sent; close = vi.fn(); });
  vi.spyOn(window, 'open').mockReturnValue(null);
  const background = { showTicket: true, slides: [{ id: 'kampanya' }], business: { name: 'Kafe' }, wifi: [] };
  const api = {
    kitchenGet: async (path: string) => path === 'customer-display/local' ? background : {},
    kitchenPost: async () => ({}), streamHeaders: () => ({}),
  } as unknown as PosApi;
  const ticket = { id: 't', number: 7, lines: [] } as unknown as Ticket;
  function Sale() {
    useKitchenTicket(api, ticket, false, null);
    return <button onClick={useStationEvents().second}>İkinci pencere</button>;
  }
  const page = (sale: boolean) => <KitchenEvents api={api} settings={{} as PosSettingsValues}>{sale ? <Sale /> : 'Masalar'}</KitchenEvents>;
  const view = render(page(true));
  fireEvent.click(screen.getByText('İkinci pencere'));
  await tick(2200);
  expect(sent).toHaveBeenLastCalledWith(expect.objectContaining({ mode: 'CART' }));
  sent.mockClear();
  view.rerender(page(false));
  await tick(8500);
  expect(sent.mock.calls.length).toBeGreaterThanOrEqual(4);
  for (const [message] of sent.mock.calls) {
    expect(message).toMatchObject({ mode: 'IDLE', slides: background.slides });
    expect(message).not.toHaveProperty('cart');
  }
  view.rerender(page(true));
  sent.mockClear();
  await tick(6500);
  expect(sent.mock.calls.map(([message]) => message.mode)).toEqual(['CART', 'CART', 'CART']);
});

it('garson çağrısı için sunucunun seçtiği kasayı kullanır, alıcı değişince listeyi temizler', async () => {
  const kitchenGet = vi.fn(async (path: string) => path === 'waiter-calls'
    ? { calls: [{ id: 'c', status: 'OPEN', tableId: 't', tableName: 'Bahçe 3', kindLabel: 'Su' }] }
    : { printers: [], indicator: {}, warnings: [] });
  const station = { kitchenGet, streamHeaders: () => ({}) } as unknown as PosApi;
  render(<KitchenEvents api={station} settings={{ waiterCalls: false } as PosSettingsValues}>{null}</KitchenEvents>);
  await tick();
  expect(kitchenGet).not.toHaveBeenCalledWith('waiter-calls');
  event('hello', { waiterCalls: true, waiterCallBell: false });
  await tick();
  expect(screen.getByText(/Bahçe 3/)).toBeVisible();
  event('settings', { waiterCalls: false });
  await tick();
  expect(screen.queryByText(/Bahçe 3/)).toBeNull();
  kitchenGet.mockClear();
  await tick(10001);
  expect(kitchenGet).not.toHaveBeenCalledWith('waiter-calls');
});

it('çağrı yönlendirme zili açmaz, yeni zil ve alıcı bilgisi aynı akışta uygulanır', async () => {
  const deviceScreen = await import('../deviceScreen');
  const ring = vi.spyOn(deviceScreen, 'ring').mockImplementation(() => {});
  const station = { kitchenGet: async () => ({ calls: [] }), streamHeaders: () => ({}) } as unknown as PosApi;
  render(<KitchenEvents api={station} settings={{ waiterCalls: true, waiterCallBell: true } as PosSettingsValues}>{null}</KitchenEvents>);
  await tick();
  const created = () => event('waiter_call', { data: { action: 'CREATED' } });
  event('hello', { waiterCalls: true, waiterCallBell: false });
  created();
  await tick();
  expect(ring).not.toHaveBeenCalled();
  event('settings', { waiterCalls: true, waiterCallBell: true });
  created();
  await tick();
  expect(ring).toHaveBeenCalledTimes(1);
  event('settings', { waiterCalls: false, waiterCallBell: true });
  created();
  await tick();
  expect(ring).toHaveBeenCalledTimes(1);
});

it.each([false, true])('son fiş hızlı yanıt verince 200 ms arayla iki kez kuyruğa girmez (köprü yok: %s)', async noBridge => {
  const kitchenPost = vi.fn().mockResolvedValue({ status: 'PENDING', noBridge });
  const api = { listTickets: async () => [{ id: 'son' }], kitchenPost } as unknown as PosApi;
  render(<KitchenTools api={api} open toggle={() => {}} send={vi.fn()} disabled={false} />);
  const button = screen.getByRole('button', { name: 'Son fişi bas' });
  fireEvent.click(button);
  await tick(200);
  fireEvent.click(button);
  await tick();
  expect(kitchenPost).toHaveBeenCalledOnce();
  expect(button).toBeDisabled();
  await tick(1800);
  fireEvent.click(button);
  await tick();
  expect(kitchenPost).toHaveBeenCalledTimes(2);
});

it('hesap fişinin iki kısayolu 200 ms içinde aynı fişi tekrarlamaz, diğer masa beklemez', async () => {
  const send = vi.fn().mockResolvedValue({});
  const api = {} as PosApi;
  const tools = (id: string) => <KitchenTools api={api} open toggle={() => {}} send={send}
    ticket={{ id } as Ticket} disabled={false} />;
  const view = render(tools('a'));
  fireEvent.click(screen.getByText('Hesap yazdır'));
  await tick(200);
  fireEvent.click(screen.getByText('Hesap fişi'));
  await tick();
  expect(send).toHaveBeenCalledOnce();
  view.rerender(tools('b'));
  fireEvent.click(screen.getByText('Hesap fişi'));
  await tick();
  expect(send).toHaveBeenCalledTimes(2);
  view.rerender(tools('a'));
  expect(screen.getByText('Hesap yazdır')).toBeDisabled();
  await tick(1800);
  expect(screen.getByText('Hesap yazdır')).toBeEnabled();
});

it('mutfak yetkisi kalkınca kartları gizler, kasanın eşlemesini korur ve sorguyu durdurur', async () => {
  const get = vi.spyOn(device, 'get').mockResolvedValue(state);
  const post = vi.spyOn(device, 'post');
  render(<KdsPage />);
  await tick();
  expect(screen.getAllByText(/Çorba/).length).toBeGreaterThan(0);
  get.mockRejectedValue(new ApiError(403, 'Kasa profilini değiştir', 'TERMINAL_ROLE'));
  event('kitchen');
  await tick();
  expect(screen.getByText('Mutfak için ayrı cihaz kullanın')).toBeVisible();
  expect(screen.queryByText(/Kasa profilini değiştir|Çorba/)).toBeNull();
  const count = get.mock.calls.length;
  await tick(65000);
  expect(get).toHaveBeenCalledTimes(count);
  expect(post).not.toHaveBeenCalled();
  expect(readTerminalToken()).toBe('deneme');
});

it('tarayıcı çevrimiçi kalsa da kasa bağlantısı kopunca telefon girişi durur ve kendiliğinden başlamaz', async () => {
  const home = { terminal: { id: 'd', name: 'Kasa' }, staff: [] } as unknown as TerminalHome;
  const qr = vi.fn(async () => ({ token: 'kod', expiresAt: new Date(Date.now() + 30000).toISOString(), svg: '<svg/>' }));
  const consume = vi.fn(async () => ({ pending: true }));
  const api = { qr, consume } as unknown as PosApi;
  const props = { home, api, login: vi.fn(), onSession: vi.fn(), onFatal: vi.fn() };
  const pin = (active: boolean) => <MemoryRouter><PinScreen {...props} offline={{ active, available: {} }} /></MemoryRouter>;
  const view = render(pin(false));
  fireEvent.click(screen.getByRole('button', { name: 'Telefonla giriş' }));
  await tick();
  expect(screen.getByAltText('Terminal QR')).toBeVisible();
  view.rerender(pin(true));
  await tick(5000);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Telefonla giriş' })).toBeNull();
  view.rerender(pin(false));
  await tick(5000);
  expect(screen.getByRole('button', { name: 'Telefonla giriş' })).toBeVisible();
  expect(consume).not.toHaveBeenCalled();
  expect(qr).toHaveBeenCalledTimes(1);
});

it('Hazır işlemi sırasında mutfak yetkisi kalkarsa kartları gizler ve tekrar sorgulamaz', async () => {
  const get = vi.spyOn(device, 'get').mockResolvedValue(state);
  const post = vi.spyOn(device, 'post').mockRejectedValue(new ApiError(403, 'Erişim yok', 'TERMINAL_ROLE'));
  render(<KdsPage />);
  await tick();
  expect(streamSignal.aborted).toBe(false);
  const before = get.mock.calls.length;
  fireEvent.click(screen.getByText('Hazır'));
  await tick();
  expect(screen.getByText('Mutfak için ayrı cihaz kullanın')).toBeVisible();
  expect(screen.queryByText(/Çorba/)).toBeNull();
  expect(streamSignal.aborted).toBe(true);
  await tick(65000);
  expect(post).toHaveBeenCalledTimes(1);
  expect(get).toHaveBeenCalledTimes(before);
  expect(readTerminalToken()).toBe('deneme');
});

it.each(['foreign', 'local', 'hidden'])('ikinci ekran yalnız son başarılı ödemenin dövizini yayınlar (%s)', async mode => {
  const sent = vi.fn();
  vi.stubGlobal('BroadcastChannel', class { postMessage = sent; close = vi.fn(); });
  vi.spyOn(window, 'open').mockReturnValue(null);
  const background = { showTicket: mode !== 'hidden', slides: [], business: { name: 'Kafe' }, wifi: [] };
  const api = {
    kitchenGet: async (path: string) => path === 'customer-display/local' ? background : {},
    kitchenPost: async () => ({}), streamHeaders: () => ({}),
  } as unknown as PosApi;
  const foreign = { code: 'USD', rate: 0.9, amount: 2000 };
  const ticket = { id: 't', number: 7, total: 1800, lines: [], payments: [
    { status: 'SUCCESS', foreign: { ...foreign, extra: 'özel' }, takenByName: 'gizli' },
    { status: 'VOIDED', foreign: { ...foreign, amount: 5000 } },
    ...(mode === 'local' ? [{ status: 'SUCCESS' }] : []),
  ] } as unknown as Ticket;
  function Sale({ unit }: { unit: string }) {
    useKitchenTicket(api, ticket, false, ticket, unit);
    return <button onClick={useStationEvents().second}>İkinci pencere</button>;
  }
  const view = (unit: string) => <KitchenEvents api={api} settings={{} as PosSettingsValues} currency="TRY"><Sale unit={unit} /></KitchenEvents>;
  const { rerender } = render(view('TRY'));
  fireEvent.click(screen.getByText('İkinci pencere'));
  await tick(2200);
  expect(sent.mock.calls.at(-1)?.[0].currency).toBe('TRY');
  sent.mockClear();
  rerender(view('EUR'));
  const message = sent.mock.calls.at(-1)?.[0];
  expect(message?.currency).toBe('EUR');
  expect(message.cart?.foreign).toEqual(mode === 'foreign' ? foreign : undefined);
  if (mode === 'hidden') expect(message).not.toHaveProperty('cart');
  expect(JSON.stringify(message)).not.toContain('gizli');
});

it('mutfak yenilenemediğinde eski toplamı gizler, yeniden bağlandığında iptali ve kaldırılan kartı düşer', async () => {
  const second = { ...order, id: 'ikinci', number: '16', items: [{ ...item, id: 'b', quantity: 3 }] };
  const third = { ...order, id: 'üçüncü', number: '17', items: [{ ...item, id: 'c', quantity: 4 }] };
  const get = vi.spyOn(device, 'get').mockResolvedValue({ ...state, orders: [order, second, third] });
  const post = vi.spyOn(device, 'post');
  render(<KdsPage />);
  await tick();
  fireEvent.click(screen.getByRole('button', { name: 'Hazırlık listesi' }));
  const summary = () => screen.queryByRole('region', { name: 'Hazırlık listesi' });
  expect(summary()).toHaveTextContent('#16');
  expect(screen.getByText('Görünen kartlarda hazırlanacak ürün · 9')).toBeVisible();
  silent = true;
  get.mockRejectedValue(new Error('Okuma başarısız'));
  await tick(8000);
  expect(screen.getByText(/Bağlantı yok/)).toBeVisible();
  expect(summary()).toBeNull();
  expect(screen.getByText(/Son okunan kartlar/)).toBeVisible();
  for (const button of screen.getAllByRole('button', { name: /^(Tümü hazır|Başla|Hazır|Hazırlamaya başla)$/ })) {
    expect(button).toBeDisabled();
    fireEvent.click(button);
  }
  expect(screen.queryByText(/Görünen kartlarda hazırlanacak ürün/)).toBeNull();
  get.mockResolvedValue({ ...state, orders: [order, { ...second, remoteCancelled: true }] });
  await tick(6000);
  expect(screen.getByText('Görünen kartlarda hazırlanacak ürün · 2')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Tümü hazır' })).toBeEnabled();
  expect(summary()).toHaveTextContent('#15');
  expect(summary()).not.toHaveTextContent(/#16|#17/);
  expect(screen.getByText('Platform iptali · Hazırlamayın')).toBeVisible();
  event('hello');
  await tick();
  get.mockResolvedValue({ ...state, orders: [], removed: [order.id] });
  event('kitchen');
  await tick();
  expect(summary()).toBeNull();
  expect(screen.getByText('Görünen kartlarda hazırlanacak ürün · 0')).toBeVisible();
  expect(post).not.toHaveBeenCalled();
});

it.each(['geç başarı', 'geç hata'])('ikinci ekranda eski ayar yanıtı yeni gizlilik seçimini değiştirmez · %s', async result => {
  const sent = vi.fn();
  vi.stubGlobal('BroadcastChannel', class { postMessage = sent; close = vi.fn(); });
  vi.spyOn(window, 'open').mockReturnValue(null);
  const background = { showTicket: true, slides: [], business: { name: 'Kafe' }, wifi: [] };
  let finish!: () => void;
  const slow = new Promise<void>(resolve => { finish = resolve; });
  const local = vi.fn().mockImplementationOnce(async () => {
    await slow;
    if (result === 'geç hata') throw new Error('Bağlantı koptu');
    return background;
  }).mockResolvedValue({ ...background, showTicket: false });
  const api = {
    kitchenGet: async (path: string) => path === 'customer-display/local' ? local() : {},
    kitchenPost: async () => ({}), streamHeaders: () => ({}),
  } as unknown as PosApi;
  const ticket = { id: 't', number: 7, lines: [] } as unknown as Ticket;
  function Sale() {
    useKitchenTicket(api, ticket, false, null);
    return <button onClick={useStationEvents().second}>İkinci pencere</button>;
  }
  render(<KitchenEvents api={api} settings={{} as PosSettingsValues}><Sale /></KitchenEvents>);
  fireEvent.click(screen.getByText('İkinci pencere'));
  await tick(16_100);
  expect(local).toHaveBeenCalledTimes(2);
  expect(sent).toHaveBeenLastCalledWith(expect.objectContaining({ mode: 'IDLE' }));
  sent.mockClear();
  finish();
  await tick(2200);
  expect(sent).toHaveBeenCalled();
  for (const [message] of sent.mock.calls) {
    expect(message).toMatchObject({ mode: 'IDLE' });
    expect(message).not.toHaveProperty('cart');
  }
});

it('"Mutfak ve fiş" penceresi, yazıcı uyarısı ve çekmece terminalin dilinde', async () => {
  localStorage.setItem('ik.pos.language', 'de');
  const station = { streamHeaders: () => ({}), streamFetch: fetch, kitchenPost: vi.fn(async () => ({ ok: false, error: 'Yazıcıya ulaşılamıyor.' })), kitchenGet: vi.fn(async (path: string) => path === 'print/status'
    ? { printers: [], indicator: { bridge: { label: 'Köprü yok' } }, warnings: ['Bar: 2 fiş basılamadı (Yazıcıda kağıt bitti.).'], canOpenDrawer: true }
    : path === 'waiter-calls' ? { calls: [{ id: 'c', status: 'OPEN', tableId: 'm', tableName: 'Masa 4', kindLabel: 'Hesap' }] } : {}) };
  const summary = { ticketId: 't', courseNames: ['Başlangıç'], coursesEnabled: true, callNumberMode: 'OFF', courses: [{ number: 1, name: 'Başlangıç', status: 'HELD', pending: 2, ready: false }],
    lines: [{ lineId: 'l', name: 'Çorba', quantity: 1, course: 2, status: 'READY', sent: true }] } as unknown as Summary;
  try {
    render(<LanguageScope.Provider value={{ id: '', languages: ['tr', 'de'] }}><KitchenEvents api={station as never} settings={{ waiterCalls: true } as never}>
      <KitchenTools api={station as never} open toggle={() => {}} send={vi.fn()} ticket={{ id: 't', tableId: 'm', number: 1 } as Ticket} summary={summary} disabled={false} />
    </KitchenEvents></LanguageScope.Provider>);
    await tick();
    const page = document.body;
    for (const text of ['Keine Druckbrücke', 'Bar: 2 Bons nicht gedruckt (Der Drucker hat kein Papier mehr.).', '1. Başlangıç · 2 wartend', 'Alles senden', 'Anfordern: Rechnung', 'Übernehmen', 'Masa 4 · Rechnung', 'Gang 2'])
      expect(page).toHaveTextContent(text);
    fireEvent.click(screen.getAllByRole('button', { name: 'Kassenlade öffnen', hidden: true })[0]);
    fireEvent.click([...screen.getByRole('textbox', { name: 'Notiz' }).closest('[role=dialog]')!.querySelectorAll('button')].at(-1)!);
    await tick();
    expect(page).toHaveTextContent('Der Drucker ist nicht erreichbar.');
    expect(page.textContent).not.toMatch(/marş|Yazıcı|Çekmece|Kapat|gönder|bekliyor/i);
  } finally { localStorage.removeItem('ik.pos.language'); }
});
