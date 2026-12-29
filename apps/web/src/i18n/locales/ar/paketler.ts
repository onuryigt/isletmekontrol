// Panel dili: ar sözlüğü, "paketler" parçası. Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/06-dil-ikinci-asama.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  'Ek modüller': 'الوحدات الإضافية',
  'Hesabınız {tarih} tarihine kadar ücretsiz açık.': 'حسابك مفتوح مجانًا حتى {tarih}.',
  'Müşteriler QR menüyü açamaz, kiosktan ve telefondan sipariş verilemez. Menü görünümü, masa kodları ve raporlar silinmez.': 'لا يمكن للعملاء فتح قائمة QR، ولا الطلب من الكشك أو الهاتف. لا يُحذف مظهر القائمة ولا رموز الطاولات ولا التقارير.',
  'QR menü ve kiosk': 'قائمة QR والكشك',
  'Rezervasyon': 'الحجز',
  'Satış ekranı, kasa, satış raporları, personel ve vardiya standart abonelikte. Ek modülleri işletmenize göre seçin.': 'شاشة البيع والصندوق وتقارير المبيعات والموظفون والورديات ضمن الاشتراك القياسي. اختر الوحدات الإضافية المناسبة لعملك.',
  'Satış ekranı, masalar, ödeme ve kasa kapanır; bağlı terminaller satış yapamaz. Adisyonlar ve satış kayıtları silinmez; modülü yeniden açınca kaldığı yerden görünür.': 'تُغلق شاشة البيع والطاولات والدفع والصندوق، ولا تستطيع الأجهزة المتصلة البيع. لا تُحذف الفواتير ولا سجلات المبيعات؛ عند إعادة تشغيل الوحدة تتابع من حيث توقفت.',
  'Standart abonelik': 'الاشتراك القياسي',
  'Standart abonelik, {branches} şube': 'الاشتراك القياسي، {branches} فرع',
  'Standart abonelikte': 'ضمن الاشتراك القياسي',
  'Standart abonelikte, ek ücret yok.': 'ضمن الاشتراك القياسي، دون رسوم إضافية.',
  'Şimdi abone olursanız ücretli dönem ücretsiz süre bitince başlar.': 'إذا اشتركت الآن فستبدأ الفترة المدفوعة بعد انتهاء الفترة المجانية.',
  'Ücretsiz süre': 'الفترة المجانية',
  'Yalnızca standart abonelik': 'الاشتراك القياسي فقط',
  'Yemek platformları': 'منصات طلب الطعام',
  'Yemek platformlarından yeni sipariş alınmaz. Kendi paket servisiniz çalışmayı sürdürür; bağlantı ayarları ve eski siparişler silinmez.': 'لا تُستقبل طلبات جديدة من منصات طلب الطعام. تستمر خدمة التوصيل الخاصة بك؛ ولا تُحذف إعدادات الربط ولا الطلبات السابقة.',
  'Yeni rezervasyon açılamaz ve rezervasyon listesi görünmez. Kayıtlı rezervasyonlar silinmez.': 'لا يمكن إنشاء حجوزات جديدة ولا تظهر قائمة الحجوزات. لا تُحذف الحجوزات المسجلة.',
  'yok, yalnızca standart abonelik': 'لا يوجد، الاشتراك القياسي فقط',
};

export default dict;
