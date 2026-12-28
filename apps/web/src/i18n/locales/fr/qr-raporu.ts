// Panel dili: fr sözlüğü, "qr-raporu" parçası. Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/06-dil-ikinci-asama.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  '{label}: CSV indir': '{label} : télécharger le CSV',
  'En çok tıklanan {n} ürün': 'Les {n} produits les plus consultés',
  'Ürün süzgeci': 'Filtre de produits',
};

export default dict;
