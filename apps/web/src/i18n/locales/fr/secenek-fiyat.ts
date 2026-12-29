// Panel dili: fr sözlüğü, "secenek-fiyat" parçası. Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/06-dil-ikinci-asama.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  '{ad}: {sube} fiyatı': '{ad} : prix de {sube}',
  '{ad}: bu üründe en az': '{ad} : minimum pour ce produit',
  '{ad}: bu üründe en çok': '{ad} : maximum pour ce produit',
  '{ad}: bu üründe seçim sınırı': '{ad} : limite de choix pour ce produit',
  '{etiket}: çarpan': '{etiket} : multiplicateur',
  '{grup}: şube fiyatları': '{grup} : prix par établissement',
  '{sube} ({adet} ayrı fiyat)': '{sube} (prix propres : {adet})',
  '{sube} şubesinin fiyatları kaydedildi.': 'Prix de {sube} enregistrés.',
  '0,001 ile {enCok} arasında, en çok üç ondalık yazın.': 'Saisissez un nombre entre 0,001 et {enCok}, avec trois décimales au plus.',
  'Ayrı fiyatı olan şube: {subeler}': 'Établissements avec leur propre prix : {subeler}',
  'Boşsa yalnız ek fiyat': 'Si vide, seul le supplément s\'applique',
  'Bu oranın KDV grubu yok; grup açılmadan yazar kasaya gönderilemez.': 'Ce taux n\'a pas de groupe de TVA ; il ne peut pas être envoyé à la caisse fiscale tant qu\'un groupe n\'est pas créé.',
  'Bu üründe ayrı sınır': 'Limite propre à ce produit',
  'Çarpan {carpan}': 'Multiplicateur {carpan}',
  'En az 0 ile {sinir}, en çok 1 ile {sinir} arasında bir sayı olmalı.': 'Le minimum doit être compris entre 0 et {sinir}, le maximum entre 1 et {sinir}.',
  'Fiyat: ürünün fiyatı × {carpan}, üstüne ek fiyat. ': 'Prix : prix du produit × {carpan}, plus le supplément. ',
  'Fiyatını değiştirebileceğiniz şube yok.': 'Il n\'y a aucun établissement dont vous pouvez modifier les prix.',
  'Merkez: {fiyat}': 'Siège : {fiyat}',
  'Örn. 1,5': 'Ex. 1,5',
  'Reçete {carpan} ile çarpılır; bağlı stok malzemesi ayrıca bir kez düşer. Stok bağına reçetenin tamamını yazmayın.': 'La recette est multipliée par {carpan} ; l\'ingrédient de stock lié est en plus déduit une fois. N\'indiquez pas toute la recette dans le lien de stock.',
  'Reçete de {carpan} ile çarpılır.': 'La recette est aussi multipliée par {carpan}.',
  'Seçeneğin ek fiyatı şubeye göre değişebilir. Boş bıraktığınız seçenekte merkez fiyatı geçer; paket ya da QR fiyatı varsa orada o geçer.': 'Le supplément d\'une option peut varier selon l\'établissement. Une option laissée vide garde le prix du siège ; s\'il existe un prix de livraison ou QR, c\'est lui qui s\'applique.',
  'Seçtiğiniz şube artık listede yok. Kaydedilmemiş fiyatlar silindi.': 'L\'établissement choisi n\'est plus dans la liste. Les prix non enregistrés ont été effacés.',
  'Son değiştiren: {ad}': 'Dernière modification par : {ad}',
  'Şube değişince kaydedilmemiş fiyatlar silinir.': 'Changer d\'établissement efface les prix non enregistrés.',
  'Şube fiyatlarını kaydet': 'Enregistrer les prix de l\'établissement',
  'Ürünün oranı': 'Taux du produit',
  'Yalnız bu üründe geçer. Boş kutuda grubun kendi sınırı kalır.': 'S\'applique à ce produit seulement. Une case vide garde la limite du groupe.',
};

export default dict;
