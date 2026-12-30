import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { Ticket } from '../../lib/pos';
import { ProductPackages, type PackageList } from './ProductPackages';

const ticket = { id: 't', version: 1, customerLabel: 'Ada', lines: [
  { id: 'l', name: 'Çay', quantity: 4, paidQuantity: 1 },
  { id: 'x', name: 'Kek', quantity: 1 },
] } as Ticket;
const grant = { id: 'g', name: '10 çay', total: 10, used: 6, left: 4, dailyLimit: 3, leftToday: 2,
  expiresOn: '2027-03-21', daysLeft: 5, lineIds: ['l'] };
const data: PackageList = { member: { id: 'm', blocked: false }, packages: [grant] };
const button = (name: string) => screen.findByRole('button', { name });
function setup(list = data, available = true, current = ticket) {
  const api = { productPackages: vi.fn().mockResolvedValue(list) };
  const onSave = vi.fn().mockResolvedValue(undefined);
  const onClose = vi.fn();
  const show = (value: Ticket) => <ProductPackages ticket={value} api={api} available={available} onSave={onSave} onClose={onClose}/>;
  const app = render(show(current));
  return { api, onSave, onClose, change: (value: Ticket) => app.rerender(show(value)) };
}
it('yalnız uygun üründe günlük sınıra kadar alır, çift dokunmayı yinelemez', async () => {
  const { api, onSave, onClose } = setup();
  fireEvent.click(await button('4 × Çay'));
  expect(api.productPackages).toHaveBeenCalledWith('t');
  expect(screen.queryByText(/Kek/)).toBeNull();
  expect(screen.getByText(/21.03.2027/)).toBeVisible();
  fireEvent.click(await button('Artır'));
  expect(await button('Artır')).toBeDisabled();
  const apply = await button('2 hak kullan');
  fireEvent.click(apply);
  fireEvent.click(apply);
  expect(onSave.mock.calls).toEqual([[{ type: 'USE_PACKAGE', packageGrantId: 'g', lineId: 'l', quantity: 2 }]]);
  await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
});
it.each([0, -1])('bugün hak kalmadıysa seçim kapalıdır (%s)', async leftToday => {
  setup({ ...data, packages: [{ ...grant, leftToday }] });
  expect(await button('4 × Çay')).toBeDisabled();
});
it('ödenmiş adedi hak sayısına katmaz', async () => {
  setup({ ...data, packages: [{ ...grant, leftToday: 4, dailyLimit: null }] });
  fireEvent.click(await button('4 × Çay'));
  fireEvent.click(await button('Artır'));
  fireEvent.click(await button('Artır'));
  expect(await button('Artır')).toBeDisabled();
  expect(await button('3 hak kullan')).toBeVisible();
});
it('kesintide sorgulamaz ve kullanmaz', () => {
  const { api } = setup(data, false);
  expect(api.productPackages).not.toHaveBeenCalled();
  expect(screen.getByRole('alert')).toHaveTextContent('bağlantıyı');
});
it('engelli müşterinin paketi görünmez', async () => {
  setup({ ...data, member: { id: 'm', blocked: true } });
  expect(await screen.findByRole('alert')).toHaveTextContent('kullanamaz');
  expect(screen.queryByText(/10 çay/)).toBeNull();
});
it('başka kasa son hakkı kullanmışsa aynı seçimi otomatik göndermez', async () => {
  const { api, onSave } = setup();
  onSave.mockRejectedValueOnce(new Error('Hak kalmadı'));
  api.productPackages.mockResolvedValue({ ...data, packages: [] });
  fireEvent.click(await button('4 × Çay'));
  fireEvent.click(await button('1 hak kullan'));
  fireEvent.click(await button('Yenile'));
  expect(await screen.findByText('Kullanılabilir paket yok.')).toBeVisible();
  expect(onSave).toHaveBeenCalledTimes(1);
});
it('müşteri değişince açık seçimi kaldırır', async () => {
  const { api, change } = setup();
  fireEvent.click(await button('4 × Çay'));
  api.productPackages.mockResolvedValue({ ...data, packages: [] });
  change({ ...ticket, version: 2, customerLabel: 'Can' });
  expect(await screen.findByText('Kullanılabilir paket yok.')).toBeVisible();
  expect(screen.queryByText('1 hak kullan')).toBeNull();
});
it('son hakkı kullanınca liste boşken de doğru satırdan geri alır', async () => {
  const { onSave, onClose } = setup({ ...data, packages: [] }, true,
    { ...ticket, lines: [{ ...ticket.lines[0], packageGrantId: 'g' }] });
  fireEvent.click(await button('Kullanımı geri al'));
  expect(onSave).toHaveBeenCalledWith({ type: 'REMOVE_DISCOUNT', lineId: 'l' });
  await waitFor(() => expect(onClose).toHaveBeenCalled());
});
