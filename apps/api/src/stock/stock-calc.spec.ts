import { marginBp } from '../pos/catalog.service';
import { dec } from './stock';
import { consume, consumeMenu, consumeOption, Consumption, countDiff, CostInfo, deductionDelta, grossQuantity, menuUnitCost, optionUnitCost, profitOf, recipeCost, RecipeShape, saleContentHash, suggestPrice, transferLineTotal, transferNo, unitCostOf } from './stock-calc';

const products: Record<string, CostInfo> = {
  kahve: { name: 'Kahve', unitCost: dec(0.5), recipe: null }, // 0,50 kuruş / g
  sut: { name: 'Süt', unitCost: dec(3000), recipe: null }, // 30 TL / L
  yulaf: { name: 'Yulaf sütü', unitCost: dec(6000), recipe: null },
  bardak: { name: 'Bardak', unitCost: dec(200), recipe: null },
  surup: { name: 'Şurup', unitCost: null, recipe: null },
};
const lookup = (id: string) => products[id];

const latte: RecipeShape = {
  id: 'latte',
  yieldQuantity: dec(1),
  explodeOnSale: true,
  lines: [
    { productId: 'kahve', baseQuantity: dec(18), optionId: null },
    { productId: 'sut', baseQuantity: dec(0.2), optionId: null },
    { productId: 'bardak', baseQuantity: dec(1), optionId: null },
    { productId: 'sut', baseQuantity: dec(0.05), optionId: 'tam' },
    { productId: 'yulaf', baseQuantity: dec(0.05), optionId: 'yulaf' },
    { productId: 'surup', baseQuantity: dec(0.02), optionId: 'vanilya' },
  ],
  groups: [
    {
      id: 'g1',
      name: 'Süt tipi',
      required: true,
      options: [
        { id: 'tam', name: 'Tam yağlı', isDefault: true, saleKey: null },
        { id: 'yulaf', name: 'Yulaf', isDefault: false, saleKey: 'n:yulaf sutu' },
      ],
    },
    { id: 'g2', name: 'Şurup', required: false, options: [{ id: 'vanilya', name: 'Vanilya', isDefault: false, saleKey: 'n:vanilya' }] },
  ],
};

describe('stok 2 hesapları', () => {
  it('ürün maliyeti = ana reçete + zorunlu grubun varsayılanı; aralık en ucuz ve en pahalı seçimle', () => {
    const c = recipeCost(latte, lookup);
    // 18 g × 0,5 + 0,2 L × 3000 + 1 × 200 = 9 + 600 + 200 = 809; tam yağlı 0,05 × 3000 = 150.
    expect(c.base).toBe(809);
    expect(c.cost).toBe(959);
    expect(c.min).toBe(959);
    // Yulaf 0,05 × 6000 = 300; isteğe bağlı şurubun maliyeti bilinmiyor (0).
    expect(c.max).toBe(1109);
    expect(c.optionCosts).toEqual({ tam: 150, yulaf: 300, vanilya: 0 });
    // Bilinmeyen maliyet yalnızca isteğe bağlı grupta: ürün maliyeti eksik sayılmaz.
    expect(c.incomplete).toBe(false);
    expect(c.lineCosts).toEqual([9, 600, 200]);
  });

  it('maliyeti bilinmeyen ana malzeme maliyeti eksik yapar', () => {
    const c = recipeCost({ ...latte, lines: [...latte.lines, { productId: 'surup', baseQuantity: dec(0.01), optionId: null }] }, lookup);
    expect(c.incomplete).toBe(true);
    expect(c.missing).toEqual(['Şurup']);
  });

  it('yarı mamul maliyeti reçeteden, verimine bölünerek; döngü sonsuza gitmez', () => {
    const semi: RecipeShape = { id: 's', yieldQuantity: dec(2), explodeOnSale: true, lines: [{ productId: 'kahve', baseQuantity: dec(100), optionId: null }], groups: [] };
    const all: Record<string, CostInfo> = { ...products, demleme: { name: 'Soğuk demleme', unitCost: dec(9999), recipe: semi } };
    expect(Number(unitCostOf('demleme', (id) => all[id]))).toBe(25);
    const loop: RecipeShape = { id: 'l', yieldQuantity: dec(1), explodeOnSale: true, lines: [{ productId: 'loop', baseQuantity: dec(1), optionId: null }], groups: [] };
    const cyc: Record<string, CostInfo> = { loop: { name: 'Döngü', unitCost: dec(10), recipe: loop } };
    expect(Number(unitCostOf('loop', (id) => cyc[id]))).toBe(10);
  });

  it('fire: brüt = net ÷ (1 − fire); fire 0 iken miktar aynı kalır', () => {
    const net = dec('0.333333');
    expect(grossQuantity(net, 0)).toBe(net);
    expect(Number(grossQuantity(dec(800), 20))).toBe(1000);
    expect(Number(grossQuantity(dec(1), dec('95')))).toBe(20);
    expect(grossQuantity(dec(1), 7.5).toString()).toBe('1.081081');
  });

  it('ek kalemler maliyete ve yarı mamulün birim maliyetine girer; seçeneğe ve tüketime girmez', () => {
    const plain = recipeCost(latte, lookup);
    const extra = { ...latte, extraCost: dec(250) };
    expect(recipeCost(extra, lookup)).toMatchObject({ cost: plain.cost + 250, min: plain.min + 250, max: plain.max + 250, base: plain.base, extraCost: 250, optionCosts: plain.optionCosts });
    expect(plain.extraCost).toBe(0);
    const none = new Set<string>();
    expect(Number(menuUnitCost(extra, lookup, none).cost)).toBe(Number(menuUnitCost(latte, lookup, none).cost) + 250);
    expect(optionUnitCost(extra, 'yulaf', lookup)).toEqual(optionUnitCost(latte, 'yulaf', lookup));
    const semi: RecipeShape = { id: 's', yieldQuantity: dec(2), explodeOnSale: true, lines: [{ productId: 'kahve', baseQuantity: dec(100), optionId: null }], groups: [], extraCost: dec(30) };
    const all: Record<string, CostInfo> = { ...products, demleme: { name: 'Demleme', unitCost: null, recipe: semi } };
    expect(Number(unitCostOf('demleme', (id) => all[id]))).toBe(40);
  });

  it('satış: ana reçete × adet, zorunlu grupta seçim yoksa varsayılan; ayrı satırdaki opsiyon kendi adediyle', () => {
    const out = new Consumption();
    consumeMenu(out, latte, dec(2), new Set(), () => null);
    let r = out.rounded();
    expect(Number(r.get('kahve'))).toBe(36);
    expect(Number(r.get('sut'))).toBe(0.5);
    expect(Number(r.get('bardak'))).toBe(2);
    const out2 = new Consumption();
    consumeMenu(out2, latte, dec(1), new Set(['yulaf']), () => null);
    consumeOption(out2, latte, 'yulaf', dec(1), () => null);
    r = out2.rounded();
    expect(Number(r.get('sut'))).toBe(0.2);
    expect(Number(r.get('yulaf'))).toBe(0.05);
  });

  it('satışta açılan yarı mamul hammaddelere dağılır; açılmayan kendi stoğundan düşer', () => {
    const semi: RecipeShape = { id: 's', yieldQuantity: dec(2), explodeOnSale: true, lines: [{ productId: 'kahve', baseQuantity: dec(100), optionId: null }], groups: [] };
    const out = new Consumption();
    consume(out, 'demleme', dec(0.5), (id) => (id === 'demleme' ? semi : null));
    expect(Number(out.rounded().get('kahve'))).toBe(25);
    const kept = new Consumption();
    consume(kept, 'demleme', dec(0.5), (id) => (id === 'demleme' ? { ...semi, explodeOnSale: false } : null));
    expect(Number(kept.rounded().get('demleme'))).toBe(0.5);
  });

  it('düşüm farkı: yazılmış hareketlerle hedef arasındaki fark (tekrar gelen fişte 0)', () => {
    const target = new Map([
      ['kahve', dec(36)],
      ['sut', dec(0.5)],
    ]);
    expect([...deductionDelta(target, new Map())].map(([k, v]) => [k, Number(v)])).toEqual([
      ['kahve', -36],
      ['sut', -0.5],
    ]);
    const posted = new Map([
      ['kahve', dec(-36)],
      ['sut', dec(-0.5)],
    ]);
    expect(deductionDelta(target, posted).size).toBe(0);
    // Fiş iptal: hedef boş, hepsi geri yazılır.
    expect([...deductionDelta(new Map(), posted)].map(([k, v]) => [k, Number(v)])).toEqual([
      ['kahve', 36],
      ['sut', 0.5],
    ]);
  });

  it('fiş özeti içerik değişince değişir, satır sırası önemsizdir', () => {
    const a = saleContentHash({ status: 'COMPLETED', type: 'SALE', items: [{ productKey: 'a', quantity: 1, treat: false }, { productKey: 'b', quantity: 2, treat: false }] });
    const b = saleContentHash({ status: 'COMPLETED', type: 'SALE', items: [{ productKey: 'b', quantity: 2, treat: false }, { productKey: 'a', quantity: 1, treat: false }] });
    const c = saleContentHash({ status: 'CANCELLED', type: 'SALE', items: [{ productKey: 'b', quantity: 2, treat: false }, { productKey: 'a', quantity: 1, treat: false }] });
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });

  it('fiyat önerisi: hedefi tutturan en düşük KDV dahil fiyat; maliyeti eksik ya da KDV oranı bilinmeyende boş', () => {
    const c = (cost: number, incomplete = false) => ({ cost, incomplete });
    expect(suggestPrice(c(2_500), 1000, 75)).toEqual({ suggestedPrice: 11_000, suggestionBlocked: null });
    expect(suggestPrice(c(2_500), 1000, 75, 500)).toEqual({ suggestedPrice: 11_000, suggestionBlocked: null });
    expect(suggestPrice(c(2_510), 1000, 75, 500).suggestedPrice).toBe(11_500);
    expect(suggestPrice(c(2_500, true), 1000, 75)).toEqual({ suggestedPrice: null, suggestionBlocked: 'COST' });
    expect(suggestPrice(c(0), 1000, 75)).toEqual({ suggestedPrice: null, suggestionBlocked: 'COST' });
    expect(suggestPrice(c(2_500), null, 75)).toEqual({ suggestedPrice: null, suggestionBlocked: 'TAX' });
    const net = (p: number, rate: number) => profitOf(p, 0, rate).netPrice!;
    for (const cost of [1, 7, 333, 959, 12_345, 987_654]) for (const rate of [0, 100, 1000, 2000]) for (const target of [1, 33.3, 65, 72.5, 95]) {
      const price = suggestPrice(c(cost), rate, target).suggestedPrice!;
      const reaches = (p: number) => net(p, rate) > 0 && ((net(p, rate) - cost) / net(p, rate)) * 100 >= target - 1e-9;
      expect([cost, rate, target, reaches(price), price > 1 && reaches(price - 1)]).toEqual([cost, rate, target, true, false]);
    }
  });

  it('kâr, marj, sayım farkı, transfer tutarı ve belge numarası', () => {
    expect(profitOf(5000, 959, 0)).toEqual({ netPrice: 5000, grossProfit: 4041, margin: 80.8, markup: 421.4 });
    // Kâr KDV hariç fiyattandır; katalogdaki marj ile aynıdır.
    expect(profitOf(11_000, 2_500, 1000)).toEqual({ netPrice: 10_000, grossProfit: 7_500, margin: 75, markup: 300 });
    expect(profitOf(11_000, 2_500, 1000).margin! * 100).toBe(marginBp(11_000, 1000, 2_500));
    expect(profitOf(null, 959, 1000)).toEqual({ netPrice: null, grossProfit: null, margin: null, markup: null });
    const d = countDiff(dec(8), dec(10), dec(250));
    expect(Number(d.diff)).toBe(-2);
    expect(d.amount).toBe(-500);
    expect(d.errorRate).toBe(20);
    expect(countDiff(dec(1), dec(0), null)).toMatchObject({ amount: null, errorRate: null });
    expect(transferLineTotal(3, 1000, 1000)).toBe(2700);
    expect(transferNo('2026-12-13', 7)).toBe('TRF-20261213-007');
  });
});
