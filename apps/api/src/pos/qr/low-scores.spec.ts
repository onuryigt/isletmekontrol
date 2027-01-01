import { type Bill, lowScores } from './low-scores';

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

  it('aynı ürün hesapta iki satırsa bir kez sayılır', () => {
    expect(lowScores([...times(3, bill(true, ['Köfte', 'Köfte'])), ...times(2, bill(false, ['Köfte'])), ...times(10, bill(false, ['Pide']))])!.products).toEqual([{ itemId: 'Köfte', name: 'Köfte', bills: 5, low: 3 }]);
  });
});
