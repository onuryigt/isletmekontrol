import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { PosApi } from '../posApi';
import { LanguageScope } from '../terminalLanguage';
import { DeliveryScreen } from './DeliveryScreen';
import { AddressBook } from './AddressBook';
import { OrderForm } from './OrderForm';
import type { Board } from './types';

beforeEach(() => localStorage.setItem('ik.pos.language', 'de'));
afterEach(() => localStorage.removeItem('ik.pos.language'));
const german = (node: React.ReactNode) => render(<LanguageScope.Provider value={{ id: '', languages: ['tr', 'de'] }}>{node}</LanguageScope.Provider>);

it('paket panosu Almanca görünür; hazır sebep çevrilir, kayda Türkçe gider', async () => {
  const at = '2027-01-10T16:30:00Z';
  const row = { id: 'd', number: 42, channel: 'GETIR', total: 12000, status: 'PENDING', age: 11, urgent: true, lines: [{ name: 'Deneme ürünü', quantity: 1, total: 12000 }],
    paymentChannel: 'CARD', timeline: [], promisedAt: at, courier: 'PLATFORM', nextActions: ['approve', 'reject'], reasons: ['Ürün tükendi', 'İşletmenin sebebi'] };
  const board = { orders: [row], counts: { ALL: 1, PENDING: 1, LATE: 0 }, labels: { GETIR: 'Getir' }, platforms: [{ platform: 'GETIR', state: 'OPEN' }], staff: [], couriers: [], urgent: [],
    branch: { phone: true, assign: true, requireMinutes: false }, timezone: 'Europe/Istanbul', canManage: true };
  const post = vi.fn(async (..._: unknown[]) => ({}));
  const api = { delivery: { get: async (path: string) => path === '/inbox' ? { calls: [], requests: [], tables: [] } : board, post, menu: async () => ({ items: [], optionGroups: [] }) } } as unknown as PosApi;
  german(<DeliveryScreen onFatal={() => false} onLock={vi.fn()} membershipId="m" courier={false} api={api} />);
  fireEvent.click((await screen.findAllByText(/#?42/))[0]);
  const reasons = await screen.findByLabelText(/Grund für Ablehnung/);
  expect(within(reasons).getByRole('option', { name: 'Artikel ausverkauft' })).toHaveValue('Ürün tükendi');
  expect(within(reasons).getByRole('option', { name: 'İşletmenin sebebi' })).toBeInTheDocument();
  expect(document.body.textContent).not.toMatch(/Reddet|Onayla|Sipariş|Hazırlama|Bekle/);
  fireEvent.change(reasons, { target: { value: 'Ürün tükendi' } });
  fireEvent.click(screen.getByRole('button', { name: 'Ablehnen' }));
  await waitFor(() => expect(post).toHaveBeenCalledWith('/orders/d', expect.objectContaining({ action: 'reject', reason: 'Ürün tükendi' })));
});

it('sipariş formu Almanca görünür; hazır teslim notu kayda Türkçe yazılır', async () => {
  const post = vi.fn(async (path: string, _data?: unknown) => path === '/customers' ? [{ id: 'c', name: 'Ece', phone: '905000000000', addresses: [{ id: 'home', address: 'Ev adresi' }] }] : { id: 'order', duplicate: false });
  const api = { post, get: async () => [], menu: async () => ({ items: [{ id: 'tea', name: 'Çay', price: 3000, groupIds: [], kind: 'ITEM', saleUnit: 'PIECE' }], categories: [], notePresets: [], optionGroups: [] }) } as unknown as PosApi['delivery'];
  german(<OrderForm api={api} b={{ platforms: [], branch: { phone: true } } as unknown as Board} phone="" remote={false} done={vi.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: 'An diese Adresse liefern' }));
  fireEvent.click(await screen.findByRole('button', { name: /Çay/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Nicht klingeln' }));
  expect(document.body.textContent).not.toMatch(/Sipariş|Müşteri|Teslim|Ödeme/);
  fireEvent.click(screen.getByRole('button', { name: /Bestellung öffnen/ }));
  await waitFor(() => expect(post).toHaveBeenCalledWith('/orders', expect.objectContaining({ note: expect.stringContaining('Zili çalma') })));
});

it('müşteri tipi ekranda çevrili görünür; aramada ve kayıtta Türkçe karşılığı kullanılır', async () => {
  const firma = { id: 'f', name: 'Deniz AŞ', kind: 'Kurumsal', phone: '905000000001', addresses: [] }, ece = { id: 'e', name: 'Firma Ece', kind: 'Bireysel', phone: '905000000002', addresses: [] };
  const post = vi.fn(async (path: string, body: { query?: string }): Promise<unknown> => path !== '/customers' ? {} : body.query === 'Kurumsal' ? [firma] : body.query === 'Firma' ? [ece] : []);
  german(<AddressBook api={{ post, get: async () => ({ zones: [] }) } as never} />);
  fireEvent.change(await screen.findByLabelText('Kunden suchen'), { target: { value: 'Firma' } });
  expect(await screen.findByText(/Deniz AŞ · Firma/)).toBeVisible();
  expect(screen.getByText(/Firma Ece/)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Neuer Kunde' }));
  const type = screen.getByLabelText('Kundentyp');
  expect(type).not.toHaveValue('Bireysel');
  fireEvent.change(type, { target: { value: 'firma' } });
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Yeni' } });
  fireEvent.change(screen.getByLabelText('Telefon'), { target: { value: '05000000003' } });
  fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
  await waitFor(() => expect(post.mock.calls.some(([, body]) => (body as { kind?: string }).kind === 'Kurumsal')).toBe(true));
});
