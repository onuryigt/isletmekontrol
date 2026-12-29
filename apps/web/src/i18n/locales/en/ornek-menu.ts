// Panel dili: en sözlüğü, "ornek-menu" parçası. Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/06-dil-ikinci-asama.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  '{ad} · {n} ürün': '{ad} · {n} products',
  '{ad} fiyatı (TL)': 'Price of {ad} (TL)',
  '{n} ürün eklendi.': '{n} products added.',
  '{n} ürün satışa açıldı.': '{n} products are now on sale.',
  '{n} ürün satışa kapalı bekliyor. Fiyatını yazıp ürün kartından satışa açın.': '{n} products are not on sale yet. Enter their price and put them on sale from the product card.',
  '{n} ürünü ekle': 'Add {n} products',
  'Bu örnekten eklenecek ürün kalmadı.': 'There are no products left to add from this sample.',
  'Fiyatı yazılan ürünler satışa açılıyor…': 'Putting priced products on sale…',
  'Fiyatını yazdığım ürünleri hemen satışa aç ({n})': 'Put the products I priced on sale now ({n})',
  'İşletme türü': 'Business type',
  'Örnek menüyle başla': 'Start with a sample menu',
  'Ürün adları hazır gelir; istemediğinizi çıkarın, fiyatları siz yazın.': 'Product names come ready. Remove what you do not want and enter your own prices.',
  'Ürünler eklendi ama satışa açılamadı.': 'The products were added but could not be put on sale.',
};

export default dict;
