import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import type { SaleItem } from '../../lib/pos';
import { ITEM_CAY, ITEM_TOST, offlineServer, pkg, renderPos } from './offlineTestKit';
import { saleSuggestions } from './saleSuggestions';

afterEach(() => {
  sessionStorage.clear();
  localStorage.clear();
});

describe('kasada yanında önerilen ürünler', () => {
  const item = (id: string, over: Partial<SaleItem> = {}) => ({ id, name: id, price: 100, ...over }) as SaleItem;
  const of = (ids: string[], items: SaleItem[], ticket: [string, number][] = [], clock: Parameters<typeof saleSuggestions>[3] = null) =>
    saleSuggestions(item('ana', { suggestedItemIds: ids }), new Map(items.map(i => [i.id, i])), new Map(ticket), clock).map(i => i.id);

  it('sırayı korur; en çok üç ürün gösterir', () => {
    expect(of(['d', 'a', 'c', 'b'], ['a', 'b', 'c', 'd'].map(id => item(id)))).toEqual(['d', 'a', 'c']);
  });
  it('adisyonda olan, tükenen, bu bölümde satılmayan ve menüden kalkan ürün önerilmez', () => {
    expect(of(['var', 'tuk', 'bol', 'yok', 'olur'], [item('var'), item('tuk', { soldOut: true }), item('bol', { centerClosed: true }), item('olur')], [['var', 1]])).toEqual(['olur']);
  });
  it('kasada gizlenen kategorinin ürünü önerilmez', () => {
    const rows = new Map([['gizli', item('gizli', { categoryId: 'k' })], ['olur', item('olur', { categoryId: 'm' })]]);
    expect(saleSuggestions(item('ana', { suggestedItemIds: ['gizli', 'olur'] }), rows, new Map(), null, new Set(['k'])).map(i => i.id)).toEqual(['olur']);
  });
  it('satış saati dışındaki ürün önerilmez', () => {
    const night = item('gece', { saleWindow: { from: '18:00', to: '23:00' } });
    expect(of(['gece'], [night], [], { weekday: 1, minutes: 12 * 60 } as never)).toEqual([]);
    expect(of(['gece'], [night], [], { weekday: 1, minutes: 19 * 60 } as never)).toEqual(['gece']);
  });
  it('önerisi olmayan ürün ve seçilmemiş kalem için boştur', () => {
    expect(saleSuggestions(item('ana'), new Map(), new Map(), null)).toEqual([]);
    expect(saleSuggestions(undefined, new Map(), new Map(), null)).toEqual([]);
  });

  it('ürün eklenince öneri adisyonda çıkar, tek dokunuşla eklenir ve kaybolur', async () => {
    const srv = offlineServer({ allowCash: false, replay: true });
    const send = srv.fetchImpl;
    srv.fetchImpl = async (input, init) => (String(input).includes('/pos/menu/terminal')
      ? Response.json({ ...pkg, items: pkg.items.map(i => i.id === ITEM_TOST ? { ...i, suggestedItemIds: [ITEM_CAY] } : i) })
      : send(input, init));
    renderPos(srv, { signedIn: true });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /^Tost, ₺60,00/ }));
    const group = await screen.findByRole('group', { name: 'Yanında önerilenler' });
    await user.click(within(group).getByRole('button', { name: 'Çay ekle, ₺15,00' }));
    await waitFor(() => expect(screen.getByLabelText('Toplam')).toHaveTextContent('₺75,00'));
    expect(screen.queryByRole('group', { name: 'Yanında önerilenler' })).toBeNull();
    // Tutar kayıttan önce yazılır: son ekleme sunucuya ulaşmadan test bitmesin.
    await waitFor(() => expect(srv.applied).toHaveLength(2));
  });
});
