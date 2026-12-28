// Panel dili: fr sözlüğü, "qr-raporu" parçası. Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/06-dil-ikinci-asama.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  '{label}: CSV indir': '{label} : télécharger le CSV',
  'En çok tıklanan {n} ürün': 'Les {n} produits les plus consultés',
  'Geniş görsel': 'Image large',
  'Ürün kartının üstünde boydan boya görünür. Önerilen boyut 1050x300; taşan kenarlar kırpılır.': 'S’affiche sur toute la largeur en haut de la fiche. Taille conseillée 1050x300 ; les bords qui dépassent sont recadrés.',
  'Ürün süzgeci': 'Filtre de produits',
};

export default dict;
