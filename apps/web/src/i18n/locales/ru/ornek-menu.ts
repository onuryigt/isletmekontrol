// Panel dili: ru sözlüğü, "ornek-menu" parçası. Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/06-dil-ikinci-asama.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  '{ad} · {n} ürün': '{ad} · товаров: {n}',
  '{ad} fiyatı (TL)': 'Цена {ad} (TL)',
  '{n} ürün eklendi.': 'Добавлено товаров: {n}.',
  '{n} ürün satışa açıldı.': 'Открыто для продажи товаров: {n}.',
  '{n} ürün satışa kapalı bekliyor. Fiyatını yazıp ürün kartından satışa açın.': 'Пока не в продаже товаров: {n}. Укажите цену и откройте продажу в карточке товара.',
  '{n} ürünü ekle': 'Добавить товары ({n})',
  'Bu örnekten eklenecek ürün kalmadı.': 'В этом образце не осталось товаров для добавления.',
  'Fiyatı yazılan ürünler satışa açılıyor…': 'Товары с ценой открываются для продажи…',
  'Fiyatını yazdığım ürünleri hemen satışa aç ({n})': 'Сразу открыть продажу товаров с указанной ценой ({n})',
  'İşletme türü': 'Тип заведения',
  'Örnek menüyle başla': 'Начать с образца меню',
  'Ürün adları hazır gelir; istemediğinizi çıkarın, fiyatları siz yazın.': 'Названия товаров уже готовы. Уберите лишнее и укажите свои цены.',
  'Ürünler eklendi ama satışa açılamadı.': 'Товары добавлены, но открыть продажу не удалось.',
};

export default dict;
