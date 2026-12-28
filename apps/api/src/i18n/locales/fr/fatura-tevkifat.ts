// Sunucu sözlüğü: fatura-tevkifat (fr). Anahtar Türkçe metindir; bkz. src/i18n/dictionary.ts.
const sozluk: Record<string, string> = {
  "Tevkifat kodunu ve oranını birlikte yazın.": "Saisissez le code et le taux de retenue ensemble.",
  "KDV oranı %0 olan kalemde tevkifat olmaz.": "Une ligne à 0 % de TVA ne peut pas avoir de retenue.",
  "8 ile başlayan kod tam tevkifattır; oranı 10/10 olmalı.": "Un code commençant par 8 est une retenue totale ; son taux doit être 10/10.",
  "6 ile başlayan kod kısmi tevkifattır; oranı 10/10 olamaz.": "Un code commençant par 6 est une retenue partielle ; son taux ne peut pas être 10/10.",
  "KDV istisna kodu yalnız KDV oranı %0 olan kalemde yazılır.": "Un code d'exonération de TVA n'est possible que sur une ligne à 0 % de TVA.",
  "Tevkifat ve KDV istisnası irsaliyede yazılmaz; faturada yazın.": "La retenue et l'exonération de TVA ne se saisissent pas sur le bon de livraison mais sur la facture.",
  "Tevkifat kodu 6 ya da 8 ile başlayan üç rakamdır.": "Le code de retenue comporte trois chiffres et commence par 6 ou 8.",
  "KDV istisna kodu 2 ya da 3 ile başlayan üç rakamdır.": "Le code d'exonération de TVA comporte trois chiffres et commence par 2 ou 3.",
  "Tevkifat (TL)": "Retenue (TL)",
  "Tevkif edilen KDV": "TVA retenue",
  "Ödenecek tutar": "Montant à payer",
  "Tevkifat": "Retenue",
  "Tevkifat kodu": "Code de retenue",
  "Tevkifat oranı (onda)": "Taux de retenue (dixièmes)",
  "KDV istisna kodu": "Code d'exonération de TVA",
};

export default sozluk;
