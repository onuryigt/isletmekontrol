// Panel dili: en sözlüğü, "katalog-listesi" parçası. Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/06-dil-ikinci-asama.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  '{ad} kaydedildi.': '{ad} saved.',
  '{adet} ürüne uygulandı: {degisim}. Kaydetmeden geçerli olmaz.': 'Applied to {adet} items: {degisim}. Not in effect until you save.',
  '{adet} ürünün fiyatı sıfıra ya da altına ineceği için değişmedi: {urunler}': '{adet} prices were left unchanged because they would drop to zero or below: {urunler}',
  '{dk} dk': '{dk} min',
  '5 ya da -2,50': '5 or -2.50',
  'Aramadayken ya da süzerken sıralama kapalı.': 'Reordering is off while searching or filtering.',
  'Barkod {kod}': 'Barcode {kod}',
  'Değişiklik türü': 'Change type',
  'Gecelik satılan': 'Sold per night',
  'Hazırlama': 'Preparation',
  'KDV bileşenlerden': 'VAT from components',
  'Kilogramla satılan': 'Sold by the kilogram',
  'Kod {kod}': 'Code {kod}',
  'Listelenen {adet} ürünü seç': 'Select the {adet} listed products',
  'Reçeteli ve reçetesiz': 'With and without recipe',
  'Reçetesi var': 'Has a recipe',
  'Satışa açık': 'On sale',
  'Seçili ürünlerin fiyatını değiştir': 'Change the price of the selected products',
  'Son 30 günün satışı': 'Sales in the last 30 days',
  'Süzgeçler ({adet})': 'Filters ({adet})',
  'Tek ürün': 'Single product',
  'Ürün türü': 'Product type',
  'Yüzde (%)': 'Percent (%)',
};

export default dict;
