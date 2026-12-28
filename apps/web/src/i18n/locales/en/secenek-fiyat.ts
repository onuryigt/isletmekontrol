// Panel dili: en sözlüğü, "secenek-fiyat" parçası. Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/06-dil-ikinci-asama.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  '{ad}: {sube} fiyatı': '{ad}: {sube} price',
  '{ad}: bu üründe en az': '{ad}: minimum for this product',
  '{ad}: bu üründe en çok': '{ad}: maximum for this product',
  '{ad}: bu üründe seçim sınırı': '{ad}: selection limit for this product',
  '{etiket}: çarpan': '{etiket}: multiplier',
  '{grup}: şube fiyatları': '{grup}: branch prices',
  '{sube} ({adet} ayrı fiyat)': '{sube} (own prices: {adet})',
  '{sube} şubesinin fiyatları kaydedildi.': 'Prices for {sube} saved.',
  '0,001 ile {enCok} arasında, en çok üç ondalık yazın.': 'Enter a number between 0.001 and {enCok} with up to three decimals.',
  'Ayrı fiyatı olan şube: {subeler}': 'Branches with their own price: {subeler}',
  'Boşsa yalnız ek fiyat': 'If empty, only the extra price applies',
  'Bu oranın KDV grubu yok; grup açılmadan yazar kasaya gönderilemez.': 'This rate has no VAT group; it cannot be sent to the fiscal device until one is created.',
  'Bu üründe ayrı sınır': 'Own limit for this product',
  'Çarpan {carpan}': 'Multiplier {carpan}',
  'En az 0 ile {sinir}, en çok 1 ile {sinir} arasında bir sayı olmalı.': 'The minimum must be a number from 0 to {sinir} and the maximum from 1 to {sinir}.',
  'Fiyat: ürünün fiyatı × {carpan}, üstüne ek fiyat. ': 'Price: product price × {carpan}, plus the extra price. ',
  'Fiyatını değiştirebileceğiniz şube yok.': 'There is no branch whose prices you can change.',
  'Merkez: {fiyat}': 'Head office: {fiyat}',
  'Örn. 1,5': 'E.g. 1.5',
  'Reçete {carpan} ile çarpılır; bağlı stok malzemesi ayrıca bir kez düşer. Stok bağına reçetenin tamamını yazmayın.': 'The recipe is multiplied by {carpan}; the linked stock ingredient is also deducted once. Do not put the whole recipe in the stock link.',
  'Reçete de {carpan} ile çarpılır.': 'The recipe is also multiplied by {carpan}.',
  'Seçeneğin ek fiyatı şubeye göre değişebilir. Boş bıraktığınız seçenekte merkez fiyatı geçer; paket ya da QR fiyatı varsa orada o geçer.': 'An option\'s extra price can differ by branch. Options you leave empty use the head office price; where a delivery or QR price exists, that one applies.',
  'Seçtiğiniz şube artık listede yok. Kaydedilmemiş fiyatlar silindi.': 'The branch you selected is no longer in the list. Unsaved prices were cleared.',
  'Son değiştiren: {ad}': 'Last changed by: {ad}',
  'Şube değişince kaydedilmemiş fiyatlar silinir.': 'Changing the branch discards unsaved prices.',
  'Şube fiyatlarını kaydet': 'Save branch prices',
  'Ürünün oranı': 'Product\'s rate',
  'Yalnız bu üründe geçer. Boş kutuda grubun kendi sınırı kalır.': 'Applies to this product only. An empty box keeps the group\'s own limit.',
};

export default dict;
