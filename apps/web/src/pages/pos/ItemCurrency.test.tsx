import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { BarcodeChoiceDialog } from './BarcodeChoiceDialog';
import { CustomItemDialog } from './CustomItemDialog';
import { ItemCurrency } from './itemCurrency';

it('barkod seçiminde görünen fiyat ve ekran okuyucu aynı para birimini kullanır', () => {
  const candidate = { menuItemId: 'cay', name: 'Çay', portionName: 'Büyük', unitPrice: 1250 };
  const pick = vi.fn();
  render(<ItemCurrency.Provider value="EUR">
    <BarcodeChoiceDialog choice={{ code: '123', candidates: [candidate] }} onPick={pick} onClose={vi.fn()} />
  </ItemCurrency.Provider>);
  const button = screen.getByRole('button', { name: 'Çay (Büyük), €12,50' });
  expect(button).toHaveTextContent('€12,50');
  fireEvent.click(button);
  expect(pick).toHaveBeenCalledWith(candidate);
});

it.each([['USD', '$'], ['TRY', '₺'], [undefined, '₺']] as const)(
  'menü dışı satırda toplamı gösterirken birim fiyatı dönüştürmez (%s)', async (currency, symbol) => {
    const submit = vi.fn(async () => {});
    render(<ItemCurrency.Provider value={currency}>
      <CustomItemDialog rates={[]} initialName="Kahve" initialQuantity={2} onClose={vi.fn()} onSubmit={submit} />
    </ItemCurrency.Provider>);
    fireEvent.change(screen.getByLabelText('KDV dahil fiyat'), { target: { value: '10,50' } });
    fireEvent.click(screen.getByRole('button', { name: '%10' }));
    await userEvent.click(screen.getByRole('button', { name: 'Ekle · ' + symbol + '21,00' }));
    expect(submit).toHaveBeenCalledWith(expect.objectContaining({
      quantity: 2, customItem: { name: 'Kahve', price: 1050, taxRateBp: 1000 },
    }));
  },
);

it('menü dışı üründe ülkenin KDV oranları seçilir; Türkiye’ninkiler araya girmez', () => {
  render(<CustomItemDialog country={[0, 550, 700, 1900]} rates={[700, 1000]} initialName="Brot" initialQuantity={1} onClose={vi.fn()} onSubmit={vi.fn()} />);
  expect(within(screen.getByRole('group', { name: 'KDV' })).getAllByRole('button').map((b) => b.textContent)).toEqual(['%0', '%5,5', '%7', '%10', '%19']);
});
