// Sunucu sözlüğü: ürün ve reçete maliyeti (de). Anahtar Türkçe metindir; bkz. src/i18n/dictionary.ts.
const sozluk: Record<string, string> = {
  "Reçete maliyetini görmek için raporun bütün şubelerinde stok değerini görme yetkisi gerekir.": "Um die Rezeptkosten zu sehen, brauchen Sie in allen Filialen des Berichts die Berechtigung, den Bestandswert zu sehen.",
  "Ortalama adet maliyeti": "Durchschnittliche Stückkosten",
  "Toplam maliyet": "Gesamtkosten",
  "Bunun ikramı": "Davon Gratisabgabe",
  "Maliyeti bilinen satış (KDV hariç)": "Verkauf mit bekannten Kosten (ohne MwSt.)",
  "Brüt kâr": "Rohgewinn",
  "Kâr marjı": "Gewinnmarge",
  "Maliyeti bilinen kalem": "Positionen mit bekannten Kosten",
  "Maliyet durumu": "Kostenstatus",
  "Reçete yok": "Kein Rezept",
  "Fiyatı olmayan malzeme var": "Eine Zutat hat keinen Preis",
  "KDV oranı yok": "Kein MwSt.-Satz",
  "Reçetesi izlenmiyor": "Rezept wird nicht verfolgt",
  "Ürün eşleşmemiş": "Produkt nicht zugeordnet",
  "Para birimi farklı": "Andere Währung",
  "Birden çok eksik": "Mehrere Angaben fehlen",
  "Tam": "Vollständig",
  "Maliyet sütunları gösterilmedi: raporun bütün şubelerinde stok değerini görme yetkisi gerekir.": "Kostenspalten werden nicht angezeigt: Sie benötigen in allen Filialen des Berichts die Berechtigung, den Lagerwert zu sehen.",
  "Maliyet için stok modülü açık olmalıdır.": "Für die Kosten muss das Lagermodul eingeschaltet sein.",
  "Şubelerin para birimi farklı. Maliyet ve kârı görmek için tek işletme seçin.": "Die Filialen haben unterschiedliche Währungen. Wählen Sie ein einzelnes Unternehmen, um Kosten und Gewinn zu sehen.",
  "Tahmini maliyet: satış günündeki son alış fiyatı ve bugünkü reçete. Maliyeti bilinen kalem {bilinen}/{toplam}.": "Geschätzte Kosten: letzter Einkaufspreis am Verkaufstag und heutiges Rezept. Positionen mit bekannten Kosten {bilinen}/{toplam}.",
  "Reçete maliyeti tahminidir: satış günündeki son alış fiyatı ve bugünkü reçeteyle hesaplanır. Reçetesi olmayan ya da maliyeti eksik ürünler \"maliyeti bilinen kalem\" sayısına girmez.": "Die Rezeptkosten sind geschätzt: Sie beruhen auf dem letzten Einkaufspreis am Verkaufstag und dem heutigen Rezept. Produkte ohne Rezept oder mit fehlenden Kosten zählen nicht zu den „Positionen mit bekannten Kosten“.",
  "Bu ürünün fiyat geçmişi var; stok birimi artık değiştirilemez. Gösterim birimini değiştirebilir ya da yeni ürün açabilirsiniz.": "Für diesen Artikel gibt es einen Preisverlauf; die Bestandseinheit kann nicht mehr geändert werden. Sie können die Anzeigeeinheit ändern oder einen neuen Artikel anlegen.",
  "Bu ürünün fiyat geçmişi var; stok birimi değiştirilemez.": "Für diesen Artikel gibt es einen Preisverlauf; die Bestandseinheit kann nicht geändert werden.",
};

export default sozluk;
