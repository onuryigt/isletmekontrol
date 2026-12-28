// Sunucu sözlüğü: fatura-tevkifat (en). Anahtar Türkçe metindir; bkz. src/i18n/dictionary.ts.
const sozluk: Record<string, string> = {
  "Tevkifat kodunu ve oranını birlikte yazın.": "Enter the withholding code and its rate together.",
  "KDV oranı %0 olan kalemde tevkifat olmaz.": "A line with 0% VAT cannot have withholding.",
  "8 ile başlayan kod tam tevkifattır; oranı 10/10 olmalı.": "A code starting with 8 is full withholding; its rate must be 10/10.",
  "6 ile başlayan kod kısmi tevkifattır; oranı 10/10 olamaz.": "A code starting with 6 is partial withholding; its rate cannot be 10/10.",
  "KDV istisna kodu yalnız KDV oranı %0 olan kalemde yazılır.": "A VAT exemption code can only be used on a line with 0% VAT.",
  "Tevkifat ve KDV istisnası irsaliyede yazılmaz; faturada yazın.": "Withholding and VAT exemption are not entered on a delivery note; enter them on the invoice.",
  "Tevkifat kodu 6 ya da 8 ile başlayan üç rakamdır.": "The withholding code is three digits starting with 6 or 8.",
  "KDV istisna kodu 2 ya da 3 ile başlayan üç rakamdır.": "The VAT exemption code is three digits starting with 2 or 3.",
  "Tevkifat (TL)": "Withholding (TL)",
  "Tevkif edilen KDV": "VAT withheld",
  "Ödenecek tutar": "Amount payable",
  "Tevkifat": "Withholding",
  "Tevkifat kodu": "Withholding code",
  "Tevkifat oranı (onda)": "Withholding rate (tenths)",
  "KDV istisna kodu": "VAT exemption code",
};

export default sozluk;
