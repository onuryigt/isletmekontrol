import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { GuestMenu, type Menu } from './MobileMenu';

const base = { groups: [], slots: [], discount: 0, soldOut: false };
const menu = (over = {}) => ({
  name: 'Cafe', table: 'M1', ticketToken: 't', open: true, currency: 'TRY', style: { orders: true, showRequestPrice: true },
  currencies: [{ code: 'EUR', rate: 44.25 }, { code: 'USD', rate: 40 }],
  items: [{ ...base, id: 'a', name: 'Pide', price: 25000, names: { en: 'Pide' } }, { ...base, id: 'b', name: 'Peynir', price: 60000, saleUnit: 'KG', names: { en: 'Cheese' } }], ...over,
}) as unknown as Menu;
const api = () => ({ get: vi.fn().mockResolvedValue({}), post: vi.fn().mockResolvedValue({ subtotal: 25000, total: 24000, discount: 1000, service: 0, amounts: [25000] }) });
const card = (name: string) => screen.getByRole('heading', { name }).closest('article')!;

describe('QR menüde döviz karşılığı', () => {
  it('misafir seçmeden görünmez; seçince liranın yanında yaklaşık karşılık yazar', () => {
    render(<GuestMenu menu={menu()} api={api()} />);
    expect(card('Pide')).not.toHaveTextContent('≈');
    fireEvent.change(screen.getByRole('combobox', { name: 'Döviz karşılığı' }), { target: { value: 'EUR' } });
    // 250,00 / 44,25 = 5,6497
    expect(card('Pide')).toHaveTextContent('₺250,00');
    expect(card('Pide')).toHaveTextContent('≈ €5,65');
    expect(card('Peynir')).toHaveTextContent('≈ €13,56 / kg');
    expect(screen.getByText('Döviz tutarları yaklaşıktır. Hesabınız TRY olarak kesilir.')).toBeInTheDocument();
  });

  it('sepet toplamında da yazar; siparişe döviz gitmez', async () => {
    const client = api();
    render(<GuestMenu menu={menu()} api={client} />);
    fireEvent.change(screen.getByRole('combobox', { name: 'Döviz karşılığı' }), { target: { value: 'USD' } });
    fireEvent.click(screen.getByRole('button', { name: 'Pide · Sepete ekle' }));
    expect(await screen.findByText(/≈ \$6,00/)).toBeInTheDocument();
    expect(JSON.stringify(client.post.mock.calls)).not.toContain('USD');
  });

  it('yabancı misafir kendi dilinde görür', () => {
    render(<GuestMenu menu={menu()} api={api()} initialLanguage="en" />);
    fireEvent.change(screen.getByRole('combobox', { name: 'Show prices also in' }), { target: { value: 'EUR' } });
    expect(screen.getByRole('option', { name: 'EUR · Euro' })).toBeInTheDocument();
    expect(screen.getByText('Converted prices are approximate. Your bill is in TRY.')).toBeInTheDocument();
  });

  it.each([['eski sunucu', { currencies: undefined }], ['kur yok', { currencies: [] }], ['bozuk kur', { currencies: [{ code: 'EUR', rate: 0 }] }]])('%s: seçim görünmez', (_ad, over) => {
    render(<GuestMenu menu={menu(over)} api={api()} />);
    expect(screen.queryByRole('combobox', { name: 'Döviz karşılığı' })).toBeNull();
  });
});
