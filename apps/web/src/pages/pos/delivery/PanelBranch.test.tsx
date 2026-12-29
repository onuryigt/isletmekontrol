import { render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import DeliveryPanel from './DeliveryPanel';

const branch = { id: 'a', name: 'Alsancak', businessId: '1' };
const branches = [branch];
const access = { data: { modules: {} as Record<string, boolean> } };
const api = { get: vi.fn(async (path: string): Promise<unknown> => path.endsWith('/zones') ? { zones: [] } : { acceptsZones: true, branch: { minimum: 0 } }) };
vi.mock('../../../lib/session', () => ({ useSession: () => ({ api }), useAccess: () => access }));
vi.mock('./FeedbackForms', () => ({ FeedbackForms: () => null }));
vi.mock('../../panel/pos/common', async importOriginal => ({
  ...await importOriginal<typeof import('../../panel/pos/common')>(),
  usePosBranch: () => ({ units: { branches, query: {} }, branch, setBranchId: vi.fn() }),
}));

it('Paket ve QR başlığı tek şubeyi adıyla gösterir, ikinci şubede seçim sunar', () => {
  const panel = () => <MemoryRouter initialEntries={['/formlar']}>
    <Routes><Route path="/:section" element={<DeliveryPanel />} /></Routes>
  </MemoryRouter>;
  const view = render(panel());
  const header = within(screen.getByText('ÇALIŞILAN ŞUBE').parentElement!);
  expect(header.getByText('Alsancak')).toBeVisible();
  expect(header.queryByRole('combobox')).toBeNull();
  branches.push({ ...branch, id: 'b', name: 'Konak' });
  view.rerender(panel());
  expect(header.getByRole('combobox')).toHaveTextContent('Alsancak');
});

it('QR modülü kapalıysa QR menü sekmesi gizlenir, bağlantıyla gelene modül söylenir', () => {
  access.data.modules = { QR: false, CHANNELS: true };
  render(<MemoryRouter initialEntries={['/menu']}><Routes><Route path="/:section" element={<DeliveryPanel />} /></Routes></MemoryRouter>);
  expect(screen.queryByRole('link', { name: 'QR ve mobil menü' })).toBeNull();
  expect(screen.getByRole('link', { name: 'Sipariş karşılaştırma' })).toBeVisible();
  expect(screen.getByRole('alert')).toHaveTextContent('QR menü ve kiosk modülü bu hesapta kapalı.');
});

it('teslimat bölgeleri seçili şubenin kayıtlarını okur', async () => {
  branches.length = 1;
  render(<MemoryRouter initialEntries={['/bolgeler']}><Routes><Route path="/:section" element={<DeliveryPanel />} /></Routes></MemoryRouter>);
  expect(await screen.findByRole('button', { name: 'Bölge ekle' })).toBeVisible();
  expect(api.get).toHaveBeenCalledWith('/pos/delivery/a/zones');
  expect(screen.getByRole('link', { name: 'Teslimat bölgeleri' })).toHaveAttribute('aria-current', 'page');
  expect(screen.getByRole('link', { name: 'Kurye raporu' })).toBeVisible();
});
