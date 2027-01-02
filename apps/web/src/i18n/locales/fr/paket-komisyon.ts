// Panel dili: fr sözlüğü, "paket-komisyon" parçası. Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/06-dil-ikinci-asama.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  '{n} siparişte oran eksik': 'Commandes sans taux : {n}',
  '0 ile 100 arasında, virgülden sonra en fazla iki basamaklı bir oran girin.': 'Saisissez un taux de 0 à 100 avec deux décimales au maximum.',
  'Aynı sipariş numarasına ait kayıtları da karşılaştırın.': 'Comparez également les entrées portant le même numéro de commande.',
  'Başlangıç tarihi': 'Date de début',
  'Boş bırakırsanız şubenin bugünkü tarihi kullanılır. Oran, bir sonraki değişikliğe kadar bu tarihten başlayarak satışlara uygulanır; önceki satışlar için daha eski bir tarih girin.': 'Laissez vide pour utiliser la date du jour de l’établissement. Le taux s’applique aux ventes à partir de cette date jusqu’au prochain changement ; pour les ventes antérieures, saisissez une date plus ancienne.',
  'Boş bırakırsanız şubenin bugünkü tarihi kullanılır. Yeni oran bir sonraki değişikliğe kadar eksik sipariş oranlarını tamamlar. Kayıtlı sipariş oranları korunur.': 'Laissez vide pour utiliser la date du jour de l’établissement. Le nouveau taux complète les taux manquants jusqu’au prochain changement. Les taux existants sont conservés.',
  'Bugünkü komisyon': 'Commission du jour',
  'Kendi satış kanallarınız': 'Vos propres canaux de vente',
  'Kendi satış kanallarınızın komisyonu bu tabloda düşülmez; satış raporlarındaki Kanal payları raporunda görünür.': 'La commission de vos propres canaux n’est pas déduite dans ce tableau ; consultez le rapport Parts par canal des rapports de vente.',
  'Komisyon alınmıyorsa 0 girin. Oran bilinmiyorsa net ciro ve kâr hesaplanmaz.': 'Saisissez 0 si aucune commission ne s’applique. Si le taux est inconnu, le chiffre d’affaires net et le bénéfice ne sont pas calculés.',
  'Komisyon geçmişi ve planlanan oranlar': 'Historique des commissions et taux prévus',
  'Komisyon kaydedildi. {n} siparişin eksik oranı tamamlandı.': 'Commission enregistrée. Taux manquants complétés pour {n} commandes.',
  'Komisyon oranı eksik. Dönem ayarlarını kontrol edin.': 'Taux de commission manquant. Vérifiez les paramètres de la période.',
  'Komisyonu kaydet': 'Enregistrer la commission',
  'Oran girilmedi': 'Taux non renseigné',
  'Oranı bilinmiyor olarak işaretle': 'Indiquer que le taux est inconnu',
  'Örn. 12,75': 'Ex. 12,75',
  'Satış ayarlarına eklediğiniz sipariş türleridir. Komisyon ödediğiniz kanalın oranını girin: Kanal payları raporunda kendi adıyla ayrılır ve komisyonu düşülür. Kanalı kullanan her şubede ayrı oran girin; biri eksikse o şubenin komisyon sonrası tutarı hesaplanmaz. Hiçbir şubede oranı olmayan tür raporda yerinde kalır.': 'Ce sont les types de commande ajoutés dans les paramètres de vente. Saisissez le taux d’un canal sur lequel vous payez une commission : il aura sa propre ligne dans le rapport des parts par canal, commission déduite. Saisissez un taux dans chaque établissement qui utilise le canal ; s’il manque, le montant après commission de cet établissement n’est pas calculé. Les types sans taux dans aucun établissement restent à leur place.',
  'Yeni komisyon (%)': 'Nouvelle commission (%)',
};

export default dict;
