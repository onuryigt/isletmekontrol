// Panel dili: en sözlüğü, "qr-raporu" parçası. Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/06-dil-ikinci-asama.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  '{label}: CSV indir': '{label}: download CSV',
  'En çok tıklanan {n} ürün': 'Top {n} most clicked products',
  'Geniş görsel': 'Wide image',
  'Ürün kartının üstünde boydan boya görünür. Önerilen boyut 1050x300; taşan kenarlar kırpılır.': 'Shown across the top of the product card. Recommended size 1050x300; the edges are cropped to fit.',
  'Ürün süzgeci': 'Product filter',
};

export default dict;
