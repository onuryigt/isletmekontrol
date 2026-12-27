// Sunucu sözlüğü: dis-personel (ar). Anahtar Türkçe metindir; bkz. src/i18n/dictionary.ts.
const sozluk: Record<string, string> = {
  "Personel yazan anahtarı yalnız kişileri ve satış ekranını yönetebilen biri açabilir.": "لا يمكن إنشاء مفتاح يكتب بيانات الموظفين إلا لمن يدير الأشخاص ونقطة البيع.",
  "Personel yazma izni yalnız \"okuma ve yazma\" anahtarına verilir.": "لا تُمنح صلاحية كتابة الموظفين إلا لمفتاح \"القراءة والكتابة\".",
  "Aynı externalId bir istekte bir kez gönderilir.": "يُرسل كل externalId مرة واحدة فقط في الطلب.",
  "Anahtarı açan kişinin personel yönetme yetkisi kalmamış. Yetkisi olan biri anahtarı yenilemeli.": "لم يعد لدى منشئ هذا المفتاح صلاحية إدارة الموظفين. يجب أن يجدد المفتاح شخص لديه الصلاحية.",
  "Yeni kişide fullName, roleId ve branchIds gerekir.": "يحتاج الشخص الجديد إلى fullName وroleId وbranchIds.",
  "Kişinin şubelerinden biri bu anahtarın kapsamı dışında.": "أحد فروع هذا الشخص خارج نطاق هذا المفتاح.",
  "Panele giren kişi dışarıdan değiştirilmez; panelden düzenleyin.": "لا يمكن تغيير من يدخل إلى اللوحة من الخارج؛ عدّله من اللوحة.",
  "Bu kod ya da bu kişi daha önce başka bir kayıtla eşleştirilmiş.": "هذا الرمز أو هذا الشخص مرتبط بسجل آخر بالفعل.",
  "Kasa personeli dış programın koduna bağlandı": "رُبط موظف الصندوق برمز البرنامج الخارجي",
  "Kasa açılışı": "فتح الصندوق",
  "Kasaya giriş": "إدخال نقد",
  "Kasadan çıkış": "إخراج نقد",
  "Kasadan teslim": "تسليم نقد",
  "Gider": "مصروف",
  "Gider düzeltmesi": "تصحيح مصروف",
  "Gider silindi": "حُذف المصروف",
  "Kasa devri": "تسليم الصندوق",
  "Kurye nakdi bu kasaya alındı": "تم نقل نقد المندوب إلى هذا الصندوق",
  "Ara sayım": "عدّ مرحلي",
  "Ara rapor": "تقرير مرحلي",
  "Gün sonu": "نهاية اليوم",
  "Gün yeniden açıldı": "أُعيد فتح اليوم",
  "Eşleşmeyen satış açıklandı": "وُضّح بيع غير مطابق",
};

export default sozluk;
