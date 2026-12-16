import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { FloorTicket } from '../../lib/posFloor';
import { FloorHandover } from './FloorHandover';

it('kısmi başarısızlıkları gösterir ve başarılı işlemleri tekrar göndermez', async () => {
  const tickets = [{ id: '1', number: 1, waiterMembershipId: 'a' }, { id: '2', number: 2, waiterMembershipId: 'a' }] as FloorTicket[];
  const transfer = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('Kilitli'));
  const refresh = vi.fn();
  render(<FloorHandover tickets={tickets} staff={[{ membershipId: 'a', name: 'Ayşe', locked: false }, { membershipId: 'b', name: 'Bora', locked: false }]} online transfer={transfer} refresh={refresh} />);
  fireEvent.click(screen.getByRole('button', { name: 'Adisyonları devret' }));
  fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Devreden' }));
  fireEvent.click(within(screen.getByRole('listbox')).getByText('Ayşe'));
  fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Devralan' }));
  fireEvent.click(within(screen.getByRole('listbox')).getByText('Bora'));
  fireEvent.click(screen.getByRole('button', { name: 'Devret' }));
  await screen.findByText(/#2:/);
  expect(screen.getByText('1 adisyon devredildi.')).toBeInTheDocument();
  expect(transfer).toHaveBeenCalledTimes(2);
  await waitFor(() => expect(refresh).toHaveBeenCalledOnce());
  expect(screen.queryByRole('button', { name: 'Devret' })).not.toBeInTheDocument();
});

it('çevrimdışıyken devir başlatılamaz', () => {
  render(<FloorHandover tickets={[]} staff={[]} online={false} transfer={vi.fn()} refresh={vi.fn()} />);
  expect(screen.getByRole('button', { name: 'Adisyonları devret' })).toBeDisabled();
});
