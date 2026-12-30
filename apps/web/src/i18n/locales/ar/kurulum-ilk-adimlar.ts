// Panel dili: ar sözlüğü, "kurulum-ilk-adimlar" parçası. Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/06-dil-ikinci-asama.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  '{gün} kapalı': '{gün} مغلق',
  '{zaman} itibarıyla satışlarınız raporlarınıza işleniyor. Hayırlı olsun!': 'منذ {zaman} تُسجَّل مبيعاتك في تقاريرك. مبارك!',
  'Bu bağlantının süresi dolmuş ya da bağlantı daha önce kullanılmış. Yeni bir bağlantı isteyin.': 'انتهت صلاحية هذا الرابط أو سبق استخدامه. اطلب رابطًا جديدًا.',
  'Bu saatler öneridir. Kontrol edip kaydedin.': 'هذه الساعات اقتراح. راجعها ثم احفظها.',
  'Henüz masa eklenmedi. Masalı satış için bölüm ve masaları ekleyin; masasız çalışıyorsanız masalı satışı kapatın.': 'لم تُضَف طاولات بعد. أضف الأقسام والطاولات للبيع على الطاولات، أو أوقفه إن كنت تعمل بلا طاولات.',
  'Hiç çıktı vermemiş yazıcı: {n}. Satıştan önce deneme çıktısı alın.': 'طابعات لم تطبع قط: {n}. اطبع نسخة تجريبية قبل بدء البيع.',
  'İlk satışınız kaydedildi': 'تم تسجيل أول عملية بيع لك',
  'İşletmenizin kurulumu sürüyor. Bazı bilgiler ve ekranlar henüz hazır olmayabilir.': 'لا يزال إعداد منشأتك جاريًا. قد لا تكون بعض المعلومات والشاشات جاهزة بعد.',
  'Kutlamayı kapat': 'إغلاق التهنئة',
  'Masasız çalışıyorum': 'أعمل بلا طاولات',
  'Pazartesi saatini her güne uygula': 'تطبيق ساعات الاثنين على كل الأيام',
  'Satışları gör': 'عرض المبيعات',
  'Yazıcıyı dene': 'اختبار الطابعة',
};

export default dict;
