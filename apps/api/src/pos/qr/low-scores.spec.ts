import { type Bill, kitchenWait, lowScores } from './low-scores';

const bill = (low: boolean, names: string[], over: Partial<Bill> = {}): Bill => ({ low, products: names.map((n) => ({ id: n, name: n })), hour: 13, wait: null, ...over });
const times = (n: number, b: Bill) => Array.from({ length: n }, () => b);

describe('düşük puanın nedeni', () => {
  it('düşük puanlı hesaplarda ötekilerden belirgin çok geçen ürünü bulur; herkesin aldığı ürünü suçlamaz', () => {
    const r = lowScores([...times(4, bill(true, ['Köfte', 'Su'])), ...times(4, bill(false, ['Köfte', 'Su'])), ...times(1, bill(true, ['Pide', 'Su'])), ...times(15, bill(false, ['Pide', 'Su']))])!;
    expect(r).toMatchObject({ bills: 24, low: 5, products: [{ itemId: 'Köfte', name: 'Köfte', bills: 8, low: 4 }], hours: [], wait: null });
  });

  it('üçten az düşük puanda neden aranmaz; az satılan ürün yazılmaz', () => {
    expect(lowScores([...times(2, bill(true, ['Köfte'])), ...times(20, bill(false, ['Pide']))])).toBeNull();
    expect(lowScores([...times(4, bill(true, ['Köfte'])), ...times(20, bill(false, ['Pide']))])!.products).toEqual([]);
  });

  it('saat dilimi ve mutfak beklemesi ötekilerle karşılaştırılır', () => {
    const r = lowScores([...times(4, bill(true, [], { hour: 20, wait: 34 })), ...times(3, bill(false, [], { hour: 19, wait: 20 })), ...times(12, bill(false, [], { wait: 18 }))])!;
    expect(r.hours).toEqual([{ from: 18, to: 21, bills: 7, low: 4 }]);
    expect(r.wait).toEqual({ low: 34, others: 18 });
    expect(lowScores([...times(4, bill(true, [], { wait: 21 })), ...times(12, bill(false, [], { wait: 18 }))])!.wait).toBeNull();
  });

  it('puanla ilgisi olmayan bekleme farkı yazılmaz', () => {
    let seed = 5;
    const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    const wrong = Array.from({ length: 200 }, () => lowScores(Array.from({ length: 40 }, (_, i) => bill(i < 6, [], { wait: 5 + Math.floor(random() * 40) })))!.wait).filter(Boolean);
    expect(wrong.length).toBeLessThanOrEqual(16);
  });

  it('aynı ürün hesapta iki satırsa bir kez sayılır', () => {
    expect(lowScores([...times(3, bill(true, ['Köfte', 'Köfte'])), ...times(2, bill(false, ['Köfte'])), ...times(10, bill(false, ['Pide']))])!.products).toEqual([{ itemId: 'Köfte', name: 'Köfte', bills: 5, low: 3 }]);
  });

  it('çok ürünlü menüde rastlantı ürün suçlanmaz', () => {
    // 100 hesap, 10 düşük; her hesapta 40 üründen 4'ü. Puanla ilgisi yok: denemelerin çoğunda ürün çıkmamalı.
    let seed = 7;
    const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    const noisy = Array.from({ length: 100 }, () => lowScores(Array.from({ length: 100 }, (_, i) => bill(i < 10, Array.from({ length: 4 }, () => 'U' + Math.floor(random() * 40)))))!).filter((r) => r.products.length);
    expect(noisy.length).toBeLessThanOrEqual(12);
  });

  describe('mutfakta bekleme', () => {
    const at = (m: number) => new Date(Date.UTC(2027, 0, 1, 19, m));
    const item = (sent: number, ready: number | null, served: number | null = null) => ({ sentAt: at(sent), readyAt: ready === null ? null : at(ready), servedAt: served === null ? null : at(served) });

    it('en uzun bekleyen ürün, hazır ya da servis edilmesine kadar', () => {
      expect(kitchenWait([item(0, 12), item(5, 40), item(10, null, 20)], at(60))).toBe(35);
      expect(kitchenWait([item(0, 50, 14)], at(60))).toBe(14);
      expect(kitchenWait([], at(60))).toBeNull();
    });

    it('puan ya da ödeme anında hazır denmemiş ürün varsa süre bilinmez; sonradan söylenen ürün sayılmaz', () => {
      expect(kitchenWait([item(0, 240)], at(60))).toBeNull();
      expect(kitchenWait([item(0, 3), item(0, null)], at(50))).toBeNull();
      expect(kitchenWait([item(0, 3), item(55, null)], at(50))).toBe(3);
    });
  });
});
