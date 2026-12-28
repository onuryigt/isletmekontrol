// Sunucu sözlüğü: fatura-tevkifat (de). Anahtar Türkçe metindir; bkz. src/i18n/dictionary.ts.
const sozluk: Record<string, string> = {
  "Tevkifat kodunu ve oranını birlikte yazın.": "Geben Sie den Einbehaltungscode und den Satz gemeinsam ein.",
  "KDV oranı %0 olan kalemde tevkifat olmaz.": "Eine Position mit 0 % MwSt. kann keine Einbehaltung haben.",
  "8 ile başlayan kod tam tevkifattır; oranı 10/10 olmalı.": "Ein Code, der mit 8 beginnt, ist eine volle Einbehaltung; der Satz muss 10/10 sein.",
  "6 ile başlayan kod kısmi tevkifattır; oranı 10/10 olamaz.": "Ein Code, der mit 6 beginnt, ist eine teilweise Einbehaltung; der Satz darf nicht 10/10 sein.",
  "KDV istisna kodu yalnız KDV oranı %0 olan kalemde yazılır.": "Ein MwSt.-Befreiungscode ist nur bei Positionen mit 0 % MwSt. möglich.",
  "Tevkifat ve KDV istisnası irsaliyede yazılmaz; faturada yazın.": "Einbehaltung und MwSt.-Befreiung gehören nicht auf den Lieferschein, sondern auf die Rechnung.",
  "Tevkifat kodu 6 ya da 8 ile başlayan üç rakamdır.": "Der Einbehaltungscode besteht aus drei Ziffern und beginnt mit 6 oder 8.",
  "KDV istisna kodu 2 ya da 3 ile başlayan üç rakamdır.": "Der MwSt.-Befreiungscode besteht aus drei Ziffern und beginnt mit 2 oder 3.",
  "Tevkifat (TL)": "Einbehaltung (TL)",
  "Tevkif edilen KDV": "Einbehaltene MwSt.",
  "Ödenecek tutar": "Zu zahlender Betrag",
  "Tevkifat": "Einbehaltung",
  "Tevkifat kodu": "Einbehaltungscode",
  "Tevkifat oranı (onda)": "Einbehaltungssatz (Zehntel)",
  "KDV istisna kodu": "MwSt.-Befreiungscode",
};

export default sozluk;
