// Panel dili: ar sözlüğü, "katalog-listesi" parçası. Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/06-dil-ikinci-asama.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  '{ad} kaydedildi.': 'تم حفظ {ad}.',
  '{adet} ürüne uygulandı: {degisim}. Kaydetmeden geçerli olmaz.': 'طُبّق على {adet} من المنتجات: {degisim}. لا يسري قبل الحفظ.',
  '{adet} ürünün fiyatı sıfıra ya da altına ineceği için değişmedi: {urunler}': 'لم تتغير أسعار {adet} منتجات لأنها ستصبح صفرًا أو أقل: {urunler}',
  '{dk} dk': '{dk} دقيقة',
  '5 ya da -2,50': '5 أو ‎-2.50',
  'Aramadayken ya da süzerken sıralama kapalı.': 'إعادة الترتيب متوقفة أثناء البحث أو التصفية.',
  'Barkod {kod}': 'الباركود {kod}',
  'Değişiklik türü': 'نوع التغيير',
  'Gecelik satılan': 'يُباع لليلة',
  'Hazırlama': 'التحضير',
  'KDV bileşenlerden': 'الضريبة من المكوّنات',
  'Kilogramla satılan': 'يُباع بالكيلوغرام',
  'Kod {kod}': 'الرمز {kod}',
  'Listelenen {adet} ürünü seç': 'تحديد المنتجات المعروضة: {adet}',
  'Reçeteli ve reçetesiz': 'بوصفة وبدون وصفة',
  'Reçetesi var': 'له وصفة',
  'Satışa açık': 'متاح للبيع',
  'Seçili ürünlerin fiyatını değiştir': 'تغيير سعر المنتجات المحددة',
  'Son 30 günün satışı': 'مبيعات آخر 30 يومًا',
  'Süzgeçler ({adet})': 'عوامل التصفية ({adet})',
  'Tek ürün': 'منتج منفرد',
  'Ürün türü': 'نوع المنتج',
  'Yüzde (%)': 'نسبة مئوية (%)',
};

export default dict;
