// Panel dili: es sözlüğü, "rapor-maliyet" parçası. Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/06-dil-ikinci-asama.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  '{n} siparişte oran eksik': 'Pedidos sin porcentaje: {n}',
  '0 ile 100 arasında, virgülden sonra en fazla iki basamaklı bir oran girin.': 'Introduce un porcentaje de 0 a 100 con dos decimales como máximo.',
  'Aynı sipariş numarasına ait kayıtları da karşılaştırın.': 'Compara también los registros con el mismo número de pedido.',
  'Başlangıç tarihi': 'Fecha de inicio',
  'Boş bırakırsanız şubenin bugünkü tarihi kullanılır. Yeni oran bir sonraki değişikliğe kadar eksik sipariş oranlarını tamamlar. Kayıtlı sipariş oranları korunur.': 'Deja en blanco para usar la fecha de hoy de la sucursal. El nuevo porcentaje completa los pedidos sin porcentaje hasta el próximo cambio. Se conservan los porcentajes guardados.',
  'Bugünkü komisyon': 'Comisión de hoy',
  'Eksik ürünleri incele ({gosterilen}/{toplam})': 'Revisar productos con datos incompletos ({gosterilen}/{toplam})',
  'Hesap dışı ciro {tutar}': 'Ingresos excluidos {tutar}',
  'Kâr hesabına yalnızca maliyeti bilinen satışlar girer.': 'El beneficio solo incluye ventas con coste conocido.',
  'KDV oranı yok': 'Falta el tipo de IVA',
  'Komisyon alınmıyorsa 0 girin. Oran bilinmiyorsa net ciro ve kâr hesaplanmaz.': 'Introduce 0 si no hay comisión. Si se desconoce el porcentaje, no se calculan las ventas netas ni el beneficio.',
  'Komisyon geçmişi ve planlanan oranlar': 'Historial de comisiones y porcentajes programados',
  'Komisyon kaydedildi. {n} siparişin eksik oranı tamamlandı.': 'Comisión guardada. Se completaron los porcentajes de {n} pedidos.',
  'Komisyon oranı eksik. Dönem ayarlarını kontrol edin.': 'Falta el porcentaje de comisión. Revisa los ajustes del periodo.',
  'Komisyonu kaydet': 'Guardar comisión',
  'Maliyet bilgisi bu raporda sunulmuyor.': 'Este informe no incluye costes.',
  'Maliyet hesaplanamadı': 'No se pudo calcular el coste',
  'Maliyet için stok modülü açık olmalıdır.': 'El módulo de existencias debe estar activo para ver el coste.',
  'Maliyet sütunları gösterilmedi: raporun bütün şubelerinde stok değerini görme yetkisi gerekir.': 'No se muestran las columnas de coste: necesita permiso para ver el valor de las existencias en todas las sucursales del informe.',
  'Maliyet ve kâr': 'Coste y beneficio',
  'Oran girilmedi': 'Porcentaje sin definir',
  'Oranı bilinmiyor olarak işaretle': 'Marcar el porcentaje como desconocido',
  'Örn. 12,75': 'Ej. 12,75',
  'Para birimi farklı': 'Moneda diferente',
  'Rapordaki işletme reçete listesinde bulunamadı.': 'El negocio del informe no está disponible en tu lista de recetas.',
  'Reçetesi izlenmiyor': 'Seguimiento de receta desactivado',
  'Şubelerin para birimi farklı. Maliyet ve kârı görmek için tek işletme seçin.': 'Las sucursales usan monedas distintas. Seleccione un solo negocio para ver el coste y el beneficio.',
  'Tahmini maliyet: her işletmenin kendi maliyet yöntemi ve bugünkü reçete. Ortalaması olmayan malzeme: {yedek}. Maliyeti bilinen kalem {bilinen}/{toplam}.': 'Coste estimado: método de coste de cada negocio y receta actual. Ingredientes sin media: {yedek}. Líneas con coste conocido {bilinen}/{toplam}.',
  'Tahmini maliyet: satış günündeki ağırlıklı ortalama (şubenin kendi alışları) ve bugünkü reçete. Ortalaması olmayan malzeme: {yedek}. Maliyeti bilinen kalem {bilinen}/{toplam}.': 'Coste estimado: media ponderada en el día de la venta (compras propias de la sucursal) y receta actual. Ingredientes sin media: {yedek}. Líneas con coste conocido {bilinen}/{toplam}.',
  'Tahmini maliyet: satış günündeki ağırlıklı ortalama ve bugünkü reçete. Ortalaması olmayan malzeme: {yedek}. Maliyeti bilinen kalem {bilinen}/{toplam}.': 'Coste estimado: media ponderada en el día de la venta y receta actual. Ingredientes sin media: {yedek}. Líneas con coste conocido {bilinen}/{toplam}.',
  'Tahmini maliyet: satış günündeki son alış fiyatı (şubenin kendi alışları) ve bugünkü reçete. Maliyeti bilinen kalem {bilinen}/{toplam}.': 'Coste estimado: último precio de compra en el día de la venta (compras propias de la sucursal) y receta actual. Líneas con coste conocido {bilinen}/{toplam}.',
  'Tahmini maliyet: satış günündeki son alış fiyatı ve bugünkü reçete. Maliyeti bilinen kalem {bilinen}/{toplam}.': 'Coste estimado: último precio de compra en el día de la venta y receta actual. Líneas con coste conocido {bilinen}/{toplam}.',
  'Ürün eşleşmemiş': 'Producto sin vincular',
  'Yeni komisyon (%)': 'Nueva comisión (%)',
};

export default dict;
