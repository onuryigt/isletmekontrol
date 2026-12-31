// Panel dili: ar sözlüğü, "pos-kurlar" parçası. Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/06-dil-ikinci-asama.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  '-20 ile 20 arası': 'بين -20 و20',
  '{kod} kendiliğinden güncellensin': 'تحديث {kod} تلقائيًا',
  '{kod} payı (%)': 'هامش {kod} (%)',
  '{tarih} bülteni, efektif alış kuru.': 'نشرة {tarih}، سعر شراء الأوراق النقدية.',
  '0,0001 ile 1000000 arasında, en fazla 6 ondalık basamak girin.': 'أدخل قيمة بين 0.0001 و1000000 بما لا يزيد على 6 منازل عشرية.',
  'Başka döviz': 'عملات أخرى',
  'Değişiklikleri incele': 'مراجعة التغييرات',
  'Döviz kurları': 'أسعار الصرف',
  'Döviz kurları kaydedildi.': 'تم حفظ أسعار الصرف.',
  'Döviz listesi doğrulanamadı.': 'تعذّر التحقق من قائمة العملات.',
  'Dövizle ödeme kapanacak.': 'سيتم تعطيل الدفع بالعملات الأجنبية.',
  'ekle': 'إضافة',
  'Güncel kurları getir': 'تحديث أسعار الصرف',
  'İşletme para birimi': 'عملة المنشأة',
  'kapat': 'تعطيل',
  'Kasada dövizle ödeme kapalı.': 'الدفع بالعملات الأجنبية معطّل في نقطة البيع.',
  'Kayıt doğrulanamadı. Güncel kurları kontrol edin.': 'تعذّر تأكيد الحفظ. راجع أسعار الصرف الحالية.',
  'Kayıtlı kur': 'السعر المحفوظ',
  'Kendiliğinden güncellenen kur, yeni bülten çıkınca kasaya geçer. Pay eksi yazılırsa kasada kur o kadar düşük olur.': 'ينتقل السعر المحدَّث تلقائيًا إلى الصندوق عند صدور نشرة جديدة. إذا كان الهامش سالبًا انخفض سعر الصندوق بمقداره.',
  'Kendiliğinden güncellenir, pay {oran}': 'يُحدَّث تلقائيًا، الهامش {oran}',
  'Kendiliğinden güncellensin': 'تحديث تلقائي',
  'Kur %20’den fazla değişiyor. Ondalık ayracını kontrol edin.': 'يتغير السعر بأكثر من 20٪. تحقّق من الفاصل العشري.',
  'Kur okunuyor…': 'جارٍ قراءة الأسعار…',
  'Kurlar başka bir ekranda değişti. Güncel listeyi açıp değişiklikleri yeniden kontrol edin.': 'تغيّرت الأسعار على شاشة أخرى. حدّث القائمة وراجع تغييراتك.',
  'Kurları değiştirmek için işletme genelinde yetki gerekir.': 'تعديل الأسعار يتطلب صلاحية على مستوى المنشأة بأكملها.',
  'Kurları kaydet': 'حفظ أسعار الصرف',
  'Merkez Bankası bu dövizin kurunu yayınlamıyor; kuru elle yazın.': 'لا ينشر البنك المركزي سعر هذه العملة؛ اكتبه يدويًا.',
  'Merkez Bankası kuru {kur} olduğu hâlde kendiliğinden yazılmadı: fark %20’den büyük. Kuru getirip kontrol edin ve kaydedin.': 'سعر البنك المركزي {kur} لكنه لم يُطبَّق تلقائيًا: الفرق أكبر من 20٪. اجلب السعر وتحقق منه ثم احفظ.',
  'Merkez Bankası kurunu getir': 'جلب أسعار البنك المركزي',
  'Payınız (%)': 'هامشك (%)',
  'Sunucu güncellenene kadar kurlar yalnızca görüntülenebilir.': 'يمكن عرض الأسعار فقط حتى تحديث الخادم.',
};

export default dict;
