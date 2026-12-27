// Sunucu sözlüğü: fatura-tevkifat (es). Anahtar Türkçe metindir; bkz. src/i18n/dictionary.ts.
const sozluk: Record<string, string> = {
  "Tevkifat kodunu ve oranını birlikte yazın.": "Escriba juntos el código y el porcentaje de retención.",
  "KDV oranı %0 olan kalemde tevkifat olmaz.": "Una línea con IVA del 0 % no puede llevar retención.",
  "8 ile başlayan kod tam tevkifattır; oranı 10/10 olmalı.": "Un código que empieza por 8 es retención total; su porcentaje debe ser 10/10.",
  "6 ile başlayan kod kısmi tevkifattır; oranı 10/10 olamaz.": "Un código que empieza por 6 es retención parcial; su porcentaje no puede ser 10/10.",
  "KDV istisna kodu yalnız KDV oranı %0 olan kalemde yazılır.": "El código de exención de IVA solo se usa en líneas con IVA del 0 %.",
  "Tevkifat ve KDV istisnası irsaliyede yazılmaz; faturada yazın.": "La retención y la exención de IVA no se escriben en el albarán; escríbalas en la factura.",
  "Tevkifat kodu 6 ya da 8 ile başlayan üç rakamdır.": "El código de retención tiene tres cifras y empieza por 6 u 8.",
  "KDV istisna kodu 2 ya da 3 ile başlayan üç rakamdır.": "El código de exención de IVA tiene tres cifras y empieza por 2 o 3.",
  "Tevkifat (TL)": "Retención (TL)",
  "Tevkif edilen KDV": "IVA retenido",
  "Ödenecek tutar": "Importe a pagar",
  "Tevkifat": "Retención",
  "Tevkifat kodu": "Código de retención",
  "Tevkifat oranı (onda)": "Porcentaje de retención (décimas)",
  "KDV istisna kodu": "Código de exención de IVA",
};

export default sozluk;
