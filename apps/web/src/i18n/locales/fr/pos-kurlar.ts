// Panel dili: fr sözlüğü, "pos-kurlar" parçası. Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/06-dil-ikinci-asama.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  '-20 ile 20 arası': 'Entre -20 et 20',
  '{kod} kendiliğinden güncellensin': 'Mettre à jour {kod} automatiquement',
  '{kod} payı (%)': 'Marge {kod} (%)',
  '{tarih} bülteni, efektif alış kuru.': 'Bulletin du {tarih}, cours acheteur des billets.',
  '0,0001 ile 1000000 arasında, en fazla 6 ondalık basamak girin.': 'Saisissez une valeur entre 0,0001 et 1000000 avec 6 décimales maximum.',
  'Başka döviz': 'Autres devises',
  'Değişiklikleri incele': 'Vérifier les modifications',
  'Döviz kurları': 'Taux de change',
  'Döviz kurları kaydedildi.': 'Taux de change enregistrés.',
  'Döviz listesi doğrulanamadı.': 'Impossible de vérifier la liste des devises.',
  'Dövizle ödeme kapanacak.': 'Les paiements en devises seront désactivés.',
  'ekle': 'ajouter',
  'Güncel kurları getir': 'Actualiser les taux',
  'İşletme para birimi': 'Devise de l’entreprise',
  'kapat': 'désactiver',
  'Kasada dövizle ödeme kapalı.': 'Les paiements en devises sont désactivés en caisse.',
  'Kayıt doğrulanamadı. Güncel kurları kontrol edin.': 'Enregistrement non confirmé. Vérifiez les taux actuels.',
  'Kayıtlı kur': 'Taux enregistré',
  'Kendiliğinden güncellenen kur, yeni bülten çıkınca kasaya geçer. Pay eksi yazılırsa kasada kur o kadar düşük olur.': 'Un taux mis à jour automatiquement arrive en caisse dès la parution d’un nouveau bulletin. Une marge négative abaisse d’autant le taux en caisse.',
  'Kendiliğinden güncellenir, pay {oran}': 'Mise à jour automatique, marge {oran}',
  'Kendiliğinden güncellensin': 'Mettre à jour automatiquement',
  'Kur %20’den fazla değişiyor. Ondalık ayracını kontrol edin.': 'Le taux varie de plus de 20 %. Vérifiez le séparateur décimal.',
  'Kur okunuyor…': 'Lecture des taux…',
  'Kurlar başka bir ekranda değişti. Güncel listeyi açıp değişiklikleri yeniden kontrol edin.': 'Les taux ont changé sur un autre écran. Actualisez la liste et vérifiez vos modifications.',
  'Kurları değiştirmek için işletme genelinde yetki gerekir.': 'La modification des taux nécessite une autorisation pour toute l’entreprise.',
  'Kurları kaydet': 'Enregistrer les taux',
  'Merkez Bankası bu dövizin kurunu yayınlamıyor; kuru elle yazın.': 'La Banque centrale ne publie pas de taux pour cette devise ; saisissez-le à la main.',
  'Merkez Bankası kuru {kur} olduğu hâlde kendiliğinden yazılmadı: fark %20’den büyük. Kuru getirip kontrol edin ve kaydedin.': 'Le cours de la Banque centrale est de {kur} mais n’a pas été appliqué automatiquement : l’écart dépasse 20 %. Récupérez le cours, vérifiez-le et enregistrez.',
  'Merkez Bankası kurunu getir': 'Récupérer les taux de la Banque centrale',
  'Payınız (%)': 'Votre marge (%)',
  'Sunucu güncellenene kadar kurlar yalnızca görüntülenebilir.': 'Les taux sont en lecture seule jusqu’à la mise à jour du serveur.',
};

export default dict;
