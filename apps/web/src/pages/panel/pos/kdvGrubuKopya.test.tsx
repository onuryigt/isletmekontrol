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
