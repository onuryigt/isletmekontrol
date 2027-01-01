import { describe, expect, it } from 'vitest';

import type { SaleItem, SaleOptionGroup } from './pos';
import { leftText, parseTypedOrder, pickedRow } from './typedOrder';

const item = (id: string, name: string, over: Partial<SaleItem> = {}) => ({ id, name, categoryId: null, code: null, barcode: null, price: 1000, taxRateBp: 1000, color: null, sortOrder: 0, kind: 'ITEM', groupIds: [], slots: [], ...over }) as SaleItem;
const group = (id: string, kind: 'PORTION' | 'OPTION', options: string[], over: object = {}) => ({ id, name: id, prompt: null, kind, minSelect: 0, maxSelect: 3, allowRepeat: false, options: options.map((name) => ({ id: `${id}-${name}`, name, priceDelta: 0, isDefault: false })), ...over }) as unknown as SaleOptionGroup;
const groups = new Map([group('boy', 'PORTION', ['Orta', 'Büyük']), group('sut', 'OPTION', ['Yulaf sütü', 'Badem sütü']), group('sos', 'OPTION', ['Soğansız', 'Acı sos'])].map((g) => [g.id, g]));
const menu = [
  item('cay', 'Çay'), item('tost', 'Tost'), item('ptost', 'Peynirli Tost'), item('kofte', 'Izgara Köfte', { groupIds: ['sos'] }), item('ayran1', 'Ayran (küçük)'), item('ayran2', 'Ayran (büyük)'),
  item('latte', 'Latte', { groupIds: ['boy', 'sut'] }), item('turk', 'Türk Kahvesi'), item('filtre', 'Filtre Kahve'), item('up', '7 Up'), item('pizza', 'Dört Peynirli Pizza'), item('kola', 'Kola 2.5 lt'),
  item('mangal', 'Köfte ve Pilav'), item('et', 'Dana Antrikot', { saleUnit: 'KG' }), item('menu', 'Öğle Menüsü', { kind: 'SET' }), item('corba', 'Çorba', { openPrice: true }), item('sut', 'Sütlaç', { soldOut: true }),
];
const parse = (text: string) => parseTypedOrder(text, menu, groups)?.map((r) => [r.quantity, r.item?.id ?? null, r.state, ...(r.choices?.options?.length ? [r.choices.options.map((o) => o.optionId).join('+')] : []), ...(r.note ? [`not:${r.note}`] : [])]);

describe('yazarak sipariş', () => {
  it('rakamla, sözle, virgülle ve araya bir şey koymadan yazılan ürünleri ayırır', () => {
    const three = [[2, 'cay', 'READY'], [1, 'tost', 'READY'], [3, 'turk', 'READY']];
    for (const text of ['2 çay 1 tost 3 türk kahvesi', 'iki çay bir tost üç türk kahvesi', 'İKİ CAY, TOST, 3x turk kahvesi', '2 tane çay ve bir tost ve üç adet türk kahvesi', 'çay 2, tost 1, türk kahvesi 3', '2 çayı 1 tostu 3 türk kahvesi']) expect(parse(text), text).toEqual(three);
    expect(parse('on iki çay')).toEqual([[12, 'cay', 'READY']]);
    expect(parse('çay tost')).toEqual([[1, 'cay', 'READY'], [1, 'tost', 'READY']]);
  });

  it('adın içindeki sayı ve "ve" adet ya da ayraç sayılmaz; uzun ad kısa ada üstün gelir', () => {
    expect(parse('2 7 up, 3 dört peynirli pizza')).toEqual([[2, 'up', 'READY'], [3, 'pizza', 'READY']]);
    expect(parse('1 kola 2,5 lt')).toEqual([[1, 'kola', 'READY']]);
    expect(parse('2 köfte ve pilav')).toEqual([[2, 'mangal', 'READY']]);
    expect(parse('1 peynirli tost 1 tost peynirli')).toEqual([[1, 'ptost', 'READY'], [1, 'ptost', 'READY']]);
  });

  it('kalan sözler ürünün seçeneğidir, yoksa notudur', () => {
    expect(parse('2 ızgara köfte soğansız')).toEqual([[2, 'kofte', 'READY', 'sos-Soğansız']]);
    expect(parse('bir az pişmiş ızgara köfte')).toEqual([[1, 'kofte', 'READY', 'not:az pişmiş']]);
    expect(parse('1 büyük latte yulaf sütü, 1 latte')).toEqual([[1, 'latte', 'READY', 'boy-Büyük+sut-Yulaf sütü'], [1, 'latte', 'CHOICE']]);
  });

  it('birkaç ürüne uyan söz sorulur; menüde olmayan ve tükenen söylenir; tartılan, menü ve açık fiyatlı ürün pencereyle eklenir', () => {
    const [ayran, hamsi] = parseTypedOrder('2 ayran, 1 hamsi', menu, groups)!;
    expect(ayran).toMatchObject({ state: 'PICK', quantity: 2, options: [{ id: 'ayran1' }, { id: 'ayran2' }] });
    expect(hamsi).toMatchObject({ state: 'NONE', source: '1 hamsi' });
    expect(parse('1 büyük ayran')).toEqual([[1, 'ayran2', 'READY']]);
    expect(parse('1 kahve')).toEqual([[1, null, 'PICK']]);
    expect(parse('1 sütlaç 1 antrikot 2 öğle menüsü 1 çorba')).toEqual([[1, 'sut', 'OUT'], [1, 'et', 'CHOICE'], [2, 'menu', 'CHOICE'], [1, 'corba', 'CHOICE']]);
  });

  it('hiçbir ürüne uymayan metin, barkod ve boş metin sipariş değildir', () => {
    for (const text of ['', '  ', '8690000000012', 'hamsi', '3', 've', '100 çay yok']) expect(parse(text) ?? null, text).toEqual(text === '100 çay yok' ? [[1, 'cay', 'READY', 'not:100 yok']] : null);
  });

  it('eklenmeyenlerin yazısı kalır', () => {
    const rows = parseTypedOrder('2 çay, 1 hamsi 1 latte', menu, groups)!;
    expect(leftText(rows.filter((r) => r.state !== 'READY'))).toBe('1 hamsi, 1 latte');
  });

  it('sorulan ürün seçilince satır o ürünle, notu korunarak yeniden okunur', () => {
    const [row] = parseTypedOrder('2 soğuk ayran', menu, groups)!;
    const picked = pickedRow(row, row.options![1]);
    expect(parse(picked.source)).toEqual([[2, 'ayran2', 'READY', 'not:soğuk']]);
  });
});
