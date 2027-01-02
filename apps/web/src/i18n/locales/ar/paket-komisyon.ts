// Panel dili: ar sözlüğü, "paket-komisyon" parçası. Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/06-dil-ikinci-asama.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  '{n} siparişte oran eksik': 'عدد الطلبات التي تنقصها النسبة: {n}',
  '0 ile 100 arasında, virgülden sonra en fazla iki basamaklı bir oran girin.': 'أدخل نسبة من 0 إلى 100 بمنزلتين عشريتين كحد أقصى.',
  'Aynı sipariş numarasına ait kayıtları da karşılaştırın.': 'قارن أيضًا السجلات التي تحمل رقم الطلب نفسه.',
  'Başlangıç tarihi': 'تاريخ البدء',
  'Boş bırakırsanız şubenin bugünkü tarihi kullanılır. Oran, bir sonraki değişikliğe kadar bu tarihten başlayarak satışlara uygulanır; önceki satışlar için daha eski bir tarih girin.': 'اتركه فارغًا لاستخدام تاريخ اليوم في الفرع. تُطبَّق النسبة على المبيعات من هذا التاريخ حتى التغيير التالي؛ وللمبيعات السابقة أدخل تاريخًا أقدم.',
  'Boş bırakırsanız şubenin bugünkü tarihi kullanılır. Yeni oran bir sonraki değişikliğe kadar eksik sipariş oranlarını tamamlar. Kayıtlı sipariş oranları korunur.': 'اترك الحقل فارغًا لاستخدام تاريخ اليوم في الفرع. تُستكمل النسب المفقودة في الطلبات بالنسبة الجديدة حتى التغيير التالي. تبقى النسب المحفوظة كما هي.',
  'Bugünkü komisyon': 'عمولة اليوم',
  'Kendi satış kanallarınız': 'قنوات البيع الخاصة بك',
  'Kendi satış kanallarınızın komisyonu bu tabloda düşülmez; satış raporlarındaki Kanal payları raporunda görünür.': 'لا تُخصم عمولة قنواتك الخاصة في هذا الجدول؛ تجدها في تقرير حصص القنوات ضمن تقارير المبيعات.',
  'Komisyon alınmıyorsa 0 girin. Oran bilinmiyorsa net ciro ve kâr hesaplanmaz.': 'أدخل 0 إذا لم توجد عمولة. إذا كانت النسبة غير معروفة فلن يُحسب صافي المبيعات والربح.',
  'Komisyon geçmişi ve planlanan oranlar': 'سجل العمولات والنسب المجدولة',
  'Komisyon kaydedildi. {n} siparişin eksik oranı tamamlandı.': 'تم حفظ العمولة واستكمال النسب المفقودة في {n} من الطلبات.',
  'Komisyon oranı eksik. Dönem ayarlarını kontrol edin.': 'نسبة العمولة مفقودة. تحقّق من إعدادات الفترة.',
  'Komisyonu kaydet': 'حفظ العمولة',
  'Oran girilmedi': 'لم تُحدَّد النسبة',
  'Oranı bilinmiyor olarak işaretle': 'تحديد النسبة على أنها غير معروفة',
  'Örn. 12,75': 'مثال 12.75',
  'Satış ayarlarına eklediğiniz sipariş türleridir. Komisyon ödediğiniz kanalın oranını girin: Kanal payları raporunda kendi adıyla ayrılır ve komisyonu düşülür. Kanalı kullanan her şubede ayrı oran girin; biri eksikse o şubenin komisyon sonrası tutarı hesaplanmaz. Hiçbir şubede oranı olmayan tür raporda yerinde kalır.': 'هذه أنواع الطلبات التي أضفتها في إعدادات البيع. أدخل نسبة القناة التي تدفع عنها عمولة: ستظهر في تقرير حصص القنوات في صف مستقل باسمها بعد خصم العمولة. أدخل نسبة في كل فرع يستخدم القناة؛ وإن غابت فلن يُحسب المبلغ بعد العمولة لذلك الفرع. الأنواع التي لا نسبة لها في أي فرع تبقى في مكانها.',
  'Yeni komisyon (%)': 'العمولة الجديدة (%)',
};

export default dict;
