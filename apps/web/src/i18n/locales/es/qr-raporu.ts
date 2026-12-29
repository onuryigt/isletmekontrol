// Panel dili: es sözlüğü, "qr-raporu" parçası. Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/06-dil-ikinci-asama.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  '{label}: CSV indir': '{label}: descargar CSV',
  'En çok tıklanan {n} ürün': 'Los {n} productos más vistos',
  'Geniş görsel': 'Imagen ancha',
  'Ürün kartının üstünde boydan boya görünür. Önerilen boyut 1050x300; taşan kenarlar kırpılır.': 'Se muestra a todo el ancho en la parte superior de la ficha. Tamaño recomendado 1050x300; los bordes sobrantes se recortan.',
  'Ürün süzgeci': 'Filtro de productos',
};

export default dict;
