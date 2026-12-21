import { fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { beforeEach, describe, expect, it } from 'vitest';

import { ColumnMapper, duplicateColumns, headerSignature, mappedRows, missingRequired, rememberedMapping, rememberMapping, sampleRow, type ColumnMapping, type MapField } from './ColumnMapper';

const fields: MapField[] = [
  { key: 'name', label: 'Ürün', required: true },
  { key: 'price', label: 'Fiyat', required: true },
  { key: 'code', label: 'Kod' },
];
const table = [
  ['Ad Soyad', 'Tutar', 'Not'],
  [null, null, null],
  ['Latte', 95, 'sıcak'],
  ['Çay', 20, null],
];

describe('ColumnMapper yardımcıları', () => {
  beforeEach(() => localStorage.clear());

  it('eksik zorunlu alanı ve iki alana verilen aynı sütunu bulur', () => {
    expect(missingRequired(fields, { name: 0 })).toEqual(['Fiyat']);
    expect(duplicateColumns(fields, { name: 0, price: 0 })).toEqual(['Ürün ve Fiyat']);
    expect(duplicateColumns(fields, { name: 0, price: 1 })).toEqual([]);
  });

  it('eşlemeyle satır çıkarır, boş satırı atlar ve dosya satır numarasını korur', () => {
    expect(sampleRow(table)).toEqual(['Latte', 95, 'sıcak']);
    expect(mappedRows(table, { name: 0, price: 1 })).toEqual([
      { row: 3, values: { name: 'Latte', price: 95 } },
      { row: 4, values: { name: 'Çay', price: 20 } },
    ]);
  });

  it('aynı başlık düzeni için eşlemeyi hatırlar; düzen değişince uygulamaz', () => {
    rememberMapping('deneme', table[0], { name: 0, price: 1, code: undefined });
    expect(rememberedMapping('deneme', ['ad soyad', ' Tutar ', 'not'], fields)).toEqual({ name: 0, price: 1 });
    expect(rememberedMapping('deneme', ['Tutar', 'Ad Soyad', 'Not'], fields)).toBeNull();
    expect(rememberedMapping('baska', table[0], fields)).toBeNull();
    expect(headerSignature(['A ', 'b'])).toBe('a|b');
  });
});

function Harness() {
  const [m, setM] = useState<ColumnMapping>({});
  return <ColumnMapper headers={table[0]} sample={sampleRow(table)} fields={fields} mapping={m} onChange={setM} />;
}

describe('ColumnMapper', () => {
  it('alan için sütun seçilir, örnek değer görünür; zorunlu eksikken uyarır', () => {
    render(<Harness />);
    expect(screen.getByText(/Zorunlu alan seçilmedi: Ürün, Fiyat/)).toBeInTheDocument();
    fireEvent.mouseDown(within(screen.getByRole('group', { name: 'Sütun eşleme' })).getAllByRole('combobox')[0]);
    fireEvent.click(screen.getByRole('option', { name: '1. Ad Soyad' }));
    expect(screen.getByText('Örnek: Latte')).toBeInTheDocument();
    expect(screen.getByText(/Zorunlu alan seçilmedi: Fiyat\./)).toBeInTheDocument();
  });
});
