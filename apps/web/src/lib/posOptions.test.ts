import { afterEach, describe, expect, it } from 'vitest';

import type { SaleItem, SaleOptionGroup, SalePackage, TicketChildLine } from './pos';
import {
  activeGroupIds,
  canAddWithoutDialog,
  chooseAlternative,
  componentPicks,
  defaultOptionSelection,
  defaultSetSelection,
  groupState,
  itemDisplayName,
  itemUnitPrice,
  KEEP_OPEN_KEY,
  LAST_CHOICE_KEY,
  mergeUnits,
  normalizePackage,
  noteHasPreset,
  optionPicks,
  optionSelectionFromChildren,
  readKeepOpen,
  readLastChoice,
  resizeUnits,
  resolveGroups,
  selectionKey,
  setComponentOptions,
  setComponentQty,
  setSelectionFromChildren,
  setSteps,
  setUnitPrice,
  stepOption,
  toggleComponent,
  toggleNotePreset,
  toggleOption,
  validateOptions,
  validateSet,
  writeKeepOpen,
  writeLastChoice,
} from './posOptions';

const boy: SaleOptionGroup = {
  id: 'g-boy', name: 'Boy', prompt: null, kind: 'PORTION', minSelect: 1, maxSelect: 1, allowRepeat: false,
  options: [
    { id: 'o-kucuk', name: 'Küçük', priceDelta: -1000, isDefault: false },
    { id: 'o-orta', name: 'Orta', priceDelta: 0, isDefault: true },
    { id: 'o-buyuk', name: 'Büyük', priceDelta: 1500, isDefault: false },
  ],
};
const sut: SaleOptionGroup = {
  id: 'g-sut', name: 'Süt', prompt: 'Hangi süt?', kind: 'OPTION', minSelect: 1, maxSelect: 1, allowRepeat: false,
  options: [
    { id: 'o-inek', name: 'İnek sütü', priceDelta: 0, isDefault: false },
    { id: 'o-yulaf', name: 'Yulaf sütü', priceDelta: 1200, isDefault: false },
  ],
};
const ekstra: SaleOptionGroup = {
  id: 'g-ekstra', name: 'Ekstralar', prompt: null, kind: 'OPTION', minSelect: 0, maxSelect: 3, allowRepeat: true,
  options: [
    { id: 'o-shot', name: 'Ekstra shot', priceDelta: 900, isDefault: false },
    { id: 'o-tarcin', name: 'Tarçın', priceDelta: 0, isDefault: false },
  ],
};
const pisme: SaleOptionGroup = {
  id: 'g-pisme', name: 'Pişme', prompt: null, kind: 'OPTION', minSelect: 1, maxSelect: 1, allowRepeat: false,
  options: [
    { id: 'o-az', name: 'Az pişmiş', priceDelta: 0, isDefault: false },
    { id: 'o-iyi', name: 'İyi pişmiş', priceDelta: 0, isDefault: true },
  ],
};
const sos: SaleOptionGroup = {
  id: 'g-sos', name: 'Sos', prompt: null, kind: 'OPTION', minSelect: 0, maxSelect: null, allowRepeat: false,
  options: [{ id: 'o-bbq', name: 'Barbekü', priceDelta: 500, isDefault: false }],
};
const groups = new Map([boy, sut, ekstra, pisme, sos].map((g) => [g.id, g]));

const latte: SaleItem = { id: 'latte', categoryId: null, name: 'Latte', code: null, barcode: null, price: 9000, taxRateBp: 1000, color: null, sortOrder: 0, kind: 'ITEM', groupIds: ['g-sut', 'g-boy', 'g-ekstra'], slots: [] };
const menu: SaleItem = {
  id: 'menu', categoryId: null, name: 'Öğle menüsü', code: null, barcode: null, price: 35_000, taxRateBp: 1000, color: null, sortOrder: 1, kind: 'SET', groupIds: [],
  slots: [
    { id: 's-ana', name: 'Ana yemek', prompt: null, minSelect: 1, maxSelect: 1, allowRepeat: false, alternativeGroup: null, components: [
      { menuItemId: 'burger', name: 'Burger', listPrice: 25_000, priceDelta: 0, isDefault: true, taxRateBp: 1000, groupIds: ['g-pisme', 'g-sos'] },
      { menuItemId: 'tavuk', name: 'Tavuk', listPrice: 23_000, priceDelta: 0, isDefault: false, taxRateBp: 1000, groupIds: [] },
    ] },
    { id: 's-icecek', name: 'İçecek', prompt: null, minSelect: 1, maxSelect: 1, allowRepeat: false, alternativeGroup: 'Yan', components: [
      { menuItemId: 'kola', name: 'Kola', listPrice: 5000, priceDelta: 0, isDefault: false, taxRateBp: 2000, groupIds: [] },
      { menuItemId: 'ayran', name: 'Ayran', listPrice: 3000, priceDelta: 0, isDefault: false, taxRateBp: 1000, groupIds: [] },
    ] },
    { id: 's-tatli', name: 'Tatlı', prompt: null, minSelect: 1, maxSelect: 1, allowRepeat: false, alternativeGroup: 'Yan', components: [
      { menuItemId: 'sufle', name: 'Sufle', listPrice: 12_000, priceDelta: 3000, isDefault: false, taxRateBp: 1000, groupIds: [] },
    ] },
    { id: 's-sos', name: 'Soslar', prompt: null, minSelect: 0, maxSelect: 3, allowRepeat: true, alternativeGroup: null, components: [
      { menuItemId: 'ketcap', name: 'Ketçap', listPrice: 0, priceDelta: 0, isDefault: false, taxRateBp: 1000, groupIds: [] },
      { menuItemId: 'mayonez', name: 'Mayonez', listPrice: 0, priceDelta: 200, isDefault: false, taxRateBp: 1000, groupIds: [] },
    ] },
  ],
};

describe('seçim grupları', () => {
  const gs = resolveGroups(latte.groupIds, groups);

  it('porsiyon grubu öne alınır; pakette olmayan grup atlanır', () => {
    expect(gs.map((g) => g.id)).toEqual(['g-boy', 'g-sut', 'g-ekstra']);
    expect(resolveGroups(['yok', 'g-sut'], groups).map((g) => g.id)).toEqual(['g-sut']);
  });

  it('varsayılanlar seçili gelir; zorunlu grup eksikse geçersiz ve ilk eksik söylenir', () => {
    const sel = defaultOptionSelection(gs);
    expect(sel).toEqual({ 'g-boy': { 'o-orta': 1 }, 'g-sut': {}, 'g-ekstra': {} });
    const v = validateOptions(gs, sel);
    expect(v.valid).toBe(false);
    expect(v.firstMissing).toEqual({ groupId: 'g-sut', message: 'Süt seçilmeli' });
    expect(v.states['g-boy']).toMatchObject({ satisfied: true, badge: 'Zorunlu · 1 seçin' });
    expect(v.states['g-ekstra']).toMatchObject({ satisfied: true, required: false, badge: 'İsteğe bağlı · en çok 3' });
  });

  it('tek seçimli grupta seçim öncekinin yerine geçer; zorunlu seçili olana dokunmak kaldırmaz', () => {
    let sel = defaultOptionSelection(gs);
    sel = toggleOption(sel, sut, 'o-inek');
    sel = toggleOption(sel, sut, 'o-yulaf');
    expect(sel['g-sut']).toEqual({ 'o-yulaf': 1 });
    expect(toggleOption(sel, sut, 'o-yulaf')['g-sut']).toEqual({ 'o-yulaf': 1 });
    sel = toggleOption(sel, boy, 'o-buyuk');
    expect(sel['g-boy']).toEqual({ 'o-buyuk': 1 });
    expect(validateOptions(gs, sel).valid).toBe(true);
  });

  it('tekrarlı grupta adet artar, en çok sınırı aşılmaz', () => {
    let sel = defaultOptionSelection(gs);
    sel = stepOption(sel, ekstra, 'o-shot', 1);
    sel = stepOption(sel, ekstra, 'o-shot', 1);
    sel = toggleOption(sel, ekstra, 'o-tarcin');
    expect(groupState(ekstra, sel['g-ekstra'])).toMatchObject({ count: 3, full: true });
    expect(stepOption(sel, ekstra, 'o-shot', 1)).toBe(sel); // 4. seçim yok
    sel = stepOption(sel, ekstra, 'o-shot', -2);
    expect(sel['g-ekstra']).toEqual({ 'o-tarcin': 1 });
  });

  it('tekrar kapalı çok seçimli grupta adet 1 ile sınırlı; isteğe bağlı tek seçim kaldırılabilir', () => {
    let sel = toggleOption({}, sos, 'o-bbq');
    expect(stepOption(sel, sos, 'o-bbq', 1)['g-sos']).toEqual({ 'o-bbq': 1 });
    sel = toggleOption(sel, sos, 'o-bbq');
    expect(sel['g-sos']).toEqual({});
    const opt: SaleOptionGroup = { ...sut, id: 'g-opt', minSelect: 0 };
    const a = toggleOption({}, opt, 'o-inek');
    expect(toggleOption(a, opt, 'o-inek')['g-opt']).toEqual({});
  });

  it('fiyat: ürün + porsiyon (eksi olabilir) + seçenek × adet; ad porsiyonla', () => {
    let sel = defaultOptionSelection(gs);
    sel = toggleOption(sel, boy, 'o-kucuk');
    sel = toggleOption(sel, sut, 'o-yulaf');
    sel = stepOption(sel, ekstra, 'o-shot', 2);
    expect(itemUnitPrice(latte, gs, sel)).toBe(9000 - 1000 + 1200 + 1800);
    expect(itemDisplayName('Latte', gs, sel)).toBe('Latte (Küçük)');
    expect(optionPicks(gs, sel)).toEqual([{ optionId: 'o-kucuk' }, { optionId: 'o-yulaf' }, { optionId: 'o-shot', quantity: 2 }]);
  });

  it('alt satırlardan seçim geri kurulur', () => {
    const child = (over: Partial<TicketChildLine>): TicketChildLine => ({ id: 'c', kind: 'OPTION', name: '', groupName: null, slotName: null, optionId: null, menuItemId: null, unitPrice: 0, priceDelta: 0, quantity: 1, unitQuantity: 1, total: 0, children: [], ...over });
    const sel = optionSelectionFromChildren(gs, [child({ kind: 'PORTION', optionId: 'o-buyuk' }), child({ optionId: 'o-inek' }), child({ optionId: 'o-shot', unitQuantity: 2, quantity: 4 }), child({ optionId: 'silinmis' })]);
    expect(sel).toEqual({ 'g-boy': { 'o-buyuk': 1 }, 'g-sut': { 'o-inek': 1 }, 'g-ekstra': { 'o-shot': 2 } });
  });

  it('seçim anahtarı sıradan bağımsız', () => {
    expect(selectionKey({ options: [{ optionId: 'a' }, { optionId: 'b', quantity: 2 }] })).toBe(selectionKey({ options: [{ optionId: 'b', quantity: 2 }, { optionId: 'a', quantity: 1 }] }));
    expect(selectionKey({ options: [{ optionId: 'a' }] })).not.toBe(selectionKey({ options: [{ optionId: 'a', quantity: 2 }] }));
  });

  it('seçimsiz ürün penceresiz eklenir; seçimli ya da menü ürünü pencere açar', () => {
    expect(canAddWithoutDialog({ kind: 'ITEM', groupIds: [], slots: [] })).toBe(true);
    expect(canAddWithoutDialog(latte)).toBe(false);
    expect(canAddWithoutDialog(menu)).toBe(false);
  });
});

describe('set menü', () => {
  it('ilk alternatif tükenince dolu dalı açar, boş menüyle satış başlatmaz', () => {
    const slots = [{ ...menu.slots[1], components: [] }, menu.slots[2]];
    expect(defaultSetSelection({ slots }, groups).alt.Yan).toBe('s-tatli');
    const optional = { slots: [menu.slots[3]] };
    expect(validateSet(optional, defaultSetSelection(optional, groups), groups).valid).toBe(false);
  });

  it('alternatif bölümler tek adım olur', () => {
    expect(setSteps(menu.slots).map((s) => [s.key, s.title])).toEqual([
      ['s-ana', 'Ana yemek'],
      ['alt:Yan', 'İçecek ya da Tatlı'],
      ['s-sos', 'Soslar'],
    ]);
  });

  it('varsayılan bileşen ve onun varsayılan seçeneği gelir; "Yan" eksik', () => {
    const sel = defaultSetSelection(menu, groups);
    expect(sel.slots['s-ana']).toEqual([{ menuItemId: 'burger', quantity: 1, options: { 'g-pisme': { 'o-iyi': 1 }, 'g-sos': {} } }]);
    expect(sel.alt).toEqual({ Yan: 's-icecek' });
    const v = validateSet(menu, sel, groups);
    expect(v.valid).toBe(false);
    expect(v.firstMissing).toEqual({ stepKey: 'alt:Yan', message: 'İçecek ya da Tatlı seçilmeli' });
  });

  it('alternatif seçimi diğer bölümü boşaltır; fiyat farkları ve seçenek farkları toplanır', () => {
    let sel = defaultSetSelection(menu, groups);
    const yan = setSteps(menu.slots)[1];
    sel = toggleComponent(sel, menu.slots[1], 'kola', groups);
    expect(validateSet(menu, sel, groups).valid).toBe(true);
    sel = chooseAlternative(sel, yan, 's-tatli');
    expect(sel.slots['s-icecek']).toEqual([]);
    expect(validateSet(menu, sel, groups).valid).toBe(false);
    sel = toggleComponent(sel, menu.slots[2], 'sufle', groups);
    sel = setComponentOptions(sel, 's-ana', 'burger', { 'g-pisme': { 'o-az': 1 }, 'g-sos': { 'o-bbq': 1 } });
    sel = setComponentQty(sel, menu.slots[3], 'mayonez', 2, groups);
    expect(validateSet(menu, sel, groups).valid).toBe(true);
    expect(setUnitPrice(menu, sel, groups)).toBe(35_000 + 3000 + 500 + 400);
    expect(componentPicks(menu, sel, groups)).toEqual([
      { slotId: 's-ana', menuItemId: 'burger', options: [{ optionId: 'o-az' }, { optionId: 'o-bbq' }] },
      { slotId: 's-tatli', menuItemId: 'sufle' },
      { slotId: 's-sos', menuItemId: 'mayonez', quantity: 2 },
    ]);
  });

  it('bileşenin zorunlu seçeneği eksikse adım eksik sayılır', () => {
    let sel = defaultSetSelection(menu, groups);
    sel = setComponentOptions(sel, 's-ana', 'burger', { 'g-pisme': {}, 'g-sos': {} });
    sel = toggleComponent(sel, menu.slots[1], 'ayran', groups);
    const v = validateSet(menu, sel, groups);
    expect(v.firstMissing).toEqual({ stepKey: 's-ana', message: 'Burger: Pişme seçilmeli' });
    expect(v.states['s-ana'].optionsMissing).toBe(true);
  });

  it('tek seçimli bölümde bileşen değişir; en çok sınırı korunur', () => {
    let sel = defaultSetSelection(menu, groups);
    sel = toggleComponent(sel, menu.slots[0], 'tavuk', groups);
    expect(sel.slots['s-ana'].map((c) => c.menuItemId)).toEqual(['tavuk']);
    sel = setComponentQty(sel, menu.slots[3], 'ketcap', 2, groups);
    sel = setComponentQty(sel, menu.slots[3], 'mayonez', 1, groups);
    expect(setComponentQty(sel, menu.slots[3], 'mayonez', 2, groups)).toBe(sel);
  });

  it('adisyon satırından seçim geri kurulur (bölüm adı ve ürünle)', () => {
    const c = (over: Partial<TicketChildLine>): TicketChildLine => ({ id: 'x', kind: 'COMPONENT', name: '', groupName: null, slotName: null, optionId: null, menuItemId: null, unitPrice: 0, priceDelta: 0, quantity: 1, unitQuantity: 1, total: 0, children: [], ...over });
    const sel = setSelectionFromChildren(
      menu,
      [
        c({ slotName: 'Ana yemek', menuItemId: 'burger', children: [c({ kind: 'OPTION', optionId: 'o-az' })] }),
        c({ slotName: 'Tatlı', menuItemId: 'sufle' }),
        c({ slotName: 'Soslar', menuItemId: 'ketcap' }),
        c({ slotName: 'Soslar', menuItemId: 'ketcap' }),
      ],
      groups,
    );
    expect(sel.alt).toEqual({ Yan: 's-tatli' });
    expect(sel.slots['s-ana']).toEqual([{ menuItemId: 'burger', quantity: 1, options: { 'g-pisme': { 'o-az': 1 }, 'g-sos': {} } }]);
    expect(sel.slots['s-sos']).toEqual([{ menuItemId: 'ketcap', quantity: 2, options: {} }]);
    expect(validateSet(menu, sel, groups).valid).toBe(true);
  });
});

describe('paket, son seçim, not', () => {
  afterEach(() => localStorage.clear());

  it('eski önbellekteki paket yeni alanlarla tamamlanır', () => {
    const old = { version: 'v0', terminal: {}, categories: [], paymentMethods: [], items: [{ id: 'a', name: 'Çay', price: 1500 }] } as unknown as SalePackage;
    const pkg = normalizePackage(old);
    expect(pkg.optionGroups).toEqual([]);
    expect(pkg.notePresets).toEqual([]);
    expect(pkg.items[0]).toMatchObject({ kind: 'ITEM', groupIds: [], slots: [] });
  });

  it('son seçim terminalde saklanır; bozuk kayıt yok sayılır', () => {
    expect(readLastChoice('latte')).toBeNull();
    writeLastChoice('latte', { options: [{ optionId: 'o-yulaf' }] });
    expect(readLastChoice('latte')).toEqual({ options: [{ optionId: 'o-yulaf' }] });
    localStorage.setItem(LAST_CHOICE_KEY, '{bozuk');
    expect(readLastChoice('latte')).toBeNull();
  });

  it('hazır not çipi eklenir ve çıkarılır', () => {
    let note = toggleNotePreset('', 'Acılı');
    note = toggleNotePreset(note, 'Soğansız');
    expect(note).toBe('Acılı · Soğansız');
    expect(noteHasPreset(note, 'soğansız')).toBe(true);
    expect(toggleNotePreset(note, 'Acılı')).toBe('Soğansız');
  });
});

describe('koşullu seçim grubu (POS-2b)', () => {
  // Burger: Sos tercihi (Soslu/Sossuz) → Soslu seçilince Sos türü (zorunlu) → Barbekü seçilince Acı derecesi (zorunlu, varsayılanlı).
  const tercih: SaleOptionGroup = {
    id: 'g-tercih', name: 'Sos tercihi', prompt: null, kind: 'OPTION', minSelect: 1, maxSelect: 1, allowRepeat: false,
    options: [
      { id: 'o-soslu', name: 'Soslu', priceDelta: 0, isDefault: false },
      { id: 'o-sossuz', name: 'Sossuz', priceDelta: 0, isDefault: true },
    ],
  };
  const tur: SaleOptionGroup = {
    id: 'g-tur', name: 'Sos türü', prompt: null, kind: 'OPTION', minSelect: 1, maxSelect: 1, allowRepeat: false,
    options: [
      { id: 'o-bbq2', name: 'Barbekü', priceDelta: 500, isDefault: false },
      { id: 'o-mayo', name: 'Mayonez', priceDelta: 0, isDefault: false },
    ],
  };
  const aci: SaleOptionGroup = {
    id: 'g-aci', name: 'Acı derecesi', prompt: null, kind: 'OPTION', minSelect: 1, maxSelect: 1, allowRepeat: false,
    options: [
      { id: 'o-hafif', name: 'Hafif', priceDelta: 0, isDefault: true },
      { id: 'o-cok', name: 'Çok acı', priceDelta: 0, isDefault: false },
    ],
  };
  const map = new Map([tercih, tur, aci].map((g) => [g.id, g]));
  const conditions = { 'g-tur': ['o-soslu'], 'g-aci': ['o-bbq2'] };
  const gs = resolveGroups(['g-tercih', 'g-tur', 'g-aci'], map, conditions);

  it('koşul ürünün bağından gruba yazılır; koşulsuz grupta yok', () => {
    expect(gs.map((g) => g.showWhen)).toEqual([undefined, ['o-soslu'], ['o-bbq2']]);
    expect(resolveGroups(['g-tur'], map).map((g) => g.showWhen)).toEqual([undefined]);
  });

  it('koşulu sağlanmayan grup gizli: zorunluluğu aranmaz, varsayılanı uygulanmaz', () => {
    const sel = defaultOptionSelection(gs);
    expect(sel).toEqual({ 'g-tercih': { 'o-sossuz': 1 }, 'g-tur': {}, 'g-aci': {} });
    expect([...activeGroupIds(gs, sel)]).toEqual(['g-tercih']);
    const v = validateOptions(gs, sel);
    expect(v.valid).toBe(true);
    expect(v.states['g-tur']).toMatchObject({ hidden: true, satisfied: true, required: false });
    expect(optionPicks(gs, sel)).toEqual([{ optionId: 'o-sossuz' }]);
  });

  it('koşul sağlanınca grup belirir ve zorunlu olur; zincirde varsayılan uygulanır', () => {
    let sel = toggleOption(defaultOptionSelection(gs), tercih, 'o-soslu', gs);
    expect(activeGroupIds(gs, sel).has('g-tur')).toBe(true);
    expect(activeGroupIds(gs, sel).has('g-aci')).toBe(false);
    expect(validateOptions(gs, sel).firstMissing).toEqual({ groupId: 'g-tur', message: 'Sos türü seçilmeli' });
    sel = toggleOption(sel, tur, 'o-bbq2', gs);
    // Zincir: Barbekü → Acı derecesi belirir, varsayılanı (Hafif) gelir.
    expect(sel['g-aci']).toEqual({ 'o-hafif': 1 });
    expect(validateOptions(gs, sel).valid).toBe(true);
    expect(optionPicks(gs, sel)).toEqual([{ optionId: 'o-soslu' }, { optionId: 'o-bbq2' }, { optionId: 'o-hafif' }]);
    expect(itemUnitPrice({ price: 20_000 }, gs, sel)).toBe(20_500);
  });

  it('koşul kalkınca o grubun ve zincirin seçimi temizlenir', () => {
    let sel = toggleOption(defaultOptionSelection(gs), tercih, 'o-soslu', gs);
    sel = toggleOption(sel, tur, 'o-bbq2', gs);
    sel = toggleOption(sel, aci, 'o-cok', gs);
    sel = toggleOption(sel, tercih, 'o-sossuz', gs);
    expect(sel).toEqual({ 'g-tercih': { 'o-sossuz': 1 }, 'g-tur': {}, 'g-aci': {} });
    // Koşul tekrar sağlanınca önceki seçim değil, varsayılan gelir (Sos türünün varsayılanı yok).
    sel = toggleOption(sel, tercih, 'o-soslu', gs);
    expect(sel['g-tur']).toEqual({});
  });

  it('gizli grupta kalmış seçim (eski kayıt) sayılmaz, gönderilmez, fiyata katılmaz', () => {
    const sel = { 'g-tercih': { 'o-sossuz': 1 }, 'g-tur': { 'o-bbq2': 1 }, 'g-aci': { 'o-cok': 1 } };
    expect(activeGroupIds(gs, sel).size).toBe(1);
    expect(optionPicks(gs, sel)).toEqual([{ optionId: 'o-sossuz' }]);
    expect(itemUnitPrice({ price: 20_000 }, gs, sel)).toBe(20_000);
  });

  it('set menüde bileşenin koşullu grubu (bileşen `conditions`)', () => {
    const slotGroups = new Map([...groups, ...map]);
    const set: SaleItem = {
      ...menu,
      slots: [{ id: 's-ana', name: 'Ana yemek', prompt: null, minSelect: 1, maxSelect: 1, allowRepeat: false, alternativeGroup: null, components: [
        { menuItemId: 'burger', name: 'Burger', listPrice: 25_000, priceDelta: 0, isDefault: true, taxRateBp: 1000, groupIds: ['g-tercih', 'g-tur'], conditions: { 'g-tur': ['o-soslu'] } },
      ] }],
    };
    let sel = defaultSetSelection(set, slotGroups);
    expect(validateSet(set, sel, slotGroups).valid).toBe(true);
    sel = setComponentOptions(sel, 's-ana', 'burger', toggleOption(sel.slots['s-ana'][0].options, tercih, 'o-soslu', resolveGroups(['g-tercih', 'g-tur'], slotGroups, { 'g-tur': ['o-soslu'] })));
    expect(validateSet(set, sel, slotGroups).firstMissing).toEqual({ stepKey: 's-ana', message: 'Burger: Sos türü seçilmeli' });
    expect(componentPicks(set, sel, slotGroups)).toEqual([{ slotId: 's-ana', menuItemId: 'burger', options: [{ optionId: 'o-soslu' }] }]);
  });

  it('eski paket koşulsuz ve dağıtmasız gelir', () => {
    const old = { version: 'v0', terminal: {}, categories: [], paymentMethods: [], items: [{ id: 'a', name: 'Çay', price: 1500, slots: [{ id: 's', components: [{ menuItemId: 'x' }] }] }] } as unknown as SalePackage;
    const it0 = normalizePackage(old).items[0];
    expect(it0).toMatchObject({ conditions: {}, splitOptionsPerUnit: false, printAsSingleLine: false });
    expect(it0.slots[0].components[0]).toMatchObject({ groupIds: [], conditions: {} });
  });
});

describe('adet boyunca dağıtma ve pencere tercihi (POS-2b)', () => {
  afterEach(() => localStorage.clear());

  it('adet sayısı değişince adetler eklenir (yeni adet varsayılanla) ya da sondan atılır', () => {
    const units = resizeUnits(['a'], 3, () => 'v');
    expect(units).toEqual(['a', 'v', 'v']);
    expect(resizeUnits(units, 2, () => 'v')).toEqual(['a', 'v']);
    expect(resizeUnits(units, 0, () => 'v')).toEqual(['a']);
  });

  it('aynı seçimli ve aynı notlu adetler birleşir (sıra korunur)', () => {
    const merged = mergeUnits([
      { options: [{ optionId: 'o-inek' }] },
      { options: [{ optionId: 'o-yulaf' }] },
      { options: [{ optionId: 'o-inek' }], note: null },
      { options: [{ optionId: 'o-inek' }], note: 'Sıcak' },
    ]);
    expect(merged.map((m) => [m.unit.options?.[0].optionId, m.unit.note ?? null, m.quantity])).toEqual([
      ['o-inek', null, 2],
      ['o-yulaf', null, 1],
      ['o-inek', 'Sıcak', 1],
    ]);
  });

  it('"eklemeden sonra açık kalsın" terminalde hatırlanır; depolama bozuksa kapalı', () => {
    expect(readKeepOpen()).toBe(false);
    writeKeepOpen(true);
    expect(readKeepOpen()).toBe(true);
    expect(localStorage.getItem(KEEP_OPEN_KEY)).toBe('1');
    writeKeepOpen(false);
    expect(readKeepOpen()).toBe(false);
  });
});
