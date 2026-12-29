import { act, fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { GiftCardPay } from './GiftCardPay';

const card = { id: 'id', number: 'AB123456', groupName: 'Bahçe', balance: 8500, state: 'ACTIVE', usable: true, validHere: true, smsRequired: true, phoneEnd: '18' };
function setup(change: Partial<typeof card> = {}) {
  const api = {
    giftLookup: vi.fn().mockResolvedValue({ card: { ...card, ...change } }),
    giftCode: vi.fn().mockResolvedValue({ sent: true, expiresInSeconds: 60 }),
  };
  const onPay = vi.fn().mockResolvedValue(undefined);
  const onFatal = vi.fn(() => false);
  const ui = render(<GiftCardPay api={api} onPay={onPay} onFatal={onFatal} amount={6000} onClose={vi.fn()} />);
  const input = screen.getByLabelText(/Kartı okutun/);
  fireEvent.change(input, { target: { value: 'ab-123456' } });
  const scan = () => fireEvent.keyDown(input, { key: 'Enter' });
  return { api, onPay, onFatal, ui, scan };
}

it.each([{ usable: false }, { validHere: false }, { state: 'EXPIRED' }, { balance: 5999 }])(
  'kullanılamayan kartla SMS veya ödeme başlatmaz (%#)', async change => {
    const { scan, api, onPay } = setup(change);
    scan();
    await screen.findByRole('alert');
    expect(screen.getByRole('button', { name: /Ödemeyi onayla/ })).toBeDisabled();
    expect(screen.queryByText(/SMS kodu gönder/)).toBeNull();
    expect(api.giftCode).not.toHaveBeenCalled();
    expect(onPay).not.toHaveBeenCalled();
  },
);

it.each([{ number: 'CD987654' }, { balance: -20 }, { balance: 6500.1 }, { smsRequired: undefined }])(
  'uyuşmayan sorgu yanıtını kabul etmez (%#)', async change => {
    const { scan } = setup(change);
    scan();
    await screen.findByText(/Kart doğrulanamadı/);
    expect(screen.queryByText(/Ödemeyi onayla/)).toBeNull();
  },
);

it('okuyucu iki kez Enter gönderse de tek sorgu yapar, kart değişince eski kodu unutur', async () => {
  const { api, onPay, scan } = setup();
  await act(async () => { scan(); scan(); });
  expect(api.giftLookup).toHaveBeenCalledTimes(1);
  expect(api.giftLookup).toHaveBeenCalledWith(card.number);
  expect(screen.queryByDisplayValue(/123456/)).toBeNull();
  const sms = screen.getByRole('button', { name: /SMS kodu gönder/ });
  await act(async () => { fireEvent.click(sms); fireEvent.click(sms); });
  expect(api.giftCode).toHaveBeenCalledTimes(1);
  fireEvent.change(screen.getByLabelText('SMS kodu'), { target: { value: '321654' } });
  expect(screen.getByRole('button', { name: /Ödemeyi onayla/ })).toBeEnabled();
  fireEvent.click(screen.getByRole('button', { name: 'Başka kart okut' }));
  expect(screen.getByLabelText(/Kartı okutun/)).toHaveValue('');
  expect(screen.queryByLabelText('SMS kodu')).toBeNull();
  expect(onPay).not.toHaveBeenCalled();
});

it('kapanan kasanın geç gelen hatası yeni kasiyeri çıkarmaz', async () => {
  const { api, onFatal, ui, scan } = setup();
  let reject!: (error: Error) => void;
  api.giftLookup.mockImplementation(() => new Promise((_, fail) => { reject = fail; }));
  scan();
  ui.unmount();
  await act(async () => reject(new Error('geç yanıt')));
  expect(onFatal).not.toHaveBeenCalled();
});
