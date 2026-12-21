import { describe, expect, it } from 'vitest';

import { categoryWindowError } from '../pages/panel/pos/PosCatalogPage';
import { mappingProblem } from './posCatalog';
import { branchCells, branchChangeText, cellText, deviationText, filterMatrix, mapBranchHeaders, type MatrixItem, reopenBody, reopenText, shareOf } from './posMenuUstun';

const cell = (branchId: string, price: number, p: Partial<MatrixItem['cells'][number]> = {}) => ({ branchId, price, override: false, available: true, soldOut: false, reopenAt: null, deviationBp: null, ...p });
const item = (id: string, p: Partial<MatrixItem>): MatrixItem => ({ id, name: id, code: null, categoryId: null, active: true, price: 10_000, cells: [], spread: 0, spreadBp: 0, closedIn: 0, soldOutIn: 0, overrides: 0, ...p });

describe('M23 şube fiyat tablosu', () => {
  const items = [
    item('Çay', { cells: [cell('a', 10_000), cell('b', 10_000)] }),
    item('Tost', { spread: 2000, spreadBp: 2000, overrides: 1, cells: [cell('a', 10_000), cell('b', 12_000, { override: true, deviationBp: 2000 })] }),
    item('Simit', { spread: 500, spreadBp: 500, overrides: 1, cells: [cell('a', 10_000), cell('b', 10_500, { override: true, deviationBp: 500 })] }),
    item('Pasta', { closedIn: 1, cells: [cell('a', 10_000), cell('b', 10_000, { available: false })] }),
  ];

  it('süzgeçler: farklı, %10 üstü sapma, kapalı; arama', () => {
    expect(filterMatrix(items, 'differs').map((i) => i.id)).toEqual(['Tost', 'Simit', 'Pasta']);
    expect(filterMatrix(items, 'alert').map((i) => i.id)).toEqual(['Tost']);
    expect(filterMatrix(items, 'closed').map((i) => i.id)).toEqual(['Pasta']);
    expect(filterMatrix(items, 'all', 'çA').map((i) => i.id)).toEqual(['Çay']);
  });

  it('sapma ve hücre metni', () => {
    expect(deviationText(2000)).toBe('+%20,0');
    expect(deviationText(-1050)).toBe('−%10,5');
    expect(deviationText(null)).toBe('');
    expect(cellText(cell('a', 1, { available: false }))).toBe('satışa kapalı');
    expect(cellText(cell('a', 1, { soldOut: true }))).toBe('tükendi');
    expect(cellText(cell('a', 1, { override: true }))).toBe('şubeye özel fiyat');
  });
});

describe('M6 şube sütunları', () => {
  const branches = [
    { id: 'k', name: 'Kadıköy' },
    { id: 'b', name: 'Beşiktaş' },
  ];
  const header = ['Kimlik', 'Ürün', 'Fiyat (TL)', 'Kadıköy fiyatı (TL)', 'Kadıköy satışta', 'Beşiktaş satışta'];

  it('başlıkları şubeyle eşler; satır hücrelerini okur', () => {
    const cols = mapBranchHeaders(header, branches);
    expect(cols).toEqual([
      { branchId: 'k', name: 'Kadıköy', price: 3, available: 4 },
      { branchId: 'b', name: 'Beşiktaş', available: 5 },
    ]);
    expect(branchCells(['x', 'Tost', 90, 95.5, 'Hayır', ''], cols)).toEqual([
      { branchId: 'k', price: 95.5, available: 'Hayır' },
      { branchId: 'b' },
    ]);
    // Boş şube fiyatı: şubeye özel fiyat kalkar.
    expect(branchCells(['x', 'Tost', 90, '', 'Evet', 'Evet'], cols)[0]).toEqual({ branchId: 'k', price: null, available: 'Evet' });
  });

  it('yalnız şube sütunu olan dosya kabul edilir; hiçbiri yoksa sorun', () => {
    expect(mappingProblem({ id: 0 }, 1)).toBeNull();
    expect(mappingProblem({ id: 0 })).toMatch(/Fiyat/);
  });

  it('ön izleme metni', () => {
    expect(branchChangeText({ branchName: 'Kadıköy', oldPrice: null, newPrice: 9550, oldAvailable: true, newAvailable: false })).toBe('Kadıköy: merkez fiyatı → 95,50 · satışa kapanır');
  });
});

describe('M20 kendiliğinden açılış', () => {
  it('istek gövdesi', () => {
    expect(reopenBody('none', '06:00')).toEqual({});
    expect(reopenBody('none', '06:00', true)).toEqual({ reopenTime: null });
    expect(reopenBody('tomorrow', '06:00')).toEqual({ reopenTime: '06:00', reopenTomorrow: true });
    expect(reopenBody('today', '18:30')).toEqual({ reopenTime: '18:30', reopenTomorrow: false });
  });

  it('şube saatiyle bugün/yarın', () => {
    const now = new Date('2027-03-01T10:00:00Z'); // 13:00 İstanbul
    expect(reopenText('2027-03-01T15:00:00Z', 'Europe/Istanbul', now)).toBe('bugün 18:00');
    expect(reopenText('2027-03-02T03:00:00Z', 'Europe/Istanbul', now)).toBe('yarın 06:00');
  });
});

describe('M16 ve M10', () => {
  it('pay', () => {
    expect(shareOf(1, 3)).toBe(33.3);
    expect(shareOf(0, 0)).toBe(0);
  });

  it('kategori saat aralığı doğrulaması', () => {
    expect(categoryWindowError('', '')).toBeNull();
    expect(categoryWindowError('07:00', '')).not.toBeNull();
    expect(categoryWindowError('07:00', '07:00')).not.toBeNull();
    expect(categoryWindowError('22:00', '02:00')).toBeNull();
  });
});
