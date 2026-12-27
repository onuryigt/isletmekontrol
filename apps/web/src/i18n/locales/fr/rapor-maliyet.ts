// Panel dili: fr sözlüğü, "rapor-maliyet" parçası. Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/06-dil-ikinci-asama.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  '{n} siparişte oran eksik': 'Commandes sans taux : {n}',
  '0 ile 100 arasında, virgülden sonra en fazla iki basamaklı bir oran girin.': 'Saisissez un taux de 0 à 100 avec deux décimales au maximum.',
  'Aynı sipariş numarasına ait kayıtları da karşılaştırın.': 'Comparez également les entrées portant le même numéro de commande.',
  'Başlangıç tarihi': 'Date de début',
  'Boş bırakırsanız şubenin bugünkü tarihi kullanılır. Yeni oran bir sonraki değişikliğe kadar eksik sipariş oranlarını tamamlar. Kayıtlı sipariş oranları korunur.': 'Laissez vide pour utiliser la date du jour de l’établissement. Le nouveau taux complète les taux manquants jusqu’au prochain changement. Les taux existants sont conservés.',
  'Bugünkü komisyon': 'Commission du jour',
  'Eksik ürünleri incele ({gosterilen}/{toplam})': 'Voir les produits avec données manquantes ({gosterilen}/{toplam})',
  'Hesap dışı ciro {tutar}': 'Chiffre d’affaires exclu {tutar}',
  'Kâr hesabına yalnızca maliyeti bilinen satışlar girer.': 'Le bénéfice ne tient compte que des ventes dont le coût est connu.',
  'KDV oranı yok': 'Taux de TVA manquant',
  'Komisyon alınmıyorsa 0 girin. Oran bilinmiyorsa net ciro ve kâr hesaplanmaz.': 'Saisissez 0 si aucune commission ne s’applique. Si le taux est inconnu, le chiffre d’affaires net et le bénéfice ne sont pas calculés.',
  'Komisyon geçmişi ve planlanan oranlar': 'Historique des commissions et taux prévus',
  'Komisyon kaydedildi. {n} siparişin eksik oranı tamamlandı.': 'Commission enregistrée. Taux manquants complétés pour {n} commandes.',
  'Komisyon oranı eksik. Dönem ayarlarını kontrol edin.': 'Taux de commission manquant. Vérifiez les paramètres de la période.',
  'Komisyonu kaydet': 'Enregistrer la commission',
  'Maliyet bilgisi bu raporda sunulmuyor.': 'Ce rapport ne contient pas les coûts.',
  'Maliyet hesaplanamadı': 'Calcul du coût impossible',
  'Maliyet için stok modülü açık olmalıdır.': 'Le module de stock doit être activé pour afficher le coût.',
  'Maliyet sütunları gösterilmedi: raporun bütün şubelerinde stok değerini görme yetkisi gerekir.': 'Les colonnes de coût ne sont pas affichées : vous devez avoir le droit de voir la valeur du stock dans tous les établissements du rapport.',
  'Maliyet ve kâr': 'Coût et bénéfice',
  'Oran girilmedi': 'Taux non renseigné',
  'Oranı bilinmiyor olarak işaretle': 'Indiquer que le taux est inconnu',
  'Örn. 12,75': 'Ex. 12,75',
  'Para birimi farklı': 'Devise différente',
  'Rapordaki işletme reçete listesinde bulunamadı.': 'L’établissement du rapport est absent de la liste des recettes.',
  'Reçetesi izlenmiyor': 'Suivi de la recette désactivé',
  'Şubelerin para birimi farklı. Maliyet ve kârı görmek için tek işletme seçin.': 'Les établissements utilisent des devises différentes. Sélectionnez une seule entreprise pour voir le coût et le bénéfice.',
  'Tahmini maliyet: her işletmenin kendi maliyet yöntemi ve bugünkü reçete. Ortalaması olmayan malzeme: {yedek}. Maliyeti bilinen kalem {bilinen}/{toplam}.': 'Coût estimé : méthode de coût propre à chaque établissement et recette actuelle. Ingrédients sans moyenne : {yedek}. Lignes au coût connu {bilinen}/{toplam}.',
  'Tahmini maliyet: satış günündeki ağırlıklı ortalama (şubenin kendi alışları) ve bugünkü reçete. Ortalaması olmayan malzeme: {yedek}. Maliyeti bilinen kalem {bilinen}/{toplam}.': 'Coût estimé : moyenne pondérée au jour de la vente (achats propres à la succursale) et recette actuelle. Ingrédients sans moyenne : {yedek}. Lignes au coût connu {bilinen}/{toplam}.',
  'Tahmini maliyet: satış günündeki ağırlıklı ortalama ve bugünkü reçete. Ortalaması olmayan malzeme: {yedek}. Maliyeti bilinen kalem {bilinen}/{toplam}.': 'Coût estimé : moyenne pondérée au jour de la vente et recette actuelle. Ingrédients sans moyenne : {yedek}. Lignes au coût connu {bilinen}/{toplam}.',
  'Tahmini maliyet: satış günündeki son alış fiyatı (şubenin kendi alışları) ve bugünkü reçete. Maliyeti bilinen kalem {bilinen}/{toplam}.': 'Coût estimé : dernier prix d\'achat au jour de la vente (achats propres à la succursale) et recette actuelle. Lignes au coût connu {bilinen}/{toplam}.',
  'Tahmini maliyet: satış günündeki son alış fiyatı ve bugünkü reçete. Maliyeti bilinen kalem {bilinen}/{toplam}.': 'Coût estimé : dernier prix d\'achat au jour de la vente et recette actuelle. Lignes au coût connu {bilinen}/{toplam}.',
  'Ürün eşleşmemiş': 'Produit non associé',
  'Yeni komisyon (%)': 'Nouvelle commission (%)',
};

export default dict;
