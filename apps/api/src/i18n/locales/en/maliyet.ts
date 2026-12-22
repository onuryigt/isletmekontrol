// Sunucu sözlüğü: ürün ve reçete maliyeti (en). Anahtar Türkçe metindir; bkz. src/i18n/dictionary.ts.
const sozluk: Record<string, string> = {
  "Reçete maliyetini görmek için raporun bütün şubelerinde stok değerini görme yetkisi gerekir.": "To see recipe cost, you need permission to view stock value in every branch of the report.",
  "Ortalama adet maliyeti": "Average unit cost",
  "Toplam maliyet": "Total cost",
  "Bunun ikramı": "Of which complimentary",
  "Maliyeti bilinen satış (KDV hariç)": "Sales with known cost (excl. VAT)",
  "Brüt kâr": "Gross profit",
  "Kâr marjı": "Profit margin",
  "Maliyeti bilinen kalem": "Items with known cost",
  "Maliyet durumu": "Cost status",
  "Reçete yok": "No recipe",
  "Fiyatı olmayan malzeme var": "An ingredient has no price",
  "KDV oranı yok": "No VAT rate",
  "Reçetesi izlenmiyor": "Recipe not tracked",
  "Ürün eşleşmemiş": "Product not matched",
  "Para birimi farklı": "Different currency",
  "Birden çok eksik": "Several gaps",
  "Tam": "Complete",
  "Maliyet sütunları gösterilmedi: raporun bütün şubelerinde stok değerini görme yetkisi gerekir.": "Cost columns are not shown: you need permission to view stock value in every branch of the report.",
  "Maliyet için stok modülü açık olmalıdır.": "The stock module must be on to see cost.",
  "Şubelerin para birimi farklı. Maliyet ve kârı görmek için tek işletme seçin.": "The branches use different currencies. Select a single business to see cost and profit.",
  "Tahmini maliyet: satış günündeki son alış fiyatı ve bugünkü reçete. Maliyeti bilinen kalem {bilinen}/{toplam}.": "Estimated cost: last purchase price on the day of sale and today's recipe. Items with known cost {bilinen}/{toplam}.",
  "Reçete maliyeti tahminidir: satış günündeki son alış fiyatı ve bugünkü reçeteyle hesaplanır. Reçetesi olmayan ya da maliyeti eksik ürünler \"maliyeti bilinen kalem\" sayısına girmez.": "Recipe cost is an estimate: it uses the last purchase price on the day of sale and today's recipe. Products without a recipe or with missing cost are not counted in \"items with known cost\".",
  "Bu ürünün fiyat geçmişi var; stok birimi artık değiştirilemez. Gösterim birimini değiştirebilir ya da yeni ürün açabilirsiniz.": "This product has a price history; its stock unit can no longer be changed. You can change the display unit or create a new product.",
  "Bu ürünün fiyat geçmişi var; stok birimi değiştirilemez.": "This product has a price history; its stock unit cannot be changed.",
};

export default sozluk;
