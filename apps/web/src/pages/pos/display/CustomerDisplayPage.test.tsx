import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { writeTerminalToken } from '../../../lib/posTerminal';
import { device } from '../deviceScreen';
import { CustomerDisplayPage } from './CustomerDisplayPage';
import { DEFAULT_DESIGN, DisplayStage, displayColors } from './DisplayStage';

const serverNow = '2027-02-18T12:00:00Z';
const photo = { id: '1', kind: 'IMAGE', title: 'Yeni menü', durationSec: 3, url: '/pos/slides/files/1.jpg' };
const film = { id: '2', kind: 'VIDEO', title: 'Fırın', durationSec: 5, url: '/pos/slides/files/2.mp4' };
const state = { mode: 'IDLE', serverNow, business: { name: 'Karaali', hasLogo: false }, slides: [photo, film], wifi: [] };
const tick = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

beforeEach(() => {
  vi.useFakeTimers();
  writeTerminalToken('test');
  vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})));
});
afterEach(() => {
  writeTerminalToken(null);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('slayttan sessiz videoya geçer ve hatalı kaynakları atlayıp işletme adına döner', async () => {
  vi.spyOn(device, 'get').mockResolvedValue({ ...state, design: { ...DEFAULT_DESIGN, layout: 'SPLIT' } });
  render(<CustomerDisplayPage />);
  await tick();
  expect(screen.getByAltText(photo.title)).toBeVisible();
  await tick(3000);
  const video = screen.getByLabelText(film.title);
  expect(video).toHaveAttribute('autoplay');
  expect(video).toHaveAttribute('playsinline');
  expect(video).toHaveProperty('muted', true);
  fireEvent.error(video);
  fireEvent.error(screen.getByAltText(photo.title));
  expect(screen.getByText('Karaali')).toBeVisible();
  expect(screen.queryByText(photo.title)).toBeNull();
  expect(screen.queryByLabelText(film.title)).toBeNull();
  await tick(60000);
  expect(screen.getByLabelText(film.title)).toBeVisible();
});

it('gösterim bitişini sunucu saatine göre uygular, fiyatlı ürün görsel olmadan da kalır', async () => {
  vi.spyOn(device, 'get').mockResolvedValue({ ...state, slides: [
    { ...photo, endsAt: '2027-02-18T12:00:01Z' },
    { id: 'p', kind: 'PRODUCT', durationSec: 10, product: { name: 'Pide', price: 17500 } },
  ] });
  render(<CustomerDisplayPage />);
  await tick();
  expect(screen.getByAltText(photo.title)).toBeVisible();
  await tick(1000);
  expect(screen.queryByAltText(photo.title)).toBeNull();
  expect(screen.getByText('Pide')).toBeVisible();
  expect(screen.getByText(/175/)).toBeVisible();
});

it('yalnız logo ve mesaj kipinde video yüklemez, logo gizlenebilir ve yazı zemine uyum sağlar', () => {
  const props = { name: 'Karaali', logo: <img alt="Logo" />, slide: film };
  const design = { ...DEFAULT_DESIGN, layout: 'LOGO' as const, welcome: 'Hoş geldiniz' };
  const view = render(<DisplayStage {...props} design={design} />);
  expect(screen.getByAltText('Logo')).toBeVisible();
  expect(screen.getByText('Hoş geldiniz')).toBeVisible();
  expect(screen.queryByLabelText(film.title)).toBeNull();
  view.rerender(<DisplayStage {...props} design={{ ...design, showLogo: false }} />);
  expect(screen.queryByAltText('Logo')).toBeNull();
  expect(displayColors('#ffffdd').color).toBe('#000000');
  expect(displayColors('#100011').color).toBe('#ffffff');
});

it('ödeme karekodu önceliklidir, adisyon kalır ve süre sonunda medya devam eder', async () => {
  vi.spyOn(device, 'get').mockResolvedValue({
    ...state, mode: 'PAYING',
    qr: { image: 'data:image/png;base64,AA==', expiresAt: '2027-02-18T12:00:01Z' },
    cart: { number: 32, total: 1000, remaining: 700, lines: [{ id: '1', name: 'Pide', quantity: 1, net: 1000 }] },
  });
  render(<CustomerDisplayPage />);
  await tick();
  expect(screen.getByAltText('Ödeme karekodu')).toBeVisible();
  expect(screen.queryByAltText(photo.title)).toBeNull();
  expect(screen.getByText(/Ödenecek/)).toBeVisible();
  await tick(1000);
  expect(screen.getByText(/Pide/)).toBeVisible();
  expect(screen.getByAltText(photo.title)).toBeVisible();
  expect(screen.queryByAltText('Ödeme karekodu')).toBeNull();
});

it('adisyon olayı olmadan başlayan yeni kampanyayı düzenli aralıkla getirir', async () => {
  let send!: (event: string) => void;
  vi.stubGlobal('fetch', vi.fn(async () => new Response(new ReadableStream({
    start(controller) {
      send = event => controller.enqueue(new TextEncoder().encode('event: ' + event + '\ndata: {}\n\n'));
      send('hello');
    },
  }))));
  const get = vi.spyOn(device, 'get').mockResolvedValue({ ...state, slides: [] });
  render(<CustomerDisplayPage />);
  await tick();
  expect(screen.queryByAltText(photo.title)).toBeNull();
  get.mockResolvedValue(state);
  await tick(15000);
  send('ping');
  await tick();
  expect(screen.getByAltText(photo.title)).toBeVisible();
});

it.each(['PAYING', 'DONE'])('müşteri toplamı ve döviz ödemesini işletme biriminde gösterir (%s)', async mode => {
  vi.spyOn(device, 'get').mockResolvedValue({ ...state, mode, currency: 'USD', changeDue: 250,
    cart: { number: 9, total: 1000, remaining: 500, foreign: { code: 'EUR', rate: 1.25, amount: 1000 },
      lines: [{ id: 'p', quantity: 1, name: 'Kahve', net: 1000 }] } });
  render(<CustomerDisplayPage />);
  await tick();
  expect(screen.getByText(/Toplam/)).toHaveTextContent('$10,00');
  expect(screen.getByText(/Son ödeme/)).toHaveTextContent('€10,00');
  expect(screen.getByText(/Son ödeme/)).toHaveTextContent('$12,50');
  expect(screen.getByText(/Son ödeme/)).toHaveTextContent('1 EUR = 1,25 USD');
  expect(screen.getByText(mode === 'DONE' ? /Para üstü/ : /Ödenecek/)).toHaveTextContent(mode === 'DONE' ? '$2,50' : '$5,00');
  expect(document.body.textContent).not.toContain('₺');
});

it('slayttaki ürün fiyatı işletmenin para birimini kullanır', async () => {
  vi.spyOn(device, 'get').mockResolvedValue({ ...state, currency: 'EUR', slides: [
    { id: 'p', kind: 'PRODUCT', durationSec: 10, product: { name: 'Pide', price: 17500 } },
  ] });
  render(<CustomerDisplayPage />);
  await tick();
  expect(screen.getByText(/175,00/)).toHaveTextContent('€175,00');
});
