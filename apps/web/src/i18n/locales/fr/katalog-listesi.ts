// Panel dili: fr sözlüğü, "katalog-listesi" parçası. Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/06-dil-ikinci-asama.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  '{ad} kaydedildi.': '{ad} enregistré.',
  '{adet} ürüne uygulandı: {degisim}. Kaydetmeden geçerli olmaz.': 'Appliqué à {adet} articles : {degisim}. Sans effet avant l\'enregistrement.',
  '{adet} ürünün fiyatı sıfıra ya da altına ineceği için değişmedi: {urunler}': '{adet} prix inchangés, car ils tomberaient à zéro ou en dessous : {urunler}',
  '{dk} dk': '{dk} min',
  '5 ya da -2,50': '5 ou -2,50',
  'Aramadayken ya da süzerken sıralama kapalı.': 'Le classement est désactivé pendant une recherche ou un filtrage.',
  'Barkod {kod}': 'Code-barres {kod}',
  'Değişiklik türü': 'Type de changement',
  'Gecelik satılan': 'Vendu à la nuit',
  'Hazırlama': 'Préparation',
  'KDV bileşenlerden': 'TVA selon les composants',
  'Kilogramla satılan': 'Vendu au kilo',
  'Kod {kod}': 'Code {kod}',
  'Listelenen {adet} ürünü seç': 'Sélectionner les {adet} produits affichés',
  'Reçeteli ve reçetesiz': 'Avec et sans recette',
  'Reçetesi var': 'Avec recette',
  'Satışa açık': 'En vente',
  'Seçili ürünlerin fiyatını değiştir': 'Modifier le prix des produits sélectionnés',
  'Son 30 günün satışı': 'Ventes des 30 derniers jours',
  'Süzgeçler ({adet})': 'Filtres ({adet})',
  'Tek ürün': 'Produit simple',
  'Ürün türü': 'Type de produit',
  'Yüzde (%)': 'Pourcentage (%)',
};

export default dict;
