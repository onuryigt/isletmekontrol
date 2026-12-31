import { render, renderHook, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';

import type { SaleItem, SaleOptionGroup } from '../../lib/pos';
import type { PosApi } from './posApi';
import { UsualItems } from './TicketPanel';
import { type UsualItem, usualRounds, useUsual } from './usualItems';

const item = (id: string, over: object = {}) => ({ id, name: id, price: 100, saleUnit: 'PIECE', kind: 'ITEM', ...over }) as unknown as SaleItem;
const usual = (menuItemId: string, over: Partial<UsualItem> = {}): UsualItem => ({ menuItemId, name: 'eski ad', kind: 'ITEM', unitPrice: 50, configKey: null, quantity: 1, times: 3, children: [], ...over });
const milk = { id: 'g', name: 'Süt', kind: 'OPTION', minSelect: 0, maxSelect: 1, options: [{ id: 'yulaf', name: 'Yulaf sütü', priceDelta: 0 }] } as unknown as SaleOptionGroup;
const child = { id: 'c', kind: 'OPTION', name: 'Yulaf sütü', optionId: 'yulaf', unitQuantity: 1, children: [] } as never;
const of = (list: UsualItem[], menu: SaleItem[], inTicket: { menuItemId: string; configKey: string | null }[] = []) =>
  usualRounds(list, inTicket, new Map(menu.map((i) => [i.id, i])), new Map([['g', milk]]), null);

it('seçimiyle ve adediyle eklenir; ad bugünkü menüdendir', () => {
  const [coffee, tea] = of([usual('kahve', { configKey: 'k1', children: [child] }), usual('cay', { quantity: 2 })], [item('kahve', { optionGroups: ['g'], groupIds: ['g'] }), item('cay')]);
  expect(coffee).toMatchObject({ text: '1 kahve (Yulaf sütü)', commands: [{ type: 'ADD_ITEM', menuItemId: 'kahve', quantity: 1, options: [{ optionId: 'yulaf' }] }] });
  expect(tea.commands).toEqual([{ type: 'ADD_ITEM', menuItemId: 'cay', quantity: 2 }]);
});

it('sepetteki, tükenen, menüden ya da seçimi kalkan ve fiyatı elle yazılan ürün çıkmaz', () => {
  expect(of([usual('cay')], [item('cay')], [{ menuItemId: 'cay', configKey: null }])).toEqual([]);
  // Aynı ürünün başka seçimlisi sepetteyken her zamanki yine önerilir.
  expect(of([usual('cay')], [item('cay')], [{ menuItemId: 'cay', configKey: 'k2' }])).toHaveLength(1);
  expect(of([usual('cay'), usual('yok'), usual('acik'), usual('kahve', { children: [child] })], [item('cay', { soldOut: true }), item('acik', { openPrice: true }), item('kahve')])).toEqual([]);
});

it('müşteri değişince yeniden sorulur; okunamazsa ve müşteri yokken boştur', async () => {
  const ask = vi.fn((id: string) => (id === 'bozuk' ? Promise.reject(new Error('404')) : Promise.resolve({ visits: 3, items: [usual('cay')] })));
  const api = { usual: ask } as unknown as PosApi;
  const hook = renderHook(({ t }: { t: { id: string; customerLabel: string | null } | null }) => useUsual(api, t), { initialProps: { t: { id: 'a', customerLabel: 'Ayşe' } as { id: string; customerLabel: string | null } | null } });
  await waitFor(() => expect(hook.result.current).toHaveLength(1));
  hook.rerender({ t: { id: 'a', customerLabel: 'Ayşe' } });
  expect(ask).toHaveBeenCalledTimes(1);
  hook.rerender({ t: { id: 'bozuk', customerLabel: 'Ali' } });
  expect(hook.result.current).toEqual([]);
  await waitFor(() => expect(ask).toHaveBeenCalledTimes(2));
  hook.rerender({ t: null });
  expect(hook.result.current).toEqual([]);
  expect(ask).toHaveBeenCalledTimes(2);
});

it('düğme ne ekleyeceğini yazar ve sırasını bildirir', async () => {
  const pick = vi.fn();
  render(<UsualItems items={['1 Kahve (Yulaf sütü)', '2 Çay']} onPick={pick} />);
  await userEvent.click(screen.getByRole('button', { name: 'Her zamanki: 2 Çay' }));
  expect(pick).toHaveBeenCalledWith(1);
});
