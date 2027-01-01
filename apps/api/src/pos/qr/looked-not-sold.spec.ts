import { lookedNotSold, type LookedProduct } from './looked-not-sold';

const row = (itemId: string, views: number, sold: number, extra: Partial<LookedProduct> = {}): LookedProduct =>
  ({ itemId, name: itemId, categoryId: 'ana', views, sold, price: 20_000, photo: true, text: true, ...extra });
/** Olağan oran 0,5: on bakışa beş satış. */
const menu = [row('a', 40, 20), row('b', 30, 15), row('c', 20, 10), row('d', 50, 26), row('e', 60, 29)];
const prices = (rows: LookedProduct[]) => rows.map((r) => ({ itemId: r.itemId, categoryId: r.categoryId, price: r.price ?? 0 }));
const run = (rows: LookedProduct[]) => lookedNotSold(rows, prices(rows));

describe('QR menüde çok bakılıp az satılan ürün', () => {
  it('menünün olağanının yarısından az satılan ürün görünen eksikleriyle gelir, en çok kaçan önce', () => {
    const rows = [...menu, row('levrek', 80, 6, { photo: false, text: false, price: 45_000 }), row('köfte', 40, 5)];
    expect(run(rows)).toEqual([
      { itemId: 'levrek', name: 'levrek', views: 80, sold: 6, usual: 40, reasons: ['PHOTO', 'DESCRIPTION', 'PRICE'], price: 45_000, categoryPrice: 20_000 },
      { itemId: 'köfte', name: 'köfte', views: 40, sold: 5, usual: 20, reasons: [] },
    ]);
  });

  it('bakılmadan söylenen su ölçüyü bozmaz', () => {
    expect(run([...menu, row('su', 12, 900)])).toEqual([]);
  });

  it('az bakılan ürün ve beklenen satışı az olan ürün yazılmaz', () => {
    expect(run([...menu, row('yeni', 9, 0), row('tatlı', 15, 0)])).toEqual([]);
  });

  it('yeterli ürün ya da hiç satış yoksa yorum yapılmaz', () => {
    expect(run(menu.slice(0, 4))).toBeNull();
    expect(run(menu.map((r) => ({ ...r, sold: 0 })))).toBeNull();
  });

  it('fiyat yalnız kategorisinde en az üç başka ürün varsa ve satışta sorulmuyorsa neden sayılır', () => {
    const pricey = (extra: Partial<LookedProduct>) => run([...menu, row('x', 80, 0, { price: 30_000, ...extra })])![0].reasons;
    expect(pricey({})).toEqual(['PRICE']);
    expect(pricey({ price: 29_900 })).toEqual([]);
    expect(pricey({ categoryId: 'başka' })).toEqual([]);
    expect(pricey({ categoryId: null })).toEqual([]);
    expect(pricey({ price: null })).toEqual([]);
  });
});
