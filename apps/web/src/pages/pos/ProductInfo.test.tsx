import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';

import { ALLERGEN_CODES } from '../../lib/allergens';
import type { SaleItem } from '../../lib/pos';
import { POS_LANGUAGES } from '../../lib/posFloor';
import { LanguageScope } from './terminalLanguage';
import { ProductInfo } from './ProductInfo';

const item: SaleItem = { id: 'a', categoryId: 'cat', name: 'Sütlaç', code: 'A1', barcode: null, price: 5000,
  taxRateBp: 1000, color: null, sortOrder: 1, kind: 'ITEM', groupIds: [], slots: [], allergens: [], calories: null };
const props = { initialQuery: '', categoryNames: new Map([['cat', 'Tatlılar']]), hidden: new Set(['hidden']), offline: false, onClose() {} };

it('eski çevrimdışı kayıt ve boş listeyi alerjensiz saymaz, güncel pakette uyarı kalkar', () => {
  const { rerender } = render(<ProductInfo {...props} offline items={[item, { ...item, id: 'b', allergens: undefined, calories: undefined }]} />);
  expect(screen.getByRole('status')).toHaveTextContent('Çevrimdışı menü güncel olmayabilir.');
  expect(screen.getAllByText('Bilgi girilmemiş')).toHaveLength(2);
  expect(screen.getAllByText('Bu kasada bilgi yok. Menüyü yenileyin.')).toHaveLength(2);
  rerender(<ProductInfo {...props} items={[{ ...item, allergens: ['EGGS', 'EGGS', 'OTHER'], calories: 122 }]} />);
  expect(screen.queryByRole('status')).toBeNull();
  expect(screen.getAllByRole('listitem').map(li => li.textContent)).toEqual(['Yumurta', 'OTHER']);
  expect(screen.getByText('122 kcal')).toBeVisible();
});

it('çevrimiçi eski pakette yalnız eksik gelen alanın yenilenmesini ister', () => {
  const { rerender } = render(<ProductInfo {...props} items={[{ ...item, allergens: undefined, calories: 0 }]} />);
  expect(screen.getByText('Bu kasada bilgi yok. Menüyü yenileyin.')).toBeVisible();
  expect(screen.getByText('0 kcal')).toBeVisible();
  expect(screen.queryByText('Bilgi girilmemiş')).toBeNull();
  rerender(<ProductInfo {...props} items={[{ ...item, allergens: ['EGGS'], calories: undefined }]} />);
  expect(screen.getByText('Yumurta')).toBeVisible();
  expect(screen.getByText('Bu kasada bilgi yok. Menüyü yenileyin.')).toBeVisible();
  rerender(<ProductInfo {...props} items={[item]} />);
  expect(screen.getAllByText('Bilgi girilmemiş')).toHaveLength(2);
  expect(screen.queryByText('Bu kasada bilgi yok. Menüyü yenileyin.')).toBeNull();
});

it('tam barkod eşleşmesi varken benzer barkodlu başka ürünün alerjenlerini sunmaz', () => {
  render(<ProductInfo {...props} initialQuery="23987" items={[
    { ...item, id: 'b', barcode: '123987', allergens: ['EGGS'] },
    { ...item, barcodes: ['23987'], allergens: ['FISH'] },
  ]} />);
  expect(screen.getByText('Balık')).toBeVisible();
  expect(screen.queryByText('Yumurta')).toBeNull();
});

it('ürün listesi sayfalanır ve arama tüm ürünlerde çalışır', () => {
  const items = Array.from({ length: 32 }, (_, i) => ({ ...item, id: String(i), name: 'Tatlı ' + i }));
  render(<ProductInfo {...props} items={[...items, { ...item, categoryId: 'hidden' }]} />);
  expect(screen.getAllByRole('article')).toHaveLength(30);
  fireEvent.click(screen.getByRole('button', { name: 'Daha fazla göster' }));
  expect(screen.getAllByRole('article')).toHaveLength(32);
  const field = screen.getByRole('textbox');
  fireEvent.change(field, { target: { value: 'tatlı 31' } });
  expect(screen.getByText('Tatlı 31')).toBeVisible();
  fireEvent.change(field, { target: { value: 'xyz' } });
  expect(screen.getByText('Ürün bulunamadı.')).toBeVisible();
});

it.each(POS_LANGUAGES)('%s dilinde 14 alerjeni ve set ürünün bilgisini gösterir', language => {
  render(<LanguageScope.Provider value={{ id: 'info', languages: [language] }}>
    <ProductInfo {...props} items={[{ ...item, kind: 'SET', allergens: [...ALLERGEN_CODES] }]} />
  </LanguageScope.Provider>);
  const article = screen.getByRole('article');
  expect(screen.getAllByRole('listitem')).toHaveLength(14);
  if (language !== 'tr') expect(article).not.toHaveTextContent('Süt (laktoz dahil)');
  if (language === 'en') expect(article).toHaveTextContent('Milk including lactose');
});
