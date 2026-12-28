// Sunucu sözlüğü: fatura-tevkifat (ru). Anahtar Türkçe metindir; bkz. src/i18n/dictionary.ts.
const sozluk: Record<string, string> = {
  "Tevkifat kodunu ve oranını birlikte yazın.": "Укажите код удержания вместе со ставкой.",
  "KDV oranı %0 olan kalemde tevkifat olmaz.": "Для позиции с НДС 0 % удержание невозможно.",
  "8 ile başlayan kod tam tevkifattır; oranı 10/10 olmalı.": "Код, начинающийся с 8, означает полное удержание; ставка должна быть 10/10.",
  "6 ile başlayan kod kısmi tevkifattır; oranı 10/10 olamaz.": "Код, начинающийся с 6, означает частичное удержание; ставка не может быть 10/10.",
  "KDV istisna kodu yalnız KDV oranı %0 olan kalemde yazılır.": "Код освобождения от НДС указывается только для позиции с НДС 0 %.",
  "Tevkifat ve KDV istisnası irsaliyede yazılmaz; faturada yazın.": "Удержание и освобождение от НДС указываются не в накладной, а в счёте.",
  "Tevkifat kodu 6 ya da 8 ile başlayan üç rakamdır.": "Код удержания состоит из трёх цифр и начинается с 6 или 8.",
  "KDV istisna kodu 2 ya da 3 ile başlayan üç rakamdır.": "Код освобождения от НДС состоит из трёх цифр и начинается с 2 или 3.",
  "Tevkifat (TL)": "Удержание (TL)",
  "Tevkif edilen KDV": "Удержанный НДС",
  "Ödenecek tutar": "Сумма к оплате",
  "Tevkifat": "Удержание",
  "Tevkifat kodu": "Код удержания",
  "Tevkifat oranı (onda)": "Ставка удержания (десятых)",
  "KDV istisna kodu": "Код освобождения от НДС",
};

export default sozluk;
