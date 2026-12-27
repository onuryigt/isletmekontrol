// Panel dili: ar sözlüğü, "rapor-maliyet" parçası. Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/06-dil-ikinci-asama.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  '{n} siparişte oran eksik': 'عدد الطلبات التي تنقصها النسبة: {n}',
  '0 ile 100 arasında, virgülden sonra en fazla iki basamaklı bir oran girin.': 'أدخل نسبة من 0 إلى 100 بمنزلتين عشريتين كحد أقصى.',
  'Aynı sipariş numarasına ait kayıtları da karşılaştırın.': 'قارن أيضًا السجلات التي تحمل رقم الطلب نفسه.',
  'Başlangıç tarihi': 'تاريخ البدء',
  'Boş bırakırsanız şubenin bugünkü tarihi kullanılır. Yeni oran bir sonraki değişikliğe kadar eksik sipariş oranlarını tamamlar. Kayıtlı sipariş oranları korunur.': 'اترك الحقل فارغًا لاستخدام تاريخ اليوم في الفرع. تُستكمل النسب المفقودة في الطلبات بالنسبة الجديدة حتى التغيير التالي. تبقى النسب المحفوظة كما هي.',
  'Bugünkü komisyon': 'عمولة اليوم',
  'Eksik ürünleri incele ({gosterilen}/{toplam})': 'مراجعة المنتجات ذات البيانات الناقصة ({gosterilen}/{toplam})',
  'Hesap dışı ciro {tutar}': 'الإيرادات المستبعدة {tutar}',
  'Kâr hesabına yalnızca maliyeti bilinen satışlar girer.': 'يقتصر حساب الربح على المبيعات المعروفة التكلفة.',
  'KDV oranı yok': 'نسبة ضريبة القيمة المضافة غير محددة',
  'Komisyon alınmıyorsa 0 girin. Oran bilinmiyorsa net ciro ve kâr hesaplanmaz.': 'أدخل 0 إذا لم توجد عمولة. إذا كانت النسبة غير معروفة فلن يُحسب صافي المبيعات والربح.',
  'Komisyon geçmişi ve planlanan oranlar': 'سجل العمولات والنسب المجدولة',
  'Komisyon kaydedildi. {n} siparişin eksik oranı tamamlandı.': 'تم حفظ العمولة واستكمال النسب المفقودة في {n} من الطلبات.',
  'Komisyon oranı eksik. Dönem ayarlarını kontrol edin.': 'نسبة العمولة مفقودة. تحقّق من إعدادات الفترة.',
  'Komisyonu kaydet': 'حفظ العمولة',
  'Maliyet bilgisi bu raporda sunulmuyor.': 'لا يشمل هذا التقرير بيانات التكلفة.',
  'Maliyet hesaplanamadı': 'تعذّر حساب التكلفة',
  'Maliyet için stok modülü açık olmalıdır.': 'يجب تفعيل وحدة المخزون لعرض التكلفة.',
  'Maliyet sütunları gösterilmedi: raporun bütün şubelerinde stok değerini görme yetkisi gerekir.': 'لم تُعرض أعمدة التكلفة: يلزم إذن رؤية قيمة المخزون في جميع فروع التقرير.',
  'Maliyet ve kâr': 'التكلفة والربح',
  'Oran girilmedi': 'لم تُحدَّد النسبة',
  'Oranı bilinmiyor olarak işaretle': 'تحديد النسبة على أنها غير معروفة',
  'Örn. 12,75': 'مثال 12.75',
  'Para birimi farklı': 'العملة مختلفة',
  'Rapordaki işletme reçete listesinde bulunamadı.': 'المنشأة الواردة في التقرير غير متاحة في قائمة الوصفات.',
  'Reçetesi izlenmiyor': 'تتبّع الوصفة متوقف',
  'Şubelerin para birimi farklı. Maliyet ve kârı görmek için tek işletme seçin.': 'عملات الفروع مختلفة. اختر نشاطًا واحدًا لرؤية التكلفة والربح.',
  'Tahmini maliyet: her işletmenin kendi maliyet yöntemi ve bugünkü reçete. Ortalaması olmayan malzeme: {yedek}. Maliyeti bilinen kalem {bilinen}/{toplam}.': 'تكلفة تقديرية: طريقة التكلفة الخاصة بكل منشأة ووصفة اليوم. مكونات بلا متوسط: {yedek}. البنود المعروفة التكلفة {bilinen}/{toplam}.',
  'Tahmini maliyet: satış günündeki ağırlıklı ortalama (şubenin kendi alışları) ve bugünkü reçete. Ortalaması olmayan malzeme: {yedek}. Maliyeti bilinen kalem {bilinen}/{toplam}.': 'تكلفة تقديرية: المتوسط المرجّح في يوم البيع (مشتريات الفرع نفسه) ووصفة اليوم. مكونات بلا متوسط: {yedek}. البنود المعروفة التكلفة {bilinen}/{toplam}.',
  'Tahmini maliyet: satış günündeki ağırlıklı ortalama ve bugünkü reçete. Ortalaması olmayan malzeme: {yedek}. Maliyeti bilinen kalem {bilinen}/{toplam}.': 'تكلفة تقديرية: المتوسط المرجّح في يوم البيع ووصفة اليوم. مكونات بلا متوسط: {yedek}. البنود المعروفة التكلفة {bilinen}/{toplam}.',
  'Tahmini maliyet: satış günündeki son alış fiyatı (şubenin kendi alışları) ve bugünkü reçete. Maliyeti bilinen kalem {bilinen}/{toplam}.': 'تكلفة تقديرية: آخر سعر شراء في يوم البيع (مشتريات الفرع نفسه) ووصفة اليوم. البنود المعروفة التكلفة {bilinen}/{toplam}.',
  'Tahmini maliyet: satış günündeki son alış fiyatı ve bugünkü reçete. Maliyeti bilinen kalem {bilinen}/{toplam}.': 'تكلفة تقديرية: آخر سعر شراء في يوم البيع ووصفة اليوم. البنود معروفة التكلفة {bilinen}/{toplam}.',
  'Ürün eşleşmemiş': 'المنتج غير مرتبط',
  'Yeni komisyon (%)': 'العمولة الجديدة (%)',
};

export default dict;
