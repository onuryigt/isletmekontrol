// Panel dili: ar sözlüğü, "ornek-menu" parçası. Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/06-dil-ikinci-asama.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  '{ad} · {n} ürün': '{ad} · {n} منتجات',
  '{ad} fiyatı (TL)': 'سعر {ad} (TL)',
  '{n} ürün eklendi.': 'تمت إضافة {n} منتجات.',
  '{n} ürün satışa açıldı.': 'أصبح {n} منتجات متاحًا للبيع.',
  '{n} ürün satışa kapalı bekliyor. Fiyatını yazıp ürün kartından satışa açın.': '{n} منتجات غير متاحة للبيع بعد. اكتب السعر ثم أتحها من بطاقة المنتج.',
  '{n} ürünü ekle': 'إضافة {n} منتجات',
  'Bu örnekten eklenecek ürün kalmadı.': 'لم تبقَ منتجات لإضافتها من هذا النموذج.',
  'Fiyatı yazılan ürünler satışa açılıyor…': 'جارٍ إتاحة المنتجات المسعّرة للبيع…',
  'Fiyatını yazdığım ürünleri hemen satışa aç ({n})': 'إتاحة المنتجات التي كتبتُ سعرها للبيع فورًا ({n})',
  'İşletme türü': 'نوع المنشأة',
  'Örnek menüyle başla': 'ابدأ بقائمة نموذجية',
  'Ürün adları hazır gelir; istemediğinizi çıkarın, fiyatları siz yazın.': 'أسماء المنتجات جاهزة. أزل ما لا تريده واكتب أسعارك.',
  'Ürünler eklendi ama satışa açılamadı.': 'أُضيفت المنتجات لكن تعذّرت إتاحتها للبيع.',
};

export default dict;
