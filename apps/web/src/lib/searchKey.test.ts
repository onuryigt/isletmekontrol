import { describe, expect, it } from 'vitest';

import { bestMatch, filterItems } from '../pages/pos/CatalogPane';
import { matchTable } from './posFloor';
import { matchesCatalogSearch } from './posD1b';
import { searchKey } from './searchKey';

describe('yerel arama anahtarı', () => {
  it('sunucudaki kuralla aynıdır', () => {
    for (const s of ['Işık', 'IŞIK', 'ışIK', 'isik', 'ISIK', ' işik ', 'IŞIK'.normalize('NFD')]) expect(searchKey(s)).toBe('isik');
    expect(searchKey('ÇİĞ  Köfte')).toBe('cig kofte');
    expect(searchKey('Kâğıt')).toBe('kâgit');
  });

  it('masa ve ürün araması sade yazılışı da bulur', () => {
    expect(matchTable({ name: 'IŞIKLI 3' }, { name: 'Bahçe' }, 'bahce isikli')).toBe(true);
    expect(matchTable({ name: 'Masa 13' }, { name: 'Bahçe' }, '3')).toBe(false);
    expect(matchesCatalogSearch({ name: 'IŞIK Çayı', code: null, barcode: null, barcodes: [], menuCategoryId: null }, 'isik cayi', [])).toBe(true);
  });

  it('kasada Enter önce yazılan adı, yoksa sade yazılışı tek eşleşen ürünü ekler', () => {
    const items = ['Şiş', 'Sis', 'Çay', 'Çay bardağı'].map((name, i) => ({ id: String(i), name, code: null, barcode: null }) as never as Parameters<typeof bestMatch>[0][number]);
    expect(filterItems(items, 'ALL', 'SIS').map((i) => i.name)).toEqual(['Şiş', 'Sis']);
    expect(bestMatch(items, 'şiş')?.name).toBe('Şiş');
    expect(bestMatch(items, 'SIS')).toBeNull();
    expect(bestMatch(items, 'cay')?.name).toBe('Çay');
  });
});
