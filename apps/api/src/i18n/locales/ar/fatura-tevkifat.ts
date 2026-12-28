// Sunucu sözlüğü: fatura-tevkifat (ar). Anahtar Türkçe metindir; bkz. src/i18n/dictionary.ts.
const sozluk: Record<string, string> = {
  "Tevkifat kodunu ve oranını birlikte yazın.": "أدخل رمز الاستقطاع ونسبته معًا.",
  "KDV oranı %0 olan kalemde tevkifat olmaz.": "لا يمكن تطبيق الاستقطاع على بند بضريبة 0%.",
  "8 ile başlayan kod tam tevkifattır; oranı 10/10 olmalı.": "الرمز الذي يبدأ بـ 8 استقطاع كامل؛ يجب أن تكون نسبته 10/10.",
  "6 ile başlayan kod kısmi tevkifattır; oranı 10/10 olamaz.": "الرمز الذي يبدأ بـ 6 استقطاع جزئي؛ لا يمكن أن تكون نسبته 10/10.",
  "KDV istisna kodu yalnız KDV oranı %0 olan kalemde yazılır.": "يُكتب رمز الإعفاء الضريبي فقط في بند بضريبة 0%.",
  "Tevkifat ve KDV istisnası irsaliyede yazılmaz; faturada yazın.": "لا يُكتب الاستقطاع والإعفاء الضريبي في إشعار التسليم؛ اكتبهما في الفاتورة.",
  "Tevkifat kodu 6 ya da 8 ile başlayan üç rakamdır.": "رمز الاستقطاع ثلاثة أرقام تبدأ بـ 6 أو 8.",
  "KDV istisna kodu 2 ya da 3 ile başlayan üç rakamdır.": "رمز الإعفاء الضريبي ثلاثة أرقام تبدأ بـ 2 أو 3.",
  "Tevkifat (TL)": "الاستقطاع (TL)",
  "Tevkif edilen KDV": "الضريبة المستقطعة",
  "Ödenecek tutar": "المبلغ المستحق",
  "Tevkifat": "الاستقطاع",
  "Tevkifat kodu": "رمز الاستقطاع",
  "Tevkifat oranı (onda)": "نسبة الاستقطاع (من عشرة)",
  "KDV istisna kodu": "رمز الإعفاء الضريبي",
};

export default sozluk;
