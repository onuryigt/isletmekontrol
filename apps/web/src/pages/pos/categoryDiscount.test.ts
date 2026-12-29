import { expect, it } from 'vitest';
import type { OpsDiscount } from '../../lib/posTicketOps';
import { categoryDiscountApplied, categoryIndex, categoryPreview } from './categoryDiscount';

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

const capped = { ...d, maxAmount: 30 };
const menu = { categories: [{ id: 'hot', parentId: 'drink' }, { id: 'drink' }], items: [{ id: 'hot', categoryId: 'hot' }] };
const discounted = (amount: number, maxAmount = amount) => ({
  ...hot, discount: { name: d.name, type: 'PERCENT' as const, value: 2500, amount, maxAmount, reason: null, byName: null },
});

it('iki satırda tek adisyon tavanı vardır, önizleme iki kez sınır uygulamaz', () => {
  expect(categoryPreview(index, [hot, hot], true, 204, capped))
    .toMatchObject({ amount: 30, after: 174, count: 2, capped: true });
});

it('sunucunun kalemlere paylaştırdığı tavanın toplamını denetler', () => {
  expect(categoryDiscountApplied(menu, [discounted(15), discounted(15)], capped)).toBe(true);
  expect(categoryDiscountApplied(menu, [discounted(14), discounted(15)], capped)).toBe(false);
  expect(categoryDiscountApplied(menu, [discounted(15), discounted(16)], capped)).toBe(false);
});

it('her kaleme ayrı üst sınır yazılmışsa ödeme adımını açmaz', () => {
  expect(categoryDiscountApplied(menu, [discounted(26, 30), discounted(26, 30)], capped)).toBe(false);
});

it('ödenmiş satırın indirimi tavanı ikinci kez kullanıma açmaz', () => {
  const paid = { ...discounted(15), paidQuantity: 1 };
  expect(categoryDiscountApplied(menu, [paid, discounted(15)], capped)).toBe(true);
  expect(categoryDiscountApplied(menu, [paid, discounted(26)], capped)).toBe(false);
  expect(categoryPreview(index, [paid, hot], true, 102, capped)).toMatchObject({ amount: 15, after: 87, count: 1, capped: true });
});

it('üst sınır dolduğunda sonradan eklenen kahve için ikinci indirim önerilmez', () => {
  const lines = [discounted(15), discounted(15), hot];
  expect(categoryPreview(index, lines, true, 276, capped)).toMatchObject({ amount: 0, empty: true });
});

it('başka kampanyanın payı bu kampanyanın tavanını tüketmez', () => {
  const unrelated = discounted(15);
  unrelated.discount.name = 'Farklı';
  expect(categoryPreview(index, [unrelated, hot], true, 189, capped)).toMatchObject({ amount: 26, after: 163 });
});

it('tekli ve çoklu seçimde yalnız seçilmeyen kalemlerin payı düşer', () => {
  expect(categoryPreview(index, [discounted(8), hot], false, 204, capped, [discounted(10)]))
    .toMatchObject({ amount: 20, after: 184, count: 2 });
  expect(categoryPreview(index, [discounted(8)], false, 102, capped, [discounted(10)]))
    .toMatchObject({ amount: 20, after: 82, count: 1 });
});

function identified(discountId: string | null, name = d.name) {
  const row = discounted(15);
  return { ...row, discount: { ...row.discount, discountId, name } };
}

it.each(['other', null])('aynı ad ve oran, farklı veya elle girilmiş indirim (%s) için kanıt olmaz', id => {
  const other = identified(id);
  expect(categoryDiscountApplied(menu, [other, other], capped)).toBe(false);
  expect(categoryPreview(index, [other, hot], true, 189, capped)).toMatchObject({ amount: 26 });
});

it('adı değişen tanımın kullanılmış payı aynı kimlikle kalır', () => {
  const previous = identified(d.id, 'Eski ad');
  expect(categoryPreview(index, [previous, hot], true, 189, capped)).toMatchObject({ amount: 15 });
  expect(categoryDiscountApplied(menu, [previous, identified(d.id)], capped)).toBe(true);
});

it('bir kuruşun iki eşit kalemde yalnız son kaleme düştüğünü doğrular', () => {
  const one = { ...d, maxAmount: 1 };
  expect(categoryPreview(index, [hot, hot], true, 204, one)).toMatchObject({ count: 1, amount: 1, after: 203 });
  expect(categoryDiscountApplied(menu, [hot, discounted(1)], one)).toBe(true);
  expect(categoryDiscountApplied(menu, [hot, discounted(1)], capped)).toBe(false);
});

it('toplam doğru olsa dahi üst sınır payları toplamı tavanı aşamaz', () => {
  expect(categoryDiscountApplied(menu, [discounted(26, 30), discounted(4)], capped)).toBe(false);
});

it('tavanlı dağıtımda sıfıra yuvarlanan satırı atlar, diğer satırın indirimini korur', () => {
  const tiny = { ...hot, displayTotal: 1 };
  expect(categoryPreview(index, [hot, tiny], true, 103, capped)).toMatchObject({ amount: 26, count: 1, after: 77 });
  expect(categoryPreview(index, [tiny], true, 1, capped)).toMatchObject({ empty: true });
});
