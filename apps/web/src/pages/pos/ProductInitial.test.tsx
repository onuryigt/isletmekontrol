import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { SaleItem } from '../../lib/pos';
import { ProductInitial, useProductInitial } from './ProductInitial';

const products = ['İncir','ıhlamur','İzmir köfte','Çay','Ceviz','  🍕 Pizza','1 L su','Kahve','Pide','Su','Şalgam','Işık'].map((name, i) => ({ name, id: String(i) } as SaleItem));
const add = vi.fn();
function Menu({ items = products, enabled = true }: { items?: SaleItem[]; enabled?: boolean }) {
  const picker = useProductInitial(items, enabled);
  return <>
    <ProductInitial picker={picker}/>
    <ul>{picker.items.map(p => <li key={p.id}><button onClick={() => add(p.id)}>{p.name}</button></li>)}</ul>
  </>;
}
const choose = () => {
  fireEvent.click(screen.getByRole('button', { name: 'Ürünün baş harfini seç' }));
  return within(screen.getByRole('dialog'));
};
describe('Baş harfle hızlı ürün seçimi', () => {
  it.each([['İ', ['İncir','İzmir köfte']], ['I', ['ıhlamur','Işık']], ['Ç', ['Çay']], ['P', ['🍕 Pizza','Pide']], ['#', ['1 L su']]] as const)('%s harfinde yalnız görünen ürünler kalır', async (key, expected) => {
    render(<Menu/>);
    const dialog = choose();
    expect(dialog.getAllByRole('button').slice(1).map(b => b.textContent)).toEqual(['#','C','Ç','I','İ','K','P','S','Ş']);
    fireEvent.click(dialog.getByRole('button', { name: key }));
    const list = await screen.findByRole('list');
    expect(within(list).getAllByRole('button').map(b => b.textContent?.trim())).toEqual(expected);
    expect(add).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /Harf filtresini kaldır/ }));
    expect(within(list).getAllByRole('button')).toHaveLength(products.length);
  });
  it('arama başlarsa eski harf geri gelmez', async () => {
    const view = render(<Menu/>);
    fireEvent.click(choose().getByRole('button', { name: 'Ç' }));
    await screen.findByRole('list');
    view.rerender(<Menu enabled={false}/>);
    expect(screen.queryByText('A–Z')).toBeNull();
    view.rerender(<Menu/>);
    expect(screen.getAllByRole('listitem')).toHaveLength(12);
  });
  it('kısa menüde ve tek baş harfte alan kaplamaz', () => {
    const view = render(<Menu items={products.slice(0,11)}/>);
    expect(screen.queryByText('A–Z')).toBeNull();
    view.rerender(<Menu items={products.map(p => ({...p, name: 'Pide'}))}/>);
    expect(screen.queryByText('A–Z')).toBeNull();
  });
});
