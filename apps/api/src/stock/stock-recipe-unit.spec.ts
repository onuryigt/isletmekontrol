import { dec } from './stock';
import { grossQuantity } from './stock-calc';
import { unitIssueOf } from './stock-recipe-data';

const g = { family: 'WEIGHT', ratio: 1 } as const;
const kg = { family: 'WEIGHT', ratio: 1000 } as const;
const ml = { family: 'VOLUME', ratio: 1 } as const;
const deste = { family: 'PIECE', ratio: 10 } as const;
const duzine = { family: 'PIECE', ratio: 12 } as const;
const line = (quantity: number, baseQuantity: number, wastePercent = 0, wasteQuantity = 0) => ({ quantity: dec(quantity), baseQuantity: dec(baseQuantity), wastePercent: dec(wastePercent), wasteQuantity: dec(wasteQuantity) });

describe('reçete satırının birimi ürünle bağdaşıyor mu', () => {
  it('başka aileden birim çevrilemez', () => {
    expect(unitIssueOf(line(200, 0.2), ml, kg)).toBe('FAMILY');
  });

  it('doğru çevrilmiş, fireli ve yuvarlanmış satır uyarmaz', () => {
    expect(unitIssueOf(line(250, 0.25), g, kg)).toBeNull();
    expect(unitIssueOf({ ...line(250, 0, 7), baseQuantity: grossQuantity(dec(0.25), 7) }, g, kg)).toBeNull();
    // Hazırlık reçetesi yuvarlanmış miktarı porsiyonla çarpar: 7,33 g × 50.
    expect(unitIssueOf(line(366.5, 0.365), g, kg)).toBeNull();
    // Stok biriminde 0'a yuvarlanan çok küçük miktar.
    expect(unitIssueOf(line(0.01, 0), g, kg)).toBeNull();
  });

  it('miktarla girilen fire düşülen miktara dahildir', () => {
    expect(unitIssueOf(line(800, 1, 0, 200), g, kg)).toBeNull();
    expect(unitIssueOf(line(800, 0.8, 0, 200), g, kg)).toBe('AMOUNT');
  });

  it('kartın birimi değişince eski birimde kalan miktar bulunur', () => {
    expect(unitIssueOf(line(250, 250), g, kg)).toBe('AMOUNT');
    expect(unitIssueOf(line(0.25, 0.25), kg, g)).toBe('AMOUNT');
    expect(unitIssueOf(line(1, 1, 7), g, kg)).toBe('AMOUNT');
    // En yakın iki hazır birim: 1 düzine 1,2 destedir.
    expect(unitIssueOf(line(1, 1), duzine, deste)).toBe('AMOUNT');
  });
});
