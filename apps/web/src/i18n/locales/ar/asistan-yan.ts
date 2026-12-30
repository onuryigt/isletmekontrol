// Panel dili: ar sözlüğü, "asistan-yan" parçası. Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/06-dil-ikinci-asama.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  'Asistan genişliği': 'عرض المساعد',
  'Asistan yanıtı': 'إجابة المساعد',
  'Bağladıktan sonra asistana bunlar gibi sorabilirsiniz. Yanıt sizin yetkinizdeki veriden gelir.': 'بعد الربط يمكنك طرح أسئلة كهذه على المساعد. تأتي الإجابة من البيانات المتاحة لصلاحياتك.',
  'Başka mikrofon kullanmak için tarayıcının site ayarlarından seçin.': 'لاستخدام ميكروفون آخر، اختره من إعدادات الموقع في المتصفح.',
  'Dinlemeyi bitir': 'إنهاء الاستماع',
  'Dosya hazırlanamadı': 'تعذّر إعداد الملف',
  'Grafik: PNG': 'الرسم البياني: PNG',
  'Grafik: SVG': 'الرسم البياني: SVG',
  'Konuşun; çubuk hareket ediyorsa mikrofon çalışıyor. Ses kaydedilmez.': 'تحدّث؛ إذا تحرك الشريط فالميكروفون يعمل. لا يُسجَّل أي صوت.',
  'Kullanılıyor': 'قيد الاستخدام',
  'Mikrofon {n}': 'الميكروفون {n}',
  'Mikrofon açılamadı. Tarayıcı izinlerini denetleyin.': 'تعذّر فتح الميكروفون. تحقق من أذونات المتصفح.',
  'Mikrofon bulunamadı. Mikrofonun takılı ve açık olduğunu denetleyin.': 'لم يُعثر على ميكروفون. تأكد من توصيله وتشغيله.',
  'Mikrofon izni verilmedi. Tarayıcının adres çubuğundaki izinlerden mikrofonu açıp yeniden deneyin.': 'لم يُمنح إذن الميكروفون. فعّله من الأذونات في شريط عنوان المتصفح ثم أعد المحاولة.',
  'Mikrofonlar': 'الميكروفونات',
  'Mikrofonu başka bir program kullanıyor. O programı kapatıp yeniden deneyin.': 'يستخدم برنامج آخر الميكروفون. أغلقه ثم أعد المحاولة.',
  'Mikrofonu dene': 'تجربة الميكروفون',
  'Örnek sorular': 'أسئلة نموذجية',
  'Ses duyulmadı. Mikrofona yaklaşıp yeniden deneyin.': 'لم يُسمع أي صوت. اقترب من الميكروفون وأعد المحاولة.',
  'Ses seviyesi': 'مستوى الصوت',
  'Sesle yazma durdu. Yeniden deneyin ya da sorunuzu yazın.': 'توقف الإدخال الصوتي. أعد المحاولة أو اكتب سؤالك.',
  'Sesle yazma için internet bağlantısı gerekiyor. Bağlantıyı denetleyip yeniden deneyin.': 'يحتاج الإدخال الصوتي إلى اتصال بالإنترنت. تحقق من الاتصال وأعد المحاولة.',
  'Tablo: CSV': 'الجدول: CSV',
  'Tablo: Excel': 'الجدول: Excel',
  'Tarayıcınız bu dilde sesle yazmayı desteklemiyor. Başka bir konuşma dili seçin ya da sorunuzu yazın.': 'متصفحك لا يدعم الإدخال الصوتي بهذه اللغة. اختر لغة تحدث أخرى أو اكتب سؤالك.',
  'Tarayıcınız sesle yazmaya izin vermiyor. Sorunuzu yazarak sorabilirsiniz.': 'متصفحك لا يسمح بالإدخال الصوتي. يمكنك كتابة سؤالك.',
  'Yanda açık tut': 'إبقاؤه مفتوحًا على الجانب',
  'Yandan ayır': 'إلغاء التثبيت الجانبي',
  'Yanıtı indir': 'تنزيل الإجابة',
};

export default dict;
