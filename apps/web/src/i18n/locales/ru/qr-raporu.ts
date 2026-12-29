// Panel dili: ru sözlüğü, "qr-raporu" parçası. Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/06-dil-ikinci-asama.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  '{label}: CSV indir': '{label}: скачать CSV',
  'En çok tıklanan {n} ürün': 'Топ {n} товаров по нажатиям',
  'Geniş görsel': 'Широкое изображение',
  'Ürün kartının üstünde boydan boya görünür. Önerilen boyut 1050x300; taşan kenarlar kırpılır.': 'Показывается во всю ширину вверху карточки товара. Рекомендуемый размер 1050x300; лишние края обрезаются.',
  'Ürün süzgeci': 'Фильтр товаров',
};

export default dict;
