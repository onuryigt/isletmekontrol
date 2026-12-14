/**
 * POS-2 geriye dönük (d1c): geçici kapalı bölüm, alternatif grubun bütün
 * dallarının boşalması, ürün bağında gizlenen seçenek ve set menü KDV
 * ayrıştırmasının özellik testi (tohumlu 1000 rastgele menü).
 */
import { lineTotal, totalsOf, vatOf } from './money';
import { type CatalogComponent, type CatalogGroup, type CatalogItem, type CatalogSlot, defaultOptions, pausedBlocker, resolveSelection, SelectionError, setSellable, visibleSlots } from './selection';

const code = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    if (e instanceof SelectionError) return e.code;
    throw e;
  }
  return null;
};

const comp = (id: string, listPrice: number, extra: Partial<CatalogComponent> = {}): CatalogComponent => ({ menuItemId: id, name: id, code: null, productKey: `k:${id}`, categoryName: null, taxRateBp: 1000, listPrice, priceDelta: 0, isDefault: false, groups: [], ...extra });
const slot = (id: string, extra: Partial<CatalogSlot> = {}): CatalogSlot => ({ id, name: id, minSelect: 1, maxSelect: 1, allowRepeat: false, alternativeGroup: null, components: [comp(`${id}-a`, 1000)], ...extra });

describe('menü bölümü geçici kapalı', () => {
  it('zorunlu bağımsız bölüm kapalıysa menü satılamaz ve nedeni söylenir; isteğe bağlı kapalı bölüm engel değildir', () => {
    expect(pausedBlocker([slot('ana'), slot('icecek', { paused: true, components: [] })])).toBe('icecek');
    expect(pausedBlocker([slot('ana'), slot('tatli', { paused: true, minSelect: 0, components: [] })])).toBeNull();
    const menu: CatalogItem = { id: 'm', name: 'Öğle menüsü', kind: 'SET', price: 2000, taxRateBp: 1000, groups: [], slots: [slot('ana'), slot('İçecek', { paused: true, components: [] })] };
    try {
      resolveSelection(menu, { components: [{ slotId: 'ana', menuItemId: 'ana-a' }] });
      throw new Error('hata bekleniyordu');
    } catch (e) {
      expect(e).toBeInstanceOf(SelectionError);
      expect((e as SelectionError).code).toBe('POS_SET_PAUSED');
      expect((e as SelectionError).message).toBe('Öğle menüsü şu an satılamıyor: "İçecek" bölümü geçici kapalı.');
    }
    expect(setSellable(menu.slots)).toBe(false);
  });

  it('zorunlu dal kapalı olsa da pakette kalan alternatiften seçim istenir', () => {
    const a = slot('Patates', { alternativeGroup: 'yan', paused: true });
    const b = slot('Salata', { alternativeGroup: 'yan', minSelect: 0 });
    const dessert = slot('Tatlı', { minSelect: 0 });
    expect(visibleSlots([a, b, dessert])).toEqual([{ ...b, minSelect: 1 }, dessert]);
    expect(visibleSlots([{ ...a, minSelect: 0 }, b])).toEqual([b]);
  });

  it('alternatif grupta bir dal kapalıysa diğeriyle satılır; hepsi kapalıysa satılamaz', () => {
    const a = slot('Patates', { alternativeGroup: 'yan', paused: true, components: [] });
    const b = slot('Salata', { alternativeGroup: 'yan' });
    expect(pausedBlocker([slot('ana'), a, b])).toBeNull();
    expect(setSellable([slot('ana'), a, b])).toBe(true);
    expect(pausedBlocker([slot('ana'), a, { ...b, paused: true, components: [] }])).toBe('Patates / Salata');
    const menu: CatalogItem = { id: 'm', name: 'M', kind: 'SET', price: 2000, taxRateBp: 1000, groups: [], slots: [slot('ana'), a, b] };
    expect(code(() => resolveSelection(menu, { components: [{ slotId: 'ana', menuItemId: 'ana-a' }, { slotId: 'Patates', menuItemId: 'Patates-a' }] }))).toBe('POS_SET_INVALID');
    expect(resolveSelection(menu, { components: [{ slotId: 'ana', menuItemId: 'ana-a' }, { slotId: 'Salata', menuItemId: 'Salata-a' }] }).unitTotal).toBe(2000);
  });
});

describe('alternatif grubun bütün dalları boşsa menü satıştan düşer (D2-10)', () => {
  it('kapalı veya en az seçimi dolduramayan dal tek başına menüyü satışta tutmaz', () => {
    const a = slot('A', { paused: true, alternativeGroup: 'yan' });
    const b = slot('B', { alternativeGroup: 'yan', minSelect: 2, maxSelect: 2 });
    expect(setSellable([a, b])).toBe(false);
    expect(setSellable([a, { ...b, allowRepeat: true }])).toBe(true);
    const noChoice = slot('tek', { minSelect: 0, paused: true });
    expect(setSellable([noChoice])).toBe(false);
    const menu: CatalogItem = { id: 'm', name: 'Menü', kind: 'SET', price: 2000, taxRateBp: 1000, groups: [], slots: [noChoice] };
    expect(code(() => resolveSelection(menu))).toBe('POS_SET_REQUIRED');
  });

  it('bağımsız zorunlu boş bölüm, alternatif grubun bütün dallarının boşalması; isteğe bağlı grup engel değil', () => {
    expect(setSellable([])).toBe(false);
    expect(setSellable([slot('ana', { components: [] })])).toBe(false);
    expect(setSellable([slot('ana'), slot('tatli', { minSelect: 0, components: [] })])).toBe(true);
    const x = slot('İçecek', { alternativeGroup: 'yan', components: [] });
    const y = slot('Tatlı', { alternativeGroup: 'yan', components: [] });
    expect(setSellable([slot('ana'), x, y])).toBe(false);
    expect(setSellable([slot('ana'), x, { ...y, components: [comp('sufle', 500)] }])).toBe(true);
    expect(setSellable([slot('ana'), { ...x, minSelect: 0 }, { ...y, minSelect: 0 }])).toBe(true);
  });
});

describe('ürün bağında gizlenen seçenek', () => {
  const opt = (id: string, isDefault = false) => ({ id, name: id, priceDelta: 0, isDefault, active: true, saleKey: `o:${id}` });
  const sut: CatalogGroup = { id: 'g', name: 'Süt', kind: 'OPTION', minSelect: 1, maxSelect: 1, allowRepeat: false, options: [opt('tam', true), opt('yulaf'), opt('laktozsuz')], hidden: ['yulaf'] };
  const latte: CatalogItem = { id: 'latte', name: 'Latte', kind: 'ITEM', price: 9000, taxRateBp: 1000, groups: [sut], slots: [] };

  it('menü bileşeninde gizli seçenek reddedilir', () => {
    const menu: CatalogItem = { ...latte, kind: 'SET', groups: [], slots: [slot('içecek', { components: [comp(latte.id, latte.price, { groups: [sut] })] })] };
    expect(code(() => resolveSelection(menu, { components: [{ slotId: 'içecek', menuItemId: latte.id, options: [{ optionId: 'yulaf' }] }] }))).toBe('POS_OPTION_INVALID');
  });

  it('okutulan boy koşullu grubun varsayılanını da belirler', () => {
    const size: CatalogGroup = { ...sut, id: 'boy', kind: 'PORTION', options: [opt('orta', true), opt('büyük')] };
    expect(defaultOptions([size, { ...sut, showWhen: ['büyük'] }], 'büyük').map((o) => o.optionId)).toEqual(['büyük', 'tam']);
    expect(defaultOptions([size, { ...sut, showWhen: ['orta'] }], 'büyük').map((o) => o.optionId)).toEqual(['büyük']);
  });

  it('gizli seçenek bu üründe seçilemez; diğerleri seçilir; varsayılan gizliyse uygulanmaz', () => {
    expect(code(() => resolveSelection(latte, { options: [{ optionId: 'yulaf' }] }))).toBe('POS_OPTION_INVALID');
    expect(resolveSelection(latte, { options: [{ optionId: 'laktozsuz' }] }).children.map((c) => c.name)).toEqual(['laktozsuz']);
    expect(defaultOptions([{ ...sut, hidden: ['tam'] }])).toEqual([]);
    expect(code(() => resolveSelection({ ...latte, groups: [{ ...sut, hidden: ['tam'] }] }))).toBe('POS_OPTION_REQUIRED');
    // Başka üründe (gizleme yok) aynı seçenek seçilir.
    expect(resolveSelection({ ...latte, groups: [{ ...sut, hidden: undefined }] }, { options: [{ optionId: 'yulaf' }] }).children[0].name).toBe('yulaf');
  });
});

/** Tohumlu sözde rastgele sayı üreteci (mulberry32): her koşuda aynı 1000 menü. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('özellik: set menü KDV ayrıştırması (plan POS-2 testi, D2-8)', () => {
  const RATES = [0, 100, 800, 1000, 1800, 2000];

  it('1000 rastgele menüde: tutar korunur, bileşen KDV\'leri toplamı satır KDV\'sine eşittir, her bileşen kendi oranıyla', () => {
    const rand = rng(20270301);
    const int = (lo: number, hi: number) => lo + Math.floor(rand() * (hi - lo + 1));
    for (let n = 0; n < 1000; n++) {
      const slots: CatalogSlot[] = [];
      const picks: { slotId: string; menuItemId: string; options?: { optionId: string }[] }[] = [];
      const slotCount = int(1, 4);
      for (let s = 0; s < slotCount; s++) {
        const comps: CatalogComponent[] = [];
        for (let c = 0; c < int(1, 3); c++) {
          const withOption = rand() < 0.3;
          const group: CatalogGroup | null = withOption ? { id: `g${s}${c}`, name: 'Ekstra', kind: 'OPTION', minSelect: 0, maxSelect: null, allowRepeat: false, options: [{ id: `o${s}${c}`, name: 'Ekstra', priceDelta: int(0, 2_000), isDefault: false, active: true, saleKey: `o${s}${c}` }] } : null;
          comps.push(comp(`c${s}${c}`, int(0, 50_000), { taxRateBp: RATES[int(0, RATES.length - 1)], priceDelta: rand() < 0.25 ? int(0, 5_000) : 0, groups: group ? [group] : [] }));
        }
        slots.push(slot(`s${s}`, { components: comps }));
        const chosen = comps[int(0, comps.length - 1)];
        picks.push({ slotId: `s${s}`, menuItemId: chosen.menuItemId, ...(chosen.groups.length && rand() < 0.5 ? { options: [{ optionId: chosen.groups[0].options[0].id }] } : {}) });
      }
      const price = int(0, 200_000);
      const item: CatalogItem = { id: `m${n}`, name: 'Menü', kind: 'SET', price, taxRateBp: 1000, groups: [], slots };
      const r = resolveSelection(item, { components: picks });
      const qty = int(1, 5);

      // Adisyona yazılan satırlar: bileşenler ve seçenekleri (üst satır 0 TL).
      const lines = r.children.flatMap((c) => [{ unitPrice: c.unitPrice, quantity: qty * c.unitQuantity, taxRateBp: c.taxRateBp }, ...c.children.map((o) => ({ unitPrice: o.unitPrice, quantity: qty * c.unitQuantity * o.unitQuantity, taxRateBp: o.taxRateBp }))]);
      const totals = totalsOf(lines);

      // 1. Tutar korunur: menü fiyatı + bileşen farkları + seçenekler.
      const expected = price + r.children.reduce((a, c) => a + c.priceDelta + c.children.reduce((b, o) => b + o.unitPrice * o.unitQuantity, 0), 0);
      expect(r.unitTotal).toBe(expected);
      expect(totals.total).toBe(lineTotal(r.unitTotal, qty));
      // 2. Satırın KDV'si = bileşenlerin (ve seçeneklerinin) KDV'leri toplamı; oran dökümü de tutar.
      const componentVat = lines.reduce((a, l) => a + vatOf(lineTotal(l.unitPrice, l.quantity), l.taxRateBp), 0);
      expect(totals.taxTotal).toBe(componentVat);
      expect(totals.byRate.reduce((a, b) => a + b.tax, 0)).toBe(totals.taxTotal);
      expect(totals.byRate.reduce((a, b) => a + b.gross, 0)).toBe(totals.total);
      // 3. Her bileşen kendi oranıyla; seçenek bileşenin oranıyla.
      for (const c of r.children) {
        const src = slots.flatMap((s) => s.components).find((x) => x.menuItemId === c.menuItemId)!;
        expect(c.taxRateBp).toBe(src.taxRateBp);
        for (const o of c.children) expect(o.taxRateBp).toBe(src.taxRateBp);
      }
      // 4. Tek oranlı menüde ayrıştırma, toplamın KDV'sinden en çok satır sayısının yarısı kadar kuruş sapar.
      if (new Set(lines.map((l) => l.taxRateBp)).size === 1) {
        expect(Math.abs(totals.taxTotal - vatOf(totals.total, lines[0].taxRateBp))).toBeLessThanOrEqual(Math.ceil(lines.length / 2));
      }
    }
  });
});
