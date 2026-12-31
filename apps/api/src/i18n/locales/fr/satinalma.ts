// Sunucu sözlüğü: satın alma (fr). Anahtar Türkçe metindir; bkz. src/i18n/dictionary.ts.
const sozluk: Record<string, string> = {
  "{sayi} kalem tedarikçiyle anlaşılan fiyattan pahalı. Farkları gördüğünüzü onaylayın.": "{sayi} articles coûtent plus cher que le prix convenu avec le fournisseur. Confirmez que vous avez vu les écarts.",
  "E-posta gönderimi bu kurulumda kapalı; sipariş gönderilmedi. Sipariş metnini kopyalayıp kendiniz gönderebilir, sonra \"gönderildi\" olarak işaretleyebilirsiniz.": "L'envoi d'e-mails est désactivé dans cette installation ; la commande n'a pas été envoyée. Vous pouvez copier le texte de la commande, l'envoyer vous-même, puis la marquer comme « envoyée ».",
  "E-posta servisi gönderimi kabul etmedi; sipariş gönderilmedi. Alıcı adresini kontrol edip yeniden deneyin.": "Le service de messagerie n'a pas accepté le message ; la commande n'a pas été envoyée. Vérifiez l'adresse du destinataire et réessayez.",
  "E-posta servisine ulaşılamadı; sipariş gönderilmedi. Biraz sonra yeniden deneyin.": "Le service de messagerie est injoignable ; la commande n'a pas été envoyée. Réessayez dans un instant.",
  "E-posta servisi sonucu bildirmedi; posta gitmiş olabilir. Tedarikçiye sorun ya da yeniden göndermeyi onaylayın.": "Le service de messagerie n'a pas communiqué de résultat ; l'e-mail a peut-être été envoyé. Demandez au fournisseur ou confirmez un nouvel envoi.",
  "Sipariş belgesi hazırlanamadı; sipariş gönderilmedi. Yeniden deneyin.": "Le document de commande n'a pas pu être préparé ; la commande n'a pas été envoyée. Réessayez.",
  "Bu siparişin e-postası şu anda gönderiliyor; sonucu bekleyin.": "L'e-mail de cette commande est en cours d'envoi ; attendez le résultat.",
  "Yalnız onaylı ve kapanmamış sipariş tedarikçiye gönderilebilir.": "Seule une commande approuvée et non clôturée peut être envoyée au fournisseur.",
  "Tedarikçinin e-posta adresi yok; adres yazın ya da cari kartına ekleyin.": "Le fournisseur n'a pas d'adresse e-mail ; saisissez-en une ou ajoutez-la à la fiche du compte.",
  "{ad} arşivde; fiyat girilemez.": "{ad} est archivé ; aucun prix ne peut être saisi.",
  "{ad} birden çok satırda; ürün başına tek fiyat girin.": "{ad} figure sur plusieurs lignes ; saisissez un seul prix par produit.",
  "{ad} için bu tedarikçide {gun} günü başlayan bir fiyat zaten var; onu düzeltin ya da başka gün seçin.": "Ce fournisseur a déjà un prix pour {ad} à partir du {gun} ; modifiez-le ou choisissez un autre jour.",
  "Tedarikçi fiyatı bulunamadı.": "Prix fournisseur introuvable.",
  "Birimi değiştirirken yeni birimin fiyatını da yazın.": "En changeant l'unité, saisissez aussi le prix de la nouvelle unité.",
  "Fiyatın son günü ilk gününden önce olamaz.": "Le dernier jour du prix ne peut pas précéder son premier jour.",
  "Fiyat kuruş olarak en çok dört ondalık basamaklı bir sayı olmalı.": "Le prix doit être un nombre en kuruş avec quatre décimales au maximum.",
  "Yıllık alış": "Achats annuels",
  "Azami seviye ({miktar} {birim}) bu tüketimle {gun} gün yeter; miktarı ve seviyeyi gözden geçirin.": "À ce rythme, le niveau maximal ({miktar} {birim}) suffit pour {gun} jours ; vérifiez la quantité et le niveau.",
  "{tedarikci} takvime göre {gun} günü getirmeli; son teslimlerde genelde {n} gün geciktiği için {beklenen} beklenir.": "{tedarikci} devrait livrer le {gun} selon son calendrier ; les dernières livraisons avaient en général {n} jours de retard, on attend donc le {beklenen}.",
  "Teslim takvimi girilmemiş; {tedarikci} son siparişleri genelde {n} gün sonra getirdi, {beklenen} beklenir.": "Aucun calendrier de livraison ; {tedarikci} a livré les dernières commandes en général après {n} jours, on attend donc le {beklenen}.",
};

export default sozluk;
