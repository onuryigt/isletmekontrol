import { usageWhy, UsageSide } from './usage-why';

const side = (products: [string, number, number][], over: Partial<UsageSide> = {}): UsageSide => ({ products: products.map(([key, soldQuantity, quantity]) => ({ key, soldQuantity, quantity })), unmatched: 0, waste: 0, count: 0, ...over });
const total = (r: ReturnType<typeof usageWhy>) => Object.values(r.effects).reduce((a, b) => a + b, 0);

describe('usageWhy', () => {
  it('farkı satılan adet, bir adetteki miktar, zayi ve sayım farkına böler; toplam farka eşittir', () => {
    // Latte 10 → 15 adet, bir adette 2000 → 2200; mocha artık yok; kek yeni.
    const r = usageWhy(side([['latte', 10, 20_000], ['mocha', 4, 4_000]], { waste: 500, count: -200, unmatched: 100 }), side([['latte', 15, 33_000], ['kek', 1, 700]], { waste: 1_500, count: 300 }));
    expect(r.items.map((i) => [i.key, i.diff, i.soldEffect, i.perItemEffect])).toEqual([['latte', 13_000, 10_000, 3_000], ['mocha', -4_000, -4_000, 0], ['kek', 700, 700, 0]]);
    expect(r.effects).toEqual({ sold: 6_700, perItem: 3_000, unmatched: -100, waste: 1_000, count: 500 });
    expect(r).toMatchObject({ before: { recipe: 24_100, actual: 24_400 }, after: { recipe: 33_700, actual: 35_500 }, diff: 11_100, rest: { count: 0, diff: 0 } });
    expect(total(r)).toBe(r.diff);
  });

  it('adet ve reçete ters yönde birbirini götürürse ürün yine görünür', () => {
    const r = usageWhy(side([['latte', 10, 20_000]]), side([['latte', 20, 20_000]]));
    expect(r).toMatchObject({ diff: 0, effects: { sold: 20_000, perItem: -20_000 }, items: [{ key: 'latte', diff: 0 }] });
  });

  it('malzeme reçeteye eklendiyse ya da çıkarıldıysa neden adet değil, bir adetteki miktardır', () => {
    expect(usageWhy(side([['burger', 30, 0]]), side([['burger', 31, 15_500]])).effects).toMatchObject({ sold: 0, perItem: 15_500 });
    expect(usageWhy(side([['burger', 30, 15_000]]), side([['burger', 31, 0]])).effects).toMatchObject({ sold: 500, perItem: -15_500 });
  });

  it('yuvarlama farkı reçete değişikliği sayılmaz; iadesi ağır basan dönem adede yazılır', () => {
    expect(usageWhy(side([['latte', 3, 1_000]]), side([['latte', 6, 2_001]])).effects).toMatchObject({ sold: 1_001, perItem: 0 });
    expect(usageWhy(side([['latte', -1, -200]]), side([['latte', 2, 400]])).effects).toMatchObject({ sold: 600, perItem: 0 });
  });

  it('en çok değişen altı ürün, kalanların toplamı ayrı', () => {
    const r = usageWhy(side([]), side(Array.from({ length: 8 }, (_, i): [string, number, number] => [`u${i}`, 1, (i + 1) * 10])));
    expect(r.items.map((i) => i.diff)).toEqual([80, 70, 60, 50, 40, 30]);
    expect(r.rest).toEqual({ count: 2, diff: 30 });
    expect(total(r)).toBe(360);
  });
});
