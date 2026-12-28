import { render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import DeliveryPanel from './DeliveryPanel';

const branch = { id: 'a', name: 'Alsancak', businessId: '1' };
const branches = [branch];
vi.mock('../../../lib/session', () => ({ useSession: () => ({ api: {} }) }));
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
