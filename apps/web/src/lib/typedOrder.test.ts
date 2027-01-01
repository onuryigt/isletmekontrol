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
    const pick = (text: string, id: string) => { const [row] = parseTypedOrder(text, menu, groups)!; expect(row.state, text).toBe('PICK'); return parseTypedOrder(text, menu, groups, undefined, new Map([[row.key, id]]))![0]; };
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
  });

  const ready = (text: string, list = menu) => (parseTypedOrder(text, list, groups) ?? []).filter((r) => r.state === 'READY').map((r) => [r.quantity, r.item!.id]);
  it('iki sayı arasında iki ürün ya da yarım yazılmış ad varsa sormadan eklenmez', () => {
    for (const text of ['2 çay peynirli tost', '4 lahmacun urfa kebap', 'lahmacun 2 ayran (büyük)', 'lahmacun çay 2', '1 klasik burger büyük kola', '2 kola bir tanesi büyük', "2 çay 1'i açık", '2 çay birbuçuk', 'birbuçuk urfa kebap']) expect(ready(text), text).toEqual([]);
    const litre = [...menu.filter((x) => x.id !== 'kolasade' && x.id !== 'kola' && x.id !== 'kutu'), item('k1', 'Kola 1 L'), item('k2', 'Kola 2.5 L')];
    expect(parseTypedOrder('2 kola 1 adana kebap', litre, groups)!.map((r) => [r.quantity, r.state])).toEqual([[2, 'PICK'], [1, 'READY']]);
    expect(ready('2 kola 1 l 1 çay', litre)).toEqual([[2, 'k1'], [1, 'cay']]);
  });

  it('"tane" ve virgülden sonra yazılan adet okunur', () => {
    expect(ready('lahmacun 3 tane')).toEqual([[3, 'lahmacun']]);
    expect(ready('lahmacun 2 tane çay 3 tane olsun lütfen')).toEqual([[2, 'lahmacun'], [3, 'cay']]);
    expect(ready('lahmacun, 2')).toEqual([[2, 'lahmacun']]);
    expect(ready('onbeş lahmacun, oniki çay')).toEqual([[15, 'lahmacun'], [12, 'cay']]);
  });

  it('seçeneğin yanında anlaşılmayan söz kalırsa seçenek seçilmez, sorulur', () => {
    for (const text of ['koyulmasın', 'gelmesin', 'iptal', 'alerjisi var']) expect(parse('1 klasik burger kaşar ' + text), text).toEqual([[1, 'burger', 'CHOICE', 'not:kaşar ' + text]]);
  });

  it('belirsiz satır kutuya yazıldığı hâliyle döner; biri eklenince kalanı yine sorulur', () => {
    const rows = parseTypedOrder('lahmacun çay 2, 1 tost', menu, groups)!;
    const left = rows.filter((r) => r.state !== 'READY');
    expect(leftText(left)).toBe('lahmacun çay 2');
    expect(ready(leftText(left))).toEqual([]);
    expect(leftText(left.slice(1))).toBe('? 2 çay');
    expect(parse('? 2 çay')).toEqual([[2, 'cay', 'CHOICE']]);
    expect(leftText(parseTypedOrder('2 çay peynirli tost', menu, groups)!)).toBe('2 çay peynirli tost');
    expect(leftText(parseTypedOrder('lahmacun 2 çay', menu, groups)!)).toBe('lahmacun 2 çay');
  });

  it('bütün sözler tek ürüne uyuyorsa sorulmaz', () => {
    const list = [item('mercimek', 'Mercimek Çorbası'), item('su', 'Su 0,5 L'), item('viski', 'Viski Kola'), item('kola', 'Kola')];
    expect(ready('1 mercimek 2 su', list)).toEqual([[1, 'mercimek'], [2, 'su']]);
    expect(ready('1 viski, 1 mercimek döner', list)).toEqual([]);
  });

  it('addaki sayı rakamla da sözle de yazılır', () => {
    const list = [item('dp', 'Dört Peynirli Pizza'), item('nb', '10 Numara Burger'), item('up', '7 Up'), item('cay', 'Çay'), item('tost', 'Tost'), item('egg', 'Poached Eggs on Toast')];
    for (const [text, id] of [['4 peynirli pizza', 'dp'], ['on numara burger', 'nb'], ['10 numara burger', 'nb'], ['yedi up', 'up']]) expect(ready(text, list), text).toEqual([[1, id]]);
    expect(ready('2 4 peynirli pizza, üç yedi up', list)).toEqual([[2, 'dp'], [3, 'up']]);
    expect(ready('2 poached eggs on toast', list)).toEqual([[2, 'egg']]);
    expect(ready('2 peynirli pizza', list)).toEqual([]);
    expect(ready('4 peynirli pizza', [...list, item('pp', 'Peynirli Pizza')])).toEqual([]);
  });

  it('virgülsüz gelen sayılı söz bir ürün değilse öncekiyle birlikte sorulur', () => {
    const list = [item('lah', 'Lahmacun', { groupIds: ['aci'] }), item('ezme', 'Acılı Ezme'), item('kola', 'Kola'), item('adana', 'Adana Kebap', { groupIds: ['porsiyon'] })], g = new Map([...groups, ['aci', group('aci', 'OPTION', ['Acılı', 'Acısız'])]]);
    for (const [text, id, n] of [['4 lahmacun 2 acılı', 'lah', 4], ['1 adana kebap bir buçuk porsiyon', 'adana', 1], ['2 kola 1 litre', 'kola', 2], ['4 lahmacun 2 acılı 2 acısız', 'lah', 4]] as const) {
      const rows = parseTypedOrder(text, list, g)!;
      expect(rows.map((r) => [r.state, r.quantity, r.item?.id]), text).toEqual([['CHOICE', n, id]]);
      expect(leftText(rows), text).toBe(text.replace(' porsiyon', ''));
    }
    expect(parseTypedOrder('4 lahmacun, 2 acılı ezme', list, g)!.map((r) => r.state)).toEqual(['READY', 'READY']);
  });

  it('"on" İngilizce olabilir, "6 lı" adet değildir, öncekinin uzun seçeneği ayrı ürün sayılmaz', () => {
    expect(ready('2 poached eggs on tost')).toEqual([]);
    expect(ready('2 çay on tost')).toEqual([[2, 'cay'], [10, 'tost']]);
    const list = [item('halka', 'Soğan Halkası'), item('halka6', "6'lı Kanat"), item('latte', 'Latte', { groupIds: ['sut'] }), item('sut', 'Süt')];
    expect(parseTypedOrder('6 lı soğan halkası', list, groups)!.map((r) => [r.state, r.quantity])).toEqual([['CHOICE', 1]]);
    expect(ready('2 6 lı kanat', list)).toEqual([[2, 'halka6']]);
    expect(ready('3 latte 2 yulaf sütü', list)).toEqual([]);
    expect(ready('3 latte 2 süt', list)).toEqual([[3, 'latte'], [2, 'sut']]);
  });

  it('tek başına kalan sayı atılmaz; aynı yazı iki kez geçerse yanıt ayrıdır', () => {
    expect(ready('2, çay')).toEqual([[2, 'cay']]);
    expect(ready('çay + 2')).toEqual([[2, 'cay']]);
    expect(ready('2 çay, 3, lahmacun')).toEqual([[2, 'cay'], [3, 'lahmacun']]);
    expect(ready('2 çay, 3')).toEqual([]);
    const rows = parseTypedOrder('1 rakı, 2 çay, 1 rakı', menu, groups)!;
    expect(parseTypedOrder('1 rakı, 2 çay, 1 rakı', menu, groups, undefined, new Map([[rows[0].key, 'raki']]))!.map((r) => r.state)).toEqual(['READY', 'READY', 'PICK']);
    expect(parseTypedOrder(Array(61).fill('1 çay').join(', '), menu, groups)).toBeNull();
  });

  it('ikili siparişlerin hepsi doğru okunur, sayısı eksik olanların hiçbiri sormadan eklenmez', () => {
    const names = ['Mercimek Çorbası', 'Adana Kebap', 'Urfa Kebap', 'Lahmacun', 'Çoban Salata', 'Kaşarlı Tost', 'Karışık Tost', 'Ayran', 'Ayran Büyük Boy', 'Kola', 'Kola Light', 'Kola 1 L', 'Su 0,5 L', 'Çay', 'Duble Çay', 'Efes 50', 'Efes 33', '7 Up', 'Dört Peynirli Pizza', 'Viski Kola', 'Köfte ve Pilav'];
    const list = names.map((name) => item(name, name)), low = (x: string) => x.toLocaleLowerCase('tr');
    for (const a of names) for (const b of names) if (a !== b) {
      for (const text of [`2 ${low(a)} 3 ${low(b)}`, `${low(a)} 2, ${low(b)} 3`, `iki ${low(a)}, üç ${low(b)}`, `${low(a)} 2 tane ${low(b)} 3 tane`]) expect(ready(text, list), text).toEqual([[2, a], [3, b]]);
      for (const text of [`2 ${low(a)} ${low(b)}`, `${low(a)} ${low(b)} 2`, `${low(a)} 2 ${low(b)}`]) expect(ready(text, list), text).toEqual([]);
    }
  });
});
