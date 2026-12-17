import { fireEvent, render, screen, within } from '@testing-library/react';
import { createRef } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { SaleCategory, SaleItem } from '../../lib/pos';
import { ALL, CatalogPane, CategoryRail } from './CatalogPane';

const drinks = { id: 'tea', name: 'Sıcak içecekler' } as SaleCategory;

describe('Dokunmatik ürün seçimi', () => {
  it('yalnız taşan kategori satırında kaydırma düğmelerini açar ve sınırda durur', () => {
    const select = vi.fn();
    render(<CategoryRail categories={[drinks]} colors={new Map()} value={ALL} onChange={select} />);
    const nav = screen.getByRole('navigation', {name:'Kategoriler'});
    const viewport = within(nav).getByRole('button', {name:'Tümü'}).parentElement!;
    const prev = {name:'Önceki kategoriler'};
    const next = {name:'Sonraki kategoriler'};
    expect(within(nav).queryByRole('button', next)).toBeNull();
    const scroll = vi.fn();
    Object.defineProperty(nav, 'clientWidth', {value:390});
    Object.defineProperties(viewport, {
      scrollWidth:{value:640, configurable:true}, clientWidth:{value:302}, scrollBy:{value:scroll},
    });
    fireEvent.scroll(viewport);
    expect(within(nav).getByRole('button', prev)).toBeDisabled();
    fireEvent.click(within(nav).getByRole('button', next));
    expect(scroll).toHaveBeenCalledWith({left:234});
    viewport.scrollLeft = 338;
    fireEvent.scroll(viewport);
    expect(within(nav).getByRole('button', next)).toBeDisabled();
    expect(within(nav).getByRole('button', prev)).toBeEnabled();
    expect(select).not.toHaveBeenCalled();
    Object.defineProperty(viewport, 'scrollWidth', {value:380});
    fireEvent.scroll(viewport);
    expect(within(nav).queryByRole('button', prev)).toBeNull();
  });

  it('adisyona eklerken yerini korur, kategori ve arama değişince ilk ürüne döner', () => {
    const tea = { id:'1', categoryId:drinks.id, name:'Çay', price:3500 } as SaleItem;
    const props = {
      items:[tea], allItems:[tea], colors:new Map(), categoryNames:new Map(),
      onQuery:vi.fn(), onAdd:vi.fn(), onSearchEnter:vi.fn(), searchRef:createRef<HTMLInputElement>(),
      inTicket:new Map(), loading:false, error:null, showImages:false, category:ALL, query:'',
    };
    const { rerender } = render(<CatalogPane {...props} />);
    const viewport = screen.getByRole('list', {name:'Ürünler'}).parentElement!;
    viewport.scrollTop=210;
    rerender(<CatalogPane {...props} inTicket={new Map([[tea.id,1]])} />);
    expect(viewport.scrollTop).toBe(210);
    rerender(<CatalogPane {...props} category={drinks.id} />);
    expect(viewport.scrollTop).toBe(0);
    viewport.scrollTop=210;
    rerender(<CatalogPane {...props} category={drinks.id} query="çay" />);
    expect(viewport.scrollTop).toBe(0);
  });
});
