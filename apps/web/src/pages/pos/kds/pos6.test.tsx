import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { contrastRatio, POS_BOARD_COLORS, POS_KDS_NIGHT } from '../../../design/tokens';
import { writeTerminalToken } from '../../../lib/posTerminal';
import { BoardPage } from '../board/BoardPage';
import { CustomerDisplayPage } from '../display/CustomerDisplayPage';
import { device } from '../deviceScreen';
import { KgDialog } from '../QuantityDialogs';
import { KitchenEvents, KitchenTools, type Summary } from './TerminalKitchen';
import type { PosApi } from '../posApi';
import type { Ticket } from '../../../lib/pos';
import { KdsPage } from './KdsPage';

const item = { id: 'kalem', quantity: 2, name: 'Çorba', version: 3, status: 'SENT', detail: [{ name: 'Acısız' }] };
const order = { id: 'kart', number: '15', ageSec: 305, stationId: 's', items: [item] };
const state = {
  screens: [], stations: [{ id: 's', name: 'Sıcak', warnMinutes: 4, targetMinutes: 9 }],
  orders: [order], heldCourses: [], notifications: [], cursor: 20, counters: { active: 1, done: 0 },
};
let event: (type: string, data?: unknown) => void;
let silent: boolean;
const tick = async (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-06-01T12:00:00Z'));
  writeTerminalToken('deneme');
  silent = false;
  vi.stubGlobal('fetch', vi.fn(async (_path: string, { signal }: { signal: AbortSignal }) => new Response(new ReadableStream({
    start(controller) {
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

it('8 saniye sessizlikte kopar, 6 saniyede tam sorgular ve dönüşte yalnız değişen kartı birleştirir', async () => {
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
  expect(get).toHaveBeenLastCalledWith('/pos/kds/state?view=active');
  get.mockResolvedValue({ ...state, orders: [{ ...order, id: 'ikinci', number: '16' }] });
  event('hello');
  await tick();
  expect(screen.queryByText(/Bağlantı yok/)).toBeNull();
  expect(screen.getByText('#15')).toBeVisible();
  expect(screen.getByText('#16')).toBeVisible();
  get.mockResolvedValue({ ...state, orders: [], removed: ['kart'] });
  event('kitchen');
  await tick();
  expect(screen.queryByText('#15')).toBeNull();
  expect(screen.getByText('#16')).toBeVisible();
});

it('kalem ve seçenekleri gösterir, hazır ve beş saniyelik geri alma doğru sürümle gider', async () => {
  vi.spyOn(device, 'get').mockResolvedValue(state);
  const post = vi.spyOn(device, 'post').mockResolvedValue({ item: { ...item, version: 4, status: 'READY' } });
  render(<KdsPage />);
  await tick();
  expect(screen.getByText('Acısız')).toBeVisible();
  fireEvent.click(screen.getByText('Hazır'));
  await tick();
  expect(post).toHaveBeenCalledWith('/pos/kds/items/kalem/status', { status: 'READY', version: 3 });
  fireEvent.click(screen.getByText('Geri al'));
  await tick();
  expect(post).toHaveBeenLastCalledWith('/pos/kds/items/kalem/status', { status: 'SENT', version: 4 });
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
    print: { pending: 1, printed: 0, failed: 1, noBridge: true, failures: [{ id: 'x', errorCode: 'PAPER_OUT', printerName: 'Kasa' }] },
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
  expect(retry).toHaveBeenCalledWith('print/jobs/x/retry');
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
