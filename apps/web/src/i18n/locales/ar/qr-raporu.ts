// Panel dili: ar sözlüğü, "qr-raporu" parçası. Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/06-dil-ikinci-asama.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  '{label}: CSV indir': '{label}: تنزيل CSV',
  'En çok tıklanan {n} ürün': 'أكثر {n} منتجًا نقرًا',
  'Geniş görsel': 'صورة عريضة',
  'Ürün kartının üstünde boydan boya görünür. Önerilen boyut 1050x300; taşan kenarlar kırpılır.': 'تظهر بعرض البطاقة أعلى المنتج. المقاس الموصى به 1050x300؛ وتُقص الحواف الزائدة.',
  'Ürün süzgeci': 'تصفية المنتجات',
};

export default dict;
