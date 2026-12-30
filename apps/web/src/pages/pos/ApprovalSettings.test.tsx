/** Şube onay ayarları: eşik lirayla yazılır, onaycı seçilmeden kaydedilmez. */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';

const api = { get: vi.fn(), put: vi.fn() };
vi.mock('../../lib/session', () => ({ useSession: () => ({ api }) }));
import { ApprovalSettings } from './ApprovalSettings';

const data = {
  limits: [], people: [{ id: 'm1', name: 'Ece Müdür', scope: 'BRANCH', roleId: 'r1' }], roles: [{ id: 'r1', name: 'Şube Müdürü' }], terminals: [],
  settings: { people: [], roles: ['r1'], minutes: 5, timeout: 'WAIT', rules: [{ action: 'TREAT', enabled: true, threshold: 12_550 }] },
  recent: [{ type: 'TREAT', amount: 20_000 }, { type: 'TREAT', amount: 60_000 }],
};
beforeEach(() => {
  vi.clearAllMocks();
  api.get.mockResolvedValue(data);
  api.put.mockImplementation((_: string, settings: object) => Promise.resolve({ ...data, settings }));
});

it('eşik lirayla görünür ve lirayla yazılır; sunucuya kuruş gider', async () => {
  render(<ApprovalSettings branchId="b1" />);
  const limit = await screen.findByLabelText('Eşik (₺)');
  expect(limit).toHaveValue('125,50');
  expect(screen.getByText('Son 30 günde eşiğe ulaşan 2 işlem')).toBeInTheDocument();
  fireEvent.change(limit, { target: { value: '500' } });
  expect(screen.getByText('Son 30 günde eşiğe ulaşan 1 işlem')).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Şube ayarlarını kaydet' }));
  await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1));
  expect(api.put.mock.calls[0][1].rules).toEqual([{ action: 'TREAT', enabled: true, threshold: 50_000 }]);
});

it('bozuk eşik ve onaycısız ayar kaydedilmez, nedeni yazar', async () => {
  render(<ApprovalSettings branchId="b1" />);
  const limit = await screen.findByLabelText('Eşik (₺)');
  const save = screen.getByRole('button', { name: 'Şube ayarlarını kaydet' });
  fireEvent.change(limit, { target: { value: 'abc' } });
  expect(save).toBeDisabled();
  fireEvent.change(limit, { target: { value: '0' } });
  expect(save).toBeEnabled();
  await userEvent.click(screen.getByRole('checkbox', { name: 'Şube Müdürü' }));
  expect(save).toBeDisabled();
  expect(screen.getByText('En az bir rol ya da kişi seçin.')).toBeInTheDocument();
});
