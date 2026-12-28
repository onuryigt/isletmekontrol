import { expect, it } from 'vitest';
import type { SalePackage } from '../../lib/pos';
import { ITEM_CAY, ITEM_TOST, pkg } from './offlineTestKit';
import { ticketPrices } from './ticketPrices';

const menu: SalePackage = {
  ...pkg,
  optionGroups: [{
    id: 'boy', name: 'Boy', prompt: null, kind: 'PORTION', minSelect: 1, maxSelect: 1, allowRepeat: false,
    options: [{ id: 'kucuk', name: 'Küçük', priceDelta: -100, isDefault: true }],
  }],
  areaPrices: [{ name: 'Teras', areaIds: ['a'], prices: [
    { target: 'item:' + ITEM_CAY, price: 2000 }, { target: 'option:kucuk', price: -300 },
  ] }],
  typePrices: [{ name: 'Üye', orderTypes: ['Üye'], prices: [
    { target: 'item:' + ITEM_TOST, price: 0 }, { target: 'option:kucuk', price: 0 },
  ] }],
};

it('tür fiyatı yalnız listedeki hedefi ezer, sıfır ve eksi fark korunur', () => {
  const terrace = ticketPrices(menu, 'a');
  const member = ticketPrices(menu, 'a', 'Üye');
  expect(terrace.optionGroups[0].options[0].priceDelta).toBe(-300);
  expect(member.optionGroups[0].options[0].priceDelta).toBe(0);
  expect(member.items.find(i => i.id === ITEM_CAY)?.price).toBe(2000);
  expect(member.items.find(i => i.id === ITEM_TOST)?.price).toBe(0);
  expect(menu.optionGroups[0].options[0].priceDelta).toBe(-100);
  expect(ticketPrices(menu, 'b')).toBe(menu);
  expect(ticketPrices(pkg, 'a', 'Üye')).toBe(pkg);
});
