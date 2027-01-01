import { describe, expect, it } from 'vitest';

import type { SaleItem, SaleOptionGroup } from './pos';
import { leftText, parseTypedOrder } from './typedOrder';

const item = (id: string, name: string, over: Partial<SaleItem> = {}) => ({ id, name, categoryId: null, code: null, barcode: null, price: 1000, taxRateBp: 1000, color: null, sortOrder: 0, kind: 'ITEM', groupIds: [], slots: [], ...over }) as SaleItem;
const group = (id: string, kind: 'PORTION' | 'OPTION', options: string[], over: object = {}) => ({ id, name: id, prompt: null, kind, minSelect: 0, maxSelect: 3, allowRepeat: false, options: options.map((name) => ({ id: `${id}-${name}`, name, priceDelta: 0, isDefault: false })), ...over }) as unknown as SaleOptionGroup;
const groups = new Map([group('boy', 'PORTION', ['Orta', 'Büyük']), group('sut', 'OPTION', ['Yulaf sütü', 'Badem sütü']), group('sos', 'OPTION', ['Soğansız', 'Acı sos']), group('porsiyon', 'PORTION', ['1 Porsiyon', '1,5 Porsiyon'], { options: [{ id: 'p1', name: '1 Porsiyon', priceDelta: 0, isDefault: true }, { id: 'p15', name: '1,5 Porsiyon', priceDelta: 500, isDefault: false }] }), group('ek', 'OPTION', ['Kaşar']), group('seker', 'OPTION', ['Sade', 'Az Şekerli', 'Orta', 'Şekerli'], { maxSelect: 1 }), group('boy2', 'OPTION', ['Büyük'])].map((g) => [g.id, g]));
const menu = [
  item('cay', 'Çay'), item('adana', 'Adana Kebap', { groupIds: ['porsiyon'] }), item('urfa', 'Urfa Kebap'), item('lahmacun', 'Lahmacun'), item('ketcap', 'Ketçap'), item('mayonez', 'Mayonez'), item('burger', 'Klasik Burger', { groupIds: ['ek'] }), item('tburger', 'Tavuk Burger'), item('kutu', 'Kola Light Kutu'), item('kolasade', 'Kola'), item('viski', 'Viski Kola'), item('tk', 'Damla Sakızlı Kahve', { groupIds: ['seker', 'boy2'] }), item('efes50', 'Efes 50'), item('efes33', 'Efes 33'), item('raki', 'Rakı 70lik'), item('raki2', 'Rakı 35lik'), item('tost', 'Tost'), item('ptost', 'Peynirli Tost'), item('kofte', 'Izgara Köfte', { groupIds: ['sos'] }), item('ayran1', 'Ayran (küçük)'), item('ayran2', 'Ayran (büyük)'),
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
    expect(parse('1 sütlaç 1 dana antrikot 2 öğle menüsü 1 çorba')).toEqual([[1, 'sut', 'OUT'], [1, 'et', 'CHOICE'], [2, 'menu', 'CHOICE'], [1, 'corba', 'CHOICE']]);
  });

  it('hiçbir ürüne uymayan metin, barkod ve boş metin sipariş değildir', () => {
    for (const text of ['', '  ', '8690000000012', 'hamsi', '3', 've', '100 çay yok']) expect(parse(text) ?? null, text).toEqual(text === '100 çay yok' ? [[1, 'cay', 'CHOICE', 'not:100 yok']] : null);
  });

  it('eklenmeyenlerin yazısı kalır', () => {
    const rows = parseTypedOrder('2 çay, 1 hamsi 1 latte', menu, groups)!;
    expect(leftText(rows.filter((r) => r.state !== 'READY'))).toBe('1 hamsi, 1 latte');
  });

  it('sorulan ürün seçilince satır o ürünle, notu korunarak yeniden okunur', () => {
    const pick = (text: string, id: string) => { const [row] = parseTypedOrder(text, menu, groups)!; expect(row.state, text).toBe('PICK'); return parseTypedOrder(text, menu, groups, undefined, new Map([[row.source, id]]))![0]; };
    expect(pick('2 soğuk ayran', 'ayran2')).toMatchObject({ state: 'READY', quantity: 2, item: { id: 'ayran2' }, note: 'soğuk' });
    expect(pick('3 efes', 'efes50')).toMatchObject({ state: 'READY', quantity: 3, item: { id: 'efes50' } });
    expect(pick('1 rakı', 'raki')).toMatchObject({ state: 'READY', quantity: 1, item: { id: 'raki' } });
    expect(parse('1 70lik rakı')).toEqual([[1, 'raki', 'READY']]);
    expect(parse('2 efes 50')).toEqual([[2, 'efes50', 'READY']]);
  });

  it('kesir, olumsuzluk ve bölen söz sormadan eklenmez; seçenek yanlışlıkla seçilmez', () => {
    for (const text of ['bir buçuk adana kebap', '1,5 urfa kebap', 'yarım urfa kebap', '1 klasik burger kaşar olmasın', '1 klasik burger kaşar istemiyor', 'ketçap mayonez olmasın', '2 kola biri buzlu', '2 çay 3', '2 3 çay', '150 çay', 'çay lahmacun 2']) {
      const rows = parseTypedOrder(text, menu, groups)!;
      expect(rows.filter((r) => r.state === 'READY'), text).toEqual([]);
      expect(rows.flatMap((r) => r.choices?.options ?? []).filter((o) => o.optionId === 'ek-Kaşar'), text).toEqual([]);
    }
    expect(parse('1 adana kebap 1,5 porsiyon')).toEqual([[1, 'adana', 'READY', 'p15']]);
    expect(parse('2 porsiyon adana kebap')).toEqual([[2, 'adana', 'READY', 'p1']]);
    expect(parse('1 klasik burger kaşar')).toEqual([[1, 'burger', 'READY', 'ek-Kaşar']]);
  });

  it('adet üründen sonra yazılabilir; yüze kadar sayı sözleri okunur', () => {
    expect(parse('lahmacun 2 ayran (büyük) 3')).toEqual([[2, 'lahmacun', 'READY'], [3, 'ayran2', 'READY']]);
    expect(parse('altmış beş çay')).toEqual([[65, 'cay', 'READY']]);
  });

  it('tek seçimlik soruya iki yanıt sorulur, söz kaybolmaz', () => {
    expect(parse('2 damla sakızlı kahve orta şekerli')![0].slice(0, 3)).toEqual([2, 'tk', 'CHOICE']);
    expect(parse('2 damla sakızlı kahve orta şekerli')![0].join(' ')).toMatch(/not:(orta|şekerli)/);
    expect(parse('1 damla sakızlı kahve az şekerli')).toEqual([[1, 'tk', 'READY', 'seker-Az Şekerli']]);
  });

  it('adın bir kısmı ya da sözleri daha çok karşılayan başka ürün varsa hangisi olduğu sorulur', () => {
    const options = (text: string) => parseTypedOrder(text, menu, groups)!.map((r) => r.options?.map((x) => x.id) ?? r.item?.id);
    expect(options('2 kola light')).toEqual([['kolasade', 'kutu']]);
    expect(options('1 tavuk döner')).toEqual([['tburger']]);
    expect(options('1 viski 1 kola')).toEqual([['viski'], 'kolasade']);
    expect(options('2 antrikot')).toEqual([['et']]);
  });
});
