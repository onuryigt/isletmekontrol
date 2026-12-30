// Panel dili: fr sözlüğü, "dis-asistan" parçası. Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/06-dil-ikinci-asama.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  '{ad} adını değiştir': 'Renommer {ad}',
  '{ad} yazma izinleri': 'Autorisations d\'écriture de {ad}',
  '{n} çağrı, {hata} hata': '{n} appels, {hata} erreurs',
  '{n} işlem açık': '{n} opérations autorisées',
  'Açılan stok kartı arşive taşınır.': 'L\'article de stock créé est déplacé vers les archives.',
  'Alınan ödemeyi taslak kaydeder; cari bakiye ve kasa değişmez.': 'Enregistre un paiement reçu en brouillon ; le solde du compte et la caisse ne changent pas.',
  'Alış ya da satış faturasını taslak kaydeder; cari bakiye ve stok değişmez.': 'Enregistre une facture d\'achat ou de vente en brouillon ; le solde du compte et le stock ne changent pas.',
  'Asistan hiçbir şeyi silemez ya da kesinleştiremez.': 'L\'assistant ne peut rien supprimer ni valider définitivement.',
  'Bağlandı: {tarih}': 'Connecté : {tarih}',
  'Bağlantının adını değiştir': 'Renommer la connexion',
  'Bağlı asistanların istekleri. Tarih seçmezseniz son 30 gün.': 'Requêtes des assistants connectés. Les 30 derniers jours si vous ne choisissez pas de dates.',
  'Bu istek bu cihazdaki bir uygulamadan geliyor. Uygulamayı siz açmadıysanız reddedin.': 'Cette demande vient d\'une application sur cet appareil. Refusez-la si vous n\'avez pas ouvert l\'application.',
  'Çağrı kaydı': 'Journal des appels',
  'Eksik stok kartını önerir; miktar ve maliyet yazmaz.': 'Propose un article de stock manquant ; n\'écrit ni quantité ni coût.',
  'En az bir grup seçin. Asistan yalnız sizin görebildiğiniz veriyi okur.': 'Choisissez au moins un groupe. L\'assistant ne lit que les données que vous pouvez voir.',
  'Eşleme kuralı arşive taşınır. Önceden kesilmiş faturalar değişmez.': 'La règle de correspondance est déplacée vers les archives. Les factures déjà émises ne changent pas.',
  'Faturadaki ürün adını stok kartına bağlayan kuralı önerir.': 'Propose une règle qui relie un nom de produit de la facture à un article de stock.',
  'Günlük çağrılar': 'Appels par jour',
  'Müşteri ya da tedarikçi kartında değişiklik önerir.': 'Propose une modification d\'une fiche client ou fournisseur.',
  'Öneri ayrıntısı': 'Détails de la suggestion',
  'Panelde onayınızı bekler.': 'Attend votre approbation dans le panneau.',
  'Reçetesi olmayan ürün ya da yarı mamul için reçete önerir; var olan reçeteyi değiştirmez.': 'Propose une recette pour un produit ou semi-fini qui n’en a pas ; ne modifie jamais une recette existante.',
  'Taslak vardiya planına vardiya ekler; personele duyurulmaz.': 'Ajoute un service au planning provisoire ; le personnel n\'est pas averti.',
  'Yalnız taslak yazar.': 'N\'écrit que des brouillons.',
  'Yazabileceği işlemler (isteğe bağlı)': 'Opérations d\'écriture autorisées (facultatif)',
  'Yazmayı kapat': 'Désactiver l\'écriture',
  'Yeni müşteri ya da tedarikçi kartı önerir.': 'Propose une nouvelle fiche client ou fournisseur.',
  'Yeni stok kategorisi önerir; boş kaldıkça geri alınabilir.': 'Propose une nouvelle catégorie de stock ; annulable tant qu’elle est vide.',
  'Yetkinizle verebileceğiniz yazma işlemi yok.': 'Vos droits ne vous permettent d\'accorder aucune opération d\'écriture.',
};

export default dict;
