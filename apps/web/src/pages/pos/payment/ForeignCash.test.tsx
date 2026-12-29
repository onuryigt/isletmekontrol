import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { Ticket } from '../../../lib/pos';
import { PaymentDialog, PaidScreen } from '../PaymentDialog';

function setup(rate = 40, total = 10000) {
  const confirm = vi.fn().mockResolvedValue(undefined);
  const form = (r: number) => <PaymentDialog method={{ name: 'Nakit', kind: 'CASH', id: 'p', showChangeCalculator: true }}
    total={total} onClose={vi.fn()} onConfirm={confirm} currency="TRY" currencyRates={r ? [{ code: 'EUR', rate: r }] : []} />;
  const ui = render(form(rate));
  const enter = (value: string) => fireEvent.change(screen.getByRole('textbox', { name: /Alınan nakit/ }), { target: { value } });
  const ok = () => screen.getByRole('button', { name: /Ödemeyi al|al, kalanı bırak/ });
  return { confirm, enter, ok, update: (r: number) => ui.rerender(form(r)) };
}

it.each([['3', 10000, 300, 'FULL'], ['1,25', 5000, 125, 'AMOUNT']] as const)('döviz ödemesinde yerel nakit göndermez (%s)', (text, amount, value, mode) => {
  const { enter, ok, confirm } = setup();
  enter('100');
  fireEvent.click(screen.getByRole('button', { name: 'EUR' }));
  expect(ok()).toBeDisabled();
  expect(screen.queryByRole('group', { name: 'Hızlı tutarlar' })).toBeNull();
  enter(text);
  if (value === 300) expect(screen.getByLabelText('Para üstü')).toHaveTextContent('20,00');
  fireEvent.click(ok());
  expect(confirm).toHaveBeenCalledExactlyOnceWith({ mode, amount, tip: 0, foreign: { code: 'EUR', rate: 40, amount: value } });
});
it.each([0, 41])('kur değişir veya kapanırsa açık pencere eski tutarı göndermez (%s)', rate => {
  const { enter, ok, update, confirm } = setup();
  fireEvent.click(screen.getByRole('button', { name: 'EUR' }));
  enter('3');
  update(rate);
  expect(ok()).toBeDisabled();
  fireEvent.click(ok());
  expect(confirm).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'TRY' }));
  expect(screen.getByRole('textbox', { name: /Alınan nakit/ })).toHaveValue('');
});
it('yarım kuruşu yukarı yuvarlar', () => {
  const { enter } = setup(40.285, 22007695);
  fireEvent.click(screen.getByRole('button', { name: 'EUR' }));
  enter('5463');
  expect(screen.getByLabelText('Para üstü')).toHaveTextContent('0,01');
});

it('sunucunun reddettiği kur yeni liste gelene dek tekrar gönderilmez', async () => {
  const { enter, ok, update, confirm } = setup();
  confirm.mockRejectedValueOnce({ code: 'POS_CURRENCY_RATE_CHANGED' });
  fireEvent.click(screen.getByRole('button', { name: 'EUR' }));
  enter('3');
  fireEvent.click(ok());
  await screen.findByText(/Kur veya bağlantı değişti/);
  expect(ok()).toBeDisabled();
  update(41);
  expect(ok()).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'EUR' }));
  expect(ok()).toBeDisabled();
  enter('3');
  expect(screen.getByLabelText('Para üstü')).toHaveTextContent('23,00');
  expect(confirm).toHaveBeenCalledTimes(1);
});

it('kur tanımlı değilse döviz seçimi çıkmaz, boş alan tam yerel ödemedir', () => {
  const { ok, confirm } = setup(0);
  expect(screen.queryByRole('button', { name: 'EUR' })).toBeNull();
  fireEvent.click(ok());
  expect(confirm).toHaveBeenCalledExactlyOnceWith({ amount: 10000, tip: 0, mode: 'FULL', tendered: 10000 });
});

it('kapanış ekranı alınan dövizi ve işletme birimindeki para üstünü ayırır', () => {
  const ticket = { number: 1, total: 1000, paidTotal: 1000, payments: [
    { id: 'p', status: 'SUCCESS', kind: 'CASH', name: 'Nakit', amount: 1000, tendered: 1250, change: 250,
      foreign: { code: 'EUR', rate: 1.25, amount: 1000 } },
  ] } as unknown as Ticket;
  render(<PaidScreen ticket={ticket} currency="USD" onNew={vi.fn()} />);
  expect(screen.getByLabelText('Verilecek para üstü')).toHaveTextContent('$2,50');
  expect(screen.getByText(/Alınan/)).toHaveTextContent('€10,00');
  expect(screen.getByText(/Alınan/)).toHaveTextContent('$12,50');
  expect(document.body.textContent).not.toContain('₺');
});

it.each([0, 41])('kur geri gelse bile yeni seçim yapmadan eski döviz tutarı canlanmaz (%s)', rate => {
  const { enter, ok, update, confirm } = setup();
  const euro = () => screen.getByRole('button', { name: 'EUR' });
  fireEvent.click(euro());
  enter('3');
  update(rate);
  expect(ok()).toBeDisabled();
  update(40);
  expect(ok()).toBeDisabled();
  fireEvent.click(ok());
  expect(confirm).not.toHaveBeenCalled();
  fireEvent.click(euro());
  expect(screen.getByRole('textbox', { name: /Alınan nakit/ })).toHaveValue('');
  expect(ok()).toBeDisabled();
  enter('3');
  expect(ok()).toBeEnabled();
});
