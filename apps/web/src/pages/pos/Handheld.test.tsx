import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { HandheldSettings, useKeepScreen, useSalesManifest } from './Handheld';
import { SaleCamera } from './SaleCamera';
import { useBarcode } from './useBarcode';

import { CacheProvider } from '@emotion/react';
import { ThemeProvider } from '@mui/material/styles';
import { freshEmotionCache } from '../../test/emotion';
import { fakeApi } from '../../test/fakeApi';
import { makeTheme } from '../../theme';
import { POS_SESSION_KEY, POS_TERMINAL_KEY } from '../../lib/posTerminal';
import { DEFAULT_SETTINGS } from '../../lib/posFloor';
import { PosScreen } from './PosScreenPage';
import { translate } from './terminalWords';

const stop = vi.fn();
const applyConstraints = vi.fn(async () => undefined);
const track = { stop, applyConstraints, getCapabilities: () => ({ torch: true }) };
const stream = { getTracks: () => [track], getVideoTracks: () => [track] };
const acquire = vi.fn(async () => stream);
const detect = vi.fn(async (): Promise<{ rawValue: string }[]> => []);
const options = vi.fn();
const vibrate = vi.fn();
let now: number;
beforeEach(() => {
  now = Date.parse('2026-06-10T00:00:00Z');
  vi.clearAllMocks();
  vi.spyOn(Date, 'now').mockImplementation(() => now);
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: acquire }, vibrate, onLine: true, language: 'tr-TR', userAgent: 'test' });
  vi.stubGlobal('BarcodeDetector', class {
    constructor(o: unknown) { options(o); }
    detect = detect;
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  localStorage.clear();
  sessionStorage.clear();
});

function mount(market = false) {
  const scan = vi.fn();
  render(<SaleCamera disabled={false} market={market} onScan={scan} />);
  fireEvent.click(screen.getByLabelText('Barkod okut'));
  return scan;
}

it('F·K-01/07–10,12–13,17–31 · arka kamera, biçimler, fener, dil ve kapatınca izleri bırakma', async () => {
  mount();
  expect(await screen.findByText(/çerçeveye/)).toBeVisible();
  expect(acquire).toHaveBeenCalledWith({ video: { facingMode: { ideal: 'environment' } }, audio: false });
  expect(options).toHaveBeenCalledWith({ formats: ['qr_code', 'ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'code_93', 'itf', 'codabar', 'data_matrix', 'pdf417'] });
  fireEvent.click(await screen.findByText('Feneri aç'));
  expect(applyConstraints).toHaveBeenCalledWith({ advanced: [{ torch: true }] });
  fireEvent.click(await screen.findByText('Feneri kapat'));
  expect(applyConstraints).toHaveBeenCalledWith({ advanced: [{ torch: false }] });
  fireEvent.click(screen.getByText('EN'));
  fireEvent.click(await screen.findByText('Close'));
  expect(stop).toHaveBeenCalledTimes(1);
});

it('F·K-01/10–11 · izin reddinden ayar yönergesiyle yeniden deneme', async () => {
  acquire.mockRejectedValueOnce(Object.assign(new Error(), { name: 'NotAllowedError' }));
  mount();
  fireEvent.click(await screen.findByText('Kamera ayarları'));
  expect(screen.getByText(/site ayarlarını/)).toBeVisible();
  fireEvent.click(screen.getByText('Tekrar dene'));
  expect(await screen.findByText('Feneri aç')).toBeVisible();
  expect(acquire).toHaveBeenCalledTimes(2);
});

it('B·S5/04–05, F·K-01/14–16,20 · aynı kareden tek ürün, bir saniye sonra tekrar okutma', async () => {
  detect.mockResolvedValue([{ rawValue: '0012\r\n34' }]);
  const scan = mount(true);
  await waitFor(() => expect(scan).toHaveBeenCalledWith('001234'));
  expect(vibrate).toHaveBeenCalledWith(80);
  expect(stop).toHaveBeenCalledTimes(1);
  now += 900;
  fireEvent.click(screen.getByLabelText('Tekrar okut'));
  await waitFor(() => expect(detect.mock.calls.length).toBeGreaterThan(1));
  expect(scan).toHaveBeenCalledTimes(1);
  now += 100;
  await waitFor(() => expect(scan).toHaveBeenCalledTimes(2));
  expect(stop).toHaveBeenCalledTimes(2);
  detect.mockResolvedValue([]);
});

it('F·K-01/13–15 · geç gelen kamera izni satışa dönüşmez', async () => {
  let release!: (s: typeof stream) => void;
  acquire.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
  const scan = mount();
  await waitFor(() => expect(acquire).toHaveBeenCalled());
  fireEvent.click(screen.getByText('Kapat'));
  await act(async () => release(stream));
  expect(stop).toHaveBeenCalledTimes(1);
  expect(scan).not.toHaveBeenCalled();
});

it('Y-19 · birden çok veya geçersiz barkod satışa gitmez, sekme gizlenince kamera kapanır', async () => {
  detect.mockResolvedValueOnce([{ rawValue: '001' }, { rawValue: '002' }]).mockResolvedValueOnce([{ rawValue: 'ab#1' }]);
  const scan = mount();
  expect(await screen.findByText(/Birden çok barkod/)).toBeVisible();
  expect(await screen.findByText(/Ürün barkodu okunamadı/)).toBeVisible();
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
  fireEvent(document, new Event('visibilitychange'));
  expect(stop).toHaveBeenCalledTimes(1);
  expect(scan).not.toHaveBeenCalled();
});

it('Y-19 · okuyucusuz tarayıcıda kamera önermez', () => {
  vi.stubGlobal('BarcodeDetector', undefined);
  render(<SaleCamera disabled={false} market={false} onScan={vi.fn()} />);
  expect(screen.queryByLabelText('Barkod okut')).toBeNull();
});

it('B·S5/05 · market kipinde 150 ms içindeki okuyucu satırları birleşir, kapatılınca bekleyen okuma düşer', () => {
  vi.useFakeTimers();
  const scan = vi.fn();
  const hook = renderHook(() => useBarcode(scan, true, true));
  for (const key of ['0', '1', 'Enter', '2', '3', 'Enter']) fireEvent.keyDown(window, { key });
  vi.advanceTimersByTime(149);
  expect(scan).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(scan).toHaveBeenCalledWith('0123');
  for (const key of ['1', '2', 'Enter']) fireEvent.keyDown(window, { key });
  hook.unmount();
  vi.advanceTimersByTime(150);
  expect(scan).toHaveBeenCalledTimes(1);
});

it('Y-18, F·K-01/36,38,39 · satış manifesti, serbest yön, ekran kilidini gizlenince bırakma', async () => {
  expect(JSON.parse(readFileSync('public/satis.webmanifest', 'utf8'))).toMatchObject({ orientation: 'any', start_url: '/satis' });
  const link = document.createElement('link');
  link.rel = 'manifest';
  link.href = '/manifest.webmanifest';
  document.head.append(link);
  const release = vi.fn(async () => undefined);
  const request = vi.fn(async () => ({ release }));
  const lock = vi.fn(async () => undefined);
  const unlock = vi.fn();
  vi.stubGlobal('screen', { orientation: { lock, unlock } });
  vi.stubGlobal('navigator', { wakeLock: { request }, userAgent: 'test' });
  const hook = renderHook(() => { useSalesManifest(); useKeepScreen(''); });
  expect(link.href).toContain('/satis.webmanifest');
  render(<HandheldSettings close={() => undefined} />);
  fireEvent.click(screen.getByText('Dikey'));
  fireEvent.click(screen.getByText('Yatay'));
  fireEvent.click(screen.getByText('Serbest'));
  expect(lock.mock.calls).toEqual([['portrait'], ['landscape']]);
  expect(unlock).toHaveBeenCalled();
  fireEvent.click(screen.getByText('Ekranı açık tut'));
  await waitFor(() => expect(request).toHaveBeenCalledWith('screen'));
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
  fireEvent(document, new Event('visibilitychange'));
  expect(release).toHaveBeenCalledTimes(1);
  hook.unmount();
  expect(link.href).toContain('/manifest.webmanifest');
  link.remove();
});

it('F·K-01/19 · tarayıcı sekiz terminal dilinde açılır', () => {
  for (const lang of ['tr', 'nl', 'ru', 'uz', 'pl', 'ro', 'sr'] as const) {
    for (const word of ['Scan barcode', 'Scan again', 'Camera settings', 'Retry', 'Torch on', 'Torch off']) {
      expect(translate(lang, 'Türkçe', word)).not.toBe(word);
    }
  }
  expect(translate('en', 'Barkod okut', 'Scan barcode')).toBe('Scan barcode');
});

it('F·K-01/15 · satış ekranında kamera adisyona okunan ürün için tek ekleme komutu gönderir', async () => {
  const terminal = { id: 'term', name: 'Kasa', branchName: 'Şube', businessName: 'Örnek', timezone: 'Europe/Istanbul', currency: 'TRY' };
  const staff = { membershipId: 'u', name: 'Görevli', initials: 'G', locked: false };
  const settings = { role: 'CASHIER', roleLabel: 'Kasa', profile: null, bridge: null, source: {}, version: 'v',
    settings: { ...DEFAULT_SETTINGS, tableSales: false, quickSales: true, startPage: 'QUICK' } };
  const ticket = { id: 't', number: 1, status: 'OPEN', version: 1, orderType: 'TAKEAWAY', openedAt: new Date(now).toISOString(),
    openedByName: staff.name, terminalName: 'Kasa', businessDate: '2026-06-10', total: 0, taxTotal: 0, paidTotal: 0, itemCount: 0, lines: [], payments: [] };
  const item = { id: 'p', categoryId: 'c', name: 'Çay', barcode: '001234', price: 500, taxRateBp: 1000, kind: 'ITEM', groupIds: [], slots: [] };
  const api = fakeApi({
    'GET /pos/terminal': { terminal, staff: [staff], settings },
    'GET /pos/session': { terminal, staff }, 'GET /pos/terminal/settings': settings,
    'GET /pos/menu/terminal': { terminal, version: 'v', categories: [{ id: 'c', name: 'İçecek' }], items: [item], optionGroups: [], notePresets: [], paymentMethods: [] },
    'GET /pos/tickets': [], 'POST /pos/tickets': { ticket, duplicate: false },
    'POST /pos/tickets/t/commands': { ticket: { ...ticket, total: 500, version: 2, itemCount: 1,
      lines: [{ ...item, menuItemId: 'p', unitPrice: 500, quantity: 1, total: 500, children: [] }] }, duplicate: false },
  });
  localStorage.setItem(POS_TERMINAL_KEY, 'ipt_device');
  sessionStorage.setItem(POS_SESSION_KEY, JSON.stringify({ sessionToken: 'pss_test', expiresAt: new Date(now + 3600000).toISOString(), staff }));
  const fetchImpl: typeof fetch = async (input, init) => String(input).endsWith('/pos/stream') ? new Response('{}', { status: 404 }) : api.fetchImpl(input, init);
  render(<CacheProvider value={freshEmotionCache()}><ThemeProvider theme={makeTheme('light')}>
    <PosScreen fetchImpl={fetchImpl} retryDelays={[5]} />
  </ThemeProvider></CacheProvider>);
  detect.mockResolvedValueOnce([{ rawValue: '001234' }]);
  await screen.findByText('Çay');  await waitFor(() => expect(screen.getByLabelText('Barkod okut')).toBeEnabled());  fireEvent.click(screen.getByLabelText('Barkod okut'));
  await waitFor(() => expect(api.calls.filter(c => c.path === '/pos/tickets/t/commands').map(c => c.body))
    .toEqual([expect.objectContaining({ type: 'ADD_ITEM', menuItemId: 'p' })]));
  expect(await screen.findByLabelText('Tekrar okut')).toBeVisible();
});
