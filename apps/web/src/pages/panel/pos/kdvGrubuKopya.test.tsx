import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { Taxes } from './PosFiscalPage';

it('KDV grubu kopyalanır: ad ve oran gelir, departman boş kalır, yeni grup açılır', async () => {
  const save = vi.fn(async () => true);
  const d = { groups: [{ id: 'g', name: 'Yiyecek', rateBp: 1000, fiscalDepartment: 2, history: [] }], items: [] };
  render(<Taxes d={d as never} save={save as never} />);
  fireEvent.click(screen.getByRole('button', { name: 'Yiyecek işlemleri' }));
  fireEvent.click(within(await screen.findByRole('menu')).getByText('Kopyala'));
  expect(screen.getByRole('textbox', { name: /Grup adı/ })).toHaveValue('Yiyecek (kopya)');
  expect(screen.getByRole('textbox', { name: /KDV \(%\)/ })).toHaveValue('10');
  expect(screen.getByRole('spinbutton', { name: /departman/ })).toHaveValue(null);
  fireEvent.click(screen.getByRole('button', { name: 'Grup ekle' }));
  await waitFor(() => expect(save).toHaveBeenCalledWith('group', { id: undefined, name: 'Yiyecek (kopya)', rateBp: 1000, fiscalDepartment: null }));
  await waitFor(() => expect(screen.getByRole('textbox', { name: /Grup adı/ })).toHaveValue(''));
});

it('oran değişirken kendi oranı olan şubeler adıyla söylenir', async () => {
  const d = { groups: [{ id: 'g', name: 'Yiyecek', rateBp: 1000, fiscalDepartment: 2, history: [] }], items: [] };
  const post = vi.fn(async () => ({ products: 3, sampleProducts: ['Pide'], openTickets: 0, openLines: 0, currentRateBp: 1000, rateBp: 2000, ownRateBranches: [{ name: 'Moda', products: 2 }, { name: 'Sahil', products: 1 }] }));
  render(<Taxes d={d as never} save={vi.fn() as never} post={post as never} />);
  fireEvent.click(screen.getByRole('button', { name: 'Yiyecek işlemleri' }));
  fireEvent.click(within(await screen.findByRole('menu')).getByText('Düzenle'));
  const rate = screen.getByRole('textbox', { name: /KDV \(%\)/ });
  fireEvent.change(rate, { target: { value: '20' } });
  fireEvent.blur(rate);
  expect(await screen.findByText(/2 şubede bu ürünlerin kendi KDV oranı var ve değişmeyecek: Moda, Sahil\./)).toBeInTheDocument();
  expect(post).toHaveBeenCalledWith('group/g/preview', { rateBp: 2000 });
});
