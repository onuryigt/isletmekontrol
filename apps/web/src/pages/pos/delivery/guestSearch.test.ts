import { describe, expect, it } from 'vitest';
import { guestFind } from './guestSearch';

const items = [
  { id: 'corba', name: 'Mercimek Çorbası', detail: 'Tereyağlı, limonla' },
  { id: 'sote', name: 'Et Sote', detail: 'Mantar, biber ve soğan' },
  { id: 'pilav', name: 'Pilavlı Tavuk', detail: 'Izgara but' },
  { id: 'mantar', name: 'Izgara Mantar', detail: '' },
  { id: 'kunefe', name: 'Künefe', detail: 'Antep fıstığı' },
];
const find = (q: string) => { const r = guestFind(items, i => i.name, i => i.detail, q); return [r.items.map(i => i.id).join(','), r.near]; };

describe('misafir menüsünde bağışlayan arama', () => {
  it('sözcükler her sırada bulunur; hepsi üründe geçmeli', () => {
    expect(find('tavuk pilav')).toEqual(['pilav', false]);
    expect(find('ÇORBA  mercimek')).toEqual(['corba', false]);
    expect(find('tavuk künefe')).toEqual(['', false]);
  });
  it('açıklamada da arar; adında geçen önce gelir', () => {
    expect(find('mantar')).toEqual(['mantar,sote', false]);
    expect(find('et biber')).toEqual(['sote', false]);
    // Açıklamada yalnız sözcük başı sayılır: "but" bulunur, "tar" bulunmaz.
    expect(find('but')).toEqual(['pilav', false]);
    expect(find('ber')).toEqual(['', false]);
  });
  it('hiçbir şey çıkmazsa yazım hatası hoş görülür ve yakın sonuç olduğu bilinir', () => {
    expect(find('mercimke')).toEqual(['corba', true]);
    expect(find('kunfe')).toEqual(['kunefe', true]);
    expect(find('mantarlı')).toEqual(['mantar,sote', true]);
    expect(find('tavk pilav')).toEqual(['pilav', true]);
  });
  it('kısa ya da ilgisiz sözcükte yakın sonuç uydurmaz', () => {
    expect(find('ez')).toEqual(['', false]);
    expect(find('sushi')).toEqual(['', false]);
    expect(find('hamburger')).toEqual(['', false]);
  });
  it('"-siz" ile aranan "-li" ürünü, "-li" ile aranan "-siz" ürünü göstermez', () => {
    const list = ['Glutenli Ekmek', 'Alkollü Kokteyl', 'Şekerli Kek', 'Yumurtalı Tost', 'Laktozlu Süt', 'Sütlü Kahve'];
    const names = (all: string[], q: string) => guestFind(all, i => i, () => '', q).items;
    for (const q of ['glutensiz', 'glutensz', 'glutensi', 'gluetnsiz', 'alkolsüz', 'şekersiz', 'yumurtasız', 'laktozsuz', 'sütsüz']) expect([q, names(list, q)]).toEqual([q, []]);
    expect(guestFind(['Makarna'], i => i, () => 'Glutenlidir, yumurtalıdır', 'glutensiz').items).toEqual([]);
    expect(names(['Glutensiz Ekmek', 'Alkolsüz Mojito'], 'glutenli')).toEqual([]);
    expect(names(['Glutensiz Ekmek', 'Alkolsüz Mojito'], 'alkollü')).toEqual([]);
    // Aynı eki taşıyan sözcükte yazım hatası yine hoş görülür.
    expect(names(['Glutensiz Ekmek', 'Glutenli Ekmek'], 'glutnsiz')).toEqual(['Glutensiz Ekmek']);
    expect(names(['Alkolsüz Mojito', 'Alkollü Mojito'], 'alkolsuzz')).toEqual(['Alkolsüz Mojito']);
    expect(names(['Mantarlı Pilav'], 'mantralı')).toEqual(['Mantarlı Pilav']);
  });
  it('boş arama ve yalnız işaret listeyi değiştirmez', () => {
    expect(find('  ')).toEqual(['corba,sote,pilav,mantar,kunefe', false]);
    expect(find('-')).toEqual(['corba,sote,pilav,mantar,kunefe', false]);
  });
  it('başka alfabede de çalışır', () => {
    const list = [{ id: 'a', name: 'Чечевичный суп' }, { id: 'b', name: 'شوربة عدس' }];
    const ids = (q: string) => guestFind(list, i => i.name, () => '', q).items.map(i => i.id);
    expect(ids('суп чечев')).toEqual(['a']);
    expect(ids('عدس')).toEqual(['b']);
  });
});
