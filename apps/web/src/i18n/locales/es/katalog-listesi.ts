// Panel dili: es sözlüğü, "katalog-listesi" parçası. Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/06-dil-ikinci-asama.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  '{ad} kaydedildi.': '{ad} guardado.',
  '{adet} ürüne uygulandı: {degisim}. Kaydetmeden geçerli olmaz.': 'Aplicado a {adet} productos: {degisim}. No tendrá efecto hasta guardar.',
  '{adet} ürünün fiyatı sıfıra ya da altına ineceği için değişmedi: {urunler}': '{adet} precios sin cambios porque quedarían en cero o menos: {urunler}',
  '{dk} dk': '{dk} min',
  '5 ya da -2,50': '5 o -2,50',
  'Aramadayken ya da süzerken sıralama kapalı.': 'No se puede reordenar mientras se busca o se filtra.',
  'Barkod {kod}': 'Código de barras {kod}',
  'Değişiklik türü': 'Tipo de cambio',
  'Gecelik satılan': 'Se vende por noche',
  'Hazırlama': 'Preparación',
  'KDV bileşenlerden': 'IVA según los componentes',
  'Kilogramla satılan': 'Se vende por kilo',
  'Kod {kod}': 'Código {kod}',
  'Listelenen {adet} ürünü seç': 'Seleccionar los {adet} productos de la lista',
  'Reçeteli ve reçetesiz': 'Con y sin receta',
  'Reçetesi var': 'Con receta',
  'Satışa açık': 'A la venta',
  'Seçili ürünlerin fiyatını değiştir': 'Cambiar el precio de los productos seleccionados',
  'Son 30 günün satışı': 'Ventas de los últimos 30 días',
  'Süzgeçler ({adet})': 'Filtros ({adet})',
  'Tek ürün': 'Producto individual',
  'Ürün türü': 'Tipo de producto',
  'Yüzde (%)': 'Porcentaje (%)',
};

export default dict;
