import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { GuestDialog } from './TableDialogs';
import type { GuestMode, TableInfo } from './guestMix';

function edit(mode: GuestMode, initial: TableInfo) {
  const save = vi.fn();
  render(<GuestDialog open title="Masa" mode={mode} askGuests guestsRequired askName initial={initial}
    submitLabel="Kaydet" onClose={vi.fn()} onSubmit={save} />);
  return save;
}

it.each([null, { women: 2, men: 1, children: 1 }])('yalnız ad değişirse eski dağılıma dokunmaz (%#)', guests => {
  const save = edit('CHILD', { guestCount: 4, customerName: null, guests });
  fireEvent.change(screen.getByLabelText(/Müşteri adı/), { target: { value: 'Bahar' } });
  fireEvent.click(screen.getByText('Kaydet'));
  expect(save).toHaveBeenCalledWith({ guestCount: 4, customerName: 'Bahar' });
});
it('ayar değişince önceden girilen çocuk sayısını kaybetmez', () => {
  const save = edit('ADULTS', { guestCount: 4, customerName: null, guests: { women: 2, men: 1, children: 1 } });
  fireEvent.click(screen.getByLabelText('Kadın artır'));
  fireEvent.click(screen.getByText('Kaydet'));
  expect(save).toHaveBeenCalledWith({ guestCount: 5, customerName: null, guests: { women: 3, men: 1, children: 1 } });
});
it('alan başına 333 sınırını ve toplamı korur', () => {
  const save = edit('CHILD', { guestCount: 998, customerName: null, guests: { women: 333, men: 333, children: 332 } });
  expect(screen.getByLabelText('Kadın artır')).toBeDisabled();
  fireEvent.click(screen.getByLabelText('Çocuk artır'));
  expect(screen.getByLabelText('Çocuk artır')).toBeDisabled();
  fireEvent.click(screen.getByText('Kaydet'));
  expect(save).toHaveBeenCalledWith({ guestCount: 999, customerName: null, guests: { women: 333, men: 333, children: 333 } });
});

it.each(['offline', 'online', 'changed'] as const)('pencere açıkken bağlantı değişirse ad ve toplam korunur (%s)', phase => {
  const save = vi.fn();
  const form = (mode: GuestMode) => <GuestDialog open title="Masa" mode={mode} askGuests guestsRequired={false} askName
    onClose={vi.fn()} onSubmit={save} />;
  const ui = render(form('CHILD'));
  fireEvent.change(screen.getByLabelText(/Müşteri adı/), { target: { value: 'Derya' } });
  fireEvent.click(screen.getByLabelText('Kadın artır'));
  fireEvent.click(screen.getByLabelText('Erkek artır'));
  ui.rerender(form('OFF'));
  expect(screen.getByLabelText(/Müşteri adı/)).toHaveValue('Derya');
  expect(screen.getByRole('radio', { name: '2' })).toHaveAttribute('aria-checked', 'true');
  if (phase === 'changed') fireEvent.click(screen.getByRole('radio', { name: '4' }));
  if (phase !== 'offline') ui.rerender(form('CHILD'));
  fireEvent.click(screen.getByText('Masayı aç'));
  expect(save).toHaveBeenCalledExactlyOnceWith({
    customerName: 'Derya', guestCount: phase === 'changed' ? 4 : 2,
    ...(phase === 'online' ? { guests: { women: 1, men: 1, children: 0 } } : {}),
  });
});
