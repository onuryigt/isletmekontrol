import { expect, it } from 'vitest';
import type { OpsDiscount } from '../../lib/posTicketOps';
import { categoryIndex, categoryPreview } from './categoryDiscount';

const index = categoryIndex({
  categories: [{ id: 'hot', parentId: 'drink' }, { id: 'drink' }, { id: 'cold', parentId: 'drink' }, { id: 'other' }],
  items: ['hot', 'cold', 'other'].map(id => ({ id, categoryId: id })),
});
const d: OpsDiscount = { id: 'd', name: 'İçecek', scope: 'ANY', type: 'PERCENT', value: 500,
  categoryRates: [{ categoryId: 'drink', value: 2500 }, { categoryId: 'cold', value: 0 }] };
const hot = { menuItemId: 'hot', total: 100, displayTotal: 102 };
const cold = { ...hot, menuItemId: 'cold' };

it('adisyon üst kategoriyi, açık sıfırı ve genel oranı ayırır, kuruşu her kalemde yuvarlar', () => {
  const p = categoryPreview(index, [hot, hot, cold, { ...hot, menuItemId: 'other' }, { ...hot, menuItemId: null }], true, 510, d);
  expect(p).toMatchObject({ amount: 62, count: 4, after: 448, empty: false });
  expect(Math.ceil(p.percent)).toBe(26);
});

it('adisyon ödenen, ikram ve indirimli satırları atlar, uygun ürün kalmayınca durur', () => {
  const skip = [cold, { ...hot, paidQuantity: 0.5 }, { ...hot, treat: { reason: null, note: null, byName: 'A' } },
    { ...hot, discount: { type: 'AMOUNT' as const, value: 10, amount: 10, reason: null, name: null, byName: null } }];
  expect(categoryPreview(index, skip, true, 300, d).empty).toBe(true);
  expect(categoryPreview(index, [...skip, hot], true, 402, d)).toMatchObject({ count: 1, amount: 26 });
});

it('açık seçimde bir uygunsuz ürün bütün işlemi engeller', () => {
  for (const line of [cold, { ...hot, paidQuantity: 1 }, { ...hot, displayTotal: 1 }]) {
    expect(categoryPreview(index, [hot, line], false, 204, d)).toMatchObject({ empty: true, amount: 0 });
  }
});

it('eksik menü ve döngüde genel oranı varsaymaz', () => {
  const cycle = categoryIndex({ items: [{ id: 'hot', categoryId: 'a' }], categories: [{ id: 'a', parentId: 'a' }] });
  for (const menu of [categoryIndex(), cycle]) expect(categoryPreview(menu, [hot], true, 102, d)).toMatchObject({ empty: true, unknown: true });
});
