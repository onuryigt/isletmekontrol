/** Ürün maliyeti: saf hesap, satış günündeki fiyat, reçete ve seçenek kuralları. */
import { CostHistoryRow, costOnDay, groupCostHistory } from '../stock/cost-on-day';
import { dec } from '../stock/stock';
import { CostLookup, menuUnitCost, unitCostOf } from '../stock/stock-calc';
import { itemsConsumption, RecipeData, RecipeRow, toShape } from '../stock/stock-recipe-data';
import { CostPart, costRow, noCostInfo, productCosts, UnitCostResult } from './product-cost';
import { companionRules, UnitCosts } from './product-cost-data';

const known = (n: number | string): UnitCostResult => ({ cost: dec(n) });
const part = (p: Partial<CostPart>): CostPart => ({
  label: p.name ?? 'Latte', businessId: 'b', productKey: 'latte', name: 'Latte', treat: false, isReturn: false, taxed: true,
  lines: 1, quantity: p.lines ?? 1, revenue: 0, base: 0, unit: known(0), restock: false, ...p,
});
const one = (parts: CostPart[], label = 'Latte') => costRow(productCosts(parts, [label]).of(label), label);

describe('rapor satırı ve toplam', () => {
  // Sözleşmedeki örnek: 100 satış, 2 ikram, 1 iade; 60 adet 30,00'dan, 42 adet 32,00'den.
  const latte = [
    part({ lines: 60, revenue: 660_000, base: 600_000, unit: known(3000) }),
    part({ lines: 40, revenue: 440_000, base: 400_000, unit: known(3200) }),
    part({ lines: 2, treat: true, unit: known(3200) }),
    part({ lines: 1, isReturn: true, revenue: -11_000, base: -10_000, unit: known(3200) }),
  ];
  const cheesecake = part({ label: 'Cheesecake', name: 'Cheesecake', productKey: 'cheesecake', lines: 10, revenue: 165_000, base: 150_000, unit: { cost: null, reason: 'NO_RECIPE' } });

  it('sözleşmenin örneği birebir çıkar', () => {
    const r = productCosts([...latte, cheesecake], ['Latte', 'Cheesecake']);
    expect(costRow(r.of('Latte'), 'Latte')).toEqual({
      unitCost: 3082, cost: 314_400, treatCost: 6_400, costBase: 990_000, grossProfit: 675_600, margin: 68.2, coverage: '103/103', costStatus: 'Tam',
      _costState: 'FULL', _costReasons: [], _missingIngredients: [],
    });
    expect(costRow(r.of('Cheesecake'), 'Cheesecake')).toEqual({
      unitCost: null, cost: null, treatCost: null, costBase: null, grossProfit: null, margin: null, coverage: '0/10', costStatus: 'Reçete yok',
      _costState: 'NONE', _costReasons: ['NO_RECIPE'], _missingIngredients: [], _recipe: '/panel/stok/receteler?ara=Cheesecake',
    });
    expect(r.totals).toMatchObject({ cost: 314_400, treatCost: 6_400, costBase: 990_000, grossProfit: 675_600, margin: 68.2, covered: 103, lines: 113 });
    expect(r.info).toEqual({
      state: 'OK', method: 'LAST', text: 'Tahmini maliyet: satış günündeki son alış fiyatı ve bugünkü reçete. Maliyeti bilinen kalem 103/113.',
      coveredLines: 103, totalLines: 113, uncoveredRevenue: 165_000, fallbackIngredients: 0, missingCount: 1,
      missing: [{ reason: 'NO_RECIPE', businessId: 'b', productKey: 'cheesecake', name: 'Cheesecake', quantity: 10, revenue: 165_000, ingredients: [], link: '/panel/stok/receteler?ara=Cheesecake' }],
    });
  });

  it('ekranda olmayan satır toplama ve eksik listesine girmez', () => {
    const r = productCosts([...latte, cheesecake], ['Latte']);
    expect(r.totals).toMatchObject({ covered: 103, lines: 103 });
    expect(r.info).toMatchObject({ totalLines: 103, uncoveredRevenue: 0, missingCount: 0 });
  });

  it('kısmi kapsama: kâr yalnız bilinen 118 kalemden', () => {
    const x = [part({ lines: 118, revenue: 129_800, base: 118_000, unit: known(400) }), part({ lines: 2, revenue: 2_200, base: 2_000, unit: { cost: null, reason: 'NO_PRICE', missing: ['Süt', 'Kahve'] } })];
    expect(one(x)).toMatchObject({ coverage: '118/120', cost: 47_200, costBase: 118_000, grossProfit: 70_800, margin: 60, costStatus: 'Fiyatı olmayan malzeme var', _costState: 'PARTIAL', _missingIngredients: ['Kahve', 'Süt'] });
    expect(productCosts(x, ['Latte']).info.uncoveredRevenue).toBe(2_200);
  });

  it('ikramın maliyeti bilinmiyorsa "Bunun ikramı" boştur, ikram yoksa sıfırdır; bilinen ikram varsa o yazar', () => {
    const paid = part({ revenue: 1_100, base: 1_000, unit: known(300) });
    const lost = part({ treat: true, unit: { cost: null, reason: 'NO_RECIPE' } });
    expect(one([paid])).toMatchObject({ cost: 300, treatCost: 0 });
    expect(one([paid, lost])).toMatchObject({ cost: 300, treatCost: null, coverage: '1/2' });
    expect(one([paid, lost, part({ treat: true, unit: known(200) })])).toMatchObject({ cost: 500, treatCost: 200, coverage: '2/3' });
    expect(productCosts([paid, lost], ['Latte']).totals.treatCost).toBeNull();
  });

  it('KDV oranı bilinmeyen satış maliyete ve kâra girmez, adet maliyeti görünür; ikramda oran aranmaz', () => {
    expect(one([part({ lines: 3, revenue: 3_000, taxed: false, unit: known(500) })])).toMatchObject({
      unitCost: 500, cost: null, treatCost: null, costBase: null, grossProfit: null, margin: null, coverage: '0/3', costStatus: 'KDV oranı yok', _costReasons: ['NO_TAX_RATE'],
    });
    expect(productCosts([part({ taxed: false, unit: known(500) })], ['Latte']).info.missing[0]).toMatchObject({ reason: 'NO_TAX_RATE', link: null });
    expect(one([part({ treat: true, taxed: false, unit: known(500) })])).toMatchObject({ cost: 500, treatCost: 500, grossProfit: -500, margin: null, coverage: '1/1', costStatus: 'Tam' });
  });

  it('iade: malzeme stoğa dönmüyorsa maliyet kalır, dönüyorsa düşer; yalnız iade varsa marj boş', () => {
    const back = (restock: boolean) => part({ isReturn: true, revenue: -1_100, base: -1_000, unit: known(300), restock });
    const sale = part({ lines: 2, revenue: 2_200, base: 2_000, unit: known(300) });
    expect(one([sale, back(false)])).toMatchObject({ unitCost: 300, cost: 600, costBase: 1_000, grossProfit: 400 });
    expect(one([sale, back(true)])).toMatchObject({ unitCost: 300, cost: 300, costBase: 1_000, grossProfit: 700 });
    expect(one([back(false)])).toMatchObject({ unitCost: null, cost: 0, costBase: -1_000, grossProfit: -1_000, margin: null });
    expect(one([back(true)])).toMatchObject({ cost: -300, grossProfit: -700, margin: null });
  });

  it('Ödenmez: tamamı ödenmeyen kalem ikramdır, bir kısmı ödenmeyen tam maliyetli satıştır', () => {
    // Kasadan bu iki biçimde gelir (pos/mirror.ts): ikram satırı ya da indirimli satış.
    expect(one([part({ treat: true, unit: known(400) })])).toMatchObject({ cost: 400, treatCost: 400, costBase: 0, grossProfit: -400 });
    expect(one([part({ revenue: 550, base: 500, unit: known(400) })])).toMatchObject({ cost: 400, treatCost: 0, costBase: 500, grossProfit: 100 });
  });

  it('nedenler: izlenmeyen reçete, eşleşmemiş ürün, başka para birimi; birden çok neden', () => {
    const x = (['IGNORED', 'NO_PRODUCT_KEY', 'OTHER_CURRENCY'] as const).map((reason, i) => part({ label: reason, name: reason, productKey: reason === 'NO_PRODUCT_KEY' ? null : reason, revenue: 100 * (i + 1), unit: { cost: null, reason } }));
    const r = productCosts(x, x.map((p) => p.label));
    expect(x.map((p) => costRow(r.of(p.label), p.label).costStatus)).toEqual(['Reçetesi izlenmiyor', 'Ürün eşleşmemiş', 'Para birimi farklı']);
    expect(x.map((p) => costRow(r.of(p.label), p.label))).not.toContainEqual(expect.objectContaining({ _recipe: expect.anything() }));
    expect(r.info).toMatchObject({ missingCount: 2, uncoveredRevenue: 600 });
    expect(r.info.missing.map((m) => [m.reason, m.link])).toEqual([['OTHER_CURRENCY', null], ['NO_PRODUCT_KEY', null]]);
    expect(one([part({ unit: { cost: null, reason: 'NO_RECIPE' } }), part({ taxed: false })])).toMatchObject({ costStatus: 'Birden çok eksik', _costReasons: ['NO_RECIPE', 'NO_TAX_RATE'] });
  });

  it('satışı olmayan satır boştur', () => {
    expect(one([])).toEqual({ unitCost: null, cost: null, treatCost: null, costBase: null, grossProfit: null, margin: null, coverage: '0/0', costStatus: null, _costState: 'EMPTY', _costReasons: [], _missingIngredients: [] });
  });

  it('yuvarlama sondadır: 0,034 TL maliyetli seçenek 1.000 kez satılınca 34,00 TL', () => {
    expect(one([part({ lines: 1000, unit: known('3.4') })]).cost).toBe(3_400);
    const thirds = Array.from({ length: 3 }, (_, i) => part({ label: `Ü${i}`, unit: known('0.4') }));
    const r = productCosts(thirds, thirds.map((p) => p.label));
    expect(thirds.map((p) => r.of(p.label).cost)).toEqual([0, 0, 0]);
    expect(r.totals.cost).toBe(1);
  });

  it('iki rapor grubundaki ürün her grupta sayılır, eksik listesinde bir kez yazar', () => {
    const lost: UnitCostResult = { cost: null, reason: 'NO_RECIPE' };
    const x = [part({ label: 'Sıcak', revenue: 100, unit: lost }), part({ label: 'Kahve', revenue: 100, unit: lost })];
    const r = productCosts(x, ['Sıcak', 'Kahve'], true);
    expect(r.totals.lines).toBe(2);
    expect(r.info).toMatchObject({ missingCount: 1, uncoveredRevenue: 200, missing: [{ quantity: 1, revenue: 100 }] });
  });

  it('en çok 20 eksik ürün listelenir, sayının tamamı yazar', () => {
    const x = Array.from({ length: 25 }, (_, i) => part({ label: `Ü${i}`, name: `Ü${i}`, productKey: `u${i}`, revenue: i, unit: { cost: null, reason: 'NO_RECIPE' } }));
    const { info } = productCosts(x, x.map((p) => p.label));
    expect(info.missingCount).toBe(25);
    expect(info.missing.map((m) => m.revenue)).toEqual(Array.from({ length: 20 }, (_, i) => 24 - i));
  });

  it('gösterilemeyen maliyetin bilgisi', () => {
    expect(noCostInfo('STOCK_OFF')).toEqual({ state: 'STOCK_OFF', method: null, text: 'Maliyet için stok modülü açık olmalıdır.', coveredLines: 0, totalLines: 0, uncoveredRevenue: 0, fallbackIngredients: 0, missingCount: 0, missing: [] });
  });
});

describe('satış günündeki birim maliyet', () => {
  type Line = [productId: string, quantity: number, optionId?: string];
  type Group = { id: string; required: boolean; options: { id: string; saleKey?: string; isDefault?: boolean }[] };
  const recipe = (id: string, lines: Line[], groups: Group[] = [], extra: object = {}): RecipeRow =>
    ({ id, kind: 'MENU', productKey: id, ignored: false, explodeOnSale: true, yieldQuantity: dec(1), laborCost: 0, packagingCost: 0, otherCost: 0, transferCost: 0,
      lines: lines.map(([productId, q, optionId]) => ({ productId, baseQuantity: dec(q), optionId: optionId ?? null })),
      groups: groups.map((g) => ({ name: g.id, ...g, options: g.options.map((o) => ({ name: o.id, isDefault: false, saleKey: null, ...o })) })), ...extra }) as unknown as RecipeRow;
  /** Kart adı kimliğiyle aynıdır. */
  function data(prices: Record<string, number | null>, menus: RecipeRow[], semis: Record<string, RecipeRow> = {}) {
    const semiByProduct = new Map(Object.entries(semis));
    const optionsByKey: RecipeData['optionsByKey'] = new Map();
    for (const r of menus) if (!r.ignored) for (const g of r.groups) for (const o of g.options) if (o.saleKey) optionsByKey.set(o.saleKey, [...(optionsByKey.get(o.saleKey) ?? []), { recipe: r, optionId: o.id }]);
    const lookup: CostLookup = (id) => (id in prices || semiByProduct.has(id) ? { name: id, unitCost: prices[id] ? dec(prices[id]!) : null, recipe: semiByProduct.has(id) ? toShape(semiByProduct.get(id)!) : null } : undefined);
    return { menuByKey: new Map(menus.map((r) => [r.productKey!, r])), optionsByKey, semiByProduct, lookup, semi: (id: string) => (semiByProduct.has(id) ? toShape(semiByProduct.get(id)!) : null) };
  }
  const costs = (d: ReturnType<typeof data>, history: CostHistoryRow[] = []) => new UnitCosts(d, groupCostHistory(history));
  const DAY = '2026-03-10';
  const h = (productId: string, day: string, unitCost: number, previousCost: number | null = null): CostHistoryRow => ({ productId, day, unitCost, previousCost });

  it('aralık içindeki fiyat değişikliği yalnız o günden sonrasını değiştirir', () => {
    const c = costs(data({ kahve: 9 }, [recipe('latte', [['kahve', 10]])]), [h('kahve', '2026-03-05', 5, 4), h('kahve', '2026-03-12', 7, 5)]);
    expect(['2026-03-01', '2026-03-04', '2026-03-05', '2026-03-11', '2026-03-12', '2026-12-31'].map((d) => Number(c.of('latte', [], d).cost))).toEqual([40, 40, 50, 50, 70, 70]);
  });

  it('eski tarihli sonradan girilen fiyat yalnız kendi gününden sonrakine kadar geçer; geçmişi olmayan kart bugünkü fiyatla', () => {
    const c = costs(data({ kahve: 9, süt: 1 }, [recipe('latte', [['kahve', 10], ['süt', 1]])]), [h('kahve', '2026-03-05', 5, 4), h('kahve', '2026-03-12', 7, 5), h('kahve', '2026-03-08', 6, 9)]);
    expect(['2026-03-07', '2026-03-08', '2026-03-12'].map((d) => Number(c.of('latte', [], d).cost))).toEqual([51, 61, 71]);
  });

  it('gündeki maliyet ikiye bölerek arama ile sırayla arama aynı sonucu verir', () => {
    const list = Array.from({ length: 40 }, (_, i) => h('x', `2026-01-${String(1 + Math.floor(i / 2)).padStart(2, '0')}`, i % 7, 3));
    for (let d = 1; d <= 25; d++) {
      const day = `2026-01-${String(d).padStart(2, '0')}`;
      const last = list.filter((r) => r.day <= day).pop()!;
      expect(costOnDay(list, day)).toBe(last.unitCost || null);
    }
  });

  it('eksik veri: reçete yok, fiyat yok, sıfır fiyat, yarı mamulün içinde fiyat yok, izlenmeyen reçete, ürün anahtarı yok', () => {
    const d = data({ süt: null, un: 2, şeker: 0 }, [recipe('latte', [['süt', 1]]), recipe('kek', [['krema', 1], ['un', 1]]), recipe('su', [['un', 1]], [], { ignored: true }), recipe('boş', []), recipe('çay', [['şeker', 1], ['un', 1]])],
      { krema: recipe('krema', [['süt', 1], ['un', 1]]) });
    const c = costs(d, [h('un', DAY, 2)]);
    expect(c.of('yok', [], DAY)).toEqual({ cost: null, reason: 'NO_RECIPE' });
    expect(c.of('boş', [], DAY)).toEqual({ cost: null, reason: 'NO_RECIPE' });
    expect(c.of('latte', [], DAY)).toEqual({ cost: null, reason: 'NO_PRICE', missing: ['süt'] });
    expect(c.of('çay', [], DAY)).toEqual({ cost: null, reason: 'NO_PRICE', missing: ['şeker'] });
    expect(c.of('kek', [], DAY)).toEqual({ cost: null, reason: 'NO_PRICE', missing: ['süt'] });
    expect(c.of('su', [], DAY)).toEqual({ cost: null, reason: 'IGNORED' });
    expect(c.of(null, [], DAY)).toEqual({ cost: null, reason: 'NO_PRODUCT_KEY' });
    // Geçmişte sıfır fiyatla kaydedilmiş gün de fiyatsızdır.
    expect(costs(d, [h('un', DAY, 0)]).of('kek', [], DAY)).toMatchObject({ reason: 'NO_PRICE', missing: ['süt', 'un'] });
  });

  // Latte: süt seçimi zorunlu (varsayılan inek, seçilebilir yulaf ve fiyatsız badem), şurup isteğe bağlı.
  const latte = recipe('latte', [['kahve', 1], ['inek', 2, 'o-inek'], ['yulaf', 2, 'o-yulaf'], ['badem', 2, 'o-badem'], ['şurup', 1, 'o-şurup']], [
    { id: 'süt', required: true, options: [{ id: 'o-inek', isDefault: true, saleKey: 's-inek' }, { id: 'o-yulaf', saleKey: 's-yulaf' }, { id: 'o-badem', saleKey: 's-badem' }] },
    { id: 'ek', required: false, options: [{ id: 'o-şurup', saleKey: 's-şurup' }] },
  ]);
  const mocha = recipe('mocha', [['kahve', 2], ['yulaf', 3, 'm-yulaf']], [{ id: 'süt', required: false, options: [{ id: 'm-yulaf', saleKey: 's-yulaf' }] }]);
  const drinks = data({ kahve: 10, inek: 3, yulaf: 5, badem: null, şurup: 4 }, [latte, mocha]);

  it('seçenekler: seçilen varsayılanın yerine geçer, sessiz seçim varsayılandır, isteğe bağlı kendi maliyetidir, fiyatsız öteki seçenek ürünü eksik yapmaz', () => {
    const c = costs(drinks);
    expect(Number(c.of('latte', [], DAY).cost)).toBe(16);
    expect(Number(c.of('latte', ['s-yulaf'], DAY).cost)).toBe(10);
    expect(Number(c.of('s-yulaf', ['latte'], DAY).cost)).toBe(10);
    expect(Number(c.of('s-yulaf', ['mocha'], DAY).cost)).toBe(15);
    expect(Number(c.of('s-şurup', ['latte'], DAY).cost)).toBe(4);
    expect(c.of('s-badem', ['latte'], DAY)).toEqual({ cost: null, reason: 'NO_PRICE', missing: ['badem'] });
  });

  it('fişte yalnız maliyeti değiştiren satırlar aranır; aynı işi görenler tek anahtara iner', () => {
    expect(companionRules(drinks)).toEqual([
      { productKey: 'latte', keys: ['s-inek'], first: false, links: ['s-inek', 's-yulaf', 's-badem'].map((key) => ({ key, as: 0 })) },
      { productKey: 's-yulaf', keys: ['latte', 'mocha'], first: true, links: [{ key: 'latte', as: 0 }, { key: 'mocha', as: 1 }] },
    ]);
  });

  it('maliyet ile stok düşümü aynı fişte aynı malzemeleri sayar', () => {
    const semiData = data({ kahve: 10, inek: 3, yulaf: 5, badem: 6, şurup: 4, su: 1 }, [latte, mocha, recipe('soğuk', [['demleme', 3]])], { demleme: recipe('demleme', [['kahve', 2], ['su', 4]], [], { yieldQuantity: dec(2) }) });
    const rules = new Map(companionRules(semiData).map((r) => [r.productKey, r]));
    const c = costs(semiData);
    for (const sold of [['latte'], ['latte', 's-inek'], ['latte', 's-yulaf', 's-şurup'], ['mocha', 's-yulaf'], ['mocha', 'latte', 's-yulaf', 's-badem'], ['s-yulaf'], ['soğuk', 'mocha'], ['yok']]) {
      const items = sold.map((productKey, i) => ({ productKey, quantity: dec(i + 1) }));
      const stock = [...itemsConsumption(items, semiData).out.byProduct].reduce((a, [id, q]) => a + Number(q.mul(unitCostOf(id, semiData.lookup)!)), 0);
      const sum = items.reduce((a, it) => {
        const rule = rules.get(it.productKey);
        const found = [...new Set((rule?.links ?? []).filter((l) => sold.includes(l.key)).map((l) => l.as))].sort((x, y) => x - y);
        const unit = c.of(it.productKey, (rule?.first ? found.slice(0, 1) : found).map((x) => rule!.keys[x]), DAY);
        return a + (unit.cost ? Number(unit.cost.mul(it.quantity)) : 0);
      }, 0);
      expect({ sold, sum }).toEqual({ sold, sum: stock });
    }
  });

  it('maliyet yuvarlanmadan döner', () => {
    expect(String(menuUnitCost(toShape(recipe('şeker', [['toz', 0.034]])), () => ({ name: 'toz', unitCost: dec(100), recipe: null }), new Set()).cost)).toBe('3.4');
  });
});
