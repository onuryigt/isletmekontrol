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

const open = (id: string, who: string, name: string, label = '') => ({ id, number: Number(id), waiterMembershipId: who, waiterName: name, total: 5000, label }) as unknown as FloorTicket & { label: string };
const team = [{ membershipId: 'a', name: 'Ayşe', locked: false }, { membershipId: 'b', name: 'Bora', locked: false }, { membershipId: 'c', name: 'Can', locked: false }];

it('mesaiden çıkan garsonun adisyonları uyarı düğmesiyle seçili açılır', async () => {
  const transfer = vi.fn().mockResolvedValue(undefined);
  render(<FloorHandover tickets={[open('1', 'a', 'Ayşe', 'Masa 1'), open('2', 'a', 'Ayşe'), open('3', 'b', 'Bora')]} staff={team}
    left={[{ membershipId: 'a', at: '2027-01-02T20:00:00.000Z' }]} online transfer={transfer} refresh={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: 'Ayşe çıkış yaptı · 2 açık adisyon' }));
  expect(screen.getByRole('combobox', { name: 'Devreden' })).toHaveTextContent('Ayşe');
  fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Devralan' }));
  const list = within(screen.getByRole('listbox'));
  expect(list.queryByText('Ayşe')).toBeNull();
  expect(list.getByRole('option', { name: /Bora.*1 açık adisyon/ })).toBeInTheDocument();
  fireEvent.click(list.getByText('Can'));
  expect(screen.getByRole('checkbox', { name: /#1 · Masa 1 · .*50/ })).toBeChecked();
  fireEvent.click(screen.getByRole('checkbox', { name: /#2/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Devret' }));
  await screen.findByText('1 adisyon devredildi.');
  expect(transfer).toHaveBeenCalledTimes(1);
  expect(transfer.mock.calls[0]).toEqual([expect.objectContaining({ id: '1' }), 'c']);
});

it('birden çok kişi çıktıysa toplam yazar; hepsi seçimden çıkarılınca devredilmez', () => {
  render(<FloorHandover tickets={[open('1', 'a', 'Ayşe'), open('2', 'x', 'Eski Garson')]} staff={team}
    left={[{ membershipId: 'a', at: '2027-01-02T20:00:00.000Z' }, { membershipId: 'x', at: '2027-01-02T20:00:00.000Z' }]} online transfer={vi.fn()} refresh={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: '2 kişi çıkış yaptı · 2 açık adisyon' }));
  fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Devralan' }));
  fireEvent.click(within(screen.getByRole('listbox')).getByText('Bora'));
  expect(screen.getByRole('button', { name: 'Devret' })).toBeEnabled();
  fireEvent.click(screen.getByRole('checkbox', { name: /#1/ }));
  expect(screen.getByRole('button', { name: 'Devret' })).toBeDisabled();
});

it('listede olmayan garsonun adisyonu da devredilebilir', () => {
  render(<FloorHandover tickets={[open('2', 'x', 'Eski Garson')]} staff={team} online transfer={vi.fn()} refresh={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: 'Adisyonları devret' }));
  fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Devreden' }));
  expect(within(screen.getByRole('listbox')).getByText('Eski Garson')).toBeInTheDocument();
  expect(within(screen.getByRole('listbox')).queryByText('Can')).toBeNull();
});
