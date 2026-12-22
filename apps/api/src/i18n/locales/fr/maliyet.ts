// Sunucu sözlüğü: ürün ve reçete maliyeti (fr). Anahtar Türkçe metindir; bkz. src/i18n/dictionary.ts.
const sozluk: Record<string, string> = {
  "Reçete maliyetini görmek için raporun bütün şubelerinde stok değerini görme yetkisi gerekir.": "Pour voir le coût des recettes, vous devez avoir l'autorisation de voir la valeur du stock dans toutes les succursales du rapport.",
  "Ortalama adet maliyeti": "Coût unitaire moyen",
  "Toplam maliyet": "Coût total",
  "Bunun ikramı": "Dont offerts",
  "Maliyeti bilinen satış (KDV hariç)": "Ventes au coût connu (hors TVA)",
  "Brüt kâr": "Bénéfice brut",
  "Kâr marjı": "Marge bénéficiaire",
  "Maliyeti bilinen kalem": "Lignes au coût connu",
  "Maliyet durumu": "État du coût",
  "Reçete yok": "Pas de recette",
  "Fiyatı olmayan malzeme var": "Un ingrédient n'a pas de prix",
  "KDV oranı yok": "Pas de taux de TVA",
  "Reçetesi izlenmiyor": "Recette non suivie",
  "Ürün eşleşmemiş": "Produit non associé",
  "Para birimi farklı": "Devise différente",
  "Birden çok eksik": "Plusieurs éléments manquants",
  "Tam": "Complet",
  "Maliyet sütunları gösterilmedi: raporun bütün şubelerinde stok değerini görme yetkisi gerekir.": "Les colonnes de coût ne sont pas affichées : vous devez avoir le droit de voir la valeur du stock dans tous les établissements du rapport.",
  "Maliyet için stok modülü açık olmalıdır.": "Le module de stock doit être activé pour afficher le coût.",
  "Şubelerin para birimi farklı. Maliyet ve kârı görmek için tek işletme seçin.": "Les établissements utilisent des devises différentes. Sélectionnez une seule entreprise pour voir le coût et le bénéfice.",
  "Tahmini maliyet: satış günündeki son alış fiyatı ve bugünkü reçete. Maliyeti bilinen kalem {bilinen}/{toplam}.": "Coût estimé : dernier prix d'achat au jour de la vente et recette actuelle. Lignes au coût connu {bilinen}/{toplam}.",
  "Reçete maliyeti tahminidir: satış günündeki son alış fiyatı ve bugünkü reçeteyle hesaplanır. Reçetesi olmayan ya da maliyeti eksik ürünler \"maliyeti bilinen kalem\" sayısına girmez.": "Le coût de recette est une estimation : il utilise le dernier prix d'achat au jour de la vente et la recette actuelle. Les produits sans recette ou au coût incomplet ne comptent pas dans les « lignes au coût connu ».",
};

export default sozluk;
