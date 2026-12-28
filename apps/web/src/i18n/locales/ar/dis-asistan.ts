// Panel dili: ar sözlüğü, "dis-asistan" parçası. Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/06-dil-ikinci-asama.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  '{ad} adını değiştir': 'تغيير اسم {ad}',
  '{ad} yazma izinleri': 'أذونات الكتابة لـ {ad}',
  '{n} çağrı, {hata} hata': '{n} استدعاء، {hata} خطأ',
  '{n} işlem açık': '{n} عمليات مفعّلة',
  'Açılan stok kartı arşive taşınır.': 'تُنقل بطاقة المخزون التي أُنشئت إلى الأرشيف.',
  'Asistan hiçbir şeyi silemez ya da kesinleştiremez.': 'لا يمكن للمساعد حذف أي شيء أو اعتماده نهائيًا.',
  'Bağlandı: {tarih}': 'تم الربط: {tarih}',
  'Bağlantının adını değiştir': 'تغيير اسم الاتصال',
  'Bağlı asistanların istekleri. Tarih seçmezseniz son 30 gün.': 'طلبات المساعدين المتصلين. آخر 30 يومًا إذا لم تختر تاريخًا.',
  'Bu istek bu cihazdaki bir uygulamadan geliyor. Uygulamayı siz açmadıysanız reddedin.': 'هذا الطلب من تطبيق على هذا الجهاز. ارفضه إذا لم تفتح التطبيق بنفسك.',
  'Çağrı kaydı': 'سجل الاستدعاءات',
  'En az bir grup seçin. Asistan yalnız sizin görebildiğiniz veriyi okur.': 'اختر مجموعة واحدة على الأقل. يقرأ المساعد البيانات التي يمكنك رؤيتها فقط.',
  'Eşleme kuralı arşive taşınır. Önceden kesilmiş faturalar değişmez.': 'تُنقل قاعدة المطابقة إلى الأرشيف. لا تتغير الفواتير الصادرة سابقًا.',
  'Günlük çağrılar': 'الاستدعاءات اليومية',
  'Öneri ayrıntısı': 'تفاصيل الاقتراح',
  'Panelde onayınızı bekler.': 'ينتظر موافقتك في لوحة الإدارة.',
  'Yalnız taslak yazar.': 'يكتب مسودات فقط.',
  'Yazabileceği işlemler (isteğe bağlı)': 'العمليات التي يمكنه كتابتها (اختياري)',
  'Yazmayı kapat': 'إيقاف الكتابة',
  'Yetkinizle verebileceğiniz yazma işlemi yok.': 'لا تتيح لك صلاحياتك منح أي عملية كتابة.',
};

export default dict;
