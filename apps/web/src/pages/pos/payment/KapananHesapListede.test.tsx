/**
 * Hesabı başka kasa çevrimiçi kapattı, hemen ardından internet gitti. Açık hesap listesi canlı bildirimle
 * tazelenmezse bu kasa kapanmış hesabı eski listeden açıp yeniden tahsil eder.
 */
import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';

import { Snapshots } from '../offline/snapshots';
import { ITEM_CAY, offlineServer, renderPos, terminalOps } from '../offlineTestKit';

afterEach(() => {
  sessionStorage.clear();
  localStorage.clear();
});

async function acilis() {
  const srv = offlineServer({ replay: true });
  const sunucu = srv.fetchImpl;
  const id = crypto.randomUUID();
  await sunucu('/api/pos/tickets', { method: 'POST', body: JSON.stringify({ id, clientOpId: crypto.randomUUID() }) });
  srv.otherDevice(id, { type: 'ADD_ITEM', menuItemId: ITEM_CAY, quantity: 1 });
  let akis!: ReadableStreamDefaultController<Uint8Array>;
  /** Doluysa bir sonraki liste yanıtı, okunduktan sonra bu söz bitene kadar yolda bekler. */
  const yol: { bekle: Promise<void> | null; bekleyen: number } = { bekle: null, bekleyen: 0 };
  srv.fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).endsWith('/pos/stream') && !srv.net.down) {
      return new Response(new ReadableStream<Uint8Array>({ start: (c) => { akis = c; } }), { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
    }
    const res = await sunucu(input, init);
    if (/\/pos\/tickets(\?|$)/.test(String(input)) && (init?.method ?? 'GET') === 'GET' && yol.bekle) {
      const b = yol.bekle;
      yol.bekle = null;
      yol.bekleyen++;
      await b;
    }
    return res;
  }) as typeof fetch;
  const { unmount } = renderPos(srv, { signedIn: true });
  await screen.findByRole('button', { name: 'Bekleyenler (1)' }, { timeout: 20_000 });
  await waitFor(() => expect(akis).toBeTruthy());
  const olay = () => act(() => akis.enqueue(new TextEncoder().encode(`event: ticket\ndata: ${JSON.stringify({ ticketId: id, version: srv.tickets.get(id)!.version })}\n\n`)));
  const kapat = () => { const t = srv.tickets.get(id)!; srv.tickets.set(id, { ...t, status: 'PAID', version: t.version + 1 }); };
  return { srv, yol, olay, kapat, unmount };
}

it('başka kasanın kapattığı hesap canlı bildirimle listeden düşer, kesintide yeniden açılamaz', async () => {
  const { srv, olay, kapat } = await acilis();
  kapat();
  olay();
  await screen.findByRole('button', { name: 'Bekleyenler (0)' }, { timeout: 5_000 });
  srv.net.down = true;
  await screen.findByRole('button', { name: /^Bağlantı: Çevrimdışı/ }, { timeout: 20_000 });
  expect(screen.getByRole('button', { name: 'Bekleyenler (0)' })).toBeInTheDocument();
}, 60_000);

it('geç gelen eski liste yanıtı kapanmış hesabı geri getirmez', async () => {
  const { yol, olay, kapat } = await acilis();
  let birak!: () => void;
  yol.bekle = new Promise<void>((r) => { birak = r; });
  olay();
  await waitFor(() => expect(yol.bekleyen).toBe(1), { timeout: 5_000 });
  kapat();
  olay();
  await screen.findByRole('button', { name: 'Bekleyenler (0)' }, { timeout: 5_000 });
  await act(async () => { birak(); await new Promise((r) => setTimeout(r, 300)); });
  expect(screen.getByRole('button', { name: 'Bekleyenler (0)' })).toBeInTheDocument();
}, 60_000);

it.each(['yanıt', 'kesinti'])('ekran kapandıktan sonra geciken %s eski kasanın listesini kullanmaz', async durum => {
  const { yol, olay, unmount } = await acilis();
  let bitir!: () => void;
  yol.bekle = new Promise<void>((resolve, reject) => {
    bitir = () => durum === 'kesinti' ? reject(new TypeError('Çevrimdışı')) : resolve();
  });
  olay();
  await waitFor(() => expect(yol.bekleyen).toBe(1), { timeout: 5_000 });
  unmount();
  const yaz = vi.spyOn(Snapshots.prototype, 'saveOpenTickets');
  const oku = vi.spyOn(Snapshots.prototype, 'openTickets');
  try {
    await act(async () => { bitir(); await new Promise(r => setTimeout(r, 300)); });
    expect(yaz).not.toHaveBeenCalled();
    expect(oku).not.toHaveBeenCalled();
  } finally {
    yaz.mockRestore();
    oku.mockRestore();
  }
}, 20_000);

it('bekleyenler penceresi kapanan kasanın yerel hesaplarına gecikmiş yanıtla bakmaz', async () => {
  const { yol, unmount } = await acilis();
  let birak!: () => void;
  yol.bekle = new Promise<void>(resolve => { birak = resolve; });
  await userEvent.click(screen.getByRole('button', { name: 'Bekleyenler (1)' }));
  await waitFor(() => expect(yol.bekleyen).toBe(1), { timeout: 5_000 });
  unmount();
  const yerel = vi.spyOn(Snapshots.prototype, 'visibleCached');
  const yaz = vi.spyOn(Snapshots.prototype, 'saveOpenTickets');
  try {
    await act(async () => { birak(); await new Promise(r => setTimeout(r, 300)); });
    expect(yerel).not.toHaveBeenCalled();
    expect(yaz).not.toHaveBeenCalled();
  } finally {
    yerel.mockRestore();
    yaz.mockRestore();
  }
}, 20_000);

it('müdürün izni geç gelince son satışlar açık kalır ve yeni kapsamla tekrar okunur', async () => {
  const can = { ...terminalOps().can, viewAllTickets: false, viewClosedTickets: true, viewPastTickets: true };
  const srv = offlineServer({ ops: { can } });
  let akis!: ReadableStreamDefaultController<Uint8Array>;
  const yenile = () => act(() => akis.enqueue(new TextEncoder().encode('event: settings\ndata: {"type":"settings"}\n\n')));
  const sunucu = srv.fetchImpl;
  let izinVer!: () => void;
  let ilkiniBitir!: () => void;
  const izin = new Promise<void>(resolve => { izinVer = resolve; });
  const ilk = new Promise<void>(resolve => { ilkiniBitir = resolve; });
  let okuma = 0;
  srv.fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://localhost');
    if (url.pathname.endsWith('/pos/stream')) {
      return new Response(new ReadableStream<Uint8Array>({ start: c => { akis = c; } }), { headers: { 'Content-Type': 'text/event-stream' } });
    }
    if (url.pathname.endsWith('/pos/terminal/ops') && can.viewAllTickets) await izin;
    if (url.pathname.endsWith('/pos/tickets') && url.searchParams.get('view') === 'RECENT' && ++okuma === 1) {
      await ilk;
      throw new TypeError('Eski istek kesildi');
    }
    return sunucu(input, init);
  }) as typeof fetch;
  renderPos(srv, { signedIn: true });
  try {
    const buttons = await screen.findAllByRole('button', { name: 'Son satışlar' }, { timeout: 10_000 });
    await userEvent.click(buttons[0]!);
    await waitFor(() => expect(okuma).toBe(1));
    await waitFor(() => expect(akis).toBeTruthy());
    can.viewAllTickets = true;
    yenile();
    await act(async () => { izinVer(); });
    const bos = 'Son 24 saatte kapanan satış yok.';
    await screen.findByText(bos, {}, { timeout: 5_000 });
    expect(okuma).toBe(2);
    await act(async () => { ilkiniBitir(); });
    expect(screen.getByText(bos)).toBeInTheDocument();
    can.viewClosedTickets = false;
    yenile();
    await waitFor(() => expect(screen.queryByText(bos)).toBeNull());
    expect(screen.queryAllByRole('button', { name: 'Son satışlar' })).toHaveLength(0);
    expect(okuma).toBe(2);
  } finally {
    izinVer();
    ilkiniBitir();
  }
}, 25_000);

it('kasaya dönüşte kaçan izin değişikliği son satışları kapatır ve tek okuma yapılır', async () => {
  const can = { ...terminalOps().can, viewClosedTickets: true };
  const srv = offlineServer({ ops: { can } });
  const sunucu = srv.fetchImpl;
  let istek = 0;
  srv.fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).endsWith('/pos/terminal/ops')) istek++;
    return sunucu(input, init);
  }) as typeof fetch;
  const ekran = renderPos(srv, { signedIn: true });
  const buttons = await screen.findAllByRole('button', { name: 'Son satışlar' }, { timeout: 10_000 });
  await userEvent.click(buttons[0]!);
  const bos = 'Son 24 saatte kapanan satış yok.';
  await screen.findByText(bos, {}, { timeout: 5_000 });
  const once = istek;
  expect(once).toBeGreaterThan(0);
  can.viewClosedTickets = false;
  const don = () => {
    window.dispatchEvent(new Event('blur'));
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('focus'));
  };
  await act(async () => { don(); });
  await waitFor(() => expect(screen.queryByText(bos)).toBeNull());
  expect(screen.queryAllByRole('button', { name: 'Son satışlar' })).toHaveLength(0);
  expect(istek).toBe(once + 1);
  ekran.unmount();
  await act(async () => { don(); });
  expect(istek).toBe(once + 1);
}, 25_000);
