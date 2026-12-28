// Panel dili: fr sözlüğü, "dis-asistan" parçası. Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/06-dil-ikinci-asama.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  '{ad} adını değiştir': 'Renommer {ad}',
  '{ad} yazma izinleri': 'Autorisations d\'écriture de {ad}',
  '{n} çağrı, {hata} hata': '{n} appels, {hata} erreurs',
  '{n} işlem açık': '{n} opérations autorisées',
  'Açılan stok kartı arşive taşınır.': 'L\'article de stock créé est déplacé vers les archives.',
  'Asistan hiçbir şeyi silemez ya da kesinleştiremez.': 'L\'assistant ne peut rien supprimer ni valider définitivement.',
  'Bağlandı: {tarih}': 'Connecté : {tarih}',
  'Bağlantının adını değiştir': 'Renommer la connexion',
  'Bağlı asistanların istekleri. Tarih seçmezseniz son 30 gün.': 'Requêtes des assistants connectés. Les 30 derniers jours si vous ne choisissez pas de dates.',
  'Bu istek bu cihazdaki bir uygulamadan geliyor. Uygulamayı siz açmadıysanız reddedin.': 'Cette demande vient d\'une application sur cet appareil. Refusez-la si vous n\'avez pas ouvert l\'application.',
  'Çağrı kaydı': 'Journal des appels',
  'En az bir grup seçin. Asistan yalnız sizin görebildiğiniz veriyi okur.': 'Choisissez au moins un groupe. L\'assistant ne lit que les données que vous pouvez voir.',
  'Eşleme kuralı arşive taşınır. Önceden kesilmiş faturalar değişmez.': 'La règle de correspondance est déplacée vers les archives. Les factures déjà émises ne changent pas.',
  'Günlük çağrılar': 'Appels par jour',
  'Öneri ayrıntısı': 'Détails de la suggestion',
  'Panelde onayınızı bekler.': 'Attend votre approbation dans le panneau.',
  'Yalnız taslak yazar.': 'N\'écrit que des brouillons.',
  'Yazabileceği işlemler (isteğe bağlı)': 'Opérations d\'écriture autorisées (facultatif)',
  'Yazmayı kapat': 'Désactiver l\'écriture',
  'Yetkinizle verebileceğiniz yazma işlemi yok.': 'Vos droits ne vous permettent d\'accorder aucune opération d\'écriture.',
};

export default dict;
