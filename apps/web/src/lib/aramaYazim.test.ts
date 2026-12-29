/** Aramada yazım hatası: harf atlanınca, fazla ya da yanlış yazılınca, iki harf yer değiştirince de bulur (kurulum-rapor-19). */
import { describe, expect, it } from 'vitest';

import { searchPages } from './shellIndex';

const page = (label: string, group = 'Genel', keywords = '') => ({ to: `/${label}`, label, group, keywords, setting: false });
const PAGES = [page('Puantaj', 'Personel'), page('Vardiya planı', 'Personel'), page('Faturalar', 'Muhasebe'), page('Reçeteler', 'Stok'), page('Rezervasyonlar', 'Salon'), page('Kişiler', 'Personel', 'çalışan davet')];
const find = (q: string) => searchPages(PAGES, q).map((p) => p.label);

describe('aramada yazım hatası', () => {
  it.each([
    ['harf atlandı', 'puntaj', 'Puantaj'],
    ['yanlış harf', 'puantak', 'Puantaj'],
    ['fazla harf', 'faturralar', 'Faturalar'],
    ['iki harf yer değiştirdi', 'vadriya', 'Vardiya planı'],
    ['yazılırken, sözcük bitmeden', 'rezevas', 'Rezervasyonlar'],
    ['uzun sözcükte iki hata', 'rezevasyanlar', 'Rezervasyonlar'],
    ['eş anlamlıda', 'calsan', 'Kişiler'],
    ['iki sözcükten biri yanlış', 'vardya plani', 'Vardiya planı'],
  ])('%s: "%s"', (_ad, q, want) => {
    expect(find(q)).toEqual([want]);
  });

  it('doğru yazılan varsa yalnız o gelir; benzeyenler karışmaz', () => {
    const pages = [page('Fişler'), page('Kişiler')];
    expect(searchPages(pages, 'kisiler').map((p) => p.label)).toEqual(['Kişiler']);
  });

  it('dört harften kısa sözcükte ve rakamda tahmin yapılmaz', () => {
    expect(find('pua')).toEqual(['Puantaj']);
    expect(find('pxa')).toEqual([]);
    expect(searchPages([page('Masa 1234')], '1235')).toEqual([]);
  });
});
