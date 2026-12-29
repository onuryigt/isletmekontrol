// Panel dili: fr sözlüğü, "paketler" parçası. Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/06-dil-ikinci-asama.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  'Ek modüller': 'Modules complémentaires',
  'Hesabınız {tarih} tarihine kadar ücretsiz açık.': 'Votre compte est ouvert gratuitement jusqu’au {tarih}.',
  'Müşteriler QR menüyü açamaz, kiosktan ve telefondan sipariş verilemez. Menü görünümü, masa kodları ve raporlar silinmez.': 'Les clients ne peuvent pas ouvrir le menu QR, ni commander depuis la borne ou un téléphone. L’apparence du menu, les codes de table et les rapports ne sont pas supprimés.',
  'QR menü ve kiosk': 'Menu QR et borne',
  'Rezervasyon': 'Réservations',
  'Satış ekranı, kasa, satış raporları, personel ve vardiya standart abonelikte. Ek modülleri işletmenize göre seçin.': 'L’écran de vente, la caisse, les rapports de vente, le personnel et les plannings sont inclus dans l’abonnement standard. Choisissez les modules complémentaires adaptés à votre établissement.',
  'Satış ekranı, masalar, ödeme ve kasa kapanır; bağlı terminaller satış yapamaz. Adisyonlar ve satış kayıtları silinmez; modülü yeniden açınca kaldığı yerden görünür.': 'L’écran de vente, les tables, le paiement et la caisse sont fermés ; les terminaux connectés ne peuvent plus vendre. Les additions et les ventes ne sont pas supprimées ; réactivez le module pour reprendre où vous en étiez.',
  'Standart abonelik': 'Abonnement standard',
  'Standart abonelik, {branches} şube': 'Abonnement standard, {branches} établissements',
  'Standart abonelikte': 'Dans l’abonnement standard',
  'Standart abonelikte, ek ücret yok.': 'Dans l’abonnement standard, sans supplément.',
  'Şimdi abone olursanız ücretli dönem ücretsiz süre bitince başlar.': 'Si vous vous abonnez maintenant, la période payante commence à la fin de la période gratuite.',
  'Ücretsiz süre': 'Période gratuite',
  'Yalnızca standart abonelik': 'Abonnement standard uniquement',
  'Yemek platformları': 'Plateformes de livraison',
  'Yemek platformlarından yeni sipariş alınmaz. Kendi paket servisiniz çalışmayı sürdürür; bağlantı ayarları ve eski siparişler silinmez.': 'Aucune nouvelle commande n’est reçue des plateformes de livraison. Votre propre service de livraison continue ; les réglages de connexion et les anciennes commandes ne sont pas supprimés.',
  'Yeni rezervasyon açılamaz ve rezervasyon listesi görünmez. Kayıtlı rezervasyonlar silinmez.': 'Il n’est plus possible de créer une réservation et la liste des réservations est masquée. Les réservations enregistrées ne sont pas supprimées.',
  'yok, yalnızca standart abonelik': 'aucun, abonnement standard uniquement',
};

export default dict;
