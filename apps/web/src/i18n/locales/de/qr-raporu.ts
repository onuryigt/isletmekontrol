// Panel dili: de sözlüğü, "qr-raporu" parçası. Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/06-dil-ikinci-asama.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  '{label}: CSV indir': '{label}: CSV herunterladen',
  'En çok tıklanan {n} ürün': 'Die {n} meistgeklickten Produkte',
  'Ürün süzgeci': 'Produktfilter',
};

export default dict;
