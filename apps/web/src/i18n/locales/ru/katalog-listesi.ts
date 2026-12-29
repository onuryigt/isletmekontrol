// Panel dili: ru sözlüğü, "katalog-listesi" parçası. Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/06-dil-ikinci-asama.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  '{ad} kaydedildi.': '{ad}: сохранено.',
  '{adet} ürüne uygulandı: {degisim}. Kaydetmeden geçerli olmaz.': 'Применено к позициям: {adet}, изменение: {degisim}. Вступит в силу после сохранения.',
  '{adet} ürünün fiyatı sıfıra ya da altına ineceği için değişmedi: {urunler}': 'Не изменено цен: {adet}. Они стали бы нулевыми или отрицательными: {urunler}',
  '{dk} dk': '{dk} мин',
  '5 ya da -2,50': '5 или -2,50',
  'Aramadayken ya da süzerken sıralama kapalı.': 'При поиске или фильтре порядок не меняется.',
  'Barkod {kod}': 'Штрихкод {kod}',
  'Değişiklik türü': 'Вид изменения',
  'Gecelik satılan': 'Продаётся за ночь',
  'Hazırlama': 'Приготовление',
  'KDV bileşenlerden': 'НДС по составу',
  'Kilogramla satılan': 'Продаётся на вес',
  'Kod {kod}': 'Код {kod}',
  'Listelenen {adet} ürünü seç': 'Выбрать товары из списка: {adet}',
  'Reçeteli ve reçetesiz': 'С рецептом и без',
  'Reçetesi var': 'Есть рецепт',
  'Satışa açık': 'В продаже',
  'Seçili ürünlerin fiyatını değiştir': 'Изменить цену выбранных товаров',
  'Son 30 günün satışı': 'Продажи за 30 дней',
  'Süzgeçler ({adet})': 'Фильтры ({adet})',
  'Tek ürün': 'Отдельный товар',
  'Ürün türü': 'Вид товара',
  'Yüzde (%)': 'Процент (%)',
};

export default dict;
