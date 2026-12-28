import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { PendingPinNotice } from './PendingPinNotice';

const off = vi.hoisted(() => ({
  pending: 0, auth: [] as { membershipId: string; staffName: string; count: number }[], openPanel: vi.fn(),
}));
vi.mock('./offline/OfflineContext', () => ({ useOfflineOptional: () => off }));

beforeEach(() => {
  off.pending = 4;
  off.auth = [
    { membershipId: 'a', staffName: 'Ali', count: 3 },
    { membershipId: 'b', staffName: 'Eski çalışan', count: 1 },
  ];
  off.openPanel.mockClear();
});

it('kilitliyken yalnız giriş listesindeki adı verir ve işlem ayrıntılarını açmaz', () => {
  render(<PendingPinNotice staff={[{ membershipId: 'a', name: 'Ali Garson' }]} />);
  const status = screen.getByRole('status');
  expect(status).toHaveTextContent('Kuyrukta 4 işlem');
  expect(status).toHaveTextContent('Ali Garson: 3 işlem PIN bekliyor');
  expect(status).toHaveTextContent('1 işlem PIN bekliyor');
  expect(status).not.toHaveTextContent('Eski çalışan');
  expect(screen.queryByRole('button')).toBeNull();
});

it('satışta personel bazında güncellenir ve son PIN bekleyişi bitince kalkar', () => {
  const view = render(<PendingPinNotice />);
  expect(screen.getByRole('status')).toHaveTextContent('Ali: 3 işlem PIN bekliyor');
  fireEvent.click(screen.getByRole('button', { name: 'Ayrıntılar' }));
  expect(off.openPanel).toHaveBeenCalledOnce();
  off.auth = off.auth.slice(1);
  view.rerender(<PendingPinNotice />);
  expect(screen.getByRole('status')).not.toHaveTextContent('Ali');
  expect(screen.getByRole('status')).toHaveTextContent('Eski çalışan: 1 işlem PIN bekliyor');
  off.auth = [];
  view.rerender(<PendingPinNotice />);
  expect(screen.queryByRole('status')).toBeNull();
});

it('kilitliyken PIN gerekmeyen kuyruğu da aktarım bitene kadar sayar', () => {
  off.auth = [];
  const view = render(<PendingPinNotice staff={[]} />);
  expect(screen.getByRole('status')).toHaveTextContent(/^Kuyrukta 4 işlem$/);
  off.pending = 0;
  view.rerender(<PendingPinNotice staff={[]} />);
  expect(screen.queryByRole('status')).toBeNull();
});
