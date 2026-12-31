// Sunucu sözlüğü: satın alma (ar). Anahtar Türkçe metindir; bkz. src/i18n/dictionary.ts.
const sozluk: Record<string, string> = {
  "{sayi} kalem tedarikçiyle anlaşılan fiyattan pahalı. Farkları gördüğünüzü onaylayın.": "عدد البنود الأغلى من السعر المتفق عليه مع المورد: {sayi}. أكّد أنك اطلعت على الفروق.",
  "E-posta gönderimi bu kurulumda kapalı; sipariş gönderilmedi. Sipariş metnini kopyalayıp kendiniz gönderebilir, sonra \"gönderildi\" olarak işaretleyebilirsiniz.": "إرسال البريد الإلكتروني متوقف في هذا التثبيت؛ لم يُرسل الطلب. يمكنك نسخ نص الطلب وإرساله بنفسك ثم وضع علامة «مُرسل» عليه.",
  "E-posta servisi gönderimi kabul etmedi; sipariş gönderilmedi. Alıcı adresini kontrol edip yeniden deneyin.": "لم تقبل خدمة البريد الرسالة؛ لم يُرسل الطلب. تحقق من عنوان المستلم وحاول مرة أخرى.",
  "E-posta servisine ulaşılamadı; sipariş gönderilmedi. Biraz sonra yeniden deneyin.": "تعذر الوصول إلى خدمة البريد؛ لم يُرسل الطلب. حاول مرة أخرى بعد قليل.",
  "E-posta servisi sonucu bildirmedi; posta gitmiş olabilir. Tedarikçiye sorun ya da yeniden göndermeyi onaylayın.": "لم تُبلغ خدمة البريد بالنتيجة؛ ربما أُرسلت الرسالة. اسأل المورد أو أكّد إعادة الإرسال.",
  "Sipariş belgesi hazırlanamadı; sipariş gönderilmedi. Yeniden deneyin.": "تعذر إعداد مستند الطلب؛ لم يُرسل الطلب. حاول مرة أخرى.",
  "Bu siparişin e-postası şu anda gönderiliyor; sonucu bekleyin.": "يجري الآن إرسال بريد هذا الطلب؛ انتظر النتيجة.",
  "Yalnız onaylı ve kapanmamış sipariş tedarikçiye gönderilebilir.": "لا يمكن أن يُرسل إلى المورد إلا طلب معتمد وغير مغلق.",
  "Tedarikçinin e-posta adresi yok; adres yazın ya da cari kartına ekleyin.": "ليس لدى المورد عنوان بريد إلكتروني؛ اكتب عنوانًا أو أضفه إلى بطاقة الحساب.",
  "{ad} arşivde; fiyat girilemez.": "{ad} مؤرشف؛ لا يمكن إدخال سعر.",
  "{ad} birden çok satırda; ürün başına tek fiyat girin.": "{ad} موجود في أكثر من سطر؛ أدخل سعرًا واحدًا لكل منتج.",
  "{ad} için bu tedarikçide {gun} günü başlayan bir fiyat zaten var; onu düzeltin ya da başka gün seçin.": "لدى هذا المورد سعر لـ {ad} يبدأ في {gun}؛ عدّله أو اختر يومًا آخر.",
  "Tedarikçi fiyatı bulunamadı.": "لم يُعثر على سعر المورد.",
  "Birimi değiştirirken yeni birimin fiyatını da yazın.": "عند تغيير الوحدة اكتب أيضًا سعر الوحدة الجديدة.",
  "Fiyatın son günü ilk gününden önce olamaz.": "لا يمكن أن يسبق آخر يوم للسعر يومه الأول.",
  "Fiyat kuruş olarak en çok dört ondalık basamaklı bir sayı olmalı.": "يجب أن يكون السعر رقمًا بالقرش بأربع منازل عشرية على الأكثر.",
  "Yıllık alış": "المشتريات السنوية",
  "Azami seviye ({miktar} {birim}) bu tüketimle {gun} gün yeter; miktarı ve seviyeyi gözden geçirin.": "بهذا الاستهلاك يكفي الحد الأقصى ({miktar} {birim}) لمدة {gun} يومًا؛ راجع الكمية والمستوى.",
  "{tedarikci} takvime göre {gun} günü getirmeli; son teslimlerde genelde {n} gün geciktiği için {beklenen} beklenir.": "يجب أن يسلّم {tedarikci} في {gun} حسب جدوله؛ تأخرت التسليمات الأخيرة عادةً {n} يوم، لذلك يُتوقع في {beklenen}.",
  "Teslim takvimi girilmemiş; {tedarikci} son siparişleri genelde {n} gün sonra getirdi, {beklenen} beklenir.": "لم يُحدَّد جدول تسليم؛ سلّم {tedarikci} الطلبات الأخيرة عادةً بعد {n} يوم، لذلك يُتوقع في {beklenen}.",
};

export default sozluk;
