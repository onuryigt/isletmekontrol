// Panel dili: es sözlüğü, "secenek-fiyat" parçası. Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/06-dil-ikinci-asama.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  '{ad}: {sube} fiyatı': '{ad}: precio de {sube}',
  '{ad}: bu üründe en az': '{ad}: mínimo en este producto',
  '{ad}: bu üründe en çok': '{ad}: máximo en este producto',
  '{ad}: bu üründe seçim sınırı': '{ad}: límite de selección en este producto',
  '{etiket}: çarpan': '{etiket}: multiplicador',
  '{grup}: şube fiyatları': '{grup}: precios por sucursal',
  '{sube} ({adet} ayrı fiyat)': '{sube} (precios propios: {adet})',
  '{sube} şubesinin fiyatları kaydedildi.': 'Precios de {sube} guardados.',
  '0,001 ile {enCok} arasında, en çok üç ondalık yazın.': 'Escriba un número entre 0,001 y {enCok}, con tres decimales como máximo.',
  'Ayrı fiyatı olan şube: {subeler}': 'Sucursales con precio propio: {subeler}',
  'Boşsa yalnız ek fiyat': 'Si está vacío, solo se aplica el suplemento',
  'Bu oranın KDV grubu yok; grup açılmadan yazar kasaya gönderilemez.': 'Este tipo no tiene grupo de IVA; no se puede enviar a la caja fiscal hasta crear uno.',
  'Bu üründe ayrı sınır': 'Límite propio en este producto',
  'Çarpan {carpan}': 'Multiplicador {carpan}',
  'En az 0 ile {sinir}, en çok 1 ile {sinir} arasında bir sayı olmalı.': 'El mínimo debe estar entre 0 y {sinir} y el máximo entre 1 y {sinir}.',
  'Fiyat: ürünün fiyatı × {carpan}, üstüne ek fiyat. ': 'Precio: precio del producto × {carpan}, más el suplemento. ',
  'Fiyatını değiştirebileceğiniz şube yok.': 'No hay ninguna sucursal cuyos precios pueda cambiar.',
  'Merkez: {fiyat}': 'Central: {fiyat}',
  'Örn. 1,5': 'Ej. 1,5',
  'Reçete {carpan} ile çarpılır; bağlı stok malzemesi ayrıca bir kez düşer. Stok bağına reçetenin tamamını yazmayın.': 'La receta se multiplica por {carpan}; el ingrediente de stock vinculado se descuenta además una vez. No ponga la receta completa en el vínculo de stock.',
  'Reçete de {carpan} ile çarpılır.': 'La receta también se multiplica por {carpan}.',
  'Seçeneğin ek fiyatı şubeye göre değişebilir. Boş bıraktığınız seçenekte merkez fiyatı geçer; paket ya da QR fiyatı varsa orada o geçer.': 'El suplemento de una opción puede variar según la sucursal. Las opciones vacías usan el precio de la central; si hay precio de reparto o QR, se aplica ese.',
  'Seçtiğiniz şube artık listede yok. Kaydedilmemiş fiyatlar silindi.': 'La sucursal seleccionada ya no está en la lista. Se borraron los precios sin guardar.',
  'Son değiştiren: {ad}': 'Último cambio de: {ad}',
  'Şube değişince kaydedilmemiş fiyatlar silinir.': 'Al cambiar de sucursal se descartan los precios sin guardar.',
  'Şube fiyatlarını kaydet': 'Guardar precios de la sucursal',
  'Ürünün oranı': 'Tipo del producto',
  'Yalnız bu üründe geçer. Boş kutuda grubun kendi sınırı kalır.': 'Solo se aplica a este producto. Una casilla vacía mantiene el límite del grupo.',
};

export default dict;
