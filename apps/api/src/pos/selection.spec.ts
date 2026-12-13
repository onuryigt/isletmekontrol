import { allocate } from './money';
import { CatalogGroup, CatalogItem, CatalogSlot, defaultComponents, resolveSelection, SelectionError } from './selection';

const opt = (id: string, name: string, priceDelta = 0, extra: Partial<CatalogGroup['options'][number]> = {}) => ({ id, name, priceDelta, isDefault: false, active: true, saleKey: `opt:${name}`, ...extra });

const boy: CatalogGroup = {
  id: 'g-boy',
  name: 'Boy',
  kind: 'PORTION',
  minSelect: 1,
  maxSelect: 1,
  allowRepeat: false,
  options: [opt('kucuk', 'Küçük', -1_000), opt('orta', 'Orta', 0, { isDefault: true }), opt('buyuk', 'Büyük', 1_500)],
};
const sut: CatalogGroup = { id: 'g-sut', name: 'Süt', kind: 'OPTION', minSelect: 1, maxSelect: 1, allowRepeat: false, options: [opt('inek', 'İnek sütü'), opt('yulaf', 'Yulaf sütü', 1_200, { linked: true })] };
const ekstra: CatalogGroup = {
  id: 'g-ek',
  name: 'Ekstralar',
  kind: 'OPTION',
  minSelect: 0,
  maxSelect: 3,
  allowRepeat: true,
  options: [opt('shot', 'Ekstra shot', 900), opt('surup', 'Şurup', 600), opt('tarcin', 'Tarçın', 0, { active: false })],
};

const latte: CatalogItem = { id: 'latte', name: 'Latte', kind: 'ITEM', price: 9_000, taxRateBp: 1000, groups: [boy, sut, ekstra], slots: [] };

function code(fn: () => unknown): string {
  try {
    fn();
  } catch (e) {
    if (e instanceof SelectionError) return e.code;
    throw e;
  }
  return 'OK';
}

describe('POS-2 seçim doğrulayıcı', () => {
  it('seçim verilmezse varsayılanlar uygulanır; varsayılanı olmayan zorunlu grup eksik kalır', () => {
    expect(code(() => resolveSelection(latte))).toBe('POS_OPTION_REQUIRED');
    const withDefault = { ...latte, groups: [boy, { ...sut, options: [opt('inek', 'İnek sütü', 0, { isDefault: true }), sut.options[1]] }, ekstra] };
    const r = resolveSelection(withDefault);
    expect(r.name).toBe('Latte (Orta)');
    expect(r.unitPrice).toBe(9_000);
    expect(r.children.map((c) => c.name)).toEqual(['Orta', 'İnek sütü']);
  });

  it('eksik zorunlu grup hangi grup olduğunu söyler', () => {
    try {
      resolveSelection(latte, { options: [{ optionId: 'buyuk' }] });
      throw new Error('hata bekleniyordu');
    } catch (e) {
      expect(e).toBeInstanceOf(SelectionError);
      expect((e as SelectionError).message).toBe('Latte: Süt seçilmeli.');
      expect((e as SelectionError).details.groups).toEqual([{ groupId: 'g-sut', name: 'Süt', min: 1 }]);
    }
  });

  it('porsiyon farkı ürün fiyatına katılır, seçenek farkı alt satırdadır', () => {
    const r = resolveSelection(latte, { options: [{ optionId: 'buyuk' }, { optionId: 'yulaf' }, { optionId: 'shot', quantity: 2 }] });
    expect(r.name).toBe('Latte (Büyük)');
    expect(r.unitPrice).toBe(10_500);
    const [portion, milk, shot] = r.children;
    expect(portion).toMatchObject({ kind: 'PORTION', unitPrice: 0, priceDelta: 1_500, asSaleLine: false });
    expect(milk).toMatchObject({ kind: 'OPTION', name: 'Yulaf sütü', unitPrice: 1_200, unitQuantity: 1, asSaleLine: true, taxRateBp: 1000 });
    expect(shot).toMatchObject({ name: 'Ekstra shot', unitPrice: 900, unitQuantity: 2 });
    expect(r.unitTotal).toBe(10_500 + 1_200 + 1_800);
  });

  it('küçük porsiyon fiyatı düşürür; fiyatsız ve stoğa bağlı olmayan seçenek ayrı satış satırı olmaz', () => {
    const r = resolveSelection(latte, { options: [{ optionId: 'kucuk' }, { optionId: 'inek' }] });
    expect(r.unitPrice).toBe(8_000);
    expect(r.children.find((c) => c.optionId === 'inek')!.asSaleLine).toBe(false);
  });

  it('en çok, tekrar ve aktiflik kuralları', () => {
    expect(code(() => resolveSelection(latte, { options: [{ optionId: 'orta' }, { optionId: 'buyuk' }, { optionId: 'inek' }] }))).toBe('POS_OPTION_TOO_MANY');
    expect(code(() => resolveSelection(latte, { options: [{ optionId: 'orta' }, { optionId: 'inek' }, { optionId: 'shot', quantity: 4 }] }))).toBe('POS_OPTION_TOO_MANY');
    expect(code(() => resolveSelection(latte, { options: [{ optionId: 'orta' }, { optionId: 'inek', quantity: 2 }] }))).toBe('POS_OPTION_REPEAT');
    expect(code(() => resolveSelection(latte, { options: [{ optionId: 'orta' }, { optionId: 'inek' }, { optionId: 'tarcin' }] }))).toBe('POS_OPTION_UNAVAILABLE');
    expect(code(() => resolveSelection(latte, { options: [{ optionId: 'orta' }, { optionId: 'inek' }, { optionId: 'yok' }] }))).toBe('POS_OPTION_INVALID');
    expect(code(() => resolveSelection(latte, { options: [{ optionId: 'orta' }, { optionId: 'inek' }, { optionId: 'shot', quantity: 1.5 }] }))).toBe('POS_SELECTION_INVALID');
  });

  it('aynı seçim aynı özeti verir, sıra fark etmez; farklı seçim farklı özet', () => {
    const a = resolveSelection(latte, { options: [{ optionId: 'buyuk' }, { optionId: 'inek' }, { optionId: 'shot' }] });
    const b = resolveSelection(latte, { options: [{ optionId: 'shot' }, { optionId: 'inek' }, { optionId: 'buyuk' }] });
    const c = resolveSelection(latte, { options: [{ optionId: 'buyuk' }, { optionId: 'inek' }] });
    expect(a.configKey).toBe(b.configKey);
    expect(a.configKey).not.toBe(c.configKey);
    expect(resolveSelection({ ...latte, groups: [] }).configKey).toBeNull();
  });

  describe('set menü', () => {
    const comp = (id: string, name: string, listPrice: number, extra: Partial<CatalogSlot['components'][number]> = {}) => ({
      menuItemId: id,
      name,
      code: null,
      productKey: `n:${name.toLowerCase()}`,
      categoryName: null,
      taxRateBp: 1000,
      listPrice,
      priceDelta: 0,
      isDefault: false,
      groups: [],
      ...extra,
    });
    const pisme: CatalogGroup = { id: 'g-pis', name: 'Pişme', kind: 'OPTION', minSelect: 1, maxSelect: 1, allowRepeat: false, options: [opt('az', 'Az pişmiş'), opt('iyi', 'İyi pişmiş', 0, { isDefault: true })] };
    const ana: CatalogSlot = { id: 's-ana', name: 'Ana yemek', minSelect: 1, maxSelect: 1, allowRepeat: false, alternativeGroup: null, components: [comp('burger', 'Burger', 30_000, { groups: [pisme], isDefault: true }), comp('tavuk', 'Tavuk', 25_000)] };
    const icecek: CatalogSlot = { id: 's-ic', name: 'İçecek', minSelect: 1, maxSelect: 1, allowRepeat: false, alternativeGroup: 'yan', components: [comp('kola', 'Kola', 6_000, { taxRateBp: 2000 }), comp('ayran', 'Ayran', 4_000)] };
    const tatli: CatalogSlot = { id: 's-ta', name: 'Tatlı', minSelect: 1, maxSelect: 1, allowRepeat: false, alternativeGroup: 'yan', components: [comp('sufle', 'Sufle', 12_000, { priceDelta: 3_000 })] };
    const menu: CatalogItem = { id: 'menu', name: 'Öğle menüsü', kind: 'SET', price: 35_000, taxRateBp: 1000, groups: [], slots: [ana, icecek, tatli] };

    it('fiyat bileşenlere liste fiyatı oranında paylaştırılır; KDV bileşenin oranıyla', () => {
      const r = resolveSelection(menu, { components: [{ slotId: 's-ana', menuItemId: 'burger', options: [{ optionId: 'az' }] }, { slotId: 's-ic', menuItemId: 'kola' }] });
      expect(r.unitPrice).toBe(0);
      expect(r.children.map((c) => [c.name, c.unitPrice, c.taxRateBp, c.slotName])).toEqual([
        ['Burger', 29_167, 1000, 'Ana yemek'],
        ['Kola', 5_833, 2000, 'İçecek'],
      ]);
      expect(r.children[0].children.map((c) => c.name)).toEqual(['Az pişmiş']);
      expect(r.unitTotal).toBe(35_000);
    });

    it('alternatif grupta yalnız bir slot doldurulur; slot fiyat farkı bileşene eklenir', () => {
      const r = resolveSelection(menu, { components: [{ slotId: 's-ana', menuItemId: 'tavuk' }, { slotId: 's-ta', menuItemId: 'sufle' }] });
      expect(r.unitTotal).toBe(38_000);
      expect(r.children.find((c) => c.menuItemId === 'sufle')).toMatchObject({ priceDelta: 3_000 });
      expect(code(() => resolveSelection(menu, { components: [{ slotId: 's-ana', menuItemId: 'tavuk' }, { slotId: 's-ic', menuItemId: 'kola' }, { slotId: 's-ta', menuItemId: 'sufle' }] }))).toBe('POS_SET_ALTERNATIVE');
      expect(code(() => resolveSelection(menu, { components: [{ slotId: 's-ana', menuItemId: 'tavuk' }] }))).toBe('POS_SET_REQUIRED');
      expect(code(() => resolveSelection(menu, { components: [{ slotId: 's-ana', menuItemId: 'kola' }, { slotId: 's-ic', menuItemId: 'kola' }] }))).toBe('POS_SET_INVALID');
    });

    it('bileşenin zorunlu seçeneği eksikse hata; varsayılanlar boş seçimde uygulanır', () => {
      expect(defaultComponents(menu.slots)).toEqual([{ slotId: 's-ana', menuItemId: 'burger', quantity: 1 }]);
      expect(code(() => resolveSelection(menu))).toBe('POS_SET_REQUIRED');
      const withDrink = { ...menu, slots: [ana, { ...icecek, components: [{ ...icecek.components[0], isDefault: true }, icecek.components[1]] }, tatli] };
      const r = resolveSelection(withDrink);
      expect(r.children.map((c) => c.name)).toEqual(['Burger', 'Kola']);
      expect(r.children[0].children[0].name).toBe('İyi pişmiş');
    });

    it('tekrar seçilebilen slotta her adet ayrı paylaştırılır ve toplam korunur', () => {
      const meze: CatalogSlot = { id: 's-m', name: 'Meze', minSelect: 2, maxSelect: 3, allowRepeat: true, alternativeGroup: null, components: [comp('humus', 'Humus', 7_000), comp('haydari', 'Haydari', 6_000)] };
      const tabak: CatalogItem = { id: 't', name: 'Meze tabağı', kind: 'SET', price: 15_001, taxRateBp: 1000, groups: [], slots: [meze] };
      const r = resolveSelection(tabak, { components: [{ slotId: 's-m', menuItemId: 'humus', quantity: 2 }, { slotId: 's-m', menuItemId: 'haydari' }] });
      expect(r.children).toHaveLength(3);
      expect(r.unitTotal).toBe(15_001);
      expect(code(() => resolveSelection(tabak, { components: [{ slotId: 's-m', menuItemId: 'humus', quantity: 4 }] }))).toBe('POS_SET_TOO_MANY');
    });
  });
});

describe('POS-2 paylaştırma', () => {
  it('toplam her zaman korunur, ağırlıklara orantılıdır', () => {
    for (let seed = 1; seed < 300; seed++) {
      const n = (seed % 6) + 1;
      const weights = Array.from({ length: n }, (_, i) => ((seed * 7919 + i * 104729) % 50_000) * (i % 3 === 0 ? 0 : 1));
      const total = (seed * 3571) % 200_000;
      const parts = allocate(total, weights);
      expect(parts.reduce((a, v) => a + v, 0)).toBe(total);
      expect(parts.every((p) => Number.isInteger(p) && p >= 0)).toBe(true);
      const sum = weights.reduce((a, w) => a + w, 0);
      if (sum > 0) parts.forEach((p, i) => expect(Math.abs(p - (total * weights[i]) / sum)).toBeLessThan(1));
    }
  });
  it('ağırlıklar sıfırsa eşit; boş liste boş', () => {
    expect(allocate(100, [0, 0, 0])).toEqual([33, 33, 34]);
    expect(allocate(500, [])).toEqual([]);
    expect(allocate(1000, [1, 1])).toEqual([500, 500]);
  });
});

describe('POS-2b koşullu seçim grubu', () => {
  // Köfte: "Sos" grubu yalnız "Soslu" seçilince sorulur; "Acı" ancak "Acılı sos" seçilince.
  const servis: CatalogGroup = { id: 'g-servis', name: 'Servis', kind: 'OPTION', minSelect: 1, maxSelect: 1, allowRepeat: false, options: [opt('sade', 'Sade', 0, { isDefault: true }), opt('soslu', 'Soslu')] };
  const sos: CatalogGroup = { id: 'g-sos', name: 'Sos', kind: 'OPTION', minSelect: 1, maxSelect: 1, allowRepeat: false, showWhen: ['soslu'], options: [opt('bbq', 'Barbekü', 0, { isDefault: true }), opt('aci', 'Acılı sos', 300)] };
  const derece: CatalogGroup = { id: 'g-aci', name: 'Acı derecesi', kind: 'OPTION', minSelect: 1, maxSelect: 1, allowRepeat: false, showWhen: ['aci'], options: [opt('az', 'Az'), opt('cok', 'Çok')] };
  const kofte: CatalogItem = { id: 'kofte', name: 'Köfte', kind: 'ITEM', price: 20_000, taxRateBp: 1000, groups: [servis, sos, derece], slots: [] };

  it('koşulu sağlanmayan zorunlu grup sorulmaz; varsayılanı da uygulanmaz', () => {
    const r = resolveSelection(kofte);
    expect(r.children.map((c) => c.name)).toEqual(['Sade']);
    expect(resolveSelection(kofte, { options: [{ optionId: 'sade' }] }).children).toHaveLength(1);
  });

  it('koşul sağlanınca grup zorunlu olur; zincirli koşul', () => {
    expect(code(() => resolveSelection(kofte, { options: [{ optionId: 'soslu' }] }))).toBe('POS_OPTION_REQUIRED');
    expect(resolveSelection(kofte, { options: [{ optionId: 'soslu' }, { optionId: 'bbq' }] }).children.map((c) => c.name)).toEqual(['Soslu', 'Barbekü']);
    expect(code(() => resolveSelection(kofte, { options: [{ optionId: 'soslu' }, { optionId: 'aci' }] }))).toBe('POS_OPTION_REQUIRED');
    const r = resolveSelection(kofte, { options: [{ optionId: 'soslu' }, { optionId: 'aci' }, { optionId: 'cok' }] });
    expect(r.unitTotal).toBe(20_300);
  });

  it('koşulu sağlanmayan gruptan seçim reddedilir', () => {
    const e = (() => {
      try {
        resolveSelection(kofte, { options: [{ optionId: 'sade' }, { optionId: 'bbq' }] });
      } catch (x) {
        return x as SelectionError;
      }
    })();
    expect(e?.code).toBe('POS_OPTION_CONDITION');
    expect(e?.message).toMatch(/Sos.*Soslu/);
  });

  it('varsayılanla koşul sağlanırsa koşullu grubun varsayılanı da gelir', () => {
    const servis2 = { ...servis, options: [opt('sade', 'Sade'), opt('soslu', 'Soslu', 0, { isDefault: true })] };
    const r = resolveSelection({ ...kofte, groups: [servis2, sos, derece] });
    expect(r.children.map((c) => c.name)).toEqual(['Soslu', 'Barbekü']);
  });
});
