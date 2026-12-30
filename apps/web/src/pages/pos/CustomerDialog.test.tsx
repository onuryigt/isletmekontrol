import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { CustomerDialog } from './CustomerDialog';

function fill() {
  fireEvent.click(screen.getByRole('button', { name: 'Yeni üye' }));
  fireEvent.change(screen.getByLabelText('Ad soyad'), { target: { value: 'Ada Deniz' } });
  fireEvent.change(screen.getByLabelText('Cep telefonu'), { target: { value: '05000000000' } });
  const consent = screen.getByRole('checkbox');
  fireEvent.click(consent);
  return { consent, save: screen.getByRole('button', { name: 'Kaydet ve ekle' }) };
}

it('kasadan üye açarken bilgi değişirse yeniden rıza ister, tekrarda yalnız adisyona ekler', async () => {
  const addMember = vi.fn().mockResolvedValue({ created: false, label: 'Ada D.' });
  const onSave = vi.fn().mockRejectedValueOnce(new Error('Bağlantı kesildi')).mockResolvedValue(undefined);
  const onClose = vi.fn();
  render(<CustomerDialog open current={null} {...{addMember, onSave, onClose}} />);
  const { save, consent } = fill();
  for (const [label, value] of [['Ad soyad', 'Ada D'], ['Cep telefonu', '05000000001']]) {
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
    expect(consent).not.toBeChecked();
    expect(save).toBeDisabled();
    fireEvent.click(consent);
  }
  act(() => { save.click(); save.click(); });
  await screen.findByText(/Üyelik doğrulandı/);
  expect(onClose).not.toHaveBeenCalled();
  expect(screen.getByLabelText('Cep telefonu')).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Ekle' }));
  await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  expect(addMember.mock.calls).toEqual([[{ name: 'Ada D', phone: '05000000001', consent: true }]]);
  expect(onSave.mock.calls).toEqual([['05000000001'], ['05000000001']]);
});

it('kasadan üye kaydı sırasında yetki kalkarsa geç yanıt adisyona eklenmez', async () => {
  let finish!: () => void;
  const addMember = () => new Promise<{ created: boolean; label: string }>(resolve => {
    finish = () => resolve({ created: true, label: 'Ada D.' });
  });
  const props = { open: true, current: null, onSave: vi.fn(), onClose: vi.fn() };
  const view = render(<CustomerDialog {...props} addMember={addMember} />);
  fireEvent.click(fill().save);
  view.rerender(<CustomerDialog {...props} />);
  await act(async () => finish());
  expect(screen.queryByText('Yeni üye')).toBeNull();
  expect(props.onSave).not.toHaveBeenCalled();
  expect(props.onClose).not.toHaveBeenCalled();
});

it('paket için müşteri seçimi açılırken ikinci dokunuş kapatmaz, vazgeç düğmesi bekletmez', () => {
  const onClose = vi.fn();
  render(<CustomerDialog open packageSale current={null} onSave={vi.fn()} onClose={onClose} />);
  const outside = screen.getByRole('dialog').parentElement!;
  fireEvent.mouseDown(outside);
  fireEvent.click(outside);
  expect(onClose).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Vazgeç' }));
  expect(onClose).toHaveBeenCalledOnce();
});
