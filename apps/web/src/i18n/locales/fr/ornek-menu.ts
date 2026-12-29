// Panel dili: fr sözlüğü, "ornek-menu" parçası. Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/06-dil-ikinci-asama.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  '{ad} · {n} ürün': '{ad} · {n} produits',
  '{ad} fiyatı (TL)': 'Prix de {ad} (TL)',
  '{n} ürün eklendi.': '{n} produits ajoutés.',
  '{n} ürün satışa açıldı.': '{n} produits sont en vente.',
  '{n} ürün satışa kapalı bekliyor. Fiyatını yazıp ürün kartından satışa açın.': '{n} produits ne sont pas encore en vente. Saisissez leur prix puis mettez-les en vente depuis la fiche produit.',
  '{n} ürünü ekle': 'Ajouter {n} produits',
  'Bu örnekten eklenecek ürün kalmadı.': 'Il ne reste aucun produit à ajouter depuis cet exemple.',
  'Fiyatı yazılan ürünler satışa açılıyor…': 'Mise en vente des produits avec prix…',
  'Fiyatını yazdığım ürünleri hemen satışa aç ({n})': 'Mettre en vente tout de suite les produits dont j’ai saisi le prix ({n})',
  'İşletme türü': 'Type d’établissement',
  'Örnek menüyle başla': 'Commencer avec un menu type',
  'Ürün adları hazır gelir; istemediğinizi çıkarın, fiyatları siz yazın.': 'Les noms de produits sont prêts. Retirez ce que vous ne voulez pas et saisissez vos prix.',
  'Ürünler eklendi ama satışa açılamadı.': 'Les produits ont été ajoutés mais n’ont pas pu être mis en vente.',
};

export default dict;
