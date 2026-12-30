import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import { Reports } from './DeliveryPanel';
import { UserError } from '../../../lib/userError';

const range = { from: '2026-11-01', to: '2026-11-30' };
const product = (itemId: string, name: string, clicks: number) => ({ itemId, name, category: 'İçecek', clicks, views: 2, bought: 1, missedBp: 5000 });
const feedback = [{ id: 'f1', stars: 5, comment: 'Harika', createdAt: '2026-11-02T10:00:00Z', table: 'M2', complaint: null }];
const totals = { opens: 10, clicks: 25, sessions: 8, feedback: 1, avgStars: 5, recommendBp: null, moods: { GOOD: 0, OK: 0, BAD: 0 }, complaints: 0 };
const full = {
  timezone: 'UTC', range, items: [], answerSeconds: null, feedback, totals,
  products: Array.from({ length: 22 }, (_, i) => product('p' + (i + 1), 'Ürün ' + (i + 1), 22 - i)),
  categories: [{ name: 'İçecek', clicks: 25, shareBp: 10000 }],
  hours: [{ hour: 9, opens: 10, clicks: 25, occupancyBp: null, shareBp: 10000 }],
};
const narrow = { ...full, items: ['p2'], totals: { ...totals, clicks: 21, sessions: 3 }, products: [product('p2', 'Ürün 2', 21)] };

function show(get = vi.fn(async (path: string) => path.includes('items=') ? narrow : full)) {
  const download = vi.fn().mockResolvedValue({ blob: new Blob(['x']), filename: 'qr.xlsx' });
  render(<MemoryRouter><Reports api={{ get, post: vi.fn() } as never} download={download} /></MemoryRouter>);
  return { get, download };
}
async function pick(name: string) {
  const box = await screen.findByRole('combobox', { name: 'Ürün süzgeci' });
  fireEvent.mouseDown(box);
  fireEvent.click(await screen.findByRole('option', { name }));
}

it('en çok tıklanan 20 ürün sırayla görünür', async () => {
  show();
  const top = within(await screen.findByRole('region', { name: 'En çok tıklanan 20 ürün' }));
  const rows = top.getAllByRole('listitem');
  expect(rows).toHaveLength(20);
  expect(rows[0]).toHaveTextContent('Ürün 1');
  expect(rows[0]).toHaveTextContent('22');
});

it('ürün seçilince yalnız o ürünün tıklamaları gelir; seçim listesi, açılış ve görüşler tam kalır', async () => {
  const { get } = show();
  await pick('Ürün 2');
  await waitFor(() => expect(get).toHaveBeenCalledWith('/report?from=2026-11-01&to=2026-11-30&items=p2'));
  const summary = await screen.findByLabelText('QR özet');
  await waitFor(() => expect(summary).toHaveTextContent('Ürün tıklaması21'));
  expect(summary).toHaveTextContent('Menü açılışı10');
  expect(screen.getByText('Harika')).toBeVisible();
  expect(screen.getByRole('option', { name: 'Ürün 5' })).toBeVisible();
});

const menus = [{ id: null, name: null, opens: 6, clicks: 15 }, { id: 'v1', name: 'Öğle menüsü', opens: 3, clicks: 8 }];
it('menü seçilince sayılar o menüye daralır, dosya da aynı menüyle iner; eski kayıtlar açıklanır', async () => {
  URL.createObjectURL = vi.fn(() => 'blob:x');
  URL.revokeObjectURL = vi.fn();
  const all = { ...full, menu: null, menus, menuUnknown: 2 };
  const { get, download } = show(vi.fn(async (path: string) => path.includes('menu=') ? { ...all, menu: 'v1', totals: { ...totals, opens: 3, clicks: 8, sessions: 2 } } : all));
  const box = await screen.findByRole('combobox', { name: 'Menü' });
  expect([...box.querySelectorAll('option')].map(o => o.textContent)).toEqual(['Bütün menüler', 'Ana menü', 'Öğle menüsü']);
  expect(screen.queryByText(/hangi menüden geldiği/)).toBeNull();
  fireEvent.change(box, { target: { value: 'v1' } });
  await waitFor(() => expect(get).toHaveBeenCalledWith('/report?from=2026-11-01&to=2026-11-30&menu=v1'));
  const summary = await screen.findByLabelText('QR özet');
  await waitFor(() => expect(summary).toHaveTextContent('Menü açılışı3'));
  // Görüşler menüye bağlı değildir.
  expect(summary).toHaveTextContent('1 görüş');
  expect(screen.getByText('Harika')).toBeVisible();
  expect(screen.getByText(/2 kaydın hangi menüden geldiği bilinmiyor/)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Excel indir' }));
  await waitFor(() => expect(download).toHaveBeenCalledWith('from=2026-11-01&to=2026-11-30&menu=v1&format=xlsx'));
});

it('tek menü varsa ya da sunucu menüyü bildirmiyorsa menü seçimi çıkmaz', async () => {
  show(vi.fn(async () => ({ ...full, menu: null, menus: menus.slice(0, 1), menuUnknown: 0 }) as typeof full));
  await screen.findByLabelText('QR özet');
  expect(screen.queryByRole('combobox', { name: 'Menü' })).toBeNull();
});

// jsdom indirme bağlantısını açamaz; yalnız istenen dosya sınanır.
it('dosya ekrandaki tarih ve ürünlerle iner', async () => {
  URL.createObjectURL = vi.fn(() => 'blob:x');
  URL.revokeObjectURL = vi.fn();
  const { download } = show();
  await pick('Ürün 2');
  await waitFor(() => expect(screen.getByLabelText('QR özet')).toHaveTextContent('Ürün tıklaması21'));
  fireEvent.click(screen.getByRole('button', { name: 'Excel indir' }));
  await waitFor(() => expect(download).toHaveBeenCalledWith('from=2026-11-01&to=2026-11-30&items=p2&format=xlsx'));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Saatlik QR trafiği: CSV indir' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: 'Saatlik QR trafiği: CSV indir' }));
  await waitFor(() => expect(download).toHaveBeenLastCalledWith('from=2026-11-01&to=2026-11-30&items=p2&format=csv&table=hours'));
});

it('süzülmüş sayılar gelmeden eski sayılar ve indirme gösterilmez; hata yazılır', async () => {
  show(vi.fn(async (path: string) => { if (path.includes('items=')) throw new UserError('Ürün bulunamadı.'); return full; }));
  await pick('Ürün 2');
  expect(await screen.findByText('Ürün bulunamadı.')).toBeVisible();
  expect(screen.queryByLabelText('QR özet')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Excel indir' })).toBeNull();
});

it('eski sunucuda süzgeç ve indirme düğmesi çıkmaz', async () => {
  const { items: _, ...old } = full;
  show(vi.fn(async () => old as typeof full));
  await screen.findByLabelText('QR özet');
  expect(screen.queryByRole('combobox', { name: 'Ürün süzgeci' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Excel indir' })).toBeNull();
});

it('dosya inmezse rapor ekranda kalır ve nedeni yazılır', async () => {
  const { download } = show();
  await screen.findByLabelText('QR özet');
  download.mockRejectedValue(new UserError('Dosya hazırlanamadı.'));
  fireEvent.click(screen.getByRole('button', { name: 'Excel indir' }));
  expect(await screen.findByText('Dosya hazırlanamadı.')).toBeVisible();
  expect(screen.getByLabelText('QR özet')).toBeVisible();
});
