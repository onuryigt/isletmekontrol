// Panel dili: es sözlüğü, "ornek-menu" parçası. Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/06-dil-ikinci-asama.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  '{ad} · {n} ürün': '{ad} · {n} productos',
  '{ad} fiyatı (TL)': 'Precio de {ad} (TL)',
  '{n} ürün eklendi.': '{n} productos añadidos.',
  '{n} ürün satışa açıldı.': '{n} productos ya están a la venta.',
  '{n} ürün satışa kapalı bekliyor. Fiyatını yazıp ürün kartından satışa açın.': '{n} productos aún no están a la venta. Escriba su precio y actívelos en la ficha del producto.',
  '{n} ürünü ekle': 'Añadir {n} productos',
  'Bu örnekten eklenecek ürün kalmadı.': 'No quedan productos por añadir de esta plantilla.',
  'Fiyatı yazılan ürünler satışa açılıyor…': 'Poniendo a la venta los productos con precio…',
  'Fiyatını yazdığım ürünleri hemen satışa aç ({n})': 'Poner a la venta ahora los productos con precio ({n})',
  'İşletme türü': 'Tipo de negocio',
  'Örnek menüyle başla': 'Empezar con un menú de ejemplo',
  'Ürün adları hazır gelir; istemediğinizi çıkarın, fiyatları siz yazın.': 'Los nombres ya vienen listos. Quite lo que no quiera y escriba sus precios.',
  'Ürünler eklendi ama satışa açılamadı.': 'Los productos se añadieron, pero no se pudieron poner a la venta.',
};

export default dict;
