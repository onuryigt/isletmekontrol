// Panel dili: ar sözlüğü, "dis-asistan" parçası. Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/06-dil-ikinci-asama.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  '{ad} adını değiştir': 'تغيير اسم {ad}',
  '{ad} yazma izinleri': 'أذونات الكتابة لـ {ad}',
  '{n} çağrı, {hata} hata': '{n} استدعاء، {hata} خطأ',
  '{n} işlem açık': '{n} عمليات مفعّلة',
  'Açılan stok kartı arşive taşınır.': 'تُنقل بطاقة المخزون التي أُنشئت إلى الأرشيف.',
  'Alınan ödemeyi taslak kaydeder; cari bakiye ve kasa değişmez.': 'يحفظ الدفعة المستلمة كمسودة؛ لا يتغير رصيد الحساب ولا الصندوق.',
  'Alış ya da satış faturasını taslak kaydeder; cari bakiye ve stok değişmez.': 'يحفظ فاتورة شراء أو بيع كمسودة؛ لا يتغير رصيد الحساب ولا المخزون.',
  'Asistan hiçbir şeyi silemez ya da kesinleştiremez.': 'لا يمكن للمساعد حذف أي شيء أو اعتماده نهائيًا.',
  'Bağlandı: {tarih}': 'تم الربط: {tarih}',
  'Bağlantının adını değiştir': 'تغيير اسم الاتصال',
  'Bağlı asistanların istekleri. Tarih seçmezseniz son 30 gün.': 'طلبات المساعدين المتصلين. آخر 30 يومًا إذا لم تختر تاريخًا.',
  'Bu istek bu cihazdaki bir uygulamadan geliyor. Uygulamayı siz açmadıysanız reddedin.': 'هذا الطلب من تطبيق على هذا الجهاز. ارفضه إذا لم تفتح التطبيق بنفسك.',
  'Çağrı kaydı': 'سجل الاستدعاءات',
  'Eksik stok kartını önerir; miktar ve maliyet yazmaz.': 'يقترح بطاقة مخزون ناقصة؛ لا يكتب الكمية ولا التكلفة.',
  'En az bir grup seçin. Asistan yalnız sizin görebildiğiniz veriyi okur.': 'اختر مجموعة واحدة على الأقل. يقرأ المساعد البيانات التي يمكنك رؤيتها فقط.',
  'Eşleme kuralı arşive taşınır. Önceden kesilmiş faturalar değişmez.': 'تُنقل قاعدة المطابقة إلى الأرشيف. لا تتغير الفواتير الصادرة سابقًا.',
  'Faturadaki ürün adını stok kartına bağlayan kuralı önerir.': 'يقترح قاعدة تربط اسم المنتج في الفاتورة ببطاقة المخزون.',
  'Günlük çağrılar': 'الاستدعاءات اليومية',
  'Müşteri ya da tedarikçi kartında değişiklik önerir.': 'يقترح تغييرًا في بطاقة عميل أو مورد.',
  'Öneri ayrıntısı': 'تفاصيل الاقتراح',
  'Panelde onayınızı bekler.': 'ينتظر موافقتك في لوحة الإدارة.',
  'Reçetesi olmayan ürün ya da yarı mamul için reçete önerir; var olan reçeteyi değiştirmez.': 'يقترح وصفة لمنتج أو منتج نصف مصنّع بلا وصفة؛ ولا يغيّر وصفة موجودة.',
  'Taslak vardiya planına vardiya ekler; personele duyurulmaz.': 'يضيف وردية إلى مسودة الجدول؛ لا يُبلَّغ الموظفون.',
  'Yalnız taslak yazar.': 'يكتب مسودات فقط.',
  'Yazabileceği işlemler (isteğe bağlı)': 'العمليات التي يمكنه كتابتها (اختياري)',
  'Yazmayı kapat': 'إيقاف الكتابة',
  'Yeni müşteri ya da tedarikçi kartı önerir.': 'يقترح بطاقة عميل أو مورد جديدة.',
  'Yeni stok kategorisi önerir; boş kaldıkça geri alınabilir.': 'يقترح فئة مخزون جديدة؛ يمكن التراجع عنها ما دامت فارغة.',
  'Yetkinizle verebileceğiniz yazma işlemi yok.': 'لا تتيح لك صلاحياتك منح أي عملية كتابة.',
};

export default dict;
