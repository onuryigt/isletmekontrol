import { lookedNotSold, type LookedProduct } from './looked-not-sold';

const row = (itemId: string, views: number, sold: number, extra: Partial<LookedProduct> = {}): LookedProduct =>
  ({ itemId, name: itemId, categoryId: 'ana', views, sold, price: 20_000, photo: true, text: true, ...extra });
/** Olağan oran 0,5: on bakışa beş satış. */
const menu = [row('a', 40, 20), row('b', 30, 15), row('c', 20, 10), row('d', 50, 26), row('e', 60, 29)];
const prices = (rows: LookedProduct[]) => rows.map((r) => ({ itemId: r.itemId, categoryId: r.categoryId, price: r.price ?? 0 }));
const run = (rows: LookedProduct[]) => lookedNotSold(rows, prices(rows));

describe('QR menüde çok bakılıp az satılan ürün', () => {
  it('kategorisinin olağanının yarısından az satılan ürün görünen eksikleriyle gelir, en çok kaçan önce', () => {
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

  it('ölçü ürünün kendi kategorisidir: bakılmadan söylenen içecekler yemeğin olağanını yükseltmez', () => {
    const drinks = ['su', 'çay', 'ayran', 'kola', 'soda', 'kahve'].map((id) => row(id, 12, 300, { categoryId: 'içecek' }));
    expect(run([...menu, ...drinks, row('burger', 200, 300)])).toEqual([]);
    expect(run([...menu, ...drinks, row('levrek', 80, 6)])!.map((r) => [r.itemId, r.usual])).toEqual([['levrek', 40]]);
    // Kategorisinde karşılaştıracak ürün yoksa ya da kategorisi yoksa yazılmaz.
    expect(run([...menu, row('künefe', 80, 0, { categoryId: 'tatlı' }), row('özel', 80, 0, { categoryId: null })])).toEqual([]);
  });

  it('olağan satış bakılandan çok olamaz; kategorisinin ortancası kadar satan ürün yazılmaz', () => {
    const drinks = ['su', 'çay', 'ayran', 'kola'].map((id) => row(id, 12, 300, { categoryId: 'içecek' }));
    expect(run([...drinks, row('limonata', 50, 4, { categoryId: 'içecek' })])!.map((r) => [r.itemId, r.usual])).toEqual([['limonata', 50]]);
    expect(run([...['a', 'b', 'c', 'd'].map((id) => row(id, 20, 10)), row('pizza', 100, 10)])).toEqual([]);
    // Çok satan içecekler yemeğin sınırını yükseltmez.
    expect(run([...drinks, ...['a', 'b', 'c'].map((id) => row(id, 40, 50)), row('köfte', 150, 70)])).toEqual([]);
  });

  it('yeterli ürün ya da hiç satış yoksa yorum yapılmaz', () => {
    expect(run(menu.slice(0, 3))).toBeNull();
    expect(run(menu.map((r) => ({ ...r, sold: 0 })))).toBeNull();
  });

  it('fiyat yalnız kategorisinde en az üç başka ürün varsa ve karşılaştırılabiliyorsa neden sayılır', () => {
    const pricey = (extra: Partial<LookedProduct>) => run([...menu, row('x', 80, 0, { price: 30_000, ...extra })])![0].reasons;
    expect(pricey({})).toEqual(['PRICE']);
    expect(pricey({ price: 29_900 })).toEqual([]);
    // Tartılı ürünün fiyatı gelmez: ne kendisi pahalı sayılır ne ötekilerin ölçüsüne girer.
    expect(pricey({ price: null })).toEqual([]);
    const rows = [...menu.slice(0, 3), row('antrikot', 30, 15, { price: null }), row('kuzu', 30, 15, { price: null })];
    expect(run([...rows, row('x', 80, 0, { price: 30_000 })])![0].reasons).toEqual(['PRICE']);
    expect(run([...rows.slice(1), row('x', 80, 0, { price: 30_000 })])![0].reasons).toEqual([]);
  });
});
