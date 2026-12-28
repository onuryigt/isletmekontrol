import { describe, expect, it } from 'vitest';
import { buildLines, newLine } from './parts';
import { purchasePriceInput } from './purchasePrice';

const item = { productId: 'süt', unitId: 'ml' };
const row = { ...item, quantity: 10 };
const original = { ...item, id: 'ilk', unitPrice: 0.4, note: 'Soğuk' };
const draft = newLine({ ...item, qty: '10', original, price: purchasePriceInput(original.unitPrice) });

describe('sipariş düzenlemede satır fiyatı', () => {
  it('aynı ürün iki kez girildiğinde kimliğe göre korur, sıfır yazılanı ayrı değiştirir', () => {
    const zero = newLine({ ...draft, original: { ...original, id: 'ikinci' }, price: '0,00' });
    expect(draft.price).toBe('0,004');
    expect(buildLines([zero, newLine({ ...item, fromList: true }), draft], true, true).lines).toEqual([
      { ...row, id: 'ikinci', note: 'Soğuk', priceMode: 'NEW', unitPrice: 0 },
      { ...row, id: 'ilk', note: 'Soğuk', priceMode: 'KEEP' },
    ]);
  });

  it('fiyat görme izni yokken miktar değişikliği fiyatı değiştirmez', () => {
    expect(buildLines([{ ...draft, qty: '12', price: '' }], false, true).lines).toEqual([
      { ...row, quantity: 12, id: 'ilk', note: 'Soğuk', priceMode: 'KEEP' },
    ]);
  });

  it('boş bırakılan kayıtlı fiyatla bilerek silineni ayırır', () => {
    const blank = { ...draft, price: '' };
    expect(buildLines([blank], true, true).lines).toEqual([{ ...row, id: 'ilk', note: 'Soğuk', unitPrice: null }]);
    expect(buildLines([{ ...blank, original: { ...original, unitPrice: null } }], true, true).lines)
      .toEqual([{ ...row, id: 'ilk', note: 'Soğuk', priceMode: 'KEEP' }]);
  });

  it('ürün veya birim değişiminde eski fiyatı korumaz', () => {
    for (const change of [{ productId: 'su' }, { unitId: 'litre' }]) {
      const line = buildLines([{ ...draft, ...change, price: '' }], true, true).lines[0];
      expect(line).not.toHaveProperty('priceMode');
      expect(line).toMatchObject({ ...change, unitPrice: null });
    }
  });

  it('yeni siparişe düzeltme alanları göndermez, düzenlerken eklenen satıra kimlik uydurmaz', () => {
    const next = newLine({ ...item, qty: '10', price: '12,30' });
    expect(buildLines([next], true).lines).toEqual([{ ...row, unitPrice: 1230 }]);
    expect(buildLines([next], true, true).lines).toEqual([{ ...row, unitPrice: 1230, priceMode: 'NEW' }]);
  });

  it.each(['1.500', '0,013', '-1', '0,0x', '9007199254740992'])('yeni fiyatı sessizce yuvarlamaz: %s', price => {
    expect(buildLines([{ ...draft, price }], true, true).error).toBeTruthy();
  });
});
